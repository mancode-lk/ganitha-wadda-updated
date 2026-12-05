import express from "express";
import { authenticate } from "./middlewares/authentication.js";
import { gameService } from "../application/game.js";
import { GameInputError, validateGameProgressBody, validateGameResultBody } from "../application/gameValidation.js";

export function createGameRouter({ auth = authenticate, service = gameService } = {}) {
  const router = express.Router();
  router.use(auth);
  router.get("/progress", async (req, res) => res.json({ progress: await service.getProgress(req.user.id) }));
  router.put("/progress", async (req, res) => {
    const progress = validateGameProgressBody(req.body);
    res.json({ progress: await service.saveProgress(req.user.id, progress) });
  });
  router.post("/results", async (req, res) => {
    const payload = validateGameResultBody(req.body);
    res.json(await service.saveResult(req.user.id, payload));
  });
  router.get("/results", async (req, res) => {
    if (Object.keys(req.query).some(key => key !== "limit")) throw new GameInputError("Unsupported game results query");
    const limit = req.query.limit === undefined ? 20 : typeof req.query.limit === "string" && /^\d{1,2}$/.test(req.query.limit) ? Number(req.query.limit) : NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new GameInputError("Game result limit must be between 1 and 50");
    res.json({ results: await service.listResults(req.user.id, limit) });
  });
  return router;
}
export default createGameRouter();
