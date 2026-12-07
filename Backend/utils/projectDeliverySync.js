const Project = require("../models/Project");
const ProjectService = require("../models/ProjectService");
const ProjectTask = require("../models/ProjectTask");
const {
    taskProgressPercent,
    serviceProgressFromTasks,
    projectProgressFromServices,
    clamp100,
} = require("./projectProgress");

const pushActivity = (doc, userId, action, note = "") => {
    if (!doc) return;
    const list = Array.isArray(doc.activity) ? doc.activity : [];
    list.push({
        at: new Date(),
        by: userId || null,
        action: String(action || "").slice(0, 80),
        note: String(note || "").slice(0, 500),
    });
    doc.activity = list.slice(-50);
};

const syncWorkingEmployees = async (projectId) => {
    const full = await ProjectService.find({ project: projectId })
        .select("service employee workSummary deadline")
        .lean();
    const ids = [...new Set(full.map((row) => String(row.employee)).filter(Boolean))];
    await Project.findByIdAndUpdate(projectId, {
        $set: {
            workingEmployees: ids,
            services: [...new Set(full.map((row) => String(row.service)).filter(Boolean))],
            serviceAssignments: full.map((row) => ({
                service: row.service,
                employee: row.employee,
                work: row.workSummary || "",
                eod: row.deadline || null,
            })),
        },
    });
};

const recalcTaskProgress = (task) => {
    const approvedProgress = taskProgressPercent({
        workType: task.workType,
        approvedDone: task.approvedDone,
        target: task.target,
    });
    const submittedProgress = taskProgressPercent({
        workType: task.workType,
        approvedDone: task.submittedDone,
        target: task.target,
    });
    task.approvedProgress = approvedProgress;
    task.submittedProgress = submittedProgress;
    if (approvedProgress >= 100 && task.status !== "HOLD") task.status = "COMPLETED";
    else if (approvedProgress > 0 && task.status === "START") task.status = "WORKING";
    return task;
};

const recalcServiceAndProject = async (projectId, userId = null) => {
    const tasks = await ProjectTask.find({ project: projectId }).lean();
    const services = await ProjectService.find({ project: projectId });

    for (const svc of services) {
        const mine = tasks.filter((task) => String(task.projectService) === String(svc._id));
        const approved = serviceProgressFromTasks(mine);
        const submitted = serviceProgressFromTasks(
            mine.map((task) => ({
                ...task,
                approvedDone: task.submittedDone,
            }))
        );
        svc.approvedProgress = approved;
        svc.submittedProgress = submitted;
        if (approved >= 100 && svc.status !== "HOLD") svc.status = "COMPLETED";
        else if (approved > 0 && svc.status === "START") svc.status = "WORKING";
        if (userId) pushActivity(svc, userId, "PROGRESS_RECALC", `Approved ${approved}%`);
        await svc.save();
    }

    const serviceLean = services.map((svc) => ({
        weight: svc.weight,
        approvedProgress: svc.approvedProgress,
    }));
    const projectApproved = projectProgressFromServices(serviceLean);
    const projectSubmitted = projectProgressFromServices(
        services.map((svc) => ({ weight: svc.weight, approvedProgress: svc.submittedProgress }))
    );

    await Project.findByIdAndUpdate(projectId, {
        $set: {
            approvedProgress: clamp100(projectApproved),
            submittedProgress: clamp100(projectSubmitted),
        },
    });

    return {
        approvedProgress: clamp100(projectApproved),
        submittedProgress: clamp100(projectSubmitted),
    };
};

module.exports = {
    pushActivity,
    syncWorkingEmployees,
    recalcTaskProgress,
    recalcServiceAndProject,
};
