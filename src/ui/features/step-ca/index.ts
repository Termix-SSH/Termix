import type { TermixApp } from "@/app-api";

// Step CA only serves its old sign-in callback now; SSH Certificates draws
// everything else.
export function activate(_app: TermixApp): void {}
