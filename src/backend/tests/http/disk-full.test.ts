import fs from "fs";
import { afterEach, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { explainFullDisk } from "../../http/disk-full.js";

afterEach(() => vi.restoreAllMocks());

function answer(status: number, body: unknown, freeBlocks: number) {
  vi.spyOn(fs, "statfsSync").mockReturnValue({
    bavail: freeBlocks,
    bsize: 4096,
  } as never);
  const sent: unknown[] = [];
  const res = {
    statusCode: status,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(value: unknown) {
      sent.push(value);
      return this;
    },
  };
  explainFullDisk({} as Request, res as unknown as Response, () => {});
  res.json(body);
  return { status: res.statusCode, body: sent[0] };
}

it("says the disk is full instead of a plain failure", () => {
  const { status, body } = answer(500, { error: "Login failed" }, 3);
  expect(status).toBe(507);
  expect(body).toMatchObject({
    error: expect.stringContaining("disk of the Termix server is full"),
    code: "SERVER_DISK_FULL",
  });
});

it("leaves every other answer alone", () => {
  const failure = { error: "Login failed" };
  expect(answer(500, failure, 90_000).body).toEqual(failure);
  expect(answer(401, failure, 3)).toEqual({ status: 401, body: failure });
  expect(answer(200, { ok: true }, 3).body).toEqual({ ok: true });
});
