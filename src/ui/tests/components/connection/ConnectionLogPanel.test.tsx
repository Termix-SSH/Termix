import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { ConnectionLogPanel } from "../../../components/connection/ConnectionLogPanel";
import { ConnectionLogProvider } from "../../../ssh/connection-log/ConnectionLogContext";

afterEach(cleanup);

describe("ConnectionLogPanel", () => {
  it("lets keyboard users focus and scroll the log", () => {
    render(
      <ConnectionLogProvider>
        <ConnectionLogPanel
          isConnecting
          isConnected={false}
          hasConnectionError={false}
        />
      </ConnectionLogProvider>,
    );
    const log = screen.getByRole("region", {
      name: "sshAuth.connectionLogTitle",
    });
    expect(log.getAttribute("tabindex")).toBe("0");
  });
});
