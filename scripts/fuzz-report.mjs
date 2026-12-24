// What a fuzz run (fuzz.yml) says in public: each target that passed with its
// seed, and only the name of one that did not. The inputs, errors and their
// seeds stay in the folder, which the workflow encrypts.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** `summary` is summary.jsonl, `status` what the test runner ended with. */
export function fuzzReport(summary, status) {
  const results = summary
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const broke = results.filter((result) => !result.ok);
  const lines = results.map((result) =>
    result.ok
      ? `- ${result.name}: passed, ${result.runs} runs, seed ${result.seed}`
      : `- ${result.name}: FAILED`,
  );
  const ok = status === 0 && results.length > 0 && broke.length === 0;
  if (!ok && broke.length === 0) {
    lines.push("The run failed outside a target.");
  }
  if (!ok) {
    lines.push(
      "",
      "The input, the error and the log are in this run's encrypted artifact.",
    );
  }
  return { ok, text: ["### Fuzzing", "", ...lines, ""].join("\n") };
}

function main([folder, status]) {
  const file = path.join(folder, "summary.jsonl");
  const summary = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const report = fuzzReport(summary, Number(status));
  console.log(report.text);
  process.exitCode = report.ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2));
}
