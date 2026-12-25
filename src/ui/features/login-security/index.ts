import type { TermixApp } from "@/app-api";

// The backend holds the rules. Core draws the idle notice (IdleSignOut), the
// connect check (ConnectVerifyPrompt) and the settings.
export function activate(_app: TermixApp): void {}
