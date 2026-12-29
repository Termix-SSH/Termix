import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const may = vi.hoisted(() => ({ import: true }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => may.import, loaded: true }),
}));

import { ImportHostsButton } from "@/hosts/ImportHostsButton";
import {
  registerAction,
  registerSlotContribution,
  resetActionRegistry,
} from "@/registry/action-registry";

const opened = vi.fn();
function addImport() {
  registerAction("import-export.importApp", opened, {
    permission: "import-export.use",
  });
  registerSlotContribution("hosts.importMenu", {
    actionId: "import-export.importApp",
    titleKey: "import",
  });
}

afterEach(() => {
  cleanup();
  resetActionRegistry();
  may.import = true;
  opened.mockReset();
});

describe("ImportHostsButton", () => {
  it("opens the import", () => {
    addImport();
    render(<ImportHostsButton />);
    fireEvent.click(screen.getByText("hostsPage.import"));
    expect(opened).toHaveBeenCalledOnce();
  });

  it("is not there for who may not import", () => {
    may.import = false;
    addImport();
    render(<ImportHostsButton />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
