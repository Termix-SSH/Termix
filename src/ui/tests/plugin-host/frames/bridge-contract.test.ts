import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import contract from "../../../../../packages/plugin-sdk/bridge-contract.json";
import type { PluginSummary } from "@/api/plugins-api";

// The shell's end of the bridge, checked against the contract the plugin kit
// is checked against too.

const mocks = vi.hoisted(() => ({
  // Bytes from this page's own ArrayBuffer, as in a browser. A JSON answer is
  // encoded again by Node's TextEncoder, whose buffers jsdom can't tell apart.
  request: vi.fn(async () => ({
    status: 200,
    data: new ArrayBuffer(2),
    headers: { "content-type": "application/octet-stream" },
  })),
  post: vi.fn(async (_url: string, body?: { ids: string[] }) => ({
    data: {
      tokens: Object.fromEntries(
        (body?.ids ?? []).map((id) => [
          id,
          { token: "frame-token", expiresIn: 300 },
        ]),
      ),
    },
  })),
}));
vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/main-axios")>()),
  authApi: { request: mocks.request, post: mocks.post },
}));
vi.mock("@/auth/StepUpPrompt", () => ({ requestStepUp: async () => true }));
vi.mock("@/api/ssh-host-management-api", () => ({
  getSSHHosts: async () => [{ id: 7, name: "box" }],
}));
vi.mock("@/api/open-tabs-api", () => ({ patchOpenTab: async () => {} }));
vi.mock("@/diagnostics/open-diagnostics", () => ({
  openDiagnostics: () => {},
}));
vi.mock("@/plugin-host/frames/download-link", () => ({
  startPluginDownload: async () => {},
}));

import {
  connectFrame,
  resetFrameConnections,
} from "@/plugin-host/frames/frame-connection";
import { dropFrameToken } from "@/plugin-host/frames/frame-token";
import {
  resetPluginStore,
  setPluginSummaries,
} from "@/plugin-host/plugin-store";
import {
  resetSharedState,
  setSharedState,
  setTabActivator,
} from "@/plugin-host/frames/frame-state";
import { registerTabType, resetTabTypes } from "@/shell/tab-registry";
import {
  resetShellBridge,
  setShellCallbacks,
  setShellHosts,
} from "@/plugin-host/shell-bridge";
import {
  FRAME_CHANNEL,
  FRAME_PROTOCOL_VERSION,
  isFrameMessage,
} from "@/plugin-frame/protocol";
import { FN_METHOD } from "@/plugin-frame/rpc";

type Shape = string | Shape[] | { [key: string]: Shape };
interface CallSpec {
  in: Shape[];
  out: Shape;
  afterClick?: boolean;
  capability?: string;
  /** What the shell answers instead of refusing, without the capability. */
  withoutCapability?: Shape;
  dev?: boolean;
}

const calls = contract.frameCalls as Record<string, CallSpec>;
const types = contract.types as Record<string, string[]>;
const ROOT = path.resolve(import.meta.dirname, "../../../../..");
const HOST = path.join(ROOT, "src/ui/plugin-host");

/** Why a value does not fit a shape, or null when it fits. */
function misfit(shape: Shape, value: unknown, at = "value"): string | null {
  if (Array.isArray(shape)) {
    const fits = shape.some((one) => misfit(one, value, at) === null);
    return fits ? null : `${at} fits none of ${JSON.stringify(shape)}`;
  }
  if (typeof shape === "object") {
    if (!value || typeof value !== "object") return `${at} is not an object`;
    for (const [key, inner] of Object.entries(shape)) {
      const optional = key.endsWith("?");
      const name = optional ? key.slice(0, -1) : key;
      const item = (value as Record<string, unknown>)[name];
      if (item === undefined && optional) continue;
      const bad = misfit(inner, item, `${at}.${name}`);
      if (bad) return bad;
    }
    return null;
  }
  if (types[shape]) {
    if (!value || typeof value !== "object") return `${at} is not ${shape}`;
    for (const key of types[shape]) {
      if (key.endsWith("?")) continue;
      if (!(key in value)) return `${at} has no ${key}`;
    }
    return null;
  }
  const fits = shape.split("|").some((atom) => {
    switch (atom) {
      case "any":
        return true;
      case "never":
        return false;
      case "null":
        return value === null;
      case "array":
        return Array.isArray(value);
      case "object":
        return !!value && typeof value === "object" && !Array.isArray(value);
      case "blob":
        return value instanceof Blob;
      case "arraybuffer":
        return Object.prototype.toString.call(value) === "[object ArrayBuffer]";
      default:
        return typeof value === atom;
    }
  });
  return fits ? null : `${at} is not ${shape}`;
}

/** Whether arguments fit a call's input shapes. */
function argsMisfit(spec: CallSpec, args: unknown[]): string | null {
  for (let i = 0; i < spec.in.length; i++) {
    const shape = spec.in[i];
    if (shape === "...any") return null;
    const optional = typeof shape === "string" && shape.endsWith("?");
    if (args[i] === undefined && optional) continue;
    const bad = misfit(
      optional ? (shape as string).slice(0, -1) : shape,
      args[i],
      `args[${i}]`,
    );
    if (bad) return bad;
  }
  return args.length > spec.in.length ? "too many args" : null;
}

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

/** Case labels of the switch statements in one function. */
function caseLabels(file: string, fn: string): string[] {
  const labels: string[] = [];
  walk(source(file), (node) => {
    if (!ts.isFunctionDeclaration(node) || node.name?.text !== fn) return;
    walk(node, (inner) => {
      if (ts.isCaseClause(inner) && ts.isStringLiteral(inner.expression)) {
        labels.push(inner.expression.text);
      }
    });
  });
  return labels;
}

/** Strings a variable called name is compared with. */
function nameChecks(file: string): string[] {
  const found: string[] = [];
  walk(source(file), (node) => {
    if (!ts.isBinaryExpression(node)) return;
    const kind = node.operatorToken.kind;
    if (
      kind !== ts.SyntaxKind.EqualsEqualsEqualsToken &&
      kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken
    ) {
      return;
    }
    if (
      ts.isIdentifier(node.left) &&
      node.left.text === "name" &&
      ts.isStringLiteral(node.right)
    ) {
      found.push(node.right.text);
    }
  });
  return found;
}

/** First string argument of every call to one of these functions. */
function firstArgs(file: string, names: string[]): string[] {
  const found: string[] = [];
  walk(source(file), (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    const name = ts.isIdentifier(callee)
      ? callee.text
      : ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : "";
    const first = node.arguments[0];
    if (names.includes(name) && first && ts.isStringLiteral(first)) {
      found.push(first.text);
    }
  });
  return found;
}

function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

const sorted = (list: Iterable<string>) => [...new Set(list)].sort();

function interfaceKeys(file: string, name: string): string[] {
  const keys: string[] = [];
  walk(source(file), (node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== name) return;
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || !member.name) continue;
      const key = (member.name as ts.Identifier).text;
      keys.push(member.questionToken ? `${key}?` : key);
    }
  });
  return keys;
}

describe("bridge contract, shell side", () => {
  it("handles exactly the calls the contract lists", () => {
    const handled = caseLabels(
      path.join(HOST, "frames/frame-connection.ts"),
      "handleCall",
    );
    expect(sorted(handled)).toEqual(sorted(Object.keys(calls)));
  });

  it("handles exactly the frame events the contract lists", () => {
    const frames = path.join(HOST, "frames");
    const handled = [
      ...caseLabels(path.join(frames, "frame-connection.ts"), "handleEvent"),
      ...nameChecks(path.join(frames, "PluginFrameView.tsx")),
      ...nameChecks(path.join(frames, "frame-plugins.tsx")),
      ...nameChecks(path.join(frames, "foreign-views.tsx")),
    ];
    expect(sorted(handled)).toEqual(sorted(Object.keys(contract.frameEvents)));
  });

  it("sends frames only the events the contract lists", () => {
    const sent = files(HOST).flatMap((file) =>
      firstArgs(file, ["emit", "broadcastToFrames"]),
    );
    expect(sorted(sent)).toEqual(sorted(Object.keys(contract.shellEvents)));
  });

  it("calls into a frame only by function reference", () => {
    expect(Object.keys(contract.shellCalls)).toEqual([FN_METHOD]);
  });

  it("uses the contract's channel, version and envelope limits", () => {
    expect(FRAME_CHANNEL).toBe(contract.channel);
    expect(FRAME_PROTOCOL_VERSION).toBe(contract.version);
    const ch = contract.channel;
    const { helloKey, callMethod, eventName } = contract.limits;
    for (const role of contract.roles) {
      expect(isFrameMessage({ ch, t: "hello", role })).toBe(true);
    }
    expect(isFrameMessage({ ch, t: "hello", role: "admin" })).toBe(false);
    const key = (n: number) => "k".repeat(n);
    expect(
      isFrameMessage({ ch, t: "hello", role: "view", key: key(helloKey - 1) }),
    ).toBe(true);
    expect(
      isFrameMessage({ ch, t: "hello", role: "view", key: key(helloKey) }),
    ).toBe(false);
    const call = { ch, t: "call", id: 1, args: [] };
    expect(isFrameMessage({ ...call, method: key(callMethod - 1) })).toBe(true);
    expect(isFrameMessage({ ...call, method: key(callMethod) })).toBe(false);
    expect(isFrameMessage({ ...call, method: "x", args: {} })).toBe(false);
    expect(isFrameMessage({ ...call, method: "x", id: 1.5 })).toBe(false);
    expect(isFrameMessage({ ch, t: "reply", id: 1, ok: true, value: 1 })).toBe(
      true,
    );
    expect(
      isFrameMessage({ ch, t: "reply", id: 1, ok: false, error: "no" }),
    ).toBe(true);
    expect(isFrameMessage({ ch, t: "reply", id: 1, ok: "yes" })).toBe(false);
    expect(isFrameMessage({ ch, t: "reply", id: 1, ok: false, error: 3 })).toBe(
      false,
    );
    expect(isFrameMessage({ ch, t: "event", name: key(eventName - 1) })).toBe(
      true,
    );
    expect(isFrameMessage({ ch, t: "event", name: key(eventName) })).toBe(
      false,
    );
    expect(isFrameMessage({ ch: "other", t: "event", name: "x" })).toBe(false);
  });

  it("describes init, state and theme with the contract's keys", () => {
    const protocol = path.join(ROOT, "src/ui/plugin-frame/protocol.ts");
    for (const name of Object.keys(types)) {
      expect(interfaceKeys(protocol, name), name).toEqual(types[name]);
    }
  });
});

const summary = (capabilities: string[] = []): PluginSummary =>
  ({
    id: "docker",
    name: "docker",
    version: "1.0.0",
    enabled: true,
    state: "active",
    frontend: true,
    frontendIsolation: "frame",
    contributes: { uses: [], keybindingActions: [{ id: "docker.k" }] },
    capabilities,
  }) as unknown as PluginSummary;

interface Sample {
  args: unknown[];
  /** False when the shell rightly refuses this input. */
  ok?: boolean;
  /** Run after a click in the frame. */
  click?: boolean;
  capabilities?: string[];
}

// One input per call that the shell answers in a test page. Gated calls are
// sent after a click and with their capability, so their answer is checked.
const SAMPLES: Record<string, Sample> = {
  init: { args: [] },
  devRead: { args: ["hosts", "x"] },
  token: { args: [] },
  "ws.remote": { args: ["/ws"] },
  "api.remote": { args: [{ method: "GET", url: "/x" }], ok: false },
  "desktop.connectionOrigin": { args: [] },
  "desktop.remoteServerUrl": { args: [] },
  "desktop.remoteHostId": { args: ["sync-1"], capabilities: ["hosts:read"] },
  "dataSlot.watch": { args: ["w1", { kind: "value" }] },
  "dataSlot.unwatch": { args: ["w1"] },
  "dataSlot.action": { args: ["w1", null] },
  "foreign.list": { args: ["l1", "tab", "x", {}] },
  "foreign.unlist": { args: ["l1"] },
  "foreign.mount": { args: [{ id: "f1" }] },
  "foreign.focus": { args: ["f1", "first"] },
  http: { args: [{ method: "GET", path: "/users/me" }] },
  toast: { args: ["info", "hello"] },
  confirm: { args: [{ title: "Sure?" }] },
  stepUp: { args: [], click: true },
  openUrl: { args: ["https://example.com/"], click: true },
  download: { args: [new Blob(["x"]), "a.txt"], click: true },
  "download.url": { args: ["/files/a", "a.txt"], click: true },
  "clipboard.write": { args: ["text"], click: true },
  "session.signOut": { args: [], capabilities: ["auth:policy"] },
  "session.reload": { args: [], capabilities: ["auth:policy"] },
  "passkey.run": {
    args: ["", {}],
    click: true,
    capabilities: ["auth:provide"],
    ok: false,
  },
  "port.request": {
    args: [{}, () => {}, () => {}],
    click: true,
    capabilities: ["device:serial"],
    ok: false,
  },
  "diagnostics.open": { args: [{ pluginId: null }], click: true },
  "deepLinks.listen": { args: [() => {}] },
  "port.write": { args: ["p1", new Uint8Array([1])], ok: false },
  "port.close": { args: ["p1"] },
  "clipboard.read": { args: [], click: true },
  "clipboard.readItems": { args: [], click: true },
  "tabs.openTab": { args: [7, "docker", { a: 1 }] },
  "tabs.openSingletonTab": { args: ["docker"] },
  "tabs.connectHost": { args: [7, "terminal"] },
  "tabs.closeTab": { args: ["t1"] },
  "tabs.show": { args: ["t1"], click: true },
  "tabs.openRailView": { args: ["docker.view"] },
  "tabs.applyLayout": { args: [{ version: 1 }] },
  "tabs.patch": { args: ["t1", { title: "x" }] },
  "hostActions.when": { args: [7] },
  "hostActions.run": { args: ["docker", "a", 7], click: true, ok: false },
  "companion.toggle": { args: [{ id: "t1", type: "docker" }, "side"] },
  invokeAction: { args: ["docker.refresh"] },
  "hosts.list": { args: [] },
  "hosts.changed": { args: [] },
  hostPassword: { args: [7], ok: false },
  "keybinding.run": { args: [{ type: "docker.k" }, {}] },
  "uiPreferences.set": { args: ["density", "compact"] },
};

let iframe: HTMLIFrameElement;
let replies: Array<{
  id: number;
  ok: boolean;
  value?: unknown;
  error?: unknown;
}>;

function send(data: unknown) {
  window.dispatchEvent(
    new MessageEvent("message", {
      data,
      source: iframe.contentWindow as Window,
    }),
  );
}

async function call(method: string, args: unknown[]) {
  const id = Math.floor(Math.random() * 1e9);
  send({ ch: FRAME_CHANNEL, t: "call", id, method, args });
  for (let i = 0; i < 50; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const reply = replies.find((entry) => entry.id === id);
    if (reply) return reply;
  }
  throw new Error(`no reply to ${method}`);
}

function open(capabilities: string[] = []) {
  resetFrameConnections();
  resetPluginStore();
  setPluginSummaries([summary(capabilities)]);
  connectFrame(iframe, "docker", "view", "tab:docker", {});
  send({ ch: FRAME_CHANNEL, t: "hello", role: "view", key: "tab:docker" });
}

describe("bridge contract, shell answers", () => {
  beforeEach(() => {
    iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    replies = [];
    vi.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(
      (message: unknown) => {
        const entry = message as (typeof replies)[number] & { t?: string };
        if (entry.t === "reply") replies.push(entry);
      },
    );
    setShellCallbacks({
      openTab: vi.fn(),
      openSingletonTab: vi.fn(),
      connectHost: vi.fn(),
      closeTab: vi.fn(),
      renameTab: vi.fn(),
      openRailView: vi.fn(),
      closeRailView: vi.fn(),
      confirm: async () => true,
    } as never);
    setShellHosts([{ id: 7, name: "box" } as never]);
    setSharedState({
      tabs: [{ id: "t1", instanceId: "i1", type: "docker" }],
      shellHosts: [{ id: 7, name: "box" }],
    } as never);
    setTabActivator(() => true);
    registerTabType({
      id: "docker",
      pluginId: "docker",
      component: () => null,
    } as never);
    vi.stubGlobal("open", vi.fn());
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {},
        readText: async () => "copied",
        read: async () => [],
      },
    });
  });

  afterEach(() => {
    resetFrameConnections();
    dropFrameToken();
    resetShellBridge();
    setTabActivator(null);
    resetSharedState();
    resetTabTypes();
    iframe.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("has a sample for every call", () => {
    expect(sorted(Object.keys(SAMPLES))).toEqual(sorted(Object.keys(calls)));
  });

  it.each(Object.keys(calls))(
    "answers %s with the contract's shape",
    async (method) => {
      const spec = calls[method];
      const sample = SAMPLES[method];
      expect(argsMisfit(spec, sample.args)).toBeNull();
      open(sample.capabilities);
      if (sample.click) {
        send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
      }
      const reply = await call(method, sample.args);
      if (sample.ok === false || spec.out === "never") {
        expect(reply.ok, JSON.stringify(reply)).toBe(false);
        expect(typeof reply.error).toBe("string");
        return;
      }
      expect(reply.ok, JSON.stringify(reply)).toBe(true);
      expect(misfit(spec.out, reply.value)).toBeNull();
    },
  );

  const gated = Object.keys(calls).filter(
    (method) => calls[method].afterClick || calls[method].capability,
  );

  it.each(gated)(
    "refuses %s without its click or capability",
    async (method) => {
      const spec = calls[method];
      const sample = SAMPLES[method];
      // Without the click, then without the capability.
      const tries: Array<{ click: boolean; capabilities: string[] }> = [];
      if (spec.afterClick) {
        tries.push({ click: false, capabilities: sample.capabilities ?? [] });
      }
      if (spec.capability) tries.push({ click: true, capabilities: [] });
      for (const attempt of tries) {
        open(attempt.capabilities);
        if (attempt.click) {
          send({ ch: FRAME_CHANNEL, t: "event", name: "pointer", data: null });
        }
        const reply = await call(method, sample.args);
        const label = `${method} ${JSON.stringify(attempt)}`;
        if (attempt.click && spec.withoutCapability !== undefined) {
          expect(reply.ok, label).toBe(true);
          expect(misfit(spec.withoutCapability, reply.value)).toBeNull();
          continue;
        }
        expect(reply.ok, label).toBe(false);
        expect(String(reply.error)).toMatch(
          /not allowed now|needs a click|may not/i,
        );
      }
    },
  );

  it("refuses a call the contract does not list", async () => {
    open();
    const reply = await call("shell.eval", []);
    expect(reply).toMatchObject({
      ok: false,
      error: "Unknown call shell.eval",
    });
  });
});
