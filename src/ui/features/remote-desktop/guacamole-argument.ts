import Guacamole from "guacamole-common-js";

/** Sets a named value on the session, like the monitor to show. */
export function sendArgument(
  client: Guacamole.Client,
  name: string,
  value: string,
) {
  const writer = new Guacamole.StringWriter(
    client.createArgumentValueStream("text/plain", name),
  );
  writer.sendText(value);
  writer.sendEnd();
}
