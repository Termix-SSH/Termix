import { describe, expect, it } from "vitest";
import { editedHostColumns, newHostColumns } from "../../hosts/host-columns.js";
import {
  sanitizeHostForRecipient,
  transformHostResponse,
} from "../../hosts/host-normalizers.js";

const base = { ip: "10.0.0.1", port: 22, username: "root" };
const noLogins = {} as Parameters<typeof newHostColumns>[3];
const fields = [{ name: "rack", value: "A1" }];

const columnsOf = (result: ReturnType<typeof newHostColumns>) => {
  if ("error" in result) throw new Error(result.error);
  return result.columns;
};

describe("custom fields on a host write", () => {
  it("stores them as JSON on create and edit", () => {
    const body = { ...base, customFields: fields };
    const json = JSON.stringify(fields);
    expect(
      columnsOf(newHostColumns("u", body, null, noLogins)).customFields,
    ).toBe(json);
    expect(
      columnsOf(editedHostColumns("u", "1", body, undefined, noLogins))
        .customFields,
    ).toBe(json);
  });

  it("keeps the stored ones when an older app leaves them out", () => {
    const columns = columnsOf(
      editedHostColumns("u", "1", base, undefined, noLogins),
    );
    expect(columns).not.toHaveProperty("customFields");
  });

  it("clears them with an empty list", () => {
    const columns = columnsOf(
      editedHostColumns(
        "u",
        "1",
        { ...base, customFields: [] },
        undefined,
        noLogins,
      ),
    );
    expect(columns.customFields).toBeNull();
  });

  it("refuses a value that could type keys into a terminal", () => {
    expect(
      newHostColumns(
        "u",
        { ...base, customFields: [{ name: "a", value: "x\nrm" }] },
        null,
        noLogins,
      ),
    ).toEqual({ error: "Invalid custom fields: value" });
  });
});

describe("custom fields on a host read", () => {
  const stored = {
    ...base,
    id: 1,
    tags: "",
    customFields: JSON.stringify(fields),
  };

  it("answers with the list", () => {
    expect(transformHostResponse(stored).customFields).toEqual(fields);
    expect(
      transformHostResponse({ ...stored, customFields: null }).customFields,
    ).toEqual([]);
  });

  it("shows them to a viewer, not to someone who can only connect", () => {
    const host = transformHostResponse(stored);
    expect(sanitizeHostForRecipient(host, "view").customFields).toEqual(fields);
    expect(sanitizeHostForRecipient(host, "connect")).not.toHaveProperty(
      "customFields",
    );
  });
});
