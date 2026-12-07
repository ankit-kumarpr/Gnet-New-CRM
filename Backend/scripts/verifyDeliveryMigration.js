/**
 * Independent post-migration reconciliation (read-only).
 */
require("dotenv").config();
const mongoose = require("mongoose");
const ClientWorkPlan = require("../models/ClientWorkPlan");
const Project = require("../models/Project");
const ProjectService = require("../models/ProjectService");
const ProjectTask = require("../models/ProjectTask");
const { taskProgressPercent } = require("../utils/projectProgress");
const {
    canSeeTask,
    canSubmitReport,
    managesProjects,
} = require("../utils/projectAccess");

const main = async () => {
    const uri = process.env.MONGOURL || process.env.MONGO_URI || process.env.MONGODB_URI;
    await mongoose.connect(uri);

    const plansWithProject = await ClientWorkPlan.find({ project: { $ne: null } }).lean();
    let migrateable = 0;
    let expectedTasks = 0;
    const orphanPlans = [];
    for (const plan of plansWithProject) {
        const project = await Project.findById(plan.project).select("_id").lean();
        if (!project) {
            orphanPlans.push(String(plan._id));
            continue;
        }
        migrateable += 1;
        expectedTasks += plan.mode === "PERCENT" ? (plan.phases || []).length : (plan.deliverables || []).length;
    }

    const services = await ProjectService.countDocuments({});
    const tasks = await ProjectTask.countDocuments({});
    const legacyLinkedServices = await ProjectService.countDocuments({ legacyWorkPlanId: { $ne: null } });
    const legacyLinkedTasks = await ProjectTask.countDocuments({ legacyWorkPlanId: { $ne: null } });

    const sampleTasks = await ProjectTask.find({ legacyWorkPlanId: { $ne: null } }).limit(20).lean();
    const progressChecks = sampleTasks.map((task) => {
        const calc = taskProgressPercent({
            workType: task.workType,
            approvedDone: task.approvedDone,
            target: task.target,
        });
        return {
            taskId: String(task._id),
            workType: task.workType,
            target: task.target,
            approvedDone: task.approvedDone,
            storedProgress: task.approvedProgress,
            calcProgress: calc,
            match: Math.abs(Number(task.approvedProgress || 0) - calc) < 0.02,
        };
    });

    // RBAC helper checks using two distinct assignees if available
    const assignees = [...new Set(sampleTasks.map((t) => String(t.assignee)))];
    const project = sampleTasks[0]
        ? await Project.findById(sampleTasks[0].project).lean()
        : null;
    let rbac = { status: "SKIPPED", reason: "Not enough assignees/tasks" };
    if (project && assignees.length >= 1) {
        const empA = { _id: assignees[0], userType: "EMPLOYEE", permissions: ["VIEW_PROJECTS"] };
        const empB = {
            _id: assignees[1] || new mongoose.Types.ObjectId(),
            userType: "EMPLOYEE",
            permissions: ["VIEW_PROJECTS"],
        };
        const taskA = sampleTasks.find((t) => String(t.assignee) === assignees[0]);
        const otherTask = sampleTasks.find((t) => String(t.assignee) !== assignees[0]) || taskA;
        const aSeesOwn = await canSeeTask(taskA, project, empA);
        const aSubmitOwn = await canSubmitReport(taskA, project, empA);
        const bSeesA = otherTask && String(otherTask.assignee) === assignees[0]
            ? await canSeeTask(taskA, project, empB)
            : await canSeeTask(taskA, project, empB);
        const bSubmitA = await canSubmitReport(taskA, project, empB);
        const admin = { _id: new mongoose.Types.ObjectId(), userType: "ADMIN", permissions: [] };
        const adminSees = await canSeeTask(taskA, project, admin);
        rbac = {
            status: "PASS",
            empA_seesOwnTask: aSeesOwn,
            empA_canSubmitOwn: aSubmitOwn,
            empB_seesEmpATask: bSeesA,
            empB_canSubmitEmpA: bSubmitA,
            admin_seesTask: adminSees,
            managesProjectsAdmin: managesProjects(admin),
            notes: assignees.length < 2
                ? "Only one assignee in migrated sample; empB is synthetic ObjectId"
                : "Two real assignees compared",
        };
        if (!aSeesOwn || !aSubmitOwn || bSeesA || bSubmitA || !adminSees) {
            rbac.status = "FAIL";
        }
    }

    const out = {
        databaseName: mongoose.connection.db.databaseName,
        sourcePlansWithProjectField: plansWithProject.length,
        migrateablePlans: migrateable,
        orphanPlans: orphanPlans.length,
        expectedTasks,
        destination: {
            projectServices: services,
            projectTasks: tasks,
            legacyLinkedServices,
            legacyLinkedTasks,
        },
        reconciliation: {
            servicesMatchMigrateablePlans: legacyLinkedServices === migrateable,
            tasksMatchExpected: legacyLinkedTasks === expectedTasks,
        },
        progressChecksAllMatch: progressChecks.every((row) => row.match),
        progressSample: progressChecks.slice(0, 5),
        rbacHelper: rbac,
        legacyCollectionsPreserved: {
            clientworkplans: await mongoose.connection.db.collection("clientworkplans").countDocuments(),
            dailytasks: await mongoose.connection.db.collection("dailytasks").countDocuments(),
            projects: await mongoose.connection.db.collection("projects").countDocuments(),
        },
    };

    console.log(JSON.stringify(out, null, 2));
    await mongoose.disconnect();
    if (!out.reconciliation.tasksMatchExpected || !out.progressChecksAllMatch || out.rbacHelper.status === "FAIL") {
        process.exitCode = 1;
    }
};

main().catch((e) => {
    console.error(JSON.stringify({ ok: false, error: e.message }));
    process.exit(1);
});
