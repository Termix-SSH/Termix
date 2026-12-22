import type { Router } from "express";
import { pluginContextFor } from "../plugin-context.js";
import type { FeatureContext } from "../types.js";
import { hostImportNormalizer } from "./host-import.js";
import { PAGE_PATH } from "./pages.js";
import { registerRoutes } from "./routes.js";

const NORMALIZER_KEY = "web-endpoint.hostImportNormalizer";

export function start(feature: FeatureContext): void {
  const ctx = pluginContextFor(feature);
  const router = ctx.http.router<Router>({
    // A framed page has no login of its own, only its launch ticket.
    public: [`${PAGE_PATH}/*`],
    // One page can load hundreds of files.
    publicRateLimit: 10_000,
  });
  registerRoutes(router, { ctx });

  ctx.registry.provide(NORMALIZER_KEY, hostImportNormalizer);
  ctx.disposables.add(
    () => void ctx.registry.revoke(NORMALIZER_KEY, hostImportNormalizer),
  );
}
