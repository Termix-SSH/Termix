import { describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({ hasAccess: true }),
    }),
  },
}));

const { asDockerJob } = await import("../../../features/docker/jobs.js");
const { jobs } = await import("../../../jobs/jobs.js");

const session = { userId: "docker-owner", hostId: 7 } as Parameters<
  typeof asDockerJob
>[0];

describe("Docker work as jobs", () => {
  it("shows a stack action as a job and marks it done", async () => {
    const result = await asDockerJob(
      session,
      "docker-stack",
      { key: "jobs.title.stack.deploy", params: { name: "web" } },
      async () => {
        const running = await jobs.list("docker-owner");
        expect(
          running.find((job) => job.kind === "docker-stack"),
        ).toMatchObject({
          state: "running",
          hostIds: [7],
          title: { key: "jobs.title.stack.deploy" },
        });
        return "ok";
      },
    );
    expect(result).toBe("ok");
    const job = (await jobs.list("docker-owner")).find(
      (entry) => entry.kind === "docker-stack",
    );
    expect(job?.state).toBe("done");
  });

  it("fails the job and passes the error on", async () => {
    await expect(
      asDockerJob(
        session,
        "docker-update",
        { key: "jobs.title.dockerUpdate", params: { name: "abc" } },
        async () => {
          throw new Error("pull failed");
        },
      ),
    ).rejects.toThrow("pull failed");
    const job = (await jobs.list("docker-owner")).find(
      (entry) => entry.kind === "docker-update",
    );
    expect(job).toMatchObject({
      state: "failed",
      detail: { key: "jobs.detail.dockerFailed" },
    });
  });
});
