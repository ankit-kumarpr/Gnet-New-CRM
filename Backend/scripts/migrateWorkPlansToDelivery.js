/**
 * Migrate ClientWorkPlan deliverables/phases → ProjectService + ProjectTask.
 * Does NOT delete old collections. Safe to re-run (upserts by project+service / legacy keys).
 *
 * Usage (from Backend/):
 *   node scripts/migrateWorkPlansToDelivery.js
 *   node scripts/migrateWorkPlansToDelivery.js --dry-run
 */
require("dotenv").config();
const mongoose = require("mongoose");
const ClientWorkPlan = require("../models/ClientWorkPlan");
const Project = require("../models/Project");
const ProjectService = require("../models/ProjectService");
const ProjectTask = require("../models/ProjectTask");
const {
    syncWorkingEmployees,
    recalcTaskProgress,
    recalcServiceAndProject,
} = require("../utils/projectDeliverySync");

const dryRun = process.argv.includes("--dry-run");

const main = async () => {
    const uri = process.env.MONGOURL || process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGOURL / MONGO_URI missing");
    await mongoose.connect(uri);

    const plans = await ClientWorkPlan.find({ project: { $ne: null } }).lean();
    const summary = {
        plans: plans.length,
        expectedTasks: 0,
        quantityPlans: 0,
        percentPlans: 0,
        servicesCreated: 0,
        servicesUpdated: 0,
        tasksCreated: 0,
        tasksUpdated: 0,
        projectsTouched: new Set(),
        skippedNoProject: 0,
        skippedNoEmployee: 0,
        skippedNoParts: 0,
        invalidServiceRef: 0,
        errors: [],
        dryDetails: [],
    };

    console.log(`Found ${plans.length} work plans with project link. dryRun=${dryRun}`);

    for (const plan of plans) {
        try {
            const project = await Project.findById(plan.project).lean();
            if (!project) {
                summary.skippedNoProject += 1;
                continue;
            }
            summary.projectsTouched.add(String(project._id));

            const workType = plan.mode === "PERCENT" ? "PERCENTAGE" : "QUANTITY";
            if (workType === "PERCENTAGE") summary.percentPlans += 1;
            else summary.quantityPlans += 1;

            const target = workType === "PERCENTAGE"
                ? (plan.phases || []).reduce((sum, p) => sum + Number(p.percent || 0), 0) || 100
                : (plan.deliverables || []).reduce((sum, d) => sum + Number(d.quantity || 0), 0);

            const approvedProgressSample = workType === "PERCENTAGE"
                ? (plan.phases || []).reduce((sum, p) => sum + Number(p.donePercent || 0), 0)
                : (plan.deliverables || []).reduce((sum, d) => sum + Number(d.done || 0), 0);

            const employee = plan.assignees?.[0] || project.serviceAssignments?.find(
                (row) => String(row.service) === String(plan.service)
            )?.employee || project.workingEmployees?.[0];

            if (!employee) {
                summary.skippedNoEmployee += 1;
                summary.errors.push({ plan: String(plan._id), message: "No employee for service" });
                continue;
            }

            if (!plan.service) {
                summary.invalidServiceRef += 1;
                summary.errors.push({ plan: String(plan._id), message: "Missing service reference" });
                continue;
            }

            const partCount = workType === "PERCENTAGE" ? (plan.phases || []).length : (plan.deliverables || []).length;
            summary.expectedTasks += partCount;
            if (!partCount) summary.skippedNoParts += 1;

            if (dryRun) {
                summary.dryDetails.push({
                    planId: String(plan._id),
                    project: project.name,
                    service: String(plan.service),
                    workType,
                    target,
                    approvedProgressSample,
                    parts: partCount,
                    employee: String(employee),
                });
                continue;
            }

            let svc = await ProjectService.findOne({ project: project._id, service: plan.service });
            const svcPayload = {
                project: project._id,
                client: plan.client || project.client,
                service: plan.service,
                employee,
                reportingManager: plan.reportingManager || project.reportingManager,
                startDate: plan.startDate || project.startDate || null,
                deadline: plan.endDate || project.eod || null,
                workType,
                target,
                workSummary: plan.mode || "",
                legacyWorkPlanId: plan._id,
                status: plan.progressStatus === "COMPLETED" ? "COMPLETED" : plan.progressStatus === "WORKING" ? "WORKING" : "START",
            };
            if (!svc) {
                svc = await ProjectService.create({
                    ...svcPayload,
                    activity: [{ at: new Date(), action: "MIGRATED", note: String(plan._id) }],
                });
                summary.servicesCreated += 1;
            } else {
                Object.assign(svc, svcPayload);
                await svc.save();
                summary.servicesUpdated += 1;
            }

            const parts = workType === "PERCENTAGE"
                ? (plan.phases || []).map((phase) => ({
                    key: phase.key || phase.label,
                    title: phase.label || phase.key || "Phase",
                    target: Number(phase.percent || 0),
                    approvedDone: Number(phase.donePercent || 0),
                    status: phase.status || "PENDING",
                }))
                : (plan.deliverables || []).map((item) => ({
                    key: item.key || item.label,
                    title: item.label || item.key || "Deliverable",
                    target: Number(item.quantity || 0),
                    approvedDone: Number(item.done || 0),
                    status: item.status || "PENDING",
                }));

            for (const part of parts) {
                let task = await ProjectTask.findOne({
                    project: project._id,
                    projectService: svc._id,
                    legacyPartKey: String(part.key || part.title),
                    legacyWorkPlanId: plan._id,
                });
                const statusMap = {
                    PENDING: "START",
                    WORKING: "WORKING",
                    COMPLETED: "COMPLETED",
                };
                const payload = {
                    project: project._id,
                    projectService: svc._id,
                    client: plan.client || project.client,
                    service: plan.service,
                    assignee: employee,
                    title: part.title,
                    workType,
                    target: part.target,
                    approvedDone: part.approvedDone,
                    submittedDone: part.approvedDone,
                    startDate: plan.startDate || null,
                    deadline: plan.endDate || project.eod || null,
                    status: statusMap[part.status] || "START",
                    legacyPartKey: String(part.key || part.title),
                    legacyWorkPlanId: plan._id,
                };
                if (!task) {
                    task = new ProjectTask({
                        ...payload,
                        activity: [{ at: new Date(), action: "MIGRATED", note: String(plan._id) }],
                    });
                    summary.tasksCreated += 1;
                } else {
                    Object.assign(task, payload);
                    summary.tasksUpdated += 1;
                }
                recalcTaskProgress(task);
                await task.save();
            }

            await syncWorkingEmployees(project._id);
            await recalcServiceAndProject(project._id, null);
        } catch (error) {
            summary.errors.push({ plan: plan._id, message: error.message });
        }
    }

    const report = {
        dryRun,
        databaseName: mongoose.connection.db.databaseName,
        plans: summary.plans,
        expectedTasks: summary.expectedTasks,
        quantityPlans: summary.quantityPlans,
        percentPlans: summary.percentPlans,
        servicesCreated: summary.servicesCreated,
        servicesUpdated: summary.servicesUpdated,
        tasksCreated: summary.tasksCreated,
        tasksUpdated: summary.tasksUpdated,
        projectsTouched: summary.projectsTouched.size,
        skippedNoProject: summary.skippedNoProject,
        skippedNoEmployee: summary.skippedNoEmployee,
        skippedNoParts: summary.skippedNoParts,
        invalidServiceRef: summary.invalidServiceRef,
        errorCount: summary.errors.length,
        errors: summary.errors.slice(0, 50),
        drySample: summary.dryDetails.slice(0, 20),
    };
    console.log(JSON.stringify(report, null, 2));
    await mongoose.disconnect();
    if (summary.errors.length && !dryRun) process.exitCode = 1;
};

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
