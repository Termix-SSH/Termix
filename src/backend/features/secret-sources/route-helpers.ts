import type { Request, Response } from "express";
import type { SourceDeps } from "./resolver.js";

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Sorts a failed lookup into what the person can do about it. */
export function referenceFailure(
  message: string,
): "not_found" | "denied" | "connection" | "locked" {
  if (/vault for this login is locked/i.test(message)) return "locked";
  if (
    /HTTP 40[13]\b|forbidden|unauthori[sz]ed|permission|access ?denied|UnrecognizedClient|InvalidSignature|ExpiredToken|password or key file/i.test(
      message,
    )
  ) {
    return "denied";
  }
  if (
    /HTTP 404\b|not found|ResourceNotFound|no such|does not exist|no field|no item/i.test(
      message,
    )
  ) {
    return "not_found";
  }
  return "connection";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Secret sources are credentials, so they follow core's credential
// permissions. ctx.rbac.require only takes this plugin's own names.
export const credentialGuard =
  (ctx: SourceDeps["ctx"]) =>
  (action: "view" | "create" | "edit" | "delete") =>
  (req: Request, res: Response, next: () => void) => {
    ctx.rbac
      .has(`credentials.${action}`)
      .then((allowed) => {
        if (allowed) next();
        else {
          res.status(403).json({
            error: "Insufficient permissions",
            required: `credentials.${action}`,
          });
        }
      })
      .catch((error) => {
        ctx.log.error("Failed to check credential permissions", error);
        res.status(500).json({ error: "Failed to check permissions" });
      });
  };
