const mongoose = require("mongoose");

const WORK_TYPES = ["QUANTITY", "PERCENTAGE"];
const STATUSES = ["START", "WORKING", "PENDING", "COMPLETED", "HOLD"];

const activitySchema = new mongoose.Schema({
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, trim: true, maxlength: 80, default: "" },
    note: { type: String, trim: true, maxlength: 500, default: "" },
}, { _id: false });

const projectServiceSchema = new mongoose.Schema({
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    client: { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true, index: true },
    service: { type: mongoose.Schema.Types.ObjectId, ref: "Service", required: true },
    employee: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    reportingManager: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    startDate: { type: Date, default: null },
    deadline: { type: Date, default: null },
    workType: { type: String, enum: WORK_TYPES, default: "QUANTITY" },
    target: { type: Number, default: 0, min: 0 },
    weight: { type: Number, default: 1, min: 0 },
    workSummary: { type: String, trim: true, maxlength: 2000, default: "" },
    status: { type: String, enum: STATUSES, default: "START" },
    submittedProgress: { type: Number, default: 0, min: 0, max: 100 },
    approvedProgress: { type: Number, default: 0, min: 0, max: 100 },
    activity: { type: [activitySchema], default: [] },
    legacyWorkPlanId: { type: mongoose.Schema.Types.ObjectId, ref: "ClientWorkPlan", default: null },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

projectServiceSchema.index({ project: 1, service: 1 }, { unique: true, partialFilterExpression: { isDeleted: { $ne: true } } });
projectServiceSchema.index({ employee: 1, deadline: 1 });

const excludeDeleted = function excludeDeleted() {
    if (this.getOptions()?.withDeleted) return;
    this.where({ isDeleted: { $ne: true } });
};
projectServiceSchema.pre("find", excludeDeleted);
projectServiceSchema.pre("findOne", excludeDeleted);
projectServiceSchema.pre("countDocuments", excludeDeleted);
projectServiceSchema.pre("findOneAndUpdate", excludeDeleted);

const ProjectService = mongoose.model("ProjectService", projectServiceSchema);
ProjectService.WORK_TYPES = WORK_TYPES;
ProjectService.STATUSES = STATUSES;
module.exports = ProjectService;
