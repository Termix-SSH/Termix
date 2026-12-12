import fs from "node:fs";

/** The engine module's bytes, read the way the backend reads them. */
export const wasmBytes = fs.readFileSync(
  new URL(
    "../../../../features/remote-desktop/engine/wasm/engine_bg.wasm",
    import.meta.url,
  ),
);
