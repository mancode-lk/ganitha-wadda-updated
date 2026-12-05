import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { expoDevelopmentLaunch, stopLocalChild } from "./local-launcher.mjs";

function child({ connected = true, pid = 123 } = {}) {
  const process = new EventEmitter();
  Object.assign(process, { pid, connected, exitCode: null, signalCode: null, messages: [], signals: [] });
  process.send = (message, callback) => { process.messages.push(message); callback?.(null); };
  process.kill = signal => {
    process.signals.push(signal);
    queueMicrotask(() => { process.signalCode = signal; process.emit("exit", null, signal); });
    return true;
  };
  return process;
}

test("local Expo keeps HMR enabled and limits Metro workers without changing its parent environment", () => {
  const inherited = { CI: "1", ci: "true", NODE_ENV: "production", BROWSER: "chrome", EXPO_PUBLIC_API_URL: "https://unused.example" };
  const launch = expoDevelopmentLaunch("/workspace/app", inherited, "/runtime/node");
  assert.equal(launch.command, "/runtime/node");
  assert.ok(Object.keys(launch.options.env).every(key => key.toUpperCase() !== "CI"));
  assert.equal(inherited.CI, "1");
  assert.equal(launch.options.env.NODE_ENV, "development");
  assert.equal(launch.options.env.BROWSER, "none");
  assert.equal(launch.options.env.EXPO_PUBLIC_API_URL, "http://127.0.0.1:8080");
  assert.equal(launch.args[launch.args.indexOf("--max-workers") + 1], "2");
  assert.equal(launch.options.windowsHide, true);
});

test("shutdown does not wait for exit from a failed spawn or an exited process", async () => {
  const failed = child(); failed.pid = undefined;
  const exited = child(); exited.exitCode = 1;
  await Promise.all([stopLocalChild(failed), stopLocalChild(exited)]);
  assert.deepEqual(failed.messages, []);
  assert.deepEqual(exited.signals, []);
});

test("the backend gets graceful IPC shutdown and all temporary listeners are removed", async () => {
  const backend = child();
  backend.send = (message, callback) => {
    backend.messages.push(message); callback(null);
    queueMicrotask(() => { backend.exitCode = 0; backend.emit("exit", 0); });
  };
  await stopLocalChild(backend);
  assert.deepEqual(backend.messages, [{ type: "shutdown" }]);
  assert.deepEqual(backend.signals, []);
  assert.equal(backend.listenerCount("exit"), 0);
  assert.equal(backend.listenerCount("error"), 0);
});

test("Expo without IPC receives a termination signal", async () => {
  const expo = child({ connected: false });
  await stopLocalChild(expo);
  assert.deepEqual(expo.signals, ["SIGTERM"]);
});

test("a disconnected IPC channel falls back to a termination signal", async () => {
  const backend = child();
  backend.send = (_message, callback) => callback(new Error("IPC disconnected"));
  await stopLocalChild(backend);
  assert.deepEqual(backend.signals, ["SIGTERM"]);
});

test("a child that ignores graceful shutdown is force-stopped after the deadline", async () => {
  const backend = child();
  await stopLocalChild(backend, { timeoutMs: 5 });
  assert.deepEqual(backend.messages, [{ type: "shutdown" }]);
  assert.deepEqual(backend.signals, ["SIGKILL"]);
});
