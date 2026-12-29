import { Api } from "./api.ts";
import {
  admin,
  coded,
  fresh,
  FOLDER,
  HOSTS,
  normal,
  root,
  target,
  viewer,
} from "./env.ts";
import { onHost } from "./target.ts";

interface Row {
  id: number;
  name: string;
}

const MADE = [admin, normal, viewer, coded, fresh];

/** Makes the accounts and hosts the suite works with. */
export async function seed() {
  const anyone = new Api();
  const { setup_required: empty } = await anyone.call<{
    setup_required: boolean;
  }>("GET", "/users/setup-required");
  if (empty) await anyone.call("POST", "/users/create", root);
  await cleanup();

  const boss = await Api.login(root);
  for (const account of MADE)
    await boss.call("POST", "/users/admin-create", account);
  await boss.call("POST", "/users/make-admin", { username: admin.username });
  for (const account of [admin, normal])
    await makeHosts(await Api.login(account));

  // View only: may open and see the host, never change it.
  const owner = await Api.login(normal);
  const { userId } = await (
    await Api.login(viewer)
  ).call<{ userId: string }>("GET", "/users/me");
  for (const host of await hostsOf(owner))
    await owner.call("POST", `/rbac/host/${host.id}/share`, {
      targets: [{ type: "user", id: userId }],
      permissionLevel: "view",
    });
}

/** The test host's keys, so only the hosts test meets the trust question. */
export async function hostKeys(): Promise<string> {
  const keys = await onHost("cat /etc/ssh/ssh_host_*_key.pub");
  const name =
    target.port === 22 ? target.host : `[${target.host}]:${target.port}`;
  return keys
    .split("\n")
    .map((key) => `${name} ${key}`)
    .join("\n");
}

/** Without "none" the deleting admin would get the account's hosts. */
const remove = (boss: Api, username: string) =>
  boss.call("DELETE", "/users/delete-user", {
    username,
    successorUserId: "none",
  });

/** Starts one account over, so a second try of a test begins clean. */
export async function renew(account: { username: string; password: string }) {
  const boss = await Api.login(root);
  await remove(boss, account.username);
  await boss.call("POST", "/users/admin-create", account);
}

async function makeHosts(api: Api) {
  const base = {
    folder: FOLDER,
    ip: target.host,
    username: target.user,
    shareSshAuth: true,
  };
  const ssh = await api.call<Row>("POST", "/host/db/host", {
    ...base,
    name: HOSTS.ssh,
    port: target.port,
    authType: "password",
    password: target.password,
    enableTerminal: true,
    enableFileManager: true,
    enableTunnel: true,
    enableDocker: true,
  });
  for (const [plugin, key] of [
    ["docker", "enableDocker"],
    ["tunnels", "enableTunnel"],
  ])
    await api.call("PUT", `/plugins/${plugin}/settings/host/${ssh.id}`, {
      [key]: true,
    });
  await api.call("POST", "/host/known-hosts/import/apply", {
    content: await hostKeys(),
  });
  const desktop = async (
    name: string,
    protocol: "rdp" | "vnc",
    settings: Record<string, unknown>,
    login: { username?: string; password: string },
  ) => {
    const host = await api.call<Row>("POST", "/host/db/host", {
      ...base,
      name,
      connectionType: protocol,
      port: protocol === "rdp" ? 3389 : 5901,
      authType: "none",
      enableSsh: false,
      protocolAuth: { [protocol]: { authType: "direct", ...login } },
    });
    await api.call(
      "PUT",
      `/plugins/remote-desktop/settings/host/${host.id}`,
      settings,
    );
  };
  await desktop(
    HOSTS.rdp,
    "rdp",
    { enableRdp: true, rdpPort: 3389, rdpIgnoreCert: true },
    { username: target.user, password: target.password },
  );
  await desktop(
    HOSTS.vnc,
    "vnc",
    { enableVnc: true, vncPort: 5901 },
    { password: target.vncPassword },
  );
}

const hostsOf = (api: Api) => api.call<Row[]>("GET", "/host/db/host");

/** Takes away every account seed() made, with all it owns. Safe any time. */
export async function cleanup() {
  const api = await Api.login(root);
  const { users } = await api.call<{ users: { username: string }[] }>(
    "GET",
    "/users/list",
  );
  for (const { username } of MADE)
    if (users.some((user) => user.username === username))
      await remove(api, username);
}
