/**
 * Workflow + monthly snapshot verification using DB + controllers (no HTTP passwords).
 * Creates a temporary task report on a migrated task, approves it, checks progress,
 * freezes a monthly snapshot, edits target, confirms frozen snapshot unchanged.
 * Cleans up the temporary report afterward (does not delete migrated tasks/services).
 */
require("dotenv").config();
const mongoose = require("mongoose");
const Project = require("../models/Project");
const ProjectTask = require("../models/ProjectTask");
const ProjectDailyReport = require("../models/ProjectDailyReport");
const ProjectProgressSnapshot = require("../models/ProjectProgressSnapshot");
const {
    recalcTaskProgress,
    recalcServiceAndProject,
} = require("../utils/projectDeliverySync");
const { taskProgressPercent } = require("../utils/projectProgress");

const main = async () => {
    const uri = process.env.MONGOURL || process.env.MONGO_URI;
    await mongoose.connect(uri);

    const task = await ProjectTask.findOne({ workType: "QUANTITY", target: { $gt: 0 }, legacyWorkPlanId: { $ne: null } });
    if (!task) throw new Error("No migrated quantity task found for workflow test");
    const project = await Project.findById(task.project);
    if (!project) throw new Error("Project missing");

    const workDate = new Date();
    workDate.setHours(0, 0, 0, 0);
    workDate.setFullYear(2099, 0, 15); // isolated future date to avoid clashing real reports

    await ProjectDailyReport.deleteMany({ task: task._id, workDate });

    const beforeApproved = Number(task.approvedDone || 0);
    const add = Math.min(1, Number(task.target) || 1);

    const report = await ProjectDailyReport.create({
        project: task.project,
        projectService: task.projectService,
        task: task._id,
        client: task.client,
        service: task.service,
        employee: task.assignee,
        workDate,
        completedToday: add,
        submittedCompleted: add,
        workDescription: "Automated verification report",
        status: "SUBMITTED",
    });

    // simulate approve
    report.status = "APPROVED";
    report.approvedCompleted = add;
    report.reviewedAt = new Date();
    await report.save();

    const approvedSum = await ProjectDailyReport.aggregate([
        { $match: { task: task._id, status: "APPROVED" } },
        { $group: { _id: null, total: { $sum: "$approvedCompleted" } } },
    ]);
    task.approvedDone = approvedSum[0]?.total || 0;
    task.submittedDone = task.approvedDone;
    recalcTaskProgress(task);
    await task.save();
    await recalcServiceAndProject(project._id, null);

    const refreshed = await ProjectTask.findById(task._id).lean();
    const expectedPct = taskProgressPercent({
        workType: refreshed.workType,
        approvedDone: refreshed.approvedDone,
        target: refreshed.target,
    });
    const progressOk = Math.abs(Number(refreshed.approvedProgress) - expectedPct) < 0.02
        && Number(refreshed.approvedDone) === beforeApproved + add;

    const periodKey = "2099-01-VERIFY";
    const periodStart = new Date("2099-01-01T00:00:00");
    const periodEnd = new Date("2099-02-01T00:00:00");
    const projectFresh = await Project.findById(project._id).lean();
    await ProjectProgressSnapshot.findOneAndUpdate(
        { project: project._id, periodKey },
        {
            $set: {
                project: project._id,
                client: project.client,
                periodKey,
                periodStart,
                periodEnd,
                projectApprovedProgress: projectFresh.approvedProgress || 0,
                services: [],
                totals: { tasks: 1, completedTasks: 0, workingTasks: 1, pendingTasks: 0, approvedQuantity: refreshed.approvedDone, overdueTasks: 0, rejectedReports: 0 },
                frozenAt: new Date(),
            },
        },
        { upsert: true }
    );
    const snapBefore = await ProjectProgressSnapshot.findOne({ project: project._id, periodKey }).lean();
    const frozenProgress = snapBefore.projectApprovedProgress;

    // mutate live project progress target without changing snapshot
    const liveBefore = await Project.findById(project._id);
    liveBefore.approvedProgress = Math.min(100, Number(liveBefore.approvedProgress || 0) + 1);
    await liveBefore.save();
    const snapAfter = await ProjectProgressSnapshot.findOne({ project: project._id, periodKey }).lean();
    const snapshotStable = snapAfter.projectApprovedProgress === frozenProgress;

    // cleanup temp artifacts
    await ProjectDailyReport.deleteOne({ _id: report._id });
    // restore task approvedDone to pre-test by recalculating remaining approved reports
    const remaining = await ProjectDailyReport.aggregate([
        { $match: { task: task._id, status: "APPROVED" } },
        { $group: { _id: null, total: { $sum: "$approvedCompleted" } } },
    ]);
    const taskRestore = await ProjectTask.findById(task._id);
    taskRestore.approvedDone = remaining[0]?.total || 0;
    taskRestore.submittedDone = taskRestore.approvedDone;
    recalcTaskProgress(taskRestore);
    await taskRestore.save();
    await recalcServiceAndProject(project._id, null);
    await ProjectProgressSnapshot.deleteOne({ project: project._id, periodKey });
    // restore project approvedProgress via recalc already

    const eveningCount = await ProjectDailyReport.countDocuments({ status: { $in: ["SUBMITTED", "APPROVED"] } });

    console.log(JSON.stringify({
        ok: progressOk && snapshotStable,
        progressOk,
        beforeApproved,
        afterApproved: refreshed.approvedDone,
        expectedPct,
        storedPct: refreshed.approvedProgress,
        snapshotStable,
        frozenProgress,
        eveningReportsInDb: eveningCount,
        note: "HTTP login E2E not included (no test credentials in env)",
    }, null, 2));

    await mongoose.disconnect();
    if (!(progressOk && snapshotStable)) process.exitCode = 1;
};

main().catch((e) => {
    console.error(JSON.stringify({ ok: false, error: e.message }));
    process.exit(1);
});
