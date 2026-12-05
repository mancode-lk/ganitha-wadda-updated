import { createHash } from "node:crypto";
import { GameProgress, GameResult } from "../infastructure/schemas/game.js";
import { canonicalGameJSON, gameMergeUpdate } from "./gameValidation.js";

const hash = text => createHash("sha256").update(text).digest("hex");
export const gameResultId = (userId, runId) => hash(`${userId}\0${runId}`);

export function createGameService({ progressModel = GameProgress, resultModel = GameResult } = {}) {
  async function merge(userId, progress, preferences = true) {
    // Creating the full initial document avoids conflicting $setOnInsert/$max nested paths.
    // Concurrent first saves are serialized by the built-in _id unique index.
    try { await progressModel.updateOne({ _id: userId }, { $setOnInsert: { userId, progress } }, { upsert: true, setDefaultsOnInsert: false }); }
    catch (error) { if (error?.code !== 11000) throw error; }
    const saved = await progressModel.findOneAndUpdate({ _id: userId }, gameMergeUpdate(progress, preferences), { new: true, setDefaultsOnInsert: false }).lean();
    if (!saved) throw new Error("Game progress disappeared during save");
    return saved.progress;
  }
  return {
    async getProgress(userId) { return (await progressModel.findById(userId).lean())?.progress ?? null; },
    saveProgress: (userId, progress) => merge(userId, progress),
    async saveResult(userId, payload) {
      const { runId, levelNumber, result, progress } = payload;
      const _id = gameResultId(userId, runId), payloadHash = hash(canonicalGameJSON(payload));
      let duplicate = false;
      try { await resultModel.create({ _id, userId, runId, payloadHash, levelNumber, result }); }
      catch (error) {
        if (error?.code !== 11000) throw error;
        const existing = await resultModel.findById(_id).lean();
        if (!existing || existing.payloadHash !== payloadHash) {
          const conflict = new Error("This run ID was already used for a different result"); conflict.status = 409; throw conflict;
        }
        duplicate = true;
      }
      // Always retry this merge, including if the prior attempt inserted the result then failed.
      // Replayed run snapshots cannot revert preferences saved later via PUT /progress.
      return { duplicate, progress: await merge(userId, progress, false) };
    },
    async listResults(userId, limit) {
      const rows = await resultModel.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(limit).select("runId levelNumber result createdAt -_id").lean();
      return rows;
    },
  };
}
export const gameService = createGameService();
