import mongoose from "mongoose";

// Deterministic _id values use MongoDB's built-in unique index even when autoIndex is disabled.
const progressSchema = new mongoose.Schema({
  _id: { type: String, required: true }, userId: { type: String, required: true },
  progress: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true, versionKey: false, collection: "game_progress", strict: "throw" });
const resultSchema = new mongoose.Schema({
  _id: { type: String, required: true }, userId: { type: String, required: true },
  runId: { type: String, required: true }, payloadHash: { type: String, required: true },
  levelNumber: { type: Number, required: true }, result: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true, versionKey: false, collection: "game_results", strict: "throw" });
resultSchema.index({ userId: 1, createdAt: -1 }); // Optional listing index; correctness uses _id only.

export const GameProgress = mongoose.models.GameProgress || mongoose.model("GameProgress", progressSchema);
export const GameResult = mongoose.models.GameResult || mongoose.model("GameResult", resultSchema);
