import "dotenv/config";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import connectDB from "./infastructure/db.js";

export async function startServer({ env = process.env, connect = connectDB, makeApp = createApp } = {}) {
  const config = loadConfig(env);
  await connect(config);
  const app = makeApp({ env });
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(config.port, config.host, () => resolve(listener));
    listener.once("error", reject);
  });
  console.log(`Ganitha API listening on http://${config.host}:${config.port}`);
  return { app, server };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().then(({ server }) => {
    const stop = () => server.close(async () => { await mongoose.disconnect(); process.exitCode = 0; });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }).catch(async (error) => {
    // Database/provider errors can embed credentials. Keep startup diagnostics actionable and safe.
    console.error("Ganitha API could not start. Check environment configuration, database access and port availability.");
    console.error("Failure type:", error?.code || error?.name || "Error");
    if (/^(JWT_SECRET|MONGODB_URL|PORT|Configured web origins)/.test(error?.message || "")) console.error(error.message);
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
}
