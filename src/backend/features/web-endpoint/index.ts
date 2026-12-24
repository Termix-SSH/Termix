import type { FeatureContext } from "../types.js";
import { hostImportNormalizer } from "./host-import.js";
import { PAGE_PATH } from "./pages.js";
import { registerRoutes } from "./routes.js";

export function start(ctx: FeatureContext): void {
  const router = ctx.http.router({
    // A framed page has no login of its own, only its launch ticket.
    public: [`${PAGE_PATH}/*`],
    // One page can load hundreds of files.
    publicRateLimit: 10_000,
  });
  registerRoutes(router, { ctx });

  ctx.registry.provide(
    "web-endpoint.hostImportNormalizer",
    hostImportNormalizer,
  );
}
