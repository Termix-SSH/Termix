import type { FeatureContext } from "../types.js";
import { createSerialConsole } from "./console.js";

export function start(ctx: FeatureContext): void {
  const consoles = createSerialConsole(ctx.log);
  ctx.ws.route("/console", consoles.handleConnection);
  ctx.disposables.add(consoles.closeAll, "serial consoles");
}
