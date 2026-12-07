const mongoose = require("mongoose");
const Project = require("../models/Project");
const ProjectService = require("../models/ProjectService");
const ProjectTask = require("../models/ProjectTask");
const ProjectDailyReport = require("../models/ProjectDailyReport");
const ProjectProgressSnapshot = require("../models/ProjectProgressSnapshot");
const User = require("../models/User");
const { notify } = require("../utils/notify");
const { redactNestedClient, clientPopulateSelect } = require("../utils/clientRedaction");
const {
    managesProjects,
    canEditProjects,
    loadDownlineSet,
    canSeeProject,
    isProjectLead,
    canApproveReports,
    canSeeService,
    canSeeTask,
    canEditTask,
    canSubmitReport,
    loadProjectOrFail,
    loadServiceOrFail,
    loadTaskOrFail,
    loadReportOrFail,
    deny,
    idOf,
    assertObjectId,
} = require("../utils/projectAccess");
const {
    pushActivity,
    syncWorkingEmployees,
    recalcTaskProgress,
    recalcServiceAndProject,
} = require("../utils/projectDeliverySync");
const { clamp100 } = require("../utils/projectProgress");

const fail = (message, status = 400) => {
    const error = new Error(message);
    error.status = status;
    throw error;
};

const parsePagination = (page, limit) => {
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    return { pageNum, limitNum, skip: (pageNum - 1) * limitNum };
};

const readDay = (value, label = "Date") => {
    const text = String(value || "").trim();
    if (!text) fail(`${label} is required`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) fail(`${label} must be YYYY-MM-DD`);
    const date = new Date(`${text}T00:00:00`);
    if (Number.isNaN(date.getTime())) fail(`${label} must be a valid date`);
    return date;
};

const optionalDay = (value) => {
    if (!value) return null;
    return readDay(value, "Date");
};

const readText = (value, max, label, { required = false } = {}) => {
    const text = String(value || "").trim();
    if (!text) {
        if (required) fail(`${label} is required`);
        return "";
    }
    if (text.length > max) fail(`${label} is too long`);
    return text;
};

const activeUser = async (id, label = "Employee") => {
    assertObjectId(id, label);
    const person = await User.findOne({
        _id: id,
        status: "ACTIVE",
        userType: { $in: ["ADMIN", "EMPLOYEE"] },
    }).select("_id name");
    if (!person) fail(`Select a valid ${label.toLowerCase()}`);
    return person;
};

const withProjectPeople = (query, user) => query
    .populate("client", clientPopulateSelect(user))
    .populate("services", "name")
    .populate("reportingManager", "name")
    .populate("workingEmployees", "name")
    .populate("heldBy", "name")
    .populate("createdBy", "name");

const presentDeliveryProject = async (project, user) => {
    const downline = await loadDownlineSet(user);
    if (!(await canSeeProject(project, user, downline))) deny("Project not found", 404);

    const lead = isProjectLead(project, user) || managesProjects(user);
    const canApprove = await canApproveReports(project, user, downline);
    const services = await ProjectService.find({ project: project._id })
        .populate("service", "name")
        .populate("employee", "name")
        .populate("reportingManager", "name")
        .lean();
    const tasks = await ProjectTask.find({ project: project._id })
        .populate("assignee", "name")
        .populate("service", "name")
        .lean();
    const pendingReports = await ProjectDailyReport.countDocuments({
        project: project._id,
        status: "SUBMITTED",
    });

    const visibleServices = [];
    for (const svc of services) {
        if (await canSeeService(svc, project, user, downline)) {
            visibleServices.push({
                ...svc,
                tasks: tasks
                    .filter((task) => String(task.projectService) === String(svc._id))
                    .filter((task) => lead || canApprove || idOf(task.assignee) === String(user._id) || managesProjects(user))
                    .map((task) => ({
                        ...task,
                        // non-assignees who aren't leads don't get other people's full task list — already filtered
                    })),
            });
        }
    }

    const data = redactNestedClient({
        ...project,
        startDate: project.startDate || null,
        deadline: project.deadline || project.eod || null,
        approvedProgress: project.approvedProgress || 0,
        submittedProgress: project.submittedProgress || 0,
        deliveryServices: visibleServices,
        pendingReports,
        canEdit: canEditProjects(user) || lead,
        canApprove,
        isLead: lead,
        viewScope: lead || managesProjects(user) || canApprove ? "all" : "mine",
    }, user);

    return data;
};

/** Create / upsert delivery services for a project from assignment rows. */
const upsertDeliveryServices = async (project, rows, userId) => {
    const kept = [];
    for (const row of rows) {
        const serviceId = String(row.service || "").trim();
        const employeeId = String(row.employee || "").trim();
        if (!mongoose.Types.ObjectId.isValid(serviceId) || !mongoose.Types.ObjectId.isValid(employeeId)) {
            fail("Each service needs a valid service and employee");
        }
        await activeUser(employeeId);
        const workType = ["QUANTITY", "PERCENTAGE"].includes(String(row.workType || "").toUpperCase())
            ? String(row.workType).toUpperCase()
            : "QUANTITY";
        const payload = {
            project: project._id,
            client: project.client,
            service: serviceId,
            employee: employeeId,
            reportingManager: project.reportingManager,
            startDate: optionalDay(row.startDate) || project.startDate || null,
            deadline: optionalDay(row.deadline) || optionalDay(row.eod) || project.deadline || project.eod || null,
            workType,
            target: Math.max(0, Number(row.target) || 0),
            weight: Math.max(0, Number(row.weight) || 1),
            workSummary: readText(row.work || row.workSummary, 2000, "Work summary"),
            status: ProjectService.STATUSES.includes(row.status) ? row.status : "START",
        };

        let doc = await ProjectService.findOne({ project: project._id, service: serviceId });
        if (!doc) {
            doc = await ProjectService.create({
                ...payload,
                activity: [{ at: new Date(), by: userId, action: "CREATED", note: "" }],
            });
        } else {
            Object.assign(doc, payload);
            pushActivity(doc, userId, "UPDATED", "");
            await doc.save();
        }
        kept.push(doc);

        // Optional inline tasks on create
        if (Array.isArray(row.tasks)) {
            for (const taskRow of row.tasks) {
                await createTaskForService(doc, project, taskRow, userId);
            }
        }
    }
    await syncWorkingEmployees(project._id);
    await recalcServiceAndProject(project._id, userId);
    return kept;
};

const createTaskForService = async (serviceDoc, project, body, userId) => {
    const title = readText(body.title, 160, "Task title", { required: true });
    const assigneeId = String(body.assignee || serviceDoc.employee || "").trim();
    await activeUser(assigneeId, "Assignee");
    const workType = ["QUANTITY", "PERCENTAGE"].includes(String(body.workType || serviceDoc.workType || "").toUpperCase())
        ? String(body.workType || serviceDoc.workType).toUpperCase()
        : "QUANTITY";
    const task = await ProjectTask.create({
        project: project._id,
        projectService: serviceDoc._id,
        client: project.client,
        service: serviceDoc.service,
        assignee: assigneeId,
        title,
        description: readText(body.description, 5000, "Description"),
        workType,
        target: Math.max(0, Number(body.target) || Number(serviceDoc.target) || 0),
        weight: Math.max(0, Number(body.weight) || 1),
        startDate: optionalDay(body.startDate) || serviceDoc.startDate || null,
        deadline: optionalDay(body.deadline) || serviceDoc.deadline || null,
        priority: ProjectTask.PRIORITIES.includes(body.priority) ? body.priority : "MEDIUM",
        status: ProjectTask.STATUSES.includes(body.status) ? body.status : "START",
        createdBy: userId,
        activity: [{ at: new Date(), by: userId, action: "CREATED", note: "" }],
    });
    return task;
};

const getDeliveryProject = async (req, res, next) => {
    try {
        const project = await withProjectPeople(Project.findById(req.params.id), req.user).lean();
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });
        const data = await presentDeliveryProject(project, req.user);
        res.status(200).json({ success: true, data });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const syncDeliveryFromProjectBody = async (req, res, next) => {
    try {
        if (!canEditProjects(req.user) && !managesProjects(req.user)) deny();
        const project = await loadProjectOrFail(req.params.id);
        if (!(await canSeeProject(project, req.user))) deny("Project not found", 404);
        const rows = Array.isArray(req.body?.services)
            ? req.body.services
            : Array.isArray(req.body?.serviceAssignments)
                ? req.body.serviceAssignments
                : [];
        if (!rows.length) fail("Provide at least one service assignment");

        if (req.body.startDate || req.body.deadline || req.body.eod) {
            const startDate = optionalDay(req.body.startDate);
            const deadline = optionalDay(req.body.deadline) || optionalDay(req.body.eod) || project.eod;
            await Project.findByIdAndUpdate(project._id, {
                $set: {
                    ...(startDate ? { startDate } : {}),
                    deadline,
                    eod: deadline || project.eod,
                },
            });
        }

        const fresh = await Project.findById(project._id).lean();
        const services = await upsertDeliveryServices(fresh, rows, req.user._id);
        const data = await presentDeliveryProject(
            await withProjectPeople(Project.findById(project._id), req.user).lean(),
            req.user
        );
        res.status(200).json({ success: true, message: "Delivery services synced", data, servicesCount: services.length });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const createService = async (req, res, next) => {
    try {
        const project = await loadProjectOrFail(req.params.id);
        if (!(await canSeeProject(project, req.user)) || !canEditProjects(req.user)) deny();
        const [svc] = await upsertDeliveryServices(project, [req.body], req.user._id);
        res.status(201).json({ success: true, data: svc });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, message: "This service is already on the project" });
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const updateService = async (req, res, next) => {
    try {
        const svc = await loadServiceOrFail(req.params.serviceId);
        const project = await loadProjectOrFail(svc.project);
        if (!(await canSeeService(svc, project, req.user)) || !canEditProjects(req.user)) deny();

        if (req.body.employee) {
            await activeUser(req.body.employee);
            svc.employee = req.body.employee;
        }
        if (req.body.workType) {
            const wt = String(req.body.workType).toUpperCase();
            if (!["QUANTITY", "PERCENTAGE"].includes(wt)) fail("Invalid work type");
            svc.workType = wt;
        }
        if (req.body.target !== undefined) svc.target = Math.max(0, Number(req.body.target) || 0);
        if (req.body.weight !== undefined) svc.weight = Math.max(0, Number(req.body.weight) || 0);
        if (req.body.workSummary !== undefined) svc.workSummary = readText(req.body.workSummary, 2000, "Work summary");
        if (req.body.startDate !== undefined) svc.startDate = optionalDay(req.body.startDate);
        if (req.body.deadline !== undefined) svc.deadline = optionalDay(req.body.deadline);
        if (req.body.status && ProjectService.STATUSES.includes(req.body.status)) svc.status = req.body.status;
        pushActivity(svc, req.user._id, "UPDATED", "");
        await svc.save();
        await syncWorkingEmployees(project._id);
        await recalcServiceAndProject(project._id, req.user._id);
        res.status(200).json({ success: true, data: svc });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const createTask = async (req, res, next) => {
    try {
        const svc = await loadServiceOrFail(req.params.serviceId);
        const project = await loadProjectOrFail(svc.project);
        if (!(await canSeeService(svc, project, req.user))) deny("Not allowed", 403);
        if (!canEditProjects(req.user) && !isProjectLead(project, req.user) && idOf(svc.employee) !== String(req.user._id)) {
            deny();
        }
        const task = await createTaskForService(svc, project, req.body, req.user._id);
        await recalcServiceAndProject(project._id, req.user._id);
        res.status(201).json({ success: true, data: task });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const updateTask = async (req, res, next) => {
    try {
        const task = await ProjectTask.findById(req.params.taskId);
        if (!task || task.isDeleted) return res.status(404).json({ success: false, message: "Task not found" });
        const project = await loadProjectOrFail(task.project);
        if (!(await canEditTask(task, project, req.user))) deny();

        if (req.body.title !== undefined) task.title = readText(req.body.title, 160, "Task title", { required: true });
        if (req.body.description !== undefined) task.description = readText(req.body.description, 5000, "Description");
        if (req.body.assignee) {
            await activeUser(req.body.assignee, "Assignee");
            task.assignee = req.body.assignee;
        }
        if (req.body.workType) {
            const wt = String(req.body.workType).toUpperCase();
            if (!["QUANTITY", "PERCENTAGE"].includes(wt)) fail("Invalid work type");
            task.workType = wt;
        }
        if (req.body.target !== undefined) task.target = Math.max(0, Number(req.body.target) || 0);
        if (req.body.weight !== undefined) task.weight = Math.max(0, Number(req.body.weight) || 0);
        if (req.body.startDate !== undefined) task.startDate = optionalDay(req.body.startDate);
        if (req.body.deadline !== undefined) task.deadline = optionalDay(req.body.deadline);
        if (req.body.priority && ProjectTask.PRIORITIES.includes(req.body.priority)) task.priority = req.body.priority;
        if (req.body.status && ProjectTask.STATUSES.includes(req.body.status)) task.status = req.body.status;
        recalcTaskProgress(task);
        pushActivity(task, req.user._id, "UPDATED", "");
        await task.save();
        await recalcServiceAndProject(project._id, req.user._id);
        res.status(200).json({ success: true, data: task });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const getTask = async (req, res, next) => {
    try {
        const task = await ProjectTask.findById(req.params.taskId)
            .populate("assignee", "name")
            .populate("service", "name")
            .populate("project", "name reportingManager")
            .lean();
        if (!task) return res.status(404).json({ success: false, message: "Task not found" });
        const project = await loadProjectOrFail(task.project?._id || task.project);
        if (!(await canSeeTask(task, project, req.user))) deny("Task not found", 404);
        res.status(200).json({
            success: true,
            data: {
                ...task,
                canEdit: await canEditTask(task, project, req.user),
                canSubmitReport: await canSubmitReport(task, project, req.user),
            },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const addTaskComment = async (req, res, next) => {
    try {
        const task = await ProjectTask.findById(req.params.taskId);
        if (!task) return res.status(404).json({ success: false, message: "Task not found" });
        const project = await loadProjectOrFail(task.project);
        if (!(await canSeeTask(task, project, req.user))) deny("Task not found", 404);
        const body = readText(req.body.body || req.body.comment, 2000, "Comment", { required: true });
        task.comments.push({
            body,
            author: req.user._id,
            authorName: req.user.name || "",
            createdAt: new Date(),
        });
        pushActivity(task, req.user._id, "COMMENT", body.slice(0, 120));
        await task.save();
        res.status(201).json({ success: true, data: task.comments[task.comments.length - 1] });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const refreshTaskTotalsFromReports = async (taskId, actorId, activityAction = "", activityNote = "") => {
    const taskDoc = await ProjectTask.findById(taskId);
    if (!taskDoc) return null;
    const approvedReports = await ProjectDailyReport.find({
        task: taskId,
        status: "APPROVED",
    }).select("approvedCompleted").lean();
    const submittedReports = await ProjectDailyReport.find({
        task: taskId,
        status: { $in: ["SUBMITTED", "APPROVED"] },
    }).select("submittedCompleted approvedCompleted status").lean();

    taskDoc.submittedDone = submittedReports.reduce((sum, row) => {
        const amt = row.status === "APPROVED" ? Number(row.approvedCompleted || 0) : Number(row.submittedCompleted || 0);
        return sum + amt;
    }, 0);
    taskDoc.approvedDone = approvedReports.reduce((sum, row) => sum + Number(row.approvedCompleted || 0), 0);
    recalcTaskProgress(taskDoc);
    if (taskDoc.status === "START" && taskDoc.submittedDone > 0) taskDoc.status = "WORKING";
    if (activityAction) pushActivity(taskDoc, actorId, activityAction, activityNote);
    await taskDoc.save();
    return taskDoc;
};

const assertOwnEditableReport = (report, user) => {
    if (!report) deny("Report not found", 404);
    if (String(report.employee) !== String(user._id) && !managesProjects(user)) {
        deny("You can only change your own reports", 403);
    }
    if (report.status === "APPROVED") {
        fail("Approved reports cannot be edited or deleted");
    }
    if (!["SUBMITTED", "REJECTED"].includes(report.status) && !managesProjects(user)) {
        fail("Only submitted or rejected reports can be changed before approval");
    }
};

const submitDailyReport = async (req, res, next) => {
    try {
        const task = await loadTaskOrFail(req.params.taskId);
        const project = await loadProjectOrFail(task.project);
        if (!(await canSubmitReport(task, project, req.user))) deny("You can only report on your assigned tasks");

        const workDate = readDay(req.body.workDate || new Date().toISOString().slice(0, 10), "Work date");
        const completedToday = Math.max(0, Number(req.body.completedToday) || 0);
        if (completedToday <= 0 && !String(req.body.workDescription || "").trim()) {
            fail("Enter work completed today or a work description");
        }

        const existing = await ProjectDailyReport.findOne({
            task: task._id,
            employee: req.user._id,
            workDate,
        });
        if (existing && existing.status === "APPROVED") {
            fail("An approved report already exists for this task and date");
        }

        const payload = {
            project: task.project,
            projectService: task.projectService,
            task: task._id,
            client: task.client,
            service: task.service,
            employee: req.user._id,
            workDate,
            completedToday,
            workDescription: readText(req.body.workDescription, 4000, "Work description"),
            remainingWork: readText(req.body.remainingWork, 2000, "Remaining work"),
            blocker: readText(req.body.blocker, 1000, "Blocker"),
            status: "SUBMITTED",
            submittedCompleted: completedToday,
            approvedCompleted: 0,
            submittedAt: new Date(),
            reviewRemark: "",
            reviewedBy: null,
            reviewedAt: null,
        };

        let report;
        if (existing) {
            Object.assign(existing, payload);
            report = await existing.save();
        } else {
            report = await ProjectDailyReport.create(payload);
        }

        const taskDoc = await refreshTaskTotalsFromReports(task._id, req.user._id, "REPORT_SUBMITTED", `+${completedToday}`);
        if (taskDoc && taskDoc.status === "START") {
            taskDoc.status = "WORKING";
            await taskDoc.save();
        }
        await recalcServiceAndProject(project._id, req.user._id);

        await notify({
            type: "PROJECT_PENDING",
            title: `Daily report submitted: ${task.title}`,
            body: `${req.user.name || "Employee"} submitted work for ${workDate.toISOString().slice(0, 10)}`,
            href: `/dashboard/projects/${project._id}?tab=reports`,
            actorId: req.user._id,
            extraUserIds: [project.reportingManager].filter(Boolean),
        });

        res.status(201).json({ success: true, message: "Report submitted for approval", data: report });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ success: false, message: "A report already exists for this task and date" });
        }
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const updateOwnDailyReport = async (req, res, next) => {
    try {
        const report = await ProjectDailyReport.findById(req.params.reportId);
        assertOwnEditableReport(report, req.user);

        const completedToday = Math.max(0, Number(req.body.completedToday ?? report.completedToday) || 0);
        const workDescription = Object.prototype.hasOwnProperty.call(req.body || {}, "workDescription")
            ? readText(req.body.workDescription, 4000, "Work description")
            : report.workDescription;
        if (completedToday <= 0 && !String(workDescription || "").trim()) {
            fail("Enter work completed today or a work description");
        }

        report.completedToday = completedToday;
        report.submittedCompleted = completedToday;
        report.workDescription = workDescription;
        if (Object.prototype.hasOwnProperty.call(req.body || {}, "remainingWork")) {
            report.remainingWork = readText(req.body.remainingWork, 2000, "Remaining work");
        }
        if (Object.prototype.hasOwnProperty.call(req.body || {}, "blocker")) {
            report.blocker = readText(req.body.blocker, 1000, "Blocker");
        }
        report.status = "SUBMITTED";
        report.approvedCompleted = 0;
        report.reviewRemark = "";
        report.reviewedBy = null;
        report.reviewedAt = null;
        report.submittedAt = new Date();
        await report.save();

        const project = await loadProjectOrFail(report.project);
        await refreshTaskTotalsFromReports(report.task, req.user._id, "REPORT_UPDATED", `=${completedToday}`);
        await recalcServiceAndProject(project._id, req.user._id);

        await notify({
            type: "PROJECT_PENDING",
            title: "Daily report updated",
            body: `${req.user.name || "Employee"} updated a pending report`,
            href: `/dashboard/projects/${project._id}?tab=reports`,
            actorId: req.user._id,
            extraUserIds: [project.reportingManager].filter(Boolean),
        });

        res.status(200).json({ success: true, message: "Report updated", data: report });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const deleteOwnDailyReport = async (req, res, next) => {
    try {
        const report = await ProjectDailyReport.findById(req.params.reportId);
        assertOwnEditableReport(report, req.user);

        const projectId = report.project;
        const taskId = report.task;
        await report.deleteOne();

        const project = await loadProjectOrFail(projectId);
        await refreshTaskTotalsFromReports(taskId, req.user._id, "REPORT_DELETED", "removed before approval");
        await recalcServiceAndProject(project._id, req.user._id);

        await notify({
            type: "PROJECT_PENDING",
            title: "Daily report deleted",
            body: `${req.user.name || "Employee"} deleted a pending report`,
            href: `/dashboard/projects/${project._id}?tab=reports`,
            actorId: req.user._id,
            extraUserIds: [project.reportingManager].filter(Boolean),
        });

        res.status(200).json({ success: true, message: "Report deleted" });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const listReports = async (req, res, next) => {
    try {
        const { pageNum, limitNum, skip } = parsePagination(req.query.page, req.query.limit);
        const filter = {};
        if (req.query.project && mongoose.Types.ObjectId.isValid(req.query.project)) filter.project = req.query.project;
        if (req.query.status) filter.status = String(req.query.status).toUpperCase();
        if (req.query.employee && mongoose.Types.ObjectId.isValid(req.query.employee)) filter.employee = req.query.employee;
        if (req.query.task && mongoose.Types.ObjectId.isValid(req.query.task)) filter.task = req.query.task;
        if (req.query.workDate) filter.workDate = readDay(req.query.workDate);

        if (!managesProjects(req.user)) {
            const downline = await loadDownlineSet(req.user);
            const projects = await Project.find({
                $or: [
                    { reportingManager: req.user._id },
                    { workingEmployees: req.user._id },
                    { "serviceAssignments.employee": req.user._id },
                    ...(downline ? [{ reportingManager: { $in: [...downline] } }, { workingEmployees: { $in: [...downline] } }] : []),
                ],
            }).select("_id reportingManager").lean();

            const allowedProjectIds = [];
            for (const project of projects) {
                if (await canSeeProject(project, req.user, downline)) allowedProjectIds.push(project._id);
            }
            filter.project = filter.project
                ? (allowedProjectIds.some((id) => String(id) === String(filter.project)) ? filter.project : { $in: [] })
                : { $in: allowedProjectIds };

            // Assignees only see own reports unless they can approve on that project
            const leadIds = projects.filter((p) => isProjectLead(p, req.user)).map((p) => String(p._id));
            if (!leadIds.length && !managesProjects(req.user)) {
                filter.employee = req.user._id;
            }
        }

        const [total, rows] = await Promise.all([
            ProjectDailyReport.countDocuments(filter),
            ProjectDailyReport.find(filter)
                .populate("employee", "name")
                .populate("task", "title workType target")
                .populate("project", "name")
                .populate("client", "name clientId")
                .sort({ workDate: -1, createdAt: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean(),
        ]);

        res.status(200).json({
            success: true,
            data: rows,
            pagination: { total, page: pageNum, pages: Math.ceil(total / limitNum) || 1, limit: limitNum },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const reviewReport = async (req, res, next) => {
    try {
        const report = await ProjectDailyReport.findById(req.params.reportId);
        if (!report) return res.status(404).json({ success: false, message: "Report not found" });
        const project = await loadProjectOrFail(report.project);
        if (!(await canApproveReports(project, req.user))) deny("Only Admin, RM, or manager can approve/reject reports");

        const decision = String(req.body.decision || req.body.status || "").toUpperCase();
        if (!["APPROVED", "REJECTED"].includes(decision)) fail("decision must be APPROVED or REJECTED");
        if (report.status === decision) {
            return res.status(200).json({ success: true, message: `Already ${decision.toLowerCase()}`, data: report });
        }
        // Admin/RM may reverse an approval (APPROVED → REJECTED) or re-approve a rejection.

        report.status = decision;
        report.reviewRemark = readText(req.body.remark || req.body.reviewRemark, 1000, "Remark");
        report.reviewedBy = req.user._id;
        report.reviewedAt = new Date();

        if (decision === "APPROVED") {
            const amount = req.body.approvedCompleted !== undefined
                ? Math.max(0, Number(req.body.approvedCompleted) || 0)
                : Number(report.submittedCompleted || report.completedToday || 0);
            report.approvedCompleted = amount;
            report.completedToday = amount;
        } else {
            report.approvedCompleted = 0;
        }
        await report.save();

        await refreshTaskTotalsFromReports(
            report.task,
            req.user._id,
            decision === "APPROVED" ? "REPORT_APPROVED" : "REPORT_REJECTED",
            report.reviewRemark
        );
        await recalcServiceAndProject(project._id, req.user._id);

        await notify({
            type: "PROJECT_PENDING",
            title: `Daily report ${decision.toLowerCase()}`,
            body: report.reviewRemark || `Your report was ${decision.toLowerCase()}`,
            href: `/dashboard/my-work`,
            actorId: req.user._id,
            extraUserIds: [report.employee].filter(Boolean),
        });

        res.status(200).json({ success: true, message: `Report ${decision.toLowerCase()}`, data: report });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const bootstrapDeliveryFromLegacy = async (userId) => {
    const legacyProjects = await Project.find({
        $or: [
            { workingEmployees: userId },
            { "serviceAssignments.employee": userId },
            { reportingManager: userId },
        ],
    }).lean();

    for (const project of legacyProjects) {
        const existing = await ProjectService.countDocuments({ project: project._id });
        if (existing > 0) continue;
        const rows = (project.serviceAssignments || [])
            .filter((row) => row.service && row.employee)
            .map((row) => ({
                service: row.service,
                employee: row.employee,
                work: row.work || "",
                eod: row.eod || project.eod,
                deadline: row.eod || project.eod,
                workType: "QUANTITY",
                target: 0,
                tasks: [{
                    title: row.work || "Assigned work",
                    assignee: row.employee,
                    workType: "QUANTITY",
                    target: 0,
                    deadline: row.eod || project.eod,
                }],
            }));
        if (rows.length) {
            try {
                await upsertDeliveryServices(project, rows, userId);
            } catch (error) {
                console.error("bootstrapDeliveryFromLegacy:", project._id, error.message);
            }
        }
    }
};

const getMyWork = async (req, res, next) => {
    try {
        const uid = req.user._id;
        // Ensure legacy assigned projects appear in delivery collections.
        await bootstrapDeliveryFromLegacy(uid);

        const services = await ProjectService.find({ employee: uid })
            .populate("service", "name")
            .populate("project", "name status eod deadline approvedProgress client reportingManager")
            .populate({ path: "project", populate: { path: "client", select: "name clientId" } })
            .lean();
        const tasks = await ProjectTask.find({ assignee: uid })
            .populate("service", "name")
            .populate("project", "name status")
            .sort({ deadline: 1 })
            .lean();
        const reports = await ProjectDailyReport.find({ employee: uid })
            .sort({ workDate: -1 })
            .limit(30)
            .populate("task", "title")
            .lean();

        const projectIds = [...new Set([
            ...services.map((s) => idOf(s.project)),
            ...tasks.map((t) => idOf(t.project)),
            ...(await Project.find({
                $or: [
                    { workingEmployees: uid },
                    { "serviceAssignments.employee": uid },
                    { reportingManager: uid },
                ],
            }).select("_id").lean()).map((p) => String(p._id)),
        ].filter(Boolean))];

        const projects = await Project.find({ _id: { $in: projectIds } })
            .populate("client", "name clientId")
            .select("name status eod deadline approvedProgress submittedProgress client reportingManager")
            .lean();

        res.status(200).json({
            success: true,
            data: {
                projects: projects.map((p) => redactNestedClient(p, req.user)),
                services,
                tasks,
                reports,
            },
        });
    } catch (error) {
        next(error);
    }
};

const getProjectActivity = async (req, res, next) => {
    try {
        const project = await loadProjectOrFail(req.params.id);
        if (!(await canSeeProject(project, req.user))) deny("Project not found", 404);
        const [services, tasks, reports] = await Promise.all([
            ProjectService.find({ project: project._id }).select("activity service employee").populate("service", "name").lean(),
            ProjectTask.find({ project: project._id }).select("activity title assignee").populate("assignee", "name").lean(),
            ProjectDailyReport.find({ project: project._id }).sort({ updatedAt: -1 }).limit(50)
                .populate("employee", "name")
                .populate("task", "title")
                .lean(),
        ]);

        const timeline = [];
        for (const svc of services) {
            for (const row of svc.activity || []) {
                timeline.push({
                    at: row.at,
                    action: row.action,
                    note: row.note,
                    scope: "service",
                    label: svc.service?.name || "Service",
                    by: row.by,
                });
            }
        }
        for (const task of tasks) {
            if (!(await canSeeTask(task, project, req.user))) continue;
            for (const row of task.activity || []) {
                timeline.push({
                    at: row.at,
                    action: row.action,
                    note: row.note,
                    scope: "task",
                    label: task.title,
                    by: row.by,
                });
            }
        }
        for (const report of reports) {
            if (!managesProjects(req.user) && !isProjectLead(project, req.user) && idOf(report.employee) !== String(req.user._id)) continue;
            timeline.push({
                at: report.reviewedAt || report.submittedAt || report.createdAt,
                action: `REPORT_${report.status}`,
                note: report.workDescription?.slice(0, 120) || "",
                scope: "report",
                label: report.task?.title || "Report",
                by: report.employee?._id || report.employee,
            });
        }
        timeline.sort((a, b) => new Date(b.at) - new Date(a.at));
        res.status(200).json({ success: true, data: timeline.slice(0, 100) });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const monthlyDeliveryReport = async (req, res, next) => {
    try {
        if (!managesProjects(req.user) && !canEditProjects(req.user) && !permissionViewReports(req.user)) {
            // allow RM of scoped projects
        }
        const month = String(req.query.month || "").trim(); // YYYY-MM
        let periodStart;
        let periodEnd;
        let periodKey;
        if (month && /^\d{4}-\d{2}$/.test(month)) {
            periodStart = new Date(`${month}-01T00:00:00`);
            periodEnd = new Date(periodStart);
            periodEnd.setMonth(periodEnd.getMonth() + 1);
            periodKey = month;
        } else {
            periodStart = readDay(req.query.from || new Date().toISOString().slice(0, 8) + "01", "From");
            periodEnd = readDay(req.query.to || new Date().toISOString().slice(0, 10), "To");
            periodEnd = new Date(periodEnd);
            periodEnd.setDate(periodEnd.getDate() + 1);
            periodKey = `${periodStart.toISOString().slice(0, 10)}_${periodEnd.toISOString().slice(0, 10)}`;
        }

        const filter = {};
        if (req.query.project && mongoose.Types.ObjectId.isValid(req.query.project)) filter._id = req.query.project;
        if (req.query.client && mongoose.Types.ObjectId.isValid(req.query.client)) filter.client = req.query.client;

        if (!managesProjects(req.user)) {
            const downline = await loadDownlineSet(req.user);
            const scope = {
                $or: [
                    { reportingManager: req.user._id },
                    { workingEmployees: req.user._id },
                    ...(downline ? [{ reportingManager: { $in: [...downline] } }, { workingEmployees: { $in: [...downline] } }] : []),
                ],
            };
            filter.$and = filter.$and || [];
            filter.$and.push(scope);
        }

        const projects = await Project.find(filter).populate("client", "name clientId").lean();
        const results = [];

        for (const project of projects) {
            if (!(await canSeeProject(project, req.user))) continue;

            const existing = await ProjectProgressSnapshot.findOne({ project: project._id, periodKey }).lean();
            if (existing && req.query.live !== "1") {
                results.push(existing);
                continue;
            }

            const services = await ProjectService.find({ project: project._id })
                .populate("service", "name")
                .populate("employee", "name")
                .lean();
            const tasks = await ProjectTask.find({ project: project._id }).lean();
            const reports = await ProjectDailyReport.find({
                project: project._id,
                workDate: { $gte: periodStart, $lt: periodEnd },
            }).lean();

            if (req.query.service && mongoose.Types.ObjectId.isValid(req.query.service)) {
                // filter later per service
            }
            if (req.query.employee && mongoose.Types.ObjectId.isValid(req.query.employee)) {
                // filter services/tasks by employee
            }

            const serviceRows = services
                .filter((svc) => !req.query.service || String(svc.service?._id || svc.service) === String(req.query.service))
                .filter((svc) => !req.query.employee || String(svc.employee?._id || svc.employee) === String(req.query.employee))
                .map((svc) => {
                    const svcTasks = tasks.filter((t) => String(t.projectService) === String(svc._id));
                    const now = new Date();
                    return {
                        projectService: svc._id,
                        service: svc.service?._id || svc.service,
                        serviceName: svc.service?.name || "",
                        employee: svc.employee?._id || svc.employee,
                        employeeName: svc.employee?.name || "",
                        approvedProgress: svc.approvedProgress || 0,
                        taskCount: svcTasks.length,
                        completedTasks: svcTasks.filter((t) => t.status === "COMPLETED").length,
                        workingTasks: svcTasks.filter((t) => t.status === "WORKING").length,
                        pendingTasks: svcTasks.filter((t) => ["START", "PENDING"].includes(t.status)).length,
                        approvedQuantity: svcTasks.reduce((sum, t) => sum + Number(t.approvedDone || 0), 0),
                        overdueTasks: svcTasks.filter((t) => t.deadline && t.deadline < now && t.status !== "COMPLETED").length,
                    };
                });

            const totals = serviceRows.reduce((acc, row) => {
                acc.tasks += row.taskCount;
                acc.completedTasks += row.completedTasks;
                acc.workingTasks += row.workingTasks;
                acc.pendingTasks += row.pendingTasks;
                acc.approvedQuantity += row.approvedQuantity;
                acc.overdueTasks += row.overdueTasks;
                return acc;
            }, { tasks: 0, completedTasks: 0, workingTasks: 0, pendingTasks: 0, approvedQuantity: 0, overdueTasks: 0, rejectedReports: 0 });
            totals.rejectedReports = reports.filter((r) => r.status === "REJECTED").length;

            const snapshot = {
                project: project._id,
                client: project.client?._id || project.client,
                periodKey,
                periodStart,
                periodEnd,
                projectApprovedProgress: project.approvedProgress || 0,
                services: serviceRows,
                totals,
                frozenAt: new Date(),
                frozenBy: req.user._id,
                projectName: project.name,
                clientName: project.client?.name || "",
                dailyHistory: reports
                    .filter((r) => !req.query.employee || String(r.employee) === String(req.query.employee))
                    .map((r) => ({
                        workDate: r.workDate,
                        status: r.status,
                        completedToday: r.status === "APPROVED" ? r.approvedCompleted : r.submittedCompleted,
                        employee: r.employee,
                        task: r.task,
                        workDescription: r.workDescription,
                    })),
            };

            if (req.query.freeze === "1") {
                await ProjectProgressSnapshot.findOneAndUpdate(
                    { project: project._id, periodKey },
                    { $set: snapshot },
                    { upsert: true }
                );
            }
            results.push(snapshot);
        }

        res.status(200).json({ success: true, data: results, periodKey, periodStart, periodEnd });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const permissionViewReports = () => false;

const eveningCombinedFromDelivery = async (req, res, next) => {
    try {
        const workDate = readDay(req.query.date || new Date().toISOString().slice(0, 10));
        const dayEnd = new Date(workDate);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const filter = {
            workDate: { $gte: workDate, $lt: dayEnd },
            status: req.query.includePending === "1" ? { $in: ["SUBMITTED", "APPROVED", "REJECTED"] } : "APPROVED",
        };
        if (req.query.client && mongoose.Types.ObjectId.isValid(req.query.client)) filter.client = req.query.client;

        if (!managesProjects(req.user)) {
            filter.$or = [
                { employee: req.user._id },
            ];
            // RM sees team via project RM
            const rmProjects = await Project.find({ reportingManager: req.user._id }).select("_id").lean();
            if (rmProjects.length) {
                filter.$or.push({ project: { $in: rmProjects.map((p) => p._id) } });
            }
        }

        const rows = await ProjectDailyReport.find(filter)
            .populate("client", "name clientId")
            .populate("project", "name")
            .populate("service", "name")
            .populate("employee", "name")
            .populate("task", "title")
            .sort({ "client.name": 1 })
            .lean();

        const downline = await loadDownlineSet(req.user);
        const projectCache = new Map();
        const canReviewCache = new Map();
        const canReviewProject = async (projectId) => {
            const key = String(projectId || "");
            if (!key) return false;
            if (canReviewCache.has(key)) return canReviewCache.get(key);
            let project = projectCache.get(key);
            if (!project) {
                project = await Project.findById(projectId).select("reportingManager workingEmployees serviceAssignments").lean();
                projectCache.set(key, project || null);
            }
            const allowed = project ? await canApproveReports(project, req.user, downline) : managesProjects(req.user);
            canReviewCache.set(key, allowed);
            return allowed;
        };

        const byClient = new Map();
        for (const row of rows) {
            const cid = idOf(row.client);
            if (!byClient.has(cid)) {
                byClient.set(cid, {
                    client: row.client,
                    date: workDate,
                    items: [],
                });
            }
            const canReview = await canReviewProject(row.project?._id || row.project);
            byClient.get(cid).items.push({
                reportId: row._id,
                project: row.project,
                service: row.service,
                employee: row.employee,
                task: row.task,
                completedToday: row.status === "APPROVED" ? row.approvedCompleted : row.submittedCompleted,
                workDescription: row.workDescription,
                remainingWork: row.remainingWork,
                blocker: row.blocker,
                approvalStatus: row.status,
                canReview,
            });
        }

        res.status(200).json({
            success: true,
            data: [...byClient.values()],
            canApproveAny: managesProjects(req.user) || [...canReviewCache.values()].some(Boolean),
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

module.exports = {
    getDeliveryProject,
    syncDeliveryFromProjectBody,
    createService,
    updateService,
    createTask,
    updateTask,
    getTask,
    addTaskComment,
    submitDailyReport,
    updateOwnDailyReport,
    deleteOwnDailyReport,
    listReports,
    reviewReport,
    getMyWork,
    getProjectActivity,
    monthlyDeliveryReport,
    eveningCombinedFromDelivery,
    upsertDeliveryServices,
};
