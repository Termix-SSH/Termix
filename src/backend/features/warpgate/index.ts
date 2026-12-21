import { provide, revoke } from "../../plugins/registry.js";
import { createFeatureAuth } from "../auth.js";
import type { FeatureContext } from "../types.js";
import { detectWarpgateRound } from "./detect.js";
import { hostImportNormalizer } from "./host-import.js";

export const HANDLER_ID = "warpgate";
const NORMALIZER_KEY = "warpgate.hostImportNormalizer";

export function start(ctx: FeatureContext): void {
  createFeatureAuth(ctx).registerKeyboardInteractive({
    id: HANDLER_ID,
    label: "Warpgate",
    // Every SSH host: a Warpgate round names itself.
    detect: (round) => detectWarpgateRound(round),
    // Warpgate asks for the password before its browser round; answer it
    // silently so the only thing the user sees is the sign-in dialog.
    autoAnswerPasswords: (_host, settings) => settings.useWarpgate === true,
  });

  provide(NORMALIZER_KEY, hostImportNormalizer);
  ctx.disposables.add(
    () => void revoke(NORMALIZER_KEY, hostImportNormalizer),
    "host import normalizer",
  );
}
