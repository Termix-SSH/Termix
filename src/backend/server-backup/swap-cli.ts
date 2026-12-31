/** The Docker entrypoint runs this before it reads the settings file. */

import { applyRestore } from "./swap.js";

const result = applyRestore(process.env.DATA_DIR || "./db/data", {
  countTry: false,
});
if (result !== "none") console.log(`Restore from a backup: ${result}`);
