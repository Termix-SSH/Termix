import { Client, user } from "./client.ts";
import { target } from "./env.ts";
import { Socket } from "./socket.ts";

/** A host the way the phone app saves one, then its settings per feature. */
export function phoneHost(extra: Record<string, unknown> = {}) {
  return {
    name: "E2E host",
    ip: target.host,
    port: target.port,
    username: target.user,
    folder: "",
    tags: [],
    pin: false,
    authType: "password",
    password: target.password,
    key: null,
    keyPassword: null,
    keyType: null,
    credentialId: null,
    overrideCredentialUsername: false,
    enableTerminal: true,
    enableTunnel: true,
    enableFileManager: true,
    defaultPath: "/",
    tunnelConnections: [],
    jumpHosts: [],
    quickActions: [],
    statsConfig: null,
    terminalConfig: null,
    forceKeyboardInteractive: false,
    enableSsh: true,
    enableRdp: false,
    enableVnc: false,
    enableTelnet: false,
    enableDocker: true,
    notes: "",
    macAddress: null,
    rdpUser: null,
    rdpPassword: null,
    rdpDomain: null,
    rdpPort: null,
    vncUser: null,
    vncPassword: null,
    vncPort: null,
    telnetUser: null,
    telnetPassword: null,
    telnetPort: null,
    ...extra,
  };
}

export async function makeHost(
  client: Client,
  extra: Record<string, unknown> = {},
): Promise<any> {
  const host = await client.post("/host/db/host", phoneHost(extra));
  for (const [id, values] of Object.entries({
    docker: { enableDocker: true },
    tunnels: { enableTunnel: true },
  }))
    await client.put(`/plugins/${id}/settings/host/${host.id}`, values);
  return client.get(`/host/db/host/${host.id}`);
}

/** Opens a terminal on a host, taking its key the first time it is seen. */
export async function openTerminal(
  client: Client,
  host: { id: number; ip: string; port: number; username: string },
  extra: Record<string, unknown> = {},
  /** Another server than the one under test. */
  at?: string,
): Promise<Socket> {
  const socket = await Socket.open(
    "/plugin-ws/ssh-terminal/terminal",
    client.token,
    { at },
  );
  socket.ws.on("message", (raw) => {
    if (String(raw).includes('"host_key_verification_required"'))
      socket.send({
        type: "host_key_verification_response",
        data: { action: "accept" },
      });
  });
  socket.send({
    type: "connectToHost",
    data: { cols: 80, rows: 24, hostConfig: host, ...extra },
  });
  await socket.next("connected");
  return socket;
}

let shared: Promise<any> | null = null;

/** The test host saved in the account every file uses, with its key known. */
export function sshHost(): Promise<any> {
  shared ??= (async () => {
    const client = user();
    const found = (await client.get("/host/db/host")).find(
      (host) => host.name === "E2E shared host",
    );
    if (found) return found;
    const host = await makeHost(client, { name: "E2E shared host" });
    const terminal = await openTerminal(client, host);
    terminal.send({ type: "disconnect" });
    await terminal.close();
    return host;
  })();
  return shared;
}
