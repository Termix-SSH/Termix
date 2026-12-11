import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const { packages } = JSON.parse(fs.readFileSync("package-lock.json"));
const prefix = path.join(process.env.RUNNER_TEMP, "smoke-tools");
const pins = ["playwright-core", "@electron/asar"].map(
  (name) => name + "@" + packages["node_modules/" + name].version,
);
execFileSync(
  process.execPath,
  [
    path.join(
      path.dirname(process.execPath),
      process.platform === "win32"
        ? "node_modules/npm/bin/npm-cli.js"
        : "../lib/node_modules/npm/bin/npm-cli.js",
    ),
    "install",
    "--ignore-scripts",
    "--prefix",
    prefix,
    ...pins,
  ],
  { stdio: "inherit" },
);
