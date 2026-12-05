import { fork, spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expoDevelopmentLaunch, stopLocalChild } from "./local-launcher.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const prepareOnly = process.argv.includes("--prepare-only");
const backendOnly = process.argv.includes("--backend-only");
const backendScript = resolve(root, "backend/scripts/local-dev.mjs");
const expoCli = resolve(root, "node_modules/expo/bin/cli");
const children = new Set();
let stopping = false;

async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  await Promise.all([...children].map(child => stopLocalChild(child)));
}

try {
  if (!prepareOnly && !backendOnly) await access(expoCli);
  await access(resolve(root, "backend/node_modules/mongodb-memory-server/package.json"));
  const backend = fork(backendScript, prepareOnly ? ["--prepare-only"] : [], {
    cwd: resolve(root, "backend"), stdio: ["inherit", "inherit", "inherit", "ipc"], windowsHide: true,
    env: { ...process.env, NODE_ENV: "development" },
  });
  children.add(backend);
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
  backend.once("exit", (code) => { children.delete(backend); void stop(code || 0); });
  backend.once("error", () => { console.error("The local API process could not start."); void stop(1); });
  if (!prepareOnly) {
    await new Promise((ready, reject) => {
      backend.once("message", (message) => message?.type === "ready" ? ready() : reject(new Error("Unexpected local API response")));
      backend.once("exit", () => reject(new Error("The local API exited before becoming ready")));
      backend.once("error", reject);
    });
    if (!backendOnly && !stopping) {
      console.log("Starting Ganitha Wadda web at http://localhost:8081");
      const launch = expoDevelopmentLaunch(root);
      const expo = spawn(launch.command, launch.args, launch.options);
      children.add(expo);
      expo.once("exit", (code) => { children.delete(expo); void stop(code || 0); });
      expo.once("error", () => { console.error("The Expo process could not start."); void stop(1); });
    }
  }
} catch {
  console.error("Local startup failed. Install frontend and backend dependencies, then check the local API startup message above.");
  await stop(1);
}
