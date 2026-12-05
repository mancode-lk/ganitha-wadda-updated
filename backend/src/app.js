import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { allowedOriginsFor } from "./config.js";

import classRouter from "./api/class.js";
import GlobalErrorHandler from "./api/middlewares/error-handling.js";
import authRouter from "./api/auth.js";
import recordingRouter from "./api/recording.js";
import userRouter from "./api/user.js";
import liveRouter from "./api/live.js";
import attemptRouter from "./api/attempt.js";
import enrollmentRouter from "./api/enrollment.js";
import paperRoutes from "./api/paper.js";
import questionRouter from "./api/question.js";
import paymentRouter from "./api/payment.js";
import uploadRouter from "./api/upload.js";
import shortlessonRoute from "./api/shortzlesson.js";
import shortsublessonRoute from "./api/shortzsublesson.js";
import activityRoutes from "./api/activity.js";
import languageRoutes from "./api/Language.js";
import gradeRouter from "./api/grade.js";
import paperResultRouter from "./api/paperResult.js";
import shortCoinsCountRouter from "./api/shortcoinscount.js";
import userTotalcoinscountRouter from "./api/userTotalcoinscount.js";
import rankRouter from "./api/rank.js";
import resultAdminStudentRouter from "./api/ResultAdminStudent.js";
import avatarRouter from "./api/avatar.js";
import defaultGameRouter from "./api/game.js";

export function createApp({ env = process.env, databaseReady = () => mongoose.connection.readyState === 1,
  gamePath = fileURLToPath(new URL("../public/games/ganitha-run/", import.meta.url)), gameRouter = defaultGameRouter } = {}) {
const app = express();
const allowedOrigins = allowedOriginsFor(env);
app.disable("x-powered-by");
if (env.TRUST_PROXY === "1") app.set("trust proxy", 1);

// Game code/assets are public and load from the iframe/WebView's own origin, which
// is different from the learning app's API allowlist. Keep this GET-only mount
// ahead of API CORS; it never exposes authenticated responses or allows credentials.
app.use("/games/ganitha-run", cors({ origin: "*", credentials: false, methods: ["GET", "HEAD", "OPTIONS"] }),
  (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") return next();
    res.setHeader("Allow", "GET, HEAD, OPTIONS");
    return res.status(405).json({ message: "Method not allowed" });
  },
  express.static(gamePath, { index: "index.html", setHeaders(res, file) {
    if (file.endsWith(".glb")) res.type("model/gltf-binary");
    else if (file.endsWith(".ktx2")) res.type("image/ktx2");
    else if (file.endsWith(".wasm")) res.type("application/wasm");
    if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  } }),
  (req, res) => res.status(404).json({ message: "Game asset not found" }));

const corsMiddleware = cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);

    const cleanOrigin = String(origin).replace(/\/$/, "");
    const ok = allowedOrigins
      .map((o) => String(o).replace(/\/$/, ""))
      .includes(cleanOrigin);

    if (ok) return cb(null, true);

    const error = new Error("Origin is not allowed");
    error.status = 403;
    return cb(error);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
});

app.use(corsMiddleware);
app.options(/.*/, corsMiddleware);

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.get("/", (req, res) => res.send("OK"));
app.get("/api/health", (req, res) => {
  const ready = Boolean(databaseReady());
  res.status(ready ? 200 : 503).json({ ok: ready, database: ready ? "connected" : "unavailable" });
});
app.use("/api", (req, res, next) => {
  if (!databaseReady()) return res.status(503).json({ message: "Database is temporarily unavailable" });
  next();
});
if (gameRouter) app.use("/api/game", gameRouter);

app.use("/api/payment", paymentRouter);
app.use("/api/papers", paperRoutes);
app.use("/api/paper-results", paperResultRouter);
app.use("/api/result-admin-students", resultAdminStudentRouter);
app.use("/api/userTotalcoinscount", userTotalcoinscountRouter);
app.use("/api/rank", rankRouter);
app.use("/api/live", liveRouter);
app.use("/api/attempt", attemptRouter);
app.use("/api/enrollment", enrollmentRouter);
app.use("/api/user", userRouter);
app.use("/api/auth", authRouter);
app.use("/api/class", classRouter);
app.use("/api/recording", recordingRouter);
app.use("/api/question", questionRouter);
app.use("/api/upload", uploadRouter);
app.use("/api/shortlesson", shortlessonRoute);
app.use("/api/shortsublesson", shortsublessonRoute);
app.use("/api/activity", activityRoutes);
app.use("/api/shortcoinscount", shortCoinsCountRouter);
app.use("/api/language", languageRoutes);
app.use("/api/grade", gradeRouter);
app.use("/api/avatar", avatarRouter);

app.use((req, res) => res.status(404).json({ message: "Route not found" }));
app.use(GlobalErrorHandler);
return app;
}
