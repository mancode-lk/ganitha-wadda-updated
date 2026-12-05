import { resolve } from "node:path";

export function expoDevelopmentLaunch(root, inheritedEnv = process.env, executable = process.execPath) {
  const env = { ...inheritedEnv, NODE_ENV: "development", APP_VARIANT: "development", BROWSER: "none",
    EXPO_PUBLIC_API_URL: "http://127.0.0.1:8080", EXPO_PUBLIC_ANDROID_API_URL: "http://10.0.2.2:8080",
    EXPO_PUBLIC_GAME_URL: "" };
  // Expo disables Metro reloads in CI. Local development must keep file watching/HMR,
  // even when launched from an automation shell that inherited CI=1.
  for (const key of Object.keys(env)) if (key.toUpperCase() === "CI") delete env[key];
  return {
    command: executable,
    args: [resolve(root, "node_modules/expo/bin/cli"), "start", "--web", "--localhost", "--port", "8081", "--max-workers", "2"],
    options: { cwd: root, stdio: "inherit", windowsHide: true, env },
  };
}

export function stopLocalChild(child, { timeoutMs = 8000 } = {}) {
  return new Promise((done) => {
    // Failed spawns have no PID and need not emit "exit". Waiting for that event
    // previously left shutdown pending after an executable/permission error.
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return done();
    let timer;
    const finish = () => {
      clearTimeout(timer);
      child.removeListener("exit", finish);
      child.removeListener("error", finish);
      done();
    };
    const terminate = (signal) => {
      try { if (!child.kill(signal)) finish(); }
      catch { finish(); }
    };
    child.once("exit", finish);
    child.once("error", finish);
    timer = setTimeout(() => terminate("SIGKILL"), timeoutMs);
    if (child.connected) {
      try { child.send({ type: "shutdown" }, error => { if (error) terminate("SIGTERM"); }); }
      catch { terminate("SIGTERM"); }
    } else terminate("SIGTERM");
  });
}
