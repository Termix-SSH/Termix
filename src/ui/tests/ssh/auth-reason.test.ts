import { describe, expect, it } from "vitest";
import { authDialogReasonFor } from "@/ssh/dialogs/auth-reason";

describe("authDialogReasonFor", () => {
  it("says a login is needed when none is saved", () => {
    expect(authDialogReasonFor("missing_secret", "auth_failed")).toBe(
      "required",
    );
  });

  it("takes the server's reason, or else the fallback", () => {
    expect(authDialogReasonFor("auth_failed", "no_keyboard")).toBe(
      "auth_failed",
    );
    expect(authDialogReasonFor("other", "no_keyboard")).toBe("no_keyboard");
    expect(authDialogReasonFor(undefined, "auth_failed")).toBe("auth_failed");
  });
});
