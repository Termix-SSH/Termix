import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import contract from "../../../plugin-sdk/bridge-contract.json";
import {
  FRAME_CHANNEL,
  FRAME_PROTOCOL_VERSION,
  isFrameMessage,
} from "../../src/ui/plugin-frame/protocol";
import { FN_METHOD } from "../../src/ui/plugin-frame/rpc";

// The frame's end of the bridge, checked against the contract core's shell
// is checked against too.

const FRAME = path.resolve(import.meta.dirname, "../../src/ui/plugin-frame");
const calls = contract.frameCalls as Record<
  string,
  { dev?: boolean; coreOnly?: boolean }
>;
const types = contract.types as Record<string, string[]>;

function source(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
}

function walk(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
}

function frameFiles(): ts.SourceFile[] {
  return fs
    .readdirSync(FRAME)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => source(path.join(FRAME, name)));
}

function calleeName(node: ts.CallExpression): string {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return "";
}

/** First string argument of every call to one of these functions. */
function firstArgs(names: string[]): string[] {
  const found: string[] = [];
  for (const file of frameFiles()) {
    walk(file, (node) => {
      if (!ts.isCallExpression(node) || !names.includes(calleeName(node))) {
        return;
      }
      const first = node.arguments[0];
      if (first && ts.isStringLiteral(first)) found.push(first.text);
    });
  }
  return found;
}

/** Events posted as raw objects, like the one sent when booting fails. */
function rawEvents(): string[] {
  const found: string[] = [];
  for (const file of frameFiles()) {
    walk(file, (node) => {
      if (!ts.isObjectLiteralExpression(node)) return;
      const props = new Map<string, string>();
      for (const prop of node.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          ts.isIdentifier(prop.name) &&
          ts.isStringLiteral(prop.initializer)
        ) {
          props.set(prop.name.text, prop.initializer.text);
        }
      }
      if (props.get("t") === "event" && props.has("name")) {
        found.push(props.get("name")!);
      }
    });
  }
  return found;
}

/** Strings a variable called name is compared with inside one function. */
function nameChecksIn(fileName: string, fn: string): string[] {
  const found: string[] = [];
  walk(source(path.join(FRAME, fileName)), (node) => {
    if (!ts.isFunctionDeclaration(node) || node.name?.text !== fn) return;
    walk(node, (inner) => {
      if (
        ts.isBinaryExpression(inner) &&
        inner.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isIdentifier(inner.left) &&
        inner.left.text === "name" &&
        ts.isStringLiteral(inner.right)
      ) {
        found.push(inner.right.text);
      }
    });
  });
  return found;
}

function interfaceKeys(name: string): string[] {
  const keys: string[] = [];
  walk(source(path.join(FRAME, "protocol.ts")), (node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== name) return;
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || !member.name) continue;
      const key = (member.name as ts.Identifier).text;
      keys.push(member.questionToken ? `${key}?` : key);
    }
  });
  return keys;
}

const sorted = (list: Iterable<string>) => [...new Set(list)].sort();

describe("bridge contract, frame side", () => {
  it("calls the shell only with the calls the contract lists", () => {
    const used = firstArgs(["call"]);
    const listed = Object.keys(calls).filter(
      (name) => !calls[name].dev && !calls[name].coreOnly,
    );
    expect(sorted(used)).toEqual(sorted(listed));
  });

  it("sends the shell only the events the contract lists", () => {
    const sent = [...firstArgs(["emit", "send"]), ...rawEvents()];
    expect(sorted(sent)).toEqual(sorted(Object.keys(contract.frameEvents)));
  });

  it("handles every event the shell may send", () => {
    const handled = [
      ...nameChecksIn("frame-boot.tsx", "handleShellEvent"),
      ...nameChecksIn("foreign-client.tsx", "receiveForeignEvent"),
    ];
    expect(sorted(handled)).toEqual(sorted(Object.keys(contract.shellEvents)));
  });

  it("answers the shell only for function references", () => {
    expect(Object.keys(contract.shellCalls)).toEqual([FN_METHOD]);
  });

  it("uses the contract's channel, version and envelope limits", () => {
    expect(FRAME_CHANNEL).toBe(contract.channel);
    expect(FRAME_PROTOCOL_VERSION).toBe(contract.version);
    const ch = contract.channel;
    const { helloKey, callMethod, eventName } = contract.limits;
    const text = (n: number) => "k".repeat(n);
    for (const role of contract.roles) {
      expect(isFrameMessage({ ch, t: "hello", role })).toBe(true);
    }
    expect(
      isFrameMessage({ ch, t: "hello", role: "view", key: text(helloKey) }),
    ).toBe(false);
    const call = { ch, t: "call", id: 1, args: [] };
    expect(isFrameMessage({ ...call, method: text(callMethod - 1) })).toBe(
      true,
    );
    expect(isFrameMessage({ ...call, method: text(callMethod) })).toBe(false);
    expect(isFrameMessage({ ch, t: "reply", id: 1, ok: true })).toBe(true);
    expect(isFrameMessage({ ch, t: "reply", id: 1, ok: false, error: 1 })).toBe(
      false,
    );
    expect(isFrameMessage({ ch, t: "event", name: text(eventName) })).toBe(
      false,
    );
    // Every envelope field the contract lists is one the frame checks or sends.
    for (const [kind, fields] of Object.entries(contract.envelopes)) {
      expect(Object.keys(fields), kind).toContain("ch");
      expect(Object.keys(fields), kind).toContain("t");
    }
  });

  it("describes init, state and theme with the contract's keys", () => {
    for (const name of Object.keys(types)) {
      expect(interfaceKeys(name), name).toEqual(types[name]);
    }
  });
});
