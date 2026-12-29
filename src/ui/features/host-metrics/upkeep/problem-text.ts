import type { UpkeepProblem } from "../../../../types/host-metrics/upkeep.js";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Why a host did not work out: its own words when it has some. */
export function problemText(
  t: Translate,
  { problem, error }: { problem: UpkeepProblem | null; error: string | null },
): string {
  if (!problem) return "";
  if (problem === "failed" && error) return error;
  const text = t(`jobs.detail.upkeep.problem.${problem}`);
  // It says what to do, like checking a new host key.
  return problem === "unreachable" && error ? `${text}: ${error}` : text;
}

export function needsPassword(problem: UpkeepProblem | null): boolean {
  return problem === "password" || problem === "wrong_password";
}
