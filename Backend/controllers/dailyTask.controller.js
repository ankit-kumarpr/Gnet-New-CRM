const mongoose = require("mongoose");
const ExcelJS = require("exceljs");
const DailyTask = require("../models/DailyTask");
const { PRIORITIES, STATUSES } = require("../models/DailyTask");
const User = require("../models/User");
const Client = require("../models/Client");
const Project = require("../models/Project");
const SoftwareSetting = require("../models/SoftwareSetting");
const { downlineIds } = require("../utils/reporting");
const { notify } = require("../utils/notify");

const STATUS_LABELS = {
    PENDING: "Pending",
    DONE: "Done",
    PARTIAL: "Partially pending",
    HOLD: "Hold",
};

const PRIORITY_LABELS = {
    LOW: "Low",
    MEDIUM: "Medium",
    HIGH: "High",
    URGENT: "Urgent",
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parsePagination = (page, limit) => {
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);
    const skip = (pageNum - 1) * limitNum;
    return { pageNum, limitNum, skip };
};

const fail = (message, status = 400) => {
    const error = new Error(message);
    error.status = status;
    throw error;
};

const { permissionGranted } = require("../utils/permissions");
const isAdmin = (user) => user?.userType === "ADMIN";

const TASK_ACCESS = ["VIEW_DAILY_TASKS", "MANAGE_DAILY_TASKS", "CREATE_DAILY_TASKS", "EDIT_DAILY_TASKS", "DELETE_DAILY_TASKS"];

// Employees see only their own todos. Admin / MANAGE_DAILY_TASKS see everyone.
const seesEveryTask = (user) => isAdmin(user) || permissionGranted(user, ["MANAGE_DAILY_TASKS"]);

const readText = (value, max, label, { required = false } = {}) => {
    const text = String(value || "").trim();
    if (!text) {
        if (required) fail(`${label} is required`);
        return "";
    }
    if (text.length > max) fail(`${label} cannot be longer than ${max} characters`);
    return text;
};

const readDay = (value, label = "Date") => {
    const text = String(value || "").trim();
    if (!text) fail(`${label} is required`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) fail(`${label} must be a valid date`);
    const date = new Date(`${text}T00:00:00`);
    if (Number.isNaN(date.getTime())) fail(`${label} must be a valid date`);
    return date;
};

const dayRange = (value) => {
    const start = readDay(value);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { $gte: start, $lt: end };
};

const formatDay = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
    }).format(date);
};

const parseStatuses = (value) => {
    if (!value) return [];
    const statuses = [...new Set(String(value).split(",").map((item) => item.trim()).filter(Boolean))];
    if (!statuses.length || statuses.some((item) => !STATUSES.includes(item))) {
        fail("Invalid status");
    }
    return statuses;
};

const dateSpan = (from, to) => {
    if (!from && !to) return null;
    if (from && to) {
        const start = readDay(from, "From date");
        const end = readDay(to, "To date");
        if (end < start) fail("To date cannot be before from date");
        const until = new Date(end);
        until.setDate(until.getDate() + 1);
        return { $gte: start, $lt: until };
    }
    if (from) {
        const start = readDay(from, "From date");
        return { $gte: start };
    }
    const end = readDay(to, "To date");
    const until = new Date(end);
    until.setDate(until.getDate() + 1);
    return { $lt: until };
};

const buildTaskFilter = async (user, query = {}) => {
    const filter = {};
    const visible = await visiblePeople(user);
    if (visible) filter.assignee = { $in: visible };

    if (query.assignee) {
        if (!mongoose.Types.ObjectId.isValid(query.assignee)) fail("Invalid employee");
        if (visible && !visible.some((id) => String(id) === String(query.assignee))) {
            fail("You cannot view this employee", 403);
        }
        filter.assignee = query.assignee;
    }

    if (query.project) {
        if (!mongoose.Types.ObjectId.isValid(query.project)) fail("Invalid project");
        filter.project = query.project;
    }

    if (query.date) filter.date = dayRange(query.date);
    const span = dateSpan(query.from, query.to);
    if (span) filter.date = span;

    const statuses = parseStatuses(query.status);
    if (statuses.length === 1) filter.status = statuses[0];
    else if (statuses.length > 1) filter.status = { $in: statuses };

    if (query.priority) {
        if (!PRIORITIES.includes(query.priority)) fail("Invalid priority");
        filter.priority = query.priority;
    }

    if (query.search) {
        const regex = { $regex: escapeRegex(query.search), $options: "i" };
        filter.$or = [
            { title: regex },
            { work: regex },
            { workDone: regex },
            { pendingWork: regex },
            { remark: regex },
        ];
    }

    return filter;
};

const visiblePeople = async (user) => {
    if (seesEveryTask(user)) return null;
    // Employees only see themselves in todo lists — no teammate peeking.
    return [user._id];
};

/** Admin/manage, or reporting manager (incl. downline) of this assignee. */
const canManageAssigneeDay = async (user, assigneeId) => {
    if (seesEveryTask(user)) return true;
    if (!assigneeId || !mongoose.Types.ObjectId.isValid(assigneeId)) return false;
    if (String(assigneeId) === String(user._id)) return false;
    const person = await User.findById(assigneeId).select("reportingManager").lean();
    if (!person) return false;
    if (String(person.reportingManager || "") === String(user._id)) return true;
    const downline = await downlineIds(user._id);
    return (downline || []).some((id) => String(id) === String(assigneeId));
};

const canAssignTo = async (user, assigneeId) => {
    if (seesEveryTask(user)) return true;
    return String(assigneeId) === String(user._id);
};

const canSeeTask = async (task, user) => {
    if (!task) return false;
    if (seesEveryTask(user)) return true;
    const assigneeId = String(task.assignee?._id || task.assignee);
    return assigneeId === String(user._id);
};

const canEditTask = async (task, user) => {
    if (!task) return false;
    if (seesEveryTask(user)) return true;
    const assigneeId = String(task.assignee?._id || task.assignee);
    return assigneeId === String(user._id);
};

const canDeleteTask = async (task, user) => {
    if (!task) return false;
    if (seesEveryTask(user)) return true;
    const assigneeId = String(task.assignee?._id || task.assignee);
    return assigneeId === String(user._id);
};

const withPeople = (query) => query
    .populate("assignee", "name")
    .populate("createdBy", "name")
    .populate("client", "name clientId")
    .populate("project", "name")
    .populate("service", "name");

/** Projects where this user has a service assignment (for self create dropdown). */
const assignedProjectsForUser = async (user) => (
    Project.find({ "serviceAssignments.employee": user._id })
        .select("name client serviceAssignments")
        .populate("client", "name clientId")
        .populate("serviceAssignments.service", "name")
        .sort({ name: 1 })
        .limit(500)
        .lean()
);

/** Flatten to one option per (project, service) assigned to this user. */
const projectServiceOptionsForUser = async (user) => {
    const projects = await assignedProjectsForUser(user);
    const options = [];
    for (const project of projects || []) {
        const clientId = project.client?._id || project.client;
        const clientName = project.client?.name || "";
        const mine = (project.serviceAssignments || []).filter(
            (row) => String(row.employee?._id || row.employee) === String(user._id)
        );
        for (const row of mine) {
            const serviceId = row.service?._id || row.service;
            if (!serviceId) continue;
            options.push({
                _id: `${project._id}:${serviceId}`,
                projectId: project._id,
                name: project.name || "",
                client: clientId,
                clientName,
                clientId: project.client?.clientId || "",
                serviceId,
                serviceName: row.service?.name || "",
            });
        }
    }
    return options;
};

const readClientProject = async (body, user) => {
    const projectId = String(body.project || "").trim();
    const serviceId = String(body.service || "").trim();
    if (!projectId || !mongoose.Types.ObjectId.isValid(projectId)) {
        fail("Select an assigned project");
    }
    if (!serviceId || !mongoose.Types.ObjectId.isValid(serviceId)) {
        fail("Select your assigned service on this project");
    }

    const project = await Project.findById(projectId)
        .select("name client serviceAssignments")
        .populate("client", "name clientId")
        .populate("serviceAssignments.service", "name")
        .lean();
    if (!project) fail("Project not found", 404);

    const assignment = (project.serviceAssignments || []).find(
        (row) => String(row.service?._id || row.service) === serviceId
    );
    if (!assignment) fail("Service is not on this project", 403);

    if (!seesEveryTask(user)) {
        if (String(assignment.employee?._id || assignment.employee) !== String(user._id)) {
            fail("You can only add todos on your assigned service", 403);
        }
    }

    const clientId = project.client?._id || project.client;
    if (!clientId) fail("Selected project has no client");

    return {
        project: project._id,
        projectName: project.name || "",
        client: clientId,
        clientName: project.client?.name || "",
        service: assignment.service?._id || assignment.service,
        serviceName: assignment.service?.name || "",
    };
};

const presentTask = (task, flags = {}) => ({
    ...task,
    status: STATUSES.includes(task?.status) ? task.status : "PENDING",
    ...flags,
});

const readAssignee = async (value, user) => {
    const id = String(value || "").trim();
    if (!id || !mongoose.Types.ObjectId.isValid(id)) fail("Select an employee");
    if (!(await canAssignTo(user, id))) fail("You can only assign tasks to yourself or your team");
    const person = await User.findOne({
        _id: id,
        status: "ACTIVE",
        userType: { $in: ["ADMIN", "EMPLOYEE"] },
    }).select("_id");
    if (!person) fail("Select an active employee");
    return person._id;
};

const readProgress = (body, { requireProgress = false } = {}) => {
    const status = body.status || "PENDING";
    if (!STATUSES.includes(status)) fail("Select a valid status");

    const workDone = readText(body.workDone, 2000, "Work done");
    const pendingWork = readText(body.pendingWork, 2000, "Pending work");

    if (status === "DONE") {
        return { status, workDone: workDone || "", pendingWork: "" };
    }
    if (status === "PARTIAL") {
        if (requireProgress && !workDone) fail("Enter what was completed (partial)");
        if (requireProgress && !pendingWork) fail("Enter what is still pending");
        return { status, workDone, pendingWork };
    }
    if (status === "PENDING") {
        return { status, workDone: "", pendingWork: "" };
    }
    return { status, workDone, pendingWork };
};

const readFields = async (body, user) => {
    const title = readText(body.title, 200, "Title", { required: true });
    if (title.length < 2) fail("Title must be at least 2 characters");
    // Work detail optional for quick self-todos — fall back to title.
    const work = readText(body.work, 2000, "Work") || title;
    const priority = body.priority || "MEDIUM";
    if (!PRIORITIES.includes(priority)) fail("Select a valid priority");
    const progress = readProgress(body, { requireProgress: false });
    const link = await readClientProject(body, user);
    // Employees always create for themselves; admin may pick assignee.
    const assigneeRaw = seesEveryTask(user) ? (body.assignee || user._id) : user._id;
    return {
        assignee: await readAssignee(assigneeRaw, user),
        date: readDay(body.date),
        title,
        work,
        priority,
        ...progress,
        remark: readText(body.remark, 2000, "Remark"),
        ...link,
    };
};

const getDailyTaskOptions = async (req, res, next) => {
    try {
        const peopleFilter = { status: "ACTIVE", userType: { $in: ["ADMIN", "EMPLOYEE"] } };
        if (seesEveryTask(req.user)) {
            // all active staff
        } else {
            // Self + downline (for RM evening summary / reverse), not for list peeking.
            const downline = await downlineIds(req.user._id);
            peopleFilter._id = { $in: [req.user._id, ...(downline || [])] };
        }

        const [employees, projectOptions] = await Promise.all([
            User.find(peopleFilter).select("name").sort({ name: 1 }).limit(500).lean(),
            projectServiceOptionsForUser(req.user),
        ]);

        res.status(200).json({
            success: true,
            data: {
                employees,
                projects: projectOptions,
                priorities: PRIORITIES,
                statuses: STATUSES,
                canSeeAll: seesEveryTask(req.user),
            },
        });
    } catch (error) {
        next(error);
    }
};

const createDailyTask = async (req, res, next) => {
    try {
        const fields = await readFields(req.body, req.user);
        const dayEnd = new Date(fields.date);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const locked = await DailyTask.exists({
            assignee: fields.assignee,
            date: { $gte: fields.date, $lt: dayEnd },
            submitted: true,
        });
        if (locked && !seesEveryTask(req.user)) {
            fail("This day is already submitted — cannot add more todos");
        }
        const task = await DailyTask.create({ ...fields, createdBy: req.user._id });
        const data = await withPeople(DailyTask.findById(task._id)).lean();
        res.status(201).json({
            success: true,
            data: presentTask(data, {
                canEdit: true,
                canDelete: true,
            }),
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const getDailyTasks = async (req, res, next) => {
    try {
        const { search, assignee, project, date, from, to, status, priority, page = 1, limit = 10 } = req.query;
        const { pageNum, limitNum, skip } = parsePagination(page, limit);
        const filter = {};
        const clauses = [];

        const visible = await visiblePeople(req.user);
        if (visible) filter.assignee = { $in: visible };

        if (assignee) {
            if (!mongoose.Types.ObjectId.isValid(assignee)) {
                return res.status(400).json({ success: false, message: "Invalid employee" });
            }
            if (visible && !visible.some((id) => String(id) === String(assignee))) {
                return res.status(403).json({ success: false, message: "You cannot view this employee" });
            }
            filter.assignee = assignee;
        }
        if (project) {
            if (!mongoose.Types.ObjectId.isValid(project)) {
                return res.status(400).json({ success: false, message: "Invalid project" });
            }
            filter.project = project;
        }
        if (from || to) {
            try {
                const span = dateSpan(from, to);
                if (span) filter.date = span;
            } catch (error) {
                if (error.status) {
                    return res.status(error.status).json({ success: false, message: error.message });
                }
                throw error;
            }
        } else if (date) {
            filter.date = dayRange(date);
        }
        if (status) {
            const statuses = [...new Set(String(status).split(",").map((item) => item.trim()).filter(Boolean))];
            if (!statuses.length || statuses.some((item) => !STATUSES.includes(item))) {
                return res.status(400).json({ success: false, message: "Invalid status" });
            }
            filter.status = statuses.length === 1 ? statuses[0] : { $in: statuses };
        }
        if (priority) {
            if (!PRIORITIES.includes(priority)) return res.status(400).json({ success: false, message: "Invalid priority" });
            filter.priority = priority;
        }
        if (search) {
            const regex = { $regex: escapeRegex(search), $options: "i" };
            clauses.push({
                $or: [
                    { title: regex },
                    { work: regex },
                    { workDone: regex },
                    { pendingWork: regex },
                    { remark: regex },
                ],
            });
        }
        if (clauses.length) filter.$and = clauses;

        const countFilter = { isDeleted: { $ne: true }, ...filter };
        delete countFilter.status;
        if (typeof countFilter.assignee === "string" && mongoose.Types.ObjectId.isValid(countFilter.assignee)) {
            countFilter.assignee = new mongoose.Types.ObjectId(countFilter.assignee);
        } else if (countFilter.assignee?.$in) {
            countFilter.assignee = {
                $in: countFilter.assignee.$in.map((id) => (
                    id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(id)
                )),
            };
        }

        const [total, rows, statusCounts] = await Promise.all([
            DailyTask.countDocuments(filter),
            withPeople(DailyTask.find(filter)).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limitNum).lean(),
            DailyTask.aggregate([
                { $match: countFilter },
                { $group: { _id: "$status", count: { $sum: 1 } } },
            ]),
        ]);

        const counts = Object.fromEntries(STATUSES.map((item) => [item, 0]));
        statusCounts.forEach((row) => {
            if (row._id && counts[row._id] != null) counts[row._id] = row.count;
        });
        counts.OPEN = (counts.PENDING || 0) + (counts.PARTIAL || 0);
        counts.ALL = STATUSES.reduce((sum, item) => sum + (counts[item] || 0), 0);

        const data = rows.map((row) => {
            const own = String(row.assignee?._id || row.assignee) === String(req.user._id);
            const all = seesEveryTask(req.user);
            return presentTask(row, {
                canEdit: all || own,
                canDelete: all || own,
            });
        });

        res.status(200).json({
            success: true,
            data,
            counts,
            pagination: { total, page: pageNum, pages: Math.ceil(total / limitNum) || 1, limit: limitNum },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const getDailyTaskById = async (req, res, next) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid task ID format" });
        }
        const task = await withPeople(DailyTask.findById(req.params.id)).lean();
        if (!(await canSeeTask(task, req.user))) {
            return res.status(404).json({ success: false, message: "Task not found" });
        }
        res.status(200).json({
            success: true,
            data: presentTask(task, {
                canEdit: await canEditTask(task, req.user),
                canDelete: await canDeleteTask(task, req.user),
            }),
        });
    } catch (error) {
        next(error);
    }
};

const updateDailyTask = async (req, res, next) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid task ID format" });
        }
        const task = await DailyTask.findById(req.params.id);
        if (!(await canEditTask(task, req.user))) {
            return res.status(404).json({ success: false, message: "Task not found" });
        }

        const fields = await readFields(req.body, req.user);
        Object.assign(task, fields);
        await task.save();

        const data = await withPeople(DailyTask.findById(task._id)).lean();
        res.status(200).json({
            success: true,
            data: presentTask(data, {
                canEdit: true,
                canDelete: await canDeleteTask(data, req.user),
            }),
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const updateDailyTaskStatus = async (req, res, next) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid task ID format" });
        }

        const task = await DailyTask.findById(req.params.id);
        if (!(await canEditTask(task, req.user))) {
            return res.status(404).json({ success: false, message: "Task not found" });
        }
        if (task.submitted && !seesEveryTask(req.user)) {
            return res.status(400).json({ success: false, message: "Day already submitted — cannot change todos" });
        }

        const status = String(req.body.status || "").toUpperCase();
        const progress = readProgress(req.body, {
            requireProgress: status === "PARTIAL" || status === "DONE",
        });
        // DONE note is optional — don't force workDone text.
        if (status === "DONE") {
            progress.workDone = readText(req.body.workDone, 2000, "Work done") || task.workDone || task.work || task.title || "";
            progress.pendingWork = "";
        }
        Object.assign(task, progress);
        await task.save();
        const data = await withPeople(DailyTask.findById(task._id)).lean();

        res.status(200).json({
            success: true,
            data: presentTask(data, {
                canEdit: !data.submitted || seesEveryTask(req.user),
                canDelete: (!data.submitted || seesEveryTask(req.user)) && await canDeleteTask(data, req.user),
            }),
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

/** Employee final submit for a date — locks the day's todos and notifies admin. */
const submitDailyTasksDay = async (req, res, next) => {
    try {
        const day = readDay(req.body.date || new Date().toISOString().slice(0, 10));
        const dayEnd = new Date(day);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const assigneeId = seesEveryTask(req.user) && req.body.assignee
            ? await readAssignee(req.body.assignee, req.user)
            : req.user._id;

        const filter = {
            assignee: assigneeId,
            date: { $gte: day, $lt: dayEnd },
        };
        const tasks = await DailyTask.find(filter);
        if (!tasks.length) fail("No todos for this date. Add todos first.");

        const already = tasks.every((row) => row.submitted);
        if (already) fail("This day's todos are already submitted");

        const now = new Date();
        for (const task of tasks) {
            task.submitted = true;
            task.submittedAt = now;
            await task.save();
        }

        const summary = {
            total: tasks.length,
            done: tasks.filter((row) => row.status === "DONE").length,
            partial: tasks.filter((row) => row.status === "PARTIAL").length,
            pending: tasks.filter((row) => row.status === "PENDING" || row.status === "HOLD").length,
        };

        const who = req.user.name || "Employee";
        await notify({
            type: "DAILY_TASK_SUBMIT",
            title: `${who} submitted daily todos`,
            body: `${summary.done} done · ${summary.partial} partial · ${summary.pending} pending`,
            href: `/dashboard/todo-evening-summary?date=${String(req.body.date || "").slice(0, 10)}&assignee=${assigneeId}`,
            actorId: req.user._id,
            extraUserIds: [],
        });

        res.status(200).json({
            success: true,
            message: "Day submitted",
            data: { date: day, submittedAt: now, summary },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

/** Admin / reporting manager: unlock a submitted day so employee can fix and re-submit (incl. past dates). */
const unsubmitDailyTasksDay = async (req, res, next) => {
    try {
        const day = readDay(req.body.date || new Date().toISOString().slice(0, 10));
        const dayEnd = new Date(day);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const assigneeRaw = String(req.body.assignee || "").trim();
        if (!assigneeRaw || !mongoose.Types.ObjectId.isValid(assigneeRaw)) {
            fail("Select an employee");
        }
        if (!(await canManageAssigneeDay(req.user, assigneeRaw)) && !seesEveryTask(req.user)) {
            fail("Only admin or reporting manager can reverse submit", 403);
        }

        const filter = {
            assignee: assigneeRaw,
            date: { $gte: day, $lt: dayEnd },
        };
        const tasks = await DailyTask.find(filter);
        if (!tasks.length) fail("No todos found for this employee on this date");
        if (!tasks.some((row) => row.submitted)) fail("This day is not submitted");

        for (const task of tasks) {
            task.submitted = false;
            task.submittedAt = null;
            await task.save();
        }

        const who = req.user.name || "Manager";
        await notify({
            type: "DAILY_TASK_UNSUBMIT",
            title: "Daily todos sent back",
            body: `${who} reversed your submit for ${String(req.body.date || "").slice(0, 10)} — update and submit again`,
            href: "/dashboard/daily-tasks",
            actorId: req.user._id,
            extraUserIds: [assigneeRaw],
        });

        res.status(200).json({
            success: true,
            message: "Submit reversed — employee can update and submit again",
            data: {
                date: day,
                assignee: assigneeRaw,
                unlocked: tasks.length,
            },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

/** Admin / RM: one employee + one date evening-style summary (optional project filter). */
const getDailyTaskDaySummary = async (req, res, next) => {
    try {
        const dateRaw = String(req.query.date || "").trim();
        const assignee = String(req.query.assignee || "").trim();
        const project = String(req.query.project || "").trim();
        if (!dateRaw) return res.status(400).json({ success: false, message: "Select a date" });
        if (!assignee || !mongoose.Types.ObjectId.isValid(assignee)) {
            return res.status(400).json({ success: false, message: "Select an employee" });
        }
        const allowedSummary = seesEveryTask(req.user)
            || String(assignee) === String(req.user._id)
            || await canManageAssigneeDay(req.user, assignee);
        if (!allowedSummary) {
            return res.status(403).json({ success: false, message: "You can only view your team's evening summary" });
        }

        const day = readDay(dateRaw);
        const dayEnd = new Date(day);
        dayEnd.setDate(dayEnd.getDate() + 1);
        const filter = {
            assignee,
            date: { $gte: day, $lt: dayEnd },
        };
        if (project) {
            if (!mongoose.Types.ObjectId.isValid(project)) {
                return res.status(400).json({ success: false, message: "Invalid project" });
            }
            filter.project = project;
        }

        const [person, tasks] = await Promise.all([
            User.findById(assignee).select("name department").populate("department", "name").lean(),
            withPeople(DailyTask.find(filter)).sort({ projectName: 1, createdAt: 1 }).lean(),
        ]);

        const byProject = new Map();
        for (const task of tasks) {
            const pid = String(task.project?._id || task.project || "none");
            if (!byProject.has(pid)) {
                byProject.set(pid, {
                    projectId: pid === "none" ? null : pid,
                    projectName: task.project?.name || task.projectName || "No project",
                    clientName: task.client?.name || task.clientName || "",
                    done: [],
                    partial: [],
                    pending: [],
                });
            }
            const bucket = byProject.get(pid);
            const row = {
                _id: task._id,
                title: task.title,
                work: task.work,
                serviceName: task.serviceName || task.service?.name || "",
                status: task.status,
                workDone: task.workDone || "",
                pendingWork: task.pendingWork || "",
                submitted: Boolean(task.submitted),
            };
            if (task.status === "DONE") bucket.done.push(row);
            else if (task.status === "PARTIAL") bucket.partial.push(row);
            else bucket.pending.push(row);
        }

        const projects = [...byProject.values()];
        const flat = tasks;
        const summary = {
            total: flat.length,
            done: flat.filter((row) => row.status === "DONE").length,
            partial: flat.filter((row) => row.status === "PARTIAL").length,
            pending: flat.filter((row) => row.status !== "DONE" && row.status !== "PARTIAL").length,
            submitted: flat.length > 0 && flat.every((row) => row.submitted),
            submittedAt: flat.find((row) => row.submittedAt)?.submittedAt || null,
        };

        res.status(200).json({
            success: true,
            data: {
                date: day,
                employee: person ? { _id: person._id, name: person.name, department: person.department?.name || "" } : null,
                summary,
                projects,
            },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const getDailyTaskAlerts = async (req, res, next) => {
    try {
        const filter = {
            status: { $in: ["PENDING", "PARTIAL"] },
        };
        const visible = await visiblePeople(req.user);
        if (visible) filter.assignee = { $in: visible };

        const [rows, pending, partial] = await Promise.all([
            withPeople(DailyTask.find(filter))
                .sort({ date: 1, priority: -1, createdAt: 1 })
                .limit(20)
                .lean(),
            DailyTask.countDocuments({ ...filter, status: "PENDING" }),
            DailyTask.countDocuments({ ...filter, status: "PARTIAL" }),
        ]);

        res.status(200).json({
            success: true,
            data: {
                openCount: pending + partial,
                pending,
                partial,
                tasks: rows.map((row) => ({
                    _id: row._id,
                    title: row.title,
                    work: row.work,
                    status: row.status,
                    priority: row.priority,
                    date: row.date,
                    pendingWork: row.pendingWork || "",
                    assignee: row.assignee ? { _id: row.assignee._id, name: row.assignee.name } : null,
                })),
            },
        });
    } catch (error) {
        next(error);
    }
};

const exportDailyTasks = async (req, res, next) => {
    try {
        if (!req.query.from || !req.query.to) {
            return res.status(400).json({ success: false, message: "Select from and to date for the report" });
        }

        const filter = await buildTaskFilter(req.user, req.query);
        const [rows, brand, assignee] = await Promise.all([
            withPeople(DailyTask.find(filter)).sort({ date: 1, status: 1, createdAt: 1 }).limit(10000).lean(),
            SoftwareSetting.findOne({ key: "software" }).select("companyName").lean(),
            req.query.assignee && mongoose.Types.ObjectId.isValid(req.query.assignee)
                ? User.findById(req.query.assignee).select("name").lean()
                : Promise.resolve(null),
        ]);

        const summary = Object.fromEntries(STATUSES.map((item) => [item, 0]));
        rows.forEach((row) => {
            if (summary[row.status] != null) summary[row.status] += 1;
        });

        const workbook = new ExcelJS.Workbook();
        workbook.creator = brand?.companyName || "CRM";
        workbook.created = new Date();

        const sheet = workbook.addWorksheet("Daily Task Report", {
            views: [{ state: "frozen", ySplit: 10 }],
            pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1 },
        });

        const company = brand?.companyName?.trim() || "Company";
        const statusText = req.query.status
            ? parseStatuses(req.query.status).map((item) => STATUS_LABELS[item] || item).join(", ")
            : "All statuses";
        const generatedAt = new Intl.DateTimeFormat("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        }).format(new Date());

        sheet.mergeCells("A1:J1");
        sheet.getCell("A1").value = company;
        sheet.getCell("A1").font = { bold: true, size: 18, color: { argb: "FF064E3B" } };
        sheet.getCell("A1").alignment = { vertical: "middle" };

        sheet.mergeCells("A2:J2");
        sheet.getCell("A2").value = "Daily Task Report";
        sheet.getCell("A2").font = { bold: true, size: 14, color: { argb: "FF0F766E" } };

        sheet.mergeCells("A3:J3");
        sheet.getCell("A3").value = `Period: ${formatDay(req.query.from)} to ${formatDay(req.query.to)}`;
        sheet.getCell("A3").font = { size: 11, color: { argb: "FF334155" } };

        sheet.mergeCells("A4:J4");
        sheet.getCell("A4").value = [
            `Status: ${statusText}`,
            `Employee: ${assignee?.name || "All visible employees"}`,
            `Generated by: ${req.user.name || "User"}`,
            `Generated at: ${generatedAt}`,
        ].join("  |  ");
        sheet.getCell("A4").font = { size: 10, color: { argb: "FF64748B" } };

        sheet.addRow([]);
        const summaryRow = sheet.addRow([
            "Summary",
            `Pending: ${summary.PENDING}`,
            `Partially pending: ${summary.PARTIAL}`,
            `Hold: ${summary.HOLD}`,
            `Done: ${summary.DONE}`,
            `Total: ${rows.length}`,
        ]);
        summaryRow.font = { bold: true, color: { argb: "FF065F46" } };
        summaryRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECFDF5" } };

        sheet.addRow([]);
        sheet.addRow([]);

        const headers = [
            "Date",
            "Employee",
            "Title",
            "Assigned work",
            "Priority",
            "Status",
            "Work done",
            "Pending / Hold note",
            "Remark",
            "Assigned by",
        ];
        const headerRow = sheet.addRow(headers);
        headerRow.height = 24;
        headerRow.eachCell((cell) => {
            cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF065F46" } };
            cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
            cell.border = {
                top: { style: "thin", color: { argb: "FF047857" } },
                bottom: { style: "thin", color: { argb: "FF047857" } },
                left: { style: "thin", color: { argb: "FF047857" } },
                right: { style: "thin", color: { argb: "FF047857" } },
            };
        });

        const statusFill = {
            PENDING: "FFFEF3C7",
            PARTIAL: "FFFFEDD5",
            HOLD: "FFF1F5F9",
            DONE: "FFD1FAE5",
        };

        rows.forEach((row) => {
            const dataRow = sheet.addRow([
                formatDay(row.date),
                row.assignee?.name || "",
                row.title || "",
                row.work || "",
                PRIORITY_LABELS[row.priority] || row.priority || "",
                STATUS_LABELS[row.status] || row.status || "",
                row.workDone || "",
                row.pendingWork || "",
                row.remark || "",
                row.createdBy?.name || "",
            ]);
            dataRow.eachCell((cell) => {
                cell.alignment = { vertical: "top", wrapText: true };
                cell.border = {
                    top: { style: "thin", color: { argb: "FFE2E8F0" } },
                    bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
                    left: { style: "thin", color: { argb: "FFE2E8F0" } },
                    right: { style: "thin", color: { argb: "FFE2E8F0" } },
                };
            });
            const fill = statusFill[row.status];
            if (fill) {
                dataRow.getCell(6).fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
                dataRow.getCell(6).font = { bold: true };
            }
        });

        if (!rows.length) {
            const empty = sheet.addRow(["No tasks found for the selected filters."]);
            sheet.mergeCells(`A${empty.number}:J${empty.number}`);
            empty.getCell(1).font = { italic: true, color: { argb: "FF64748B" } };
        }

        sheet.columns = [
            { width: 14 },
            { width: 18 },
            { width: 28 },
            { width: 34 },
            { width: 12 },
            { width: 18 },
            { width: 30 },
            { width: 28 },
            { width: 22 },
            { width: 16 },
        ];

        if (rows.length) {
            sheet.autoFilter = {
                from: { row: headerRow.number, column: 1 },
                to: { row: headerRow.number + rows.length, column: headers.length },
            };
        }

        const buffer = await workbook.xlsx.writeBuffer();
        const filename = `daily-task-report-${req.query.from}-to-${req.query.to}.xlsx`;
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.status(200).send(Buffer.from(buffer));
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

const deleteDailyTask = async (req, res, next) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ success: false, message: "Invalid task ID format" });
        }
        const task = await DailyTask.findById(req.params.id);
        if (!(await canDeleteTask(task, req.user))) {
            return res.status(404).json({ success: false, message: "Task not found" });
        }
        if (task.submitted && !seesEveryTask(req.user)) {
            return res.status(400).json({ success: false, message: "Day already submitted — cannot delete todos" });
        }
        task.isDeleted = true;
        task.deletedAt = new Date();
        task.deletedBy = req.user._id;
        await task.save();
        res.status(200).json({
            success: true,
            message: "Task deleted",
            data: {
                _id: task._id,
                deletedAt: task.deletedAt,
                deletedBy: req.user._id,
            },
        });
    } catch (error) {
        next(error);
    }
};

const pct = (done, total) => (total > 0 ? Math.round((done / total) * 100) : 0);

const workItemsStats = (items = []) => {
    const rows = items || [];
    if (!rows.length) return { total: 0, done: 0, percent: 0 };
    const weighted = rows.some((item) => Number(item.weight) > 0);
    if (weighted) {
        const totalWeight = rows.reduce((sum, item) => sum + (Number(item.weight) || 0), 0) || rows.length;
        const doneWeight = rows
            .filter((item) => item.status === "DONE")
            .reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
        return {
            total: rows.length,
            done: rows.filter((item) => item.status === "DONE").length,
            percent: Math.round((doneWeight / totalWeight) * 100),
        };
    }
    const done = rows.filter((item) => item.status === "DONE").length;
    return { total: rows.length, done, percent: pct(done, rows.length) };
};

/** Admin progress report: todos + assigned work lines, by employee/project/department. */
const getDailyTaskProgress = async (req, res, next) => {
    try {
        if (!seesEveryTask(req.user)) {
            return res.status(403).json({ success: false, message: "Only admin can view progress report" });
        }

        const { from, to, assignee, project, department } = req.query;
        const todoFilter = {};
        if (assignee) {
            if (!mongoose.Types.ObjectId.isValid(assignee)) {
                return res.status(400).json({ success: false, message: "Invalid employee" });
            }
            todoFilter.assignee = assignee;
        }
        if (project) {
            if (!mongoose.Types.ObjectId.isValid(project)) {
                return res.status(400).json({ success: false, message: "Invalid project" });
            }
            todoFilter.project = project;
        }
        if (from || to) {
            try {
                const span = dateSpan(from, to);
                if (span) todoFilter.date = span;
            } catch (error) {
                if (error.status) {
                    return res.status(error.status).json({ success: false, message: error.message });
                }
                throw error;
            }
        }

        const todos = await DailyTask.find(todoFilter)
            .select("assignee project status")
            .populate("assignee", "name department")
            .populate("project", "name")
            .lean();

        const byEmpProj = new Map();
        for (const row of todos) {
            const empId = String(row.assignee?._id || row.assignee || "none");
            const projId = String(row.project?._id || row.project || "none");
            const key = `${empId}::${projId}`;
            if (!byEmpProj.has(key)) {
                byEmpProj.set(key, {
                    employeeId: empId === "none" ? null : empId,
                    employeeName: row.assignee?.name || "—",
                    departmentId: row.assignee?.department ? String(row.assignee.department) : null,
                    projectId: projId === "none" ? null : projId,
                    projectName: row.project?.name || "No project",
                    total: 0,
                    done: 0,
                });
            }
            const bucket = byEmpProj.get(key);
            bucket.total += 1;
            if (row.status === "DONE") bucket.done += 1;
        }

        // Work-item progress from project assignments (not date-bound).
        const projectFilter = {};
        if (project && mongoose.Types.ObjectId.isValid(project)) projectFilter._id = project;
        if (assignee && mongoose.Types.ObjectId.isValid(assignee)) {
            projectFilter["serviceAssignments.employee"] = assignee;
        }
        const projects = await Project.find(projectFilter)
            .select("name serviceAssignments")
            .populate("serviceAssignments.employee", "name department")
            .lean();

        const workByEmpProj = new Map();
        for (const proj of projects || []) {
            for (const row of proj.serviceAssignments || []) {
                const empId = String(row.employee?._id || row.employee || "");
                if (!empId) continue;
                if (assignee && empId !== String(assignee)) continue;
                const stats = workItemsStats(row.workItems || []);
                if (!stats.total) continue;
                const key = `${empId}::${proj._id}`;
                const prev = workByEmpProj.get(key) || {
                    employeeId: empId,
                    employeeName: row.employee?.name || "—",
                    departmentId: row.employee?.department ? String(row.employee.department) : null,
                    projectId: String(proj._id),
                    projectName: proj.name || "",
                    workTotal: 0,
                    workDone: 0,
                    workWeightTotal: 0,
                    workWeightDone: 0,
                };
                prev.workTotal += stats.total;
                prev.workDone += stats.done;
                const items = row.workItems || [];
                for (const item of items) {
                    const w = Number(item.weight) || 0;
                    prev.workWeightTotal += w > 0 ? w : 1;
                    if (item.status === "DONE") prev.workWeightDone += w > 0 ? w : 1;
                }
                workByEmpProj.set(key, prev);
            }
        }

        const keys = new Set([...byEmpProj.keys(), ...workByEmpProj.keys()]);
        let byEmployeeProject = [...keys].map((key) => {
            const todo = byEmpProj.get(key);
            const work = workByEmpProj.get(key);
            const total = todo?.total || 0;
            const done = todo?.done || 0;
            const workTotal = work?.workTotal || 0;
            const workDone = work?.workDone || 0;
            const workPercent = work?.workWeightTotal
                ? Math.round((work.workWeightDone / work.workWeightTotal) * 100)
                : 0;
            return {
                employeeId: todo?.employeeId || work?.employeeId || null,
                employeeName: todo?.employeeName || work?.employeeName || "—",
                departmentId: todo?.departmentId || work?.departmentId || null,
                projectId: todo?.projectId || work?.projectId || null,
                projectName: todo?.projectName || work?.projectName || "—",
                todosTotal: total,
                todosDone: done,
                todosPercent: pct(done, total),
                workTotal,
                workDone,
                workPercent,
                // Combined: average of available percents (todos + work lines).
                percent: (() => {
                    const parts = [];
                    if (total > 0) parts.push(pct(done, total));
                    if (workTotal > 0) parts.push(workPercent);
                    if (!parts.length) return 0;
                    return Math.round(parts.reduce((a, b) => a + b, 0) / parts.length);
                })(),
            };
        });

        if (department) {
            const depId = String(department);
            byEmployeeProject = byEmployeeProject.filter((row) => String(row.departmentId || "") === depId);
        }

        const byEmployeeMap = new Map();
        for (const row of byEmployeeProject) {
            const id = String(row.employeeId || "none");
            if (!byEmployeeMap.has(id)) {
                byEmployeeMap.set(id, {
                    employeeId: row.employeeId,
                    employeeName: row.employeeName,
                    departmentId: row.departmentId,
                    projects: 0,
                    todosTotal: 0,
                    todosDone: 0,
                    workTotal: 0,
                    workDone: 0,
                    percentSum: 0,
                    percentCount: 0,
                });
            }
            const bucket = byEmployeeMap.get(id);
            bucket.projects += 1;
            bucket.todosTotal += row.todosTotal;
            bucket.todosDone += row.todosDone;
            bucket.workTotal += row.workTotal;
            bucket.workDone += row.workDone;
            if (row.todosTotal > 0 || row.workTotal > 0) {
                bucket.percentSum += row.percent;
                bucket.percentCount += 1;
            }
        }
        const byEmployee = [...byEmployeeMap.values()].map((row) => ({
            employeeId: row.employeeId,
            employeeName: row.employeeName,
            departmentId: row.departmentId,
            projects: row.projects,
            todosTotal: row.todosTotal,
            todosDone: row.todosDone,
            todosPercent: pct(row.todosDone, row.todosTotal),
            workTotal: row.workTotal,
            workDone: row.workDone,
            workPercent: pct(row.workDone, row.workTotal),
            percent: row.percentCount ? Math.round(row.percentSum / row.percentCount) : 0,
        }));

        const deptIds = [...new Set(byEmployee.map((row) => row.departmentId).filter(Boolean))];
        const departments = deptIds.length
            ? await require("../models/Department").find({ _id: { $in: deptIds } }).select("name").lean()
            : [];
        const deptName = new Map(departments.map((row) => [String(row._id), row.name]));

        const byDepartmentMap = new Map();
        for (const row of byEmployee) {
            const id = String(row.departmentId || "none");
            if (!byDepartmentMap.has(id)) {
                byDepartmentMap.set(id, {
                    departmentId: row.departmentId,
                    departmentName: row.departmentId ? (deptName.get(String(row.departmentId)) || "Department") : "No department",
                    employees: 0,
                    todosTotal: 0,
                    todosDone: 0,
                    workTotal: 0,
                    workDone: 0,
                    percentSum: 0,
                });
            }
            const bucket = byDepartmentMap.get(id);
            bucket.employees += 1;
            bucket.todosTotal += row.todosTotal;
            bucket.todosDone += row.todosDone;
            bucket.workTotal += row.workTotal;
            bucket.workDone += row.workDone;
            bucket.percentSum += row.percent;
        }
        const byDepartment = [...byDepartmentMap.values()].map((row) => ({
            departmentId: row.departmentId,
            departmentName: row.departmentName,
            employees: row.employees,
            todosTotal: row.todosTotal,
            todosDone: row.todosDone,
            todosPercent: pct(row.todosDone, row.todosTotal),
            workTotal: row.workTotal,
            workDone: row.workDone,
            workPercent: pct(row.workDone, row.workTotal),
            percent: row.employees ? Math.round(row.percentSum / row.employees) : 0,
        }));

        res.status(200).json({
            success: true,
            data: {
                byEmployeeProject: byEmployeeProject.sort((a, b) => a.employeeName.localeCompare(b.employeeName)),
                byEmployee: byEmployee.sort((a, b) => a.employeeName.localeCompare(b.employeeName)),
                byDepartment: byDepartment.sort((a, b) => a.departmentName.localeCompare(b.departmentName)),
            },
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        next(error);
    }
};

module.exports = {
    createDailyTask,
    getDailyTasks,
    getDailyTaskOptions,
    getDailyTaskAlerts,
    getDailyTaskById,
    updateDailyTask,
    updateDailyTaskStatus,
    exportDailyTasks,
    deleteDailyTask,
    getDailyTaskProgress,
    submitDailyTasksDay,
    unsubmitDailyTasksDay,
    getDailyTaskDaySummary,
};
