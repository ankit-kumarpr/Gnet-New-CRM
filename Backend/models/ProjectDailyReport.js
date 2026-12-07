const mongoose = require("mongoose");

const REPORT_STATUSES = ["SUBMITTED", "APPROVED", "REJECTED"];

const attachmentSchema = new mongoose.Schema({
    url: { type: String, trim: true, maxlength: 500, default: "" },
    publicId: { type: String, trim: true, maxlength: 200, default: "" },
    name: { type: String, trim: true, maxlength: 160, default: "" },
    mimeType: { type: String, trim: true, maxlength: 80, default: "" },
}, { _id: false });

const projectDailyReportSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    projectService: { type: mongoose.Schema.Types.ObjectId, ref: "ProjectService", required: true, index: true },
    task: { type: mongoose.Schema.Types.ObjectId, ref: "ProjectTask", required: true, index: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    service: { type: mongoose.Schema.Types.ObjectId, ref: "Service", default: null },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    workDate: { type: Date, required: true, index: true },
    completedToday: { type: Number, default: 0, min: 0 },
    workDescription: { type: String, trim: true, maxlength: 4000, default: "" },
    remainingWork: { type: String, trim: true, maxlength: 2000, default: "" },
    blocker: { type: String, trim: true, maxlength: 1000, default: "" },
    attachments: { type: [attachmentSchema], default: [] },
    status: { type: String, enum: REPORT_STATUSES, default: "SUBMITTED", index: true },
    submittedCompleted: { type: Number, default: 0, min: 0 },
    approvedCompleted: { type: Number, default: 0, min: 0 },
    reviewRemark: { type: String, trim: true, maxlength: 1000, default: "" },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: Date.now },
}, { timestamps: true });

projectDailyReportSchema.index(
    { task: 1, employee: 1, workDate: 1 },
    { unique: true }
);
projectDailyReportSchema.index({ project: 1, status: 1, workDate: -1 });
projectDailyReportSchema.index({ client: 1, workDate: 1 });

const ProjectDailyReport = mongoose.model("ProjectDailyReport", projectDailyReportSchema);
ProjectDailyReport.STATUSES = REPORT_STATUSES;
module.exports = ProjectDailyReport;
