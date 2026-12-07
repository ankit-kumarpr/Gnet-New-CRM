const mongoose = require("mongoose");
const Project = require("../models/Project");
const ProjectService = require("../models/ProjectService");
const ProjectTask = require("../models/ProjectTask");
const ProjectDailyReport = require("../models/ProjectDailyReport");
const { permissionGranted } = require("./permissions");
const { downlineIds } = require("./reporting");

const idOf = (value) => String(value?._id || value || "");

const isAdmin = (user) => String(user?.userType || "").toUpperCase() === "ADMIN";

const managesProjects = (user) => isAdmin(user) || permissionGranted(user, ["MANAGE_PROJECTS"]);

const canEditProjects = (user) => managesProjects(user) || permissionGranted(user, ["EDIT_PROJECTS", "CREATE_PROJECTS"]);

const loadDownlineSet = async (user) => {
    if (!user?._id || managesProjects(user)) return null;
    const ids = await downlineIds(user._id);
    return new Set([String(user._id), ...ids.map((id) => String(id))]);
};

const projectMemberIds = (project) => {
    const set = new Set();
    if (!project) return set;
    if (project.reportingManager) set.add(idOf(project.reportingManager));
    for (const person of project.workingEmployees || []) set.add(idOf(person));
    for (const row of project.serviceAssignments || []) {
        if (row?.employee) set.add(idOf(row.employee));
    }
    return set;
};

const canSeeProject = async (project, user, downline = undefined) => {
    if (!project || !user) return false;
    if (managesProjects(user)) return true;
    const uid = String(user._id);
    const members = projectMemberIds(project);
    if (members.has(uid)) return true;
    const tree = downline === undefined ? await loadDownlineSet(user) : downline;
    if (!tree) return false;
    for (const mid of members) {
        if (tree.has(mid)) return true;
    }
    return false;
};

const isProjectLead = (project, user) => {
    if (!project || !user) return false;
    if (managesProjects(user)) return true;
    return idOf(project.reportingManager) === String(user._id);
};

const canApproveReports = async (project, user, downline = undefined) => {
    if (!project || !user) return false;
    // Admin / MANAGE_PROJECTS always; project RM; then seniors with edit rights on the project tree.
    if (isAdmin(user) || managesProjects(user) || isProjectLead(project, user)) return true;
    if (permissionGranted(user, ["EDIT_PROJECTS", "MANAGE_PROJECTS"])) {
        return canSeeProject(project, user, downline);
    }
    const tree = downline === undefined ? await loadDownlineSet(user) : downline;
    if (!tree) return false;
    return [...projectMemberIds(project)].some((mid) => mid !== String(user._id) && tree.has(mid));
};

const canSeeService = async (serviceDoc, project, user, downline = undefined) => {
    if (!serviceDoc || !user) return false;
    if (await canSeeProject(project, user, downline)) {
        if (managesProjects(user) || isProjectLead(project, user)) return true;
        const tree = downline === undefined ? await loadDownlineSet(user) : downline;
        if (tree && [...projectMemberIds(project)].some((mid) => mid !== String(user._id) && tree.has(mid))) {
            return true;
        }
        return idOf(serviceDoc.employee) === String(user._id);
    }
    return false;
};

const canSeeTask = async (task, project, user, downline = undefined) => {
    if (!task || !user) return false;
    if (!(await canSeeProject(project, user, downline))) return false;
    if (managesProjects(user) || isProjectLead(project, user)) return true;
    const tree = downline === undefined ? await loadDownlineSet(user) : downline;
    if (tree && idOf(task.assignee) !== String(user._id) && tree.has(idOf(task.assignee))) return true;
    if (tree && [...projectMemberIds(project)].some((mid) => mid !== String(user._id) && tree.has(mid))) return true;
    return idOf(task.assignee) === String(user._id);
};

const canEditTask = async (task, project, user, downline = undefined) => {
    if (!task || !user) return false;
    if (managesProjects(user) || canEditProjects(user) || isProjectLead(project, user)) {
        return canSeeProject(project, user, downline);
    }
    return idOf(task.assignee) === String(user._id);
};

const canSubmitReport = async (task, project, user) => {
    if (!task || !user) return false;
    if (!(await canSeeProject(project, user))) return false;
    return idOf(task.assignee) === String(user._id) || managesProjects(user);
};

const assertObjectId = (value, label = "id") => {
    if (!value || !mongoose.Types.ObjectId.isValid(value)) {
        const error = new Error(`Invalid ${label}`);
        error.status = 400;
        throw error;
    }
};

const loadProjectOrFail = async (projectId) => {
    assertObjectId(projectId, "project id");
    const project = await Project.findById(projectId).lean();
    if (!project) {
        const error = new Error("Project not found");
        error.status = 404;
        throw error;
    }
    return project;
};

const loadServiceOrFail = async (serviceId) => {
    assertObjectId(serviceId, "service id");
    const row = await ProjectService.findById(serviceId).lean();
    if (!row) {
        const error = new Error("Project service not found");
        error.status = 404;
        throw error;
    }
    return row;
};

const loadTaskOrFail = async (taskId) => {
    assertObjectId(taskId, "task id");
    const row = await ProjectTask.findById(taskId).lean();
    if (!row) {
        const error = new Error("Task not found");
        error.status = 404;
        throw error;
    }
    return row;
};

const loadReportOrFail = async (reportId) => {
    assertObjectId(reportId, "report id");
    const row = await ProjectDailyReport.findById(reportId).lean();
    if (!row) {
        const error = new Error("Daily report not found");
        error.status = 404;
        throw error;
    }
    return row;
};

const deny = (message = "Not allowed", status = 403) => {
    const error = new Error(message);
    error.status = status;
    throw error;
};

module.exports = {
    idOf,
    isAdmin,
    managesProjects,
    canEditProjects,
    loadDownlineSet,
    projectMemberIds,
    canSeeProject,
    isProjectLead,
    canApproveReports,
    canSeeService,
    canSeeTask,
    canEditTask,
    canSubmitReport,
    assertObjectId,
    loadProjectOrFail,
    loadServiceOrFail,
    loadTaskOrFail,
    loadReportOrFail,
    deny,
};
