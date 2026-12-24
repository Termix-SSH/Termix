import React from "react";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContainerStateBadge } from "@/features/docker/containers/ContainerStateBadge";
import { containerStateLabel } from "@/features/docker/containers/state-label";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => `t:${key}` }),
}));

describe("container state words", () => {
  const t = (key: string) => `t:${key}`;

  it("uses the translated word for known states", () => {
    expect(containerStateLabel("running", t)).toBe("t:docker.stateRunning");
    expect(containerStateLabel("Exited", t)).toBe("t:docker.stateExited");
    expect(containerStateLabel("unhealthy", t)).toBe("t:docker.stateUnhealthy");
  });

  it("starts an unknown state with a capital", () => {
    expect(containerStateLabel("migrating", t)).toBe("Migrating");
    expect(containerStateLabel("", t)).toBe("");
  });

  it("draws a pill in the state's tone, or the text it is given", () => {
    const { container, rerender } = render(
      <ContainerStateBadge state="running" title="Up 2 hours" />,
    );
    const badge = container.querySelector("[data-slot=badge]");
    expect(badge?.textContent).toBe("t:docker.stateRunning");
    expect(badge?.className).toContain("rounded-pill");
    expect(badge?.className).toContain("text-ok");
    expect(container.firstElementChild?.getAttribute("title")).toBe(
      "Up 2 hours",
    );
    rerender(<ContainerStateBadge state="exited">Working</ContainerStateBadge>);
    expect(container.textContent).toBe("Working");
  });
});
