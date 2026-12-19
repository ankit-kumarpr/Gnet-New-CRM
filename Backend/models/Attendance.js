const mongoose = require("mongoose");

const shotSchema = new mongoose.Schema({
    at: { type: Date, required: true },
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    accuracy: { type: Number, default: null },
    distanceMeters: { type: Number, default: 0 },
    photoUrl: { type: String, default: "", trim: true },
    photoPublicId: { type: String, default: "", trim: true },
    manual: { type: Boolean, default: false },
}, { _id: false });

const attendanceSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    date: { type: Date, required: true },
    punchIn: { type: shotSchema, default: null },
    punchOut: { type: shotSchema, default: null },
}, { timestamps: true });

attendanceSchema.index({ user: 1, date: 1 }, { unique: true });
attendanceSchema.index({ date: -1, user: 1 });

module.exports = mongoose.model("Attendance", attendanceSchema);
