import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PermissionsDialog } from "@/features/file-manager/components/PermissionsDialog";

vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
afterEach(cleanup);

describe("PermissionsDialog", () => {
  it.each([
    ["drwxr-xr-x", "755"],
    ["lrwxrwxrwx", "777"],
    ["-rw-r-----", "640"],
    ["drwxrwsr-t", "775"],
    ["0700", "700"],
  ])("shows %s as %s", (permissions, octal) => {
    render(
      <PermissionsDialog
        open
        file={{ name: "a", path: "/a", type: "directory", permissions }}
        onOpenChange={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    expect(screen.getByDisplayValue(octal)).toBeTruthy();
  });
});
