import { anonymous, other, unique, user } from "./helpers/client.ts";
import { makeHost, openTerminal, sshHost } from "./helpers/hosts.ts";
import { Socket } from "./helpers/socket.ts";

const SHARING = "/plugin-api/session-sharing";
const TERMINAL = "/plugin-ws/ssh-terminal/terminal";

let host: any;
let owner: Socket;
let sessionId = "";

const watch = (ticket: string) =>
  Socket.open(`${TERMINAL}?shareToken=${encodeURIComponent(ticket)}`, null);

const typed = (socket: Socket, data: string) =>
  socket.send({ type: "input", data });

const create = (extra: object = {}) =>
  user().post(`${SHARING}/create`, {
    hostId: host.id,
    sessionId,
    protocol: "ssh",
    shareType: "link",
    ...extra,
  });

const active = async (id: string) =>
  (await user().get(`${SHARING}/active`)).shares.find((s) => s.id === id);

/** Cut off by the server, soon enough to call it at once. */
const cutOff = (socket: Socket) =>
  expect.poll(() => socket.closed?.code, { timeout: 2_000 }).toBe(1008);

beforeAll(async () => {
  host = await sshHost();
  owner = await openTerminal(user(), host);
  ({ sessionId } = await owner.next("sessionCreated"));
});

afterAll(async () => {
  owner.send({ type: "disconnect" });
  await owner.close();
});

describe("a live session shared by link", () => {
  it("lets a stranger with the link watch, and nothing else", async () => {
    const share = await create();
    const opened = await anonymous().get(
      `${SHARING}/resolve/${share.linkToken}`,
    );
    expect(Object.keys(opened).sort()).toEqual([
      "permissionLevel",
      "protocol",
      "token",
    ]);
    const viewer = await watch(opened.token);
    await viewer.next("connected");
    typed(owner, "echo seen-$((40+2))\r");
    await viewer.until("the owner's output", () =>
      viewer.text.includes("seen-42"),
    );
    expect(await active(share.shareId)).toMatchObject({
      watching: 1,
      viewers: [expect.any(String)],
    });

    // Refused on the server for each message, whatever the page shows.
    typed(viewer, "echo typed-$((40+2))\r");
    viewer.send({ type: "resize", data: { cols: 20, rows: 5 } });
    viewer.send({ type: "get_cwd" });
    typed(owner, "echo after-$((40+2))\r");
    await owner.until("later output", () => owner.text.includes("after-42"));
    expect(owner.text).not.toContain("typed-42");
    expect(viewer.messages.some((m) => m.type === "cwd")).toBe(false);

    // A ticket works once.
    const again = await watch(opened.token);
    await cutOff(again);
    await user().delete(`${SHARING}/${share.shareId}`);
  });

  it("lets go of everyone the moment the link ends", async () => {
    const share = await create({ permissionLevel: "read-write" });
    const path = `${SHARING}/resolve/${share.linkToken}`;
    const viewer = await watch((await anonymous().get(path)).token);
    await viewer.next("connected");
    typed(viewer, "echo helped-$((40+2))\r");
    await owner.until("what the viewer typed", () =>
      owner.text.includes("helped-42"),
    );
    // Handed out before the end, used after it.
    const { token: late } = await anonymous().get(path);

    await user().delete(`${SHARING}/${share.shareId}`);
    await cutOff(viewer);
    await cutOff(await watch(late));
    await anonymous().want(404, "GET", path);
    expect(await active(share.shareId)).toBeUndefined();
    // The owner's own session goes on.
    typed(owner, "echo still-$((40+2))\r");
    await owner.until("own output", () => owner.text.includes("still-42"));
  });

  it("gives nothing away for a wrong link, password or ticket", async () => {
    await anonymous().want(404, "GET", `${SHARING}/resolve/${unique("no")}`);
    await cutOff(await watch(unique("no")));
    const share = await create({ password: "open sesame" });
    const path = `${SHARING}/resolve/${share.linkToken}`;
    expect(await anonymous().get(path)).toEqual({ passwordRequired: true });
    await anonymous().want(403, "POST", path, { body: { password: "nope" } });
    expect(
      await anonymous().post(path, { password: "open sesame" }),
    ).toMatchObject({ token: expect.any(String) });
    await user().delete(`${SHARING}/${share.shareId}`);
  });
});

describe("a live session shared with a user", () => {
  it("is theirs alone, and ends for them at once", async () => {
    const targetUserId = (await other().get("/users/me")).userId;
    const share = await create({ shareType: "user", targetUserId });
    const join = `${SHARING}/${share.shareId}/join`;
    const viewer = await watch((await other().post(join)).token);
    await viewer.next("connected");
    expect((await active(share.shareId)).viewers).toEqual([
      expect.stringMatching(/^e2e-api-other/),
    ]);
    await user().want(404, "POST", join);
    await other().want(404, "DELETE", `${SHARING}/${share.shareId}`);

    await user().delete(`${SHARING}/${share.shareId}`);
    await cutOff(viewer);
    await other().want(404, "POST", join);
  });

  it("can't be made for someone else's session", async () => {
    const theirs = await makeHost(other(), { name: unique("theirs") });
    const body = { sessionId, protocol: "ssh", shareType: "link" };
    for (const hostId of [host.id, theirs.id])
      await other().want(403, "POST", `${SHARING}/create`, {
        body: { ...body, hostId },
      });
    await other().delete(`/host/db/host/${theirs.id}`);
  });
});
