import { registerFileUploadRoutes } from "./routes-file-upload.js";
import { registerImageUploadRoute } from "./routes-image-upload.js";
import type { TerminalRouteDeps } from "./route-deps.js";
import { type RequestHandler, type Router } from "express";
import { createUploadKit } from "./upload-kit.js";

export function registerUploadRoutes(
  router: Router,
  deps: TerminalRouteDeps,
  json: RequestHandler,
): void {
  const kit = createUploadKit(deps);

  registerImageUploadRoute(router, deps, kit);

  registerFileUploadRoutes(router, deps, json, kit);
}
