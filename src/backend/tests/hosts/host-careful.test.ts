import { describe, expect, it } from "vitest";
import { bulkColumns } from "../../hosts/bulk-edit.js";
import { editedHostColumns, newHostColumns } from "../../hosts/host-columns.js";
import {
  sanitizeHostForRecipient,
  transformHostResponse,
} from "../../hosts/host-normalizers.js";
import { getEntity } from "../../plugins/sync-registry.js";
import { registerCoreSyncEntities } from "../../sync/entities.js";

const base = { ip: "10.0.0.1", port: 22, username: "root" };
const noLogins = {} as Parameters<typeof newHostColumns>[3];

const columnsOf = (result: ReturnType<typeof newHostColumns>) => {
  if ("error" in result) throw new Error(result.error);
  return result.columns;
};
const edited = (body: Record<string, unknown>) =>
  columnsOf(editedHostColumns("u", "1", body as never, undefined, noLogins));

describe("the careful mark on a host write", () => {
  it("is off unless a create sets it", () => {
    const create = (body: Record<string, unknown>) =>
      columnsOf(newHostColumns("u", body as never, null, noLogins)).careful;
    expect(create({ ...base, careful: true })).toBe(true);
    expect(create(base) ?? false).toBe(false);
  });

  it("is left alone by a save from an old client", () => {
    expect(edited(base).careful).toBeUndefined();
    expect(edited({ ...base, careful: true }).careful).toBe(true);
    expect(edited({ ...base, careful: false }).careful).toBe(false);
  });
});

describe("the careful mark on a host read", () => {
  it("shows for everyone the host is shared with", () => {
    const host = transformHostResponse({
      ...base,
      id: 1,
      tags: "",
      careful: true,
    });
    expect(host.careful).toBe(true);
    for (const level of ["connect", "view", "edit"] as const) {
      expect(sanitizeHostForRecipient(host, level).careful, level).toBe(true);
    }
  });
});

describe("the careful mark in a bulk edit", () => {
  it("goes on and off", () => {
    for (const careful of [true, false]) {
      expect(
        bulkColumns({ careful } as never, { ...base, id: 1 } as never, true),
      ).toMatchObject({ columns: { careful } });
    }
  });
});

describe("the careful mark in sync", () => {
  registerCoreSyncEntities();
  const replace = (next: Record<string, unknown>) =>
    getEntity("hosts")?.onReplace?.(
      {
        careful: true,
        defaultOverrides: JSON.stringify({ core: ["careful"] }),
      },
      next,
    );

  it("stays the host's own when an old device sends the host", () => {
    const kept = replace({ defaultOverrides: '{"core":["username"]}' });
    expect(kept).toMatchObject({
      defaultOverrides: '{"core":["careful","username"]}',
    });
    expect(kept).not.toHaveProperty("careful");
  });

  it("follows a device that knows the mark", () => {
    expect(
      replace({ careful: false, defaultOverrides: '{"core":[]}' }),
    ).not.toHaveProperty("defaultOverrides");
  });
});
