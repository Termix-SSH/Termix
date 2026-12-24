import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  docker: {
    stackHistory: vi.fn(),
    stackVersion: vi.fn(),
    restoreStackVersion: vi.fn(),
  },
  confirm: vi.fn(async () => true),
  toast: { success: vi.fn(), error: vi.fn() },
  phone: false,
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
// A stable t, like the real one, so the load effect runs once.
const translation = vi.hoisted(() => ({
  t: (key: string) => key,
  language: "en",
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => translation,
}));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => mocks.docker,
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => mocks.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mocks.phone }));
vi.mock("@/features/file-manager/components/CodeDiff", () => ({
  CodeDiff: (p: { original: string; modified: string }) => (
    <div>
      diff:{p.original}&gt;{p.modified}
    </div>
  ),
}));

import { HistoryView } from "@/features/docker/stacks/HistoryView";

const version = (id: number) => ({
  id,
  kind: "compose" as const,
  origin: "termix" as const,
  savedBy: `user${id}`,
  createdAt: "2026-12-01T10:00:00.000Z",
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.phone = false;
  mocks.docker.stackHistory.mockResolvedValue({
    canEdit: true,
    versions: [version(2), version(1)],
  });
  mocks.docker.stackVersion.mockResolvedValue({
    ...version(1),
    content: "old",
    current: "new",
  });
  mocks.docker.restoreStackVersion.mockResolvedValue(undefined);
});

afterEach(cleanup);

function open() {
  const props = { onBack: vi.fn(), onRestored: vi.fn() };
  render(
    <HistoryView
      sessionId="s"
      name="web"
      composeFile="compose.yaml"
      {...props}
    />,
  );
  return props;
}

describe("HistoryView", () => {
  it("compares the version before the file now and restores it", async () => {
    const { onRestored } = open();
    await screen.findByText(/diff:old/);
    expect(mocks.docker.stackVersion).toHaveBeenCalledWith("s", "web", 1);

    fireEvent.click(screen.getByText("docker.stacks.history.restore"));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith("compose"));
    expect(mocks.docker.restoreStackVersion).toHaveBeenCalledWith(
      "s",
      "web",
      1,
    );
  });

  it("closes an open version first on a phone", async () => {
    mocks.phone = true;
    const { onBack } = open();
    fireEvent.click(await screen.findByText("user1"));
    await screen.findByText(/diff:old/);

    expect(screen.getAllByText("common.back")).toHaveLength(1);
    fireEvent.click(screen.getByText("common.back"));
    expect(onBack).not.toHaveBeenCalled();

    await screen.findByText("user2");
    fireEvent.click(screen.getByText("common.back"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
