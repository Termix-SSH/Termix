import { describe, expect, it } from "vitest";
import { cleanProgramMessage } from "../../../../../../types/ssh-terminal/program-message";
import {
  readFolderUrl,
  readOsc777,
  readOsc9,
  readOsc99,
  readPlainFolder,
  readPromptMark,
} from "../../../../../features/ssh-terminal/terminal/shell/osc";

describe("command marks", () => {
  it.each([
    ["A", { kind: "prompt" }],
    ["A;cl=m;aid=12", { kind: "prompt" }],
    ["B", { kind: "input" }],
    ["C", { kind: "output" }],
    ["C;ls -la", { kind: "output" }],
    ["D", { kind: "end", exit: null }],
    ["D;0", { kind: "end", exit: 0 }],
    ["D;127;aid=3", { kind: "end", exit: 127 }],
    ["D;-1073741510", { kind: "end", exit: -1073741510 }],
  ])("reads %s", (data, mark) => expect(readPromptMark(data)).toEqual(mark));

  it.each(["D;<b>1</b>", "D;1e9", "D;99999999999999", "D; 1", "D;NaN"])(
    "takes no exit code from %s",
    (data) => {
      expect(readPromptMark(data)).toEqual({ kind: "end", exit: null });
    },
  );

  it.each(["", ";", "a", "AA", "E;ls;nonce", "P;Cwd=/", "x".repeat(1e6)])(
    "ignores anything else",
    (data) => expect(readPromptMark(data)).toBeNull(),
  );
});

describe("folders", () => {
  it.each([
    ["file://web-01/srv/app", "web-01", "/srv/app"],
    ["file:///srv/app", "", "/srv/app"],
    ["file://Web-01.LAN/", "web-01.lan", "/"],
    ["file://h/a%20b/%C3%A9", "h", "/a b/é"],
    ["file://h/a b/é;x", "h", "/a b/é;x"],
    ["file://h/100%/50%25", "h", "/100%/50%25"],
    ["file://h/C:/Users/me", "h", "/C:/Users/me"],
  ])("reads %s", (data, host, path) => {
    expect(readFolderUrl(data)).toEqual({ host, path });
  });

  it.each([
    "",
    "/srv/app",
    "http://h/srv",
    "file:/srv",
    "file://h",
    "file://user@h/srv",
    "file://h:22/srv",
    "file://$(id)/srv",
    "file://h//server/share",
    "file://h/%2Fserver/share",
    "file://h/a%0Arm -rf",
    "file://h/a%00b",
    "file://h/a%1b[31m",
    "file://h/a%C2%9Bb",
    `file://h/${"a".repeat(2000)}`,
    `file://h/${"a".repeat(1e6)}`,
    `file://${"h".repeat(300)}/a`,
  ])("refuses %s", (data) => expect(readFolderUrl(data)).toBeNull());

  it.each([
    ["C:\\Users\\me", "/C:/Users/me"],
    ['"C:\\Program Files"', "/C:/Program Files"],
    ["C:\\", "/C:/"],
    ["C:", "/C:/"],
    ["/home/me", "/home/me"],
  ])("reads %s from a Windows shell", (data, path) => {
    expect(readPlainFolder(data)).toEqual({ host: "", path });
  });

  it.each([
    "\\\\evil\\share",
    "//evil/share",
    "C:relative",
    "relative",
    "..",
    "CC:\\x",
    "C:\\a\nb",
    "HKLM:\\Software",
  ])("refuses %s from a Windows shell", (data) => {
    expect(readPlainFolder(data)).toBeNull();
  });
});

describe("messages", () => {
  it("reads iTerm's OSC 9", () => {
    expect(readOsc9("Build done")).toEqual({ message: "Build done" });
    expect(readOsc9("3 tests failed")).toEqual({ message: "3 tests failed" });
  });

  it("does not take ConEmu's commands for a message", () => {
    expect(readOsc9("4;1;50")).toBeNull();
    expect(readOsc9("4")).toBeNull();
    expect(readOsc9("1;100")).toBeNull();
    expect(readOsc9("9;C:\\Users")).toEqual({
      folder: { host: "", path: "/C:/Users" },
    });
    expect(readOsc9("9;\\\\evil\\share")).toEqual({ folder: null });
  });

  it("reads OSC 777", () => {
    expect(readOsc777("notify;Deploy;All good; really")).toBe(
      "Deploy: All good; really",
    );
    expect(readOsc777("notify;Deploy")).toBe("Deploy");
    expect(readOsc777("notify;;Body")).toBe("Body");
    expect(readOsc777("notify;;")).toBeNull();
    expect(readOsc777("preexec;ls")).toBeNull();
  });

  it("reads a simple OSC 99", () => {
    expect(readOsc99(";Hello")).toBe("Hello");
    expect(readOsc99("i=1:p=body;Hello")).toBe("Hello");
    expect(readOsc99("e=1;SMOpbGxv")).toBe("Héllo");
    expect(readOsc99("e=1;%%%")).toBeNull();
    expect(readOsc99("i=1:d=0;Part")).toBeNull();
    expect(readOsc99("p=icon;abc")).toBeNull();
    expect(readOsc99("p=?;")).toBeNull();
    expect(readOsc99("no separator")).toBeNull();
  });

  it("leaves nothing that could dress a message up", () => {
    expect(cleanProgramMessage("a\r\n\x1b[31mb\u009bc\td")).toBe("a [31mb c d");
    expect(cleanProgramMessage("ok\u202egnp.exe\u200b\u2066")).toBe(
      "okgnp.exe",
    );
    expect(cleanProgramMessage("[Sign in](https://evil.example)")).toBe(
      "[Sign in] (https://evil.example)",
    );
    expect(cleanProgramMessage(" \u200b\n ")).toBe("");
    const long = cleanProgramMessage("😀".repeat(5000));
    expect([...long]).toHaveLength(200);
    expect(long.endsWith("😀…")).toBe(true);
  });
});
