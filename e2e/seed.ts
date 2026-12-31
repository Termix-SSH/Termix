import { baseUrl, givenUrl } from "./lib/env.ts";
import { cleanup, seed } from "./lib/seed.ts";

// npm run e2e:seed | npm run e2e:seed -- --clean, on the server in TERMIX_E2E_URL.
if (!givenUrl) throw new Error("Set TERMIX_E2E_URL to the server to fill");
const clean = process.argv.includes("--clean");
await (clean ? cleanup() : seed());
console.log(`${baseUrl} is ${clean ? "clean" : "filled"}`);
