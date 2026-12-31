/** Why the login dialog is open. "required" means no password is saved. */
export type AuthDialogReason =
  "no_keyboard" | "auth_failed" | "timeout" | "required";

/** The dialog's reason for what a server asked, else the one given. */
export function authDialogReasonFor(
  serverReason: string | undefined,
  fallback: AuthDialogReason,
): AuthDialogReason {
  if (serverReason === "missing_secret") return "required";
  const known = ["no_keyboard", "auth_failed", "timeout"] as const;
  return known.find((reason) => reason === serverReason) ?? fallback;
}
