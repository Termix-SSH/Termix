import { daily } from "../../schedule/timing.js";
import type { FeatureContext } from "../types.js";
import { certificateDeps } from "./certificate-deps.js";
import {
  createCertificateWatch,
  type CertificateWatch,
} from "./certificate-watch.js";
import { hostImportNormalizer } from "./host-import.js";
import { PAGE_PATH } from "./pages.js";
import { registerRoutes } from "./routes.js";

/** Once a day at a random time, and soon after this is first set up. */
async function checkCertificatesDaily(
  ctx: FeatureContext,
  watch: CertificateWatch,
): Promise<void> {
  const schedule = ctx.schedule.saved("certificate-check", {
    missed: "run",
    run: ({ signal }) => watch.run(signal),
  });
  if (await schedule.get("daily")) return;
  const hour = Math.floor(Math.random() * 24);
  const minute = Math.floor(Math.random() * 60);
  await schedule.set("daily", daily({ hour, minute, zone: "UTC" }));
  const soon = Date.now() + (2 + Math.random() * 8) * 60_000;
  await schedule.set("first", { at: new Date(soon).toISOString() });
}

export async function start(ctx: FeatureContext): Promise<void> {
  const router = ctx.http.router({
    // A framed page has no login of its own, only its launch ticket.
    public: [`${PAGE_PATH}/*`],
    // One page can load hundreds of files.
    publicRateLimit: 10_000,
  });
  const watch = createCertificateWatch(certificateDeps(ctx));
  registerRoutes(router, { ctx, watch });

  ctx.registry.provide(
    "web-endpoint.hostImportNormalizer",
    hostImportNormalizer,
  );
  await checkCertificatesDaily(ctx, watch);
}
