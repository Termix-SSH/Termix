import { describe, expect, it } from "vitest";
import {
  deployKeyCommand,
  filterCredentials,
  kindOf,
} from "@/credential/credential-columns";
import type { Credential } from "@/types/ui-types";

const make = (extra: Partial<Credential>) =>
  ({
    id: "1",
    name: "x",
    username: "",
    tags: [],
    type: "password",
    ...extra,
  }) as unknown as Credential;

describe("kindOf", () => {
  it("tells password, key and certificate apart", () => {
    expect(kindOf(make({ type: "password" }))).toBe("password");
    expect(kindOf(make({ type: "key" }))).toBe("key");
    expect(kindOf(make({ type: "key", certPublicKey: "cert" }))).toBe(
      "certificate",
    );
  });

  it("says when there is no password to sign in with", () => {
    expect(kindOf(make({ type: "password", hasPassword: false }))).toBe("ask");
    expect(kindOf(make({ type: "password", hasPassword: true }))).toBe(
      "password",
    );
  });
});

describe("filterCredentials", () => {
  const list = [
    make({ id: "1", name: "Web", username: "root", tags: ["prod"] }),
    make({ id: "2", name: "db", folder: "Data", type: "key" }),
    make({ id: "3", name: "nas", description: "Backup box" }),
  ];
  const ids = (query: string) =>
    filterCredentials(list, query).map((item) => item.id);

  it("returns everything for an empty search", () => {
    expect(ids("  ")).toEqual(["1", "2", "3"]);
  });

  it("matches name, user, kind, folder, description and tags", () => {
    expect(ids("web")).toEqual(["1"]);
    expect(ids("ROOT")).toEqual(["1"]);
    expect(ids("prod")).toEqual(["1"]);
    expect(ids("data")).toEqual(["2"]);
    expect(ids("backup")).toEqual(["3"]);
    expect(ids("key")).toEqual(["2"]);
  });

  it("does not throw when name, username or tags are missing or not strings", () => {
    const incomplete = [
      make({
        id: "4",
        name: null as unknown as string,
        username: undefined as unknown as string,
        tags: [null, "ops"] as unknown as string[],
      }),
      make({
        id: "5",
        name: "safe",
        tags: null as unknown as string[],
      }),
    ];
    expect(filterCredentials(incomplete, "ops").map((i) => i.id)).toEqual([
      "4",
    ]);
    expect(filterCredentials(incomplete, "safe").map((i) => i.id)).toEqual([
      "5",
    ]);
  });
});

describe("deployKeyCommand", () => {
  it("quotes the key so its comment cannot run anything", () => {
    const command = deployKeyCommand(" ssh-ed25519 AAAA me'; rm -rf ~ ");
    expect(command).toContain("echo 'ssh-ed25519 AAAA me'\\''; rm -rf ~'");
    expect(command.startsWith("mkdir -p ~/.ssh && chmod 700 ~/.ssh")).toBe(
      true,
    );
  });
});
