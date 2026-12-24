import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  rollbacks: vi.fn(async () => ({
    rollbacks: [
      {
        name: "web",
        image: "nginx",
        oldImage: "sha256:1",
        compose: false,
        updatedAt: Date.now(),
        expiresAt: Date.now() + 1000,
      },
    ],
  })),
  restoreRollback: vi.fn(async () => ({ success: true })),
  forgetRollback: vi.fn(async () => ({ success: true })),
}));
const confirm = vi.hoisted(() => vi.fn(async (_options: unknown) => true));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/docker/docker-api", () => ({ useDockerApi: () => api }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));

import { RollbackBand } from "@/features/docker/rollback";
import { useRollbacks } from "@/features/docker/use-rollbacks";

const changed = vi.fn();

function Band() {
  const rollbacks = useRollbacks("s1", true, changed);
  return <RollbackBand name="web" rollbacks={rollbacks} />;
}

beforeEach(() => {
  api.restoreRollback.mockClear();
});

it("goes back after warning about the volume data", async () => {
  render(<Band />);
  fireEvent.click(await screen.findByText("docker.rollback.goBack"));
  await waitFor(() =>
    expect(api.restoreRollback).toHaveBeenCalledWith("s1", "web"),
  );
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      description: "docker.rollback.volumeWarning",
    }),
  );
  await waitFor(() => expect(changed).toHaveBeenCalled());
});

it("drops the old image when the user says it is fine", async () => {
  render(<Band />);
  fireEvent.click(await screen.findByText("docker.rollback.fine"));
  await waitFor(() =>
    expect(api.forgetRollback).toHaveBeenCalledWith("s1", "web"),
  );
  expect(api.restoreRollback).not.toHaveBeenCalled();
});
