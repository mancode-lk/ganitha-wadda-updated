import { readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

async function check(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) await check(file);
    else if (file.endsWith(".js")) {
      const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit", windowsHide: true });
      if (result.status !== 0) throw new Error("Syntax check failed");
    }
  }
}
await check(resolve("src"));
await import("../src/app.js");
console.log("Backend syntax and module imports passed; no server or database was started.");
