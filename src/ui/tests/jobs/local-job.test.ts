import { expect, it } from "vitest";
import { asLocalJob, jobsStore } from "@/jobs";

it("tracks a request through completion and returns its result", async () => {
  let finish!: (value: number) => void;
  const result = asLocalJob(
    "jobs.title.hostImport",
    () =>
      new Promise<number>((resolve) => {
        finish = resolve;
      }),
  );
  const running = jobsStore()
    .list()
    .find((job) => job.title.key === "jobs.title.hostImport");
  expect(running?.state).toBe("running");
  finish(7);
  await expect(result).resolves.toBe(7);
  expect(
    jobsStore()
      .list()
      .find((job) => job.id === running?.id)?.state,
  ).toBe("done");
});

it("ends a failed job and preserves the request error", async () => {
  const error = new Error("request failed");
  await expect(
    asLocalJob("jobs.title.restore", async () => {
      throw error;
    }),
  ).rejects.toBe(error);
  expect(
    jobsStore()
      .list()
      .find((job) => job.title.key === "jobs.title.restore")?.state,
  ).toBe("failed");
});
