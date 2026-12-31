import type { ComponentProps, ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const openTab = vi.hoisted(() => vi.fn());
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/dashboard/LiveSessionsCard", () => ({
  LiveSessionsCard: ({
    children,
  }: {
    children: (row: object, host: object, tabs: object) => ReactNode;
  }) =>
    children(
      { id: "1", hostName: "Mac", protocol: "ard", openedAt: 0 },
      { id: 1 },
      { openTab },
    ),
}));

import { RemoteSessionsCard } from "@/features/remote-desktop/RemoteSessionsCard";

it("opens an Apple Remote Desktop session as one, not as VNC", () => {
  render(
    <RemoteSessionsCard
      {...({ isVisible: true } as ComponentProps<typeof RemoteSessionsCard>)}
    />,
  );
  fireEvent.click(screen.getByText("Mac"));
  expect(openTab).toHaveBeenCalledWith({ id: 1 }, "ard");
});
