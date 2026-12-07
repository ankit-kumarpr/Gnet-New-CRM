const mongoose = require("mongoose");

const projectProgressSnapshotSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
    periodKey: { type: String, required: true, trim: true, maxlength: 20 }, // YYYY-MM or custom range key
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    projectApprovedProgress: { type: Number, default: 0, min: 0, max: 100 },
    services: [{
        projectService: { type: mongoose.Schema.Types.ObjectId, ref: "ProjectService" },
        service: { type: mongoose.Schema.Types.ObjectId, ref: "Service" },
        serviceName: { type: String, default: "" },
        employee: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        employeeName: { type: String, default: "" },
        approvedProgress: { type: Number, default: 0 },
        taskCount: { type: Number, default: 0 },
        completedTasks: { type: Number, default: 0 },
        workingTasks: { type: Number, default: 0 },
        pendingTasks: { type: Number, default: 0 },
        approvedQuantity: { type: Number, default: 0 },
        overdueTasks: { type: Number, default: 0 },
    }],
    totals: {
        tasks: { type: Number, default: 0 },
        completedTasks: { type: Number, default: 0 },
        workingTasks: { type: Number, default: 0 },
        pendingTasks: { type: Number, default: 0 },
        approvedQuantity: { type: Number, default: 0 },
        overdueTasks: { type: Number, default: 0 },
        rejectedReports: { type: Number, default: 0 },
    },
    frozenAt: { type: Date, default: Date.now },
    frozenBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

projectProgressSnapshotSchema.index({ project: 1, periodKey: 1 }, { unique: true });

module.exports = mongoose.model("ProjectProgressSnapshot", projectProgressSnapshotSchema);
