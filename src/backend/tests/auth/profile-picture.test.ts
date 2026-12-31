import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { TestSqliteDatabase } from "../database/repositories/test-support.js";
import { UserPictureRepository } from "../../database/repositories/user-picture-repository.js";

const h = vi.hoisted(() => ({
  repository: null as unknown,
  published: [] as string[],
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserPictureRepository: () => h.repository,
}));
vi.mock("../../http/user-events.js", () => ({
  userEvents: {
    publishAll: (userId: string) => h.published.push(userId),
  },
}));

const { shrinkPicture, syncProfilePicture, removeProfilePicture } =
  await import("../../auth/profile-picture.js");

let adapter: TestSqliteDatabase;
let repository: UserPictureRepository;

const picture = (red: number, size = 400) =>
  sharp({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: { r: red, g: 0, b: 0 },
    },
  })
    .png()
    .toBuffer();

beforeEach(async () => {
  adapter = new TestSqliteDatabase();
  repository = new UserPictureRepository(await adapter.connect());
  await adapter.exec(
    "INSERT INTO users (id, username, password_hash) VALUES ('u1', 'alice', 'hash')",
  );
  h.repository = repository;
  h.published = [];
});

afterEach(async () => {
  await adapter.close();
});

describe("shrinkPicture", () => {
  it("turns a large picture into a small square WebP", async () => {
    const image = await shrinkPicture(await picture(200));
    const meta = await sharp(image!).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 128, 128]);
  });

  it.each(["jpeg", "gif", "webp"] as const)("reads %s", async (format) => {
    const source = sharp(await picture(10, 32));
    const bytes = await source[format]().toBuffer();
    expect(await shrinkPicture(bytes)).not.toBeNull();
  });

  it("refuses SVG, other files and a broken image", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8"/>';
    expect(await shrinkPicture(Buffer.from(svg))).toBeNull();
    expect(
      await shrinkPicture(Buffer.from(`<?xml version="1.0"?>${svg}`)),
    ).toBeNull();
    expect(await shrinkPicture(Buffer.from("<html></html>"))).toBeNull();
    const cut = (await picture(1)).subarray(0, 24);
    expect(await shrinkPicture(cut)).toBeNull();
  });

  it("refuses an image with far too many pixels", async () => {
    expect(await shrinkPicture(await picture(1, 5000))).toBeNull();
  });
});

describe("syncProfilePicture", () => {
  it("stores the picture and tells the user's windows once", async () => {
    const bytes = await picture(200);
    await syncProfilePicture("u1", "1", async () => bytes);
    await syncProfilePicture("u1", "1", async () => bytes);

    expect((await repository.findByUserId("u1"))?.provider).toBe("1");
    expect(h.published).toEqual(["u1"]);
  });

  it("follows a changed picture", async () => {
    await syncProfilePicture("u1", "1", async () => picture(200));
    const before = (await repository.findByUserId("u1"))?.etag;
    await syncProfilePicture("u1", "1", async () => picture(20));
    expect((await repository.findByUserId("u1"))?.etag).not.toBe(before);
  });

  it("removes it when the claim is gone or is not a picture", async () => {
    await syncProfilePicture("u1", "1", async () => picture(200));
    await syncProfilePicture("u1", "1", null);
    expect(await repository.findByUserId("u1")).toBeNull();

    await syncProfilePicture("u1", "1", async () => picture(200));
    await syncProfilePicture("u1", "1", async () => Buffer.from("<svg/>"));
    expect(await repository.findByUserId("u1")).toBeNull();
  });

  it("leaves another sign in's picture alone", async () => {
    await syncProfilePicture("u1", "1", async () => picture(200));
    await syncProfilePicture("u1", "2", null);
    expect(await repository.findByUserId("u1")).not.toBeNull();
    await removeProfilePicture("u1");
    expect(await repository.findByUserId("u1")).toBeNull();
  });

  it("keeps the old picture when the fetch fails, without throwing", async () => {
    await syncProfilePicture("u1", "1", async () => picture(200));
    await expect(
      syncProfilePicture("u1", "1", async () => {
        throw new Error("timed out");
      }),
    ).resolves.toBeUndefined();
    expect(await repository.findByUserId("u1")).not.toBeNull();
  });
});
