// The share guest: someone with a link to one session and no account.
import WebSocket from "ws";
import { call, must } from "./client.mjs";

const TERMINAL = "/plugin-ws/ssh-terminal/terminal";
const SHARING = "/plugin-api/session-sharing";
// Tickets last a minute.
const TICKET_MS = 45_000;

/** A one time ticket for the shared session, the way the guest page gets it. */
async function ticketFor(base, linkToken) {
  const share = await must(base, { path: `${SHARING}/resolve/${linkToken}` });
  return share.token;
}

export function share(base, world, body) {
  return must(base, {
    method: "POST",
    path: `${SHARING}/create`,
    identity: world.ids.owner,
    body: {
      hostId: world.fixtures.host,
      sessionId: world.fixtures.terminalSession,
      protocol: "ssh",
      permissionLevel: "read-only",
      ...body,
    },
  });
}

/** An identity that always carries a ticket that still works. */
export function guestIdentity(base, linkToken) {
  let minted = 0;
  const guest = {
    id: "guest",
    query: {},
    async renew(path) {
      if (path !== TERMINAL && Date.now() - minted < TICKET_MS) return;
      minted = Date.now();
      guest.query = { shareToken: await ticketFor(base, linkToken) };
    },
  };
  return guest;
}

/** Opens the shared terminal. watching is false when the server said no. */
async function watch(base, shareToken) {
  const url = new URL(`${base.replace(/^http/, "ws")}${TERMINAL}`);
  url.searchParams.set("shareToken", shareToken);
  const ws = new WebSocket(url);
  const closed = new Promise((resolve) => {
    ws.on("close", () => resolve(true));
    ws.on("error", () => resolve(true));
  });
  const attached = new Promise((resolve) => {
    ws.on("message", (raw) => {
      if (raw.toString().includes('"connected"')) resolve(true);
    });
  });
  const pause = (ms) =>
    new Promise((resolve) => setTimeout(() => resolve(false), ms));
  const watching = await Promise.race([
    attached,
    closed.then(() => false),
    pause(5000),
  ]);
  return {
    watching,
    type: async (text) => {
      if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type: "input", data: `${text}\r` }));
      await pause(1000);
    },
    closedWithin: (ms) => Promise.race([closed, pause(ms)]),
    leave: () => ws.terminate(),
  };
}

/** What the matrix can't show: one session, for as long as the share lasts. */
export async function checkGuest(base, world, ssh) {
  const failures = [];
  const expect = (ok, why) => {
    if (!ok)
      failures.push({
        key: `WS ${TERMINAL}`,
        identity: "guest",
        why,
        file: "guest check",
      });
  };
  const typed = (text) => ssh.received.join("").includes(text);

  const viewLink = world.fixtures.shareLink;
  const ticket = await ticketFor(base, viewLink);
  const viewer = await watch(base, ticket);
  expect(viewer.watching, "a guest with a link could not watch");
  await viewer.type("authz-viewer-typed");
  expect(
    !typed("authz-viewer-typed"),
    "a view only guest typed into the shell",
  );

  const again = await watch(base, ticket);
  expect(!again.watching, "a ticket worked twice");
  const raw = await watch(base, viewLink);
  expect(!raw.watching, "the link itself opened the socket without a ticket");

  const control = await share(base, world, {
    shareType: "link",
    permissionLevel: "read-write",
  });
  const typist = await watch(base, await ticketFor(base, control.linkToken));
  await typist.type("authz-typist-typed");
  expect(typed("authz-typist-typed"), "a guest with control could not type");

  const unused = await ticketFor(base, control.linkToken);
  await must(base, {
    method: "DELETE",
    path: `${SHARING}/${control.shareId}`,
    identity: world.ids.owner,
  });
  expect(
    await typist.closedWithin(2000),
    "a guest stayed connected after the share ended",
  );
  const late = await watch(base, unused);
  expect(!late.watching, "a ticket worked after its share ended");
  const link = await call(base, {
    path: `${SHARING}/resolve/${control.linkToken}`,
  });
  expect(link.status === 404, `an ended link answered ${link.status}`);
  expect(
    !(await viewer.closedWithin(0)),
    "ending one share cut off another one's guest",
  );

  for (const guest of [viewer, again, raw, typist, late]) guest.leave();
  return failures;
}
