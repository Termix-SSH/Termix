import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import { manifest } from "../../../features/warpgate/manifest.js";
import { start } from "../../../features/warpgate/index.js";
import { detectWarpgateRound } from "../../../features/warpgate/detect.js";
import { hostImportNormalizer } from "../../../features/warpgate/host-import.js";
import {
  listKeyboardInteractiveInterceptors,
  resetSshAuthRegistryForTests,
} from "../../../hosts/connect/auth-provider-registry.js";
import { classifyKeyboardInteractive } from "../../../hosts/connect/keyboard-interactive.js";
import { consume } from "../../../plugins/registry.js";
import type { SshConnectHost } from "../../../hosts/connect/types.js";
import { isBuiltInFeatureId } from "../../../features/list.js";
import { startAuthFeature } from "../../fixtures/auth-feature.js";

const INSTRUCTIONS =
  "Open https://gate.example/@warpgate#/login/abc to continue. Security key: a b c d";

function host(useWarpgate?: boolean): SshConnectHost {
  return {
    id: 1,
    ip: "10.0.0.1",
    port: 2222,
    username: "admin:target",
    authType: "password",
    password: "secret",
    pluginSettings:
      useWarpgate === undefined ? {} : { warpgate: { useWarpgate } },
  };
}

let stop: (() => Promise<void>) | null = null;

async function startWarpgate() {
  const started = await startAuthFeature(manifest, start);
  stop = started.stop;
  return started;
}

afterEach(async () => {
  await stop?.();
  stop = null;
  resetSshAuthRegistryForTests();
});

describe("detectWarpgateRound", () => {
  it("claims a Warpgate round with its URL and security key", () => {
    expect(
      detectWarpgateRound({
        name: "Warpgate authentication",
        instructions: INSTRUCTIONS,
        prompts: [{ prompt: "Press Enter when done: " }],
      }),
    ).toEqual({
      kind: "browser",
      url: "https://gate.example/@warpgate#/login/abc",
      code: "a b c d",
      instructions: INSTRUCTIONS,
    });
  });

  it("finds the marker in a prompt too, and says N/A without a key", () => {
    expect(
      detectWarpgateRound({
        name: "",
        instructions: "",
        prompts: [
          { prompt: "Warpgate authentication: visit https://gate.example/x" },
        ],
      }),
    ).toMatchObject({ url: "https://gate.example/x", code: "N/A" });
  });

  it("drops punctuation that ends the sentence after the URL", () => {
    expect(
      detectWarpgateRound({
        name: "Warpgate authentication",
        instructions:
          "Open this link: https://gate.example/@warpgate#/login/abc.",
        prompts: [],
      }),
    ).toMatchObject({ url: "https://gate.example/@warpgate#/login/abc" });
  });

  it("leaves other rounds, and a Warpgate round without a URL, alone", () => {
    expect(
      detectWarpgateRound({
        name: "",
        instructions: "",
        prompts: [{ prompt: "Verification code:" }],
      }),
    ).toBeNull();
    expect(
      detectWarpgateRound({
        name: "Warpgate authentication",
        instructions: "",
        prompts: [],
      }),
    ).toBeNull();
  });
});

describe("the built-in warpgate feature", () => {
  it("is built in under its plugin id", () => {
    expect(manifest.id).toBe("warpgate");
    expect(isBuiltInFeatureId("warpgate")).toBe(true);
    const field = manifest.contributes?.settings?.host?.fields[0];
    expect(field).toMatchObject({
      key: "useWarpgate",
      type: "boolean",
      default: false,
      hidden: true,
    });
  });

  it("opens the browser sign-in dialog for a Warpgate round on any host", async () => {
    await startWarpgate();
    expect(listKeyboardInteractiveInterceptors().map((i) => i.id)).toEqual([
      "warpgate",
    ]);
    const decision = await classifyKeyboardInteractive(
      {
        name: "Warpgate authentication",
        instructions: INSTRUCTIONS,
        prompts: [{ prompt: "Press Enter when done: " }],
      },
      { ...host(), pluginSettings: null, authType: "none" },
    );
    expect(decision).toEqual({
      kind: "browser",
      id: "warpgate",
      label: "Warpgate",
      url: "https://gate.example/@warpgate#/login/abc",
      code: "a b c d",
      instructions: INSTRUCTIONS,
    });
  });

  it("sends the saved password only when the switch is on", async () => {
    await startWarpgate();
    const round = {
      name: "",
      instructions: "",
      prompts: [{ prompt: "Password: ", echo: false }],
    };
    expect(await classifyKeyboardInteractive(round, host(true))).toEqual({
      kind: "auto",
      responses: ["secret"],
    });
    // Off, a password prompt with a saved password still fills itself, but
    // a prompt it can't answer asks the user.
    const otp = {
      name: "",
      instructions: "",
      prompts: [
        { prompt: "Password: ", echo: false },
        { prompt: "Approve in your browser, then press Enter", echo: true },
      ],
    };
    expect(await classifyKeyboardInteractive(otp, host(true))).toEqual({
      kind: "auto",
      responses: ["secret", ""],
    });
    expect(await classifyKeyboardInteractive(otp, host(false))).toMatchObject({
      kind: "input",
      promptIndex: 1,
    });
    expect(await classifyKeyboardInteractive(otp, host())).toMatchObject({
      kind: "input",
    });
  });

  it("provides its import normalizer and takes it back on stop", async () => {
    const started = await startWarpgate();
    expect(consume("warpgate.hostImportNormalizer")).toBe(hostImportNormalizer);
    await started.stop();
    stop = null;
    expect(consume("warpgate.hostImportNormalizer")).toBeUndefined();
    expect(listKeyboardInteractiveInterceptors()).toEqual([]);
  });

  it("refuses a handler its manifest does not list", async () => {
    const { createFeatureAuth } = await import("../../../features/auth.js");
    const ctx = {
      id: "warpgate",
      manifest: { ...manifest, contributes: {} },
      disposables: { add: () => {} },
    } as never;
    expect(() =>
      createFeatureAuth(ctx).registerKeyboardInteractive({
        id: "warpgate",
        label: "Warpgate",
        detect: () => null,
      }),
    ).toThrow(/contributes.auth.keyboardInteractive/);
  });
});

describe("hostImportNormalizer", () => {
  it("reads the feature's own settings first, then the 2.8 host field", () => {
    expect(
      hostImportNormalizer({
        pluginSettings: { warpgate: { useWarpgate: true } },
      }),
    ).toEqual({ useWarpgate: true });
    expect(hostImportNormalizer({ useWarpgate: 1 })).toEqual({
      useWarpgate: true,
    });
    expect(hostImportNormalizer({ useWarpgate: "true" })).toEqual({
      useWarpgate: true,
    });
    expect(hostImportNormalizer({ useWarpgate: false })).toEqual({
      useWarpgate: false,
    });
    expect(hostImportNormalizer({ name: "x" })).toBeNull();
  });
});
