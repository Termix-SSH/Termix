import type Guacamole from "guacamole-common-js";
import { writeText } from "./guacamole-text.ts";

/** Sets a named value on the session, like the monitor to show. */
export function sendArgument(
  client: Guacamole.Client,
  name: string,
  value: string,
) {
  writeText(client.createArgumentValueStream("text/plain", name), value);
}
