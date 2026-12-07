const mongoose = require("mongoose");

const WORK_TYPES = ["QUANTITY", "PERCENTAGE"];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const STATUSES = ["START", "WORKING", "PENDING", "COMPLETED", "HOLD"];

const attachmentSchema = new mongoose.Schema({
    url: { type: String, trim: true, maxlength: 500, default: "" },
    publicId: { type: String, trim: true, maxlength: 200, default: "" },
    name: { type: String, trim: true, maxlength: 160, default: "" },
    mimeType: { type: String, trim: true, maxlength: 80, default: "" },
}, { _id: false });

const commentSchema = new mongoose.Schema({
    body: { type: String, trim: true, maxlength: 2000, required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, trim: true, maxlength: 120, default: "" },
    createdAt: { type: Date, default: Date.now },
}, { _id: true });

const activitySchema = new mongoose.Schema({
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, trim: true, maxlength: 80, default: "" },
    note: { type: String, trim: true, maxlength: 500, default: "" },
}, { _id: false });

const projectTaskSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    projectService: { type: mongoose.Schema.Types.ObjectId, ref: "ProjectService", required: true, index: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    service: { type: mongoose.Schema.Types.ObjectId, ref: "Service", default: null },
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 5000, default: "" },
    workType: { type: String, enum: WORK_TYPES, default: "QUANTITY" },
    target: { type: Number, default: 0, min: 0 },
    weight: { type: Number, default: 1, min: 0 },
    startDate: { type: Date, default: null },
    deadline: { type: Date, default: null },
    priority: { type: String, enum: PRIORITIES, default: "MEDIUM" },
    status: { type: String, enum: STATUSES, default: "START" },
    submittedDone: { type: Number, default: 0, min: 0 },
    approvedDone: { type: Number, default: 0, min: 0 },
    submittedProgress: { type: Number, default: 0, min: 0, max: 100 },
    approvedProgress: { type: Number, default: 0, min: 0, max: 100 },
    attachments: { type: [attachmentSchema], default: [] },
    comments: { type: [commentSchema], default: [] },
    activity: { type: [activitySchema], default: [] },
    legacyPartKey: { type: String, trim: true, maxlength: 80, default: "" },
    legacyWorkPlanId: { type: mongoose.Schema.Types.ObjectId, ref: "ClientWorkPlan", default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

projectTaskSchema.index({ project: 1, projectService: 1, status: 1 });
projectTaskSchema.index({ assignee: 1, deadline: 1 });

const excludeDeleted = function excludeDeleted() {
    if (this.getOptions()?.withDeleted) return;
    this.where({ isDeleted: { $ne: true } });
};
projectTaskSchema.pre("find", excludeDeleted);
projectTaskSchema.pre("findOne", excludeDeleted);
projectTaskSchema.pre("countDocuments", excludeDeleted);
projectTaskSchema.pre("findOneAndUpdate", excludeDeleted);

const ProjectTask = mongoose.model("ProjectTask", projectTaskSchema);
ProjectTask.WORK_TYPES = WORK_TYPES;
ProjectTask.PRIORITIES = PRIORITIES;
ProjectTask.STATUSES = STATUSES;
module.exports = ProjectTask;
