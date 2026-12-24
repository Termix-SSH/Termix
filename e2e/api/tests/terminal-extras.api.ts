import { other, unique, user } from "./helpers/client.ts";
import { onHost } from "./helpers/ssh.ts";
import { sshHost } from "./helpers/hosts.ts";

describe("command history", () => {
  const PATH = "/plugin-api/ssh-terminal/command-history";
  const words = (rows) =>
    rows.map((row) => (typeof row === "string" ? row : row.command));

  it("saves, lists, removes one and clears a host", async () => {
    const { id } = await sshHost();
    const command = `echo ${unique("history")}`;
    for (const each of [command, "uptime"])
      await user().want(201, "POST", PATH, {
        body: { hostId: id, command: each },
      });
    expect(words(await user().get(`${PATH}/${id}`))).toEqual(
      expect.arrayContaining([command, "uptime"]),
    );
    expect(words(await other().get(`${PATH}/${id}`))).toEqual([]);
    await user().post(`${PATH}/delete`, { hostId: id, command });
    expect(words(await user().get(`${PATH}/${id}`))).toEqual(["uptime"]);
    await user().delete(`${PATH}/${id}`);
    expect(await user().get(`${PATH}/${id}`)).toEqual([]);
    await user().want(400, "POST", PATH, { body: {} });
    await user().want(400, "POST", `${PATH}/delete`, { body: {} });
  });
});

describe("snippets", () => {
  const PATH = "/plugin-api/snippets";

  it("saves, changes, orders and deletes them", async () => {
    const name = unique("snippet");
    const made = await user().call("POST", PATH, {
      body: { name, content: "echo one", description: "d", folder: null },
    });
    expect([200, 201]).toContain(made.status);
    const { id } = made.json;
    const second = (
      await user().call("POST", PATH, {
        body: { name: `${name}-2`, content: "echo two" },
      })
    ).json;
    const find = async (which = id) =>
      (await user().get(PATH)).find((row) => row.id === which);
    expect(await find()).toMatchObject({
      id: expect.any(Number),
      name,
      content: "echo one",
      description: "d",
      folder: null,
      order: expect.any(Number),
    });
    await user().put(`${PATH}/${id}`, { name, content: "echo changed" });
    expect((await find()).content).toBe("echo changed");
    await user().put(`${PATH}/reorder`, {
      snippets: [
        { id: second.id, order: 0, folder: null },
        { id, order: 1, folder: null },
      ],
    });
    expect((await find(second.id)).order).toBeLessThan((await find()).order);

    await other().want(404, "PUT", `${PATH}/${id}`, {
      body: { name: "x", content: "x" },
    });
    await user().want(400, "POST", PATH, { body: {} });
    for (const each of [id, second.id]) await user().delete(`${PATH}/${each}`);
    expect(await find()).toBeUndefined();
    await user().want(404, "DELETE", `${PATH}/${id}`);
  });

  it("runs one on a host, with the values asked for", async () => {
    const host = await sshHost();
    const { id } = (
      await user().call("POST", PATH, {
        body: { name: unique("run"), content: "echo ran-$((20+1))" },
      })
    ).json;
    const ran = await user().post(`${PATH}/execute`, {
      snippetId: id,
      hostId: host.id,
      inputValues: {},
    });
    expect(ran).toMatchObject({ success: true });
    expect(ran.output).toContain("ran-21");
    await user().want(400, "POST", `${PATH}/execute`, { body: {} });
    await user().want(404, "POST", `${PATH}/execute`, {
      body: { snippetId: 999999, hostId: host.id },
    });
    const theirs = await other().call("POST", `${PATH}/execute`, {
      body: { snippetId: id, hostId: host.id },
    });
    expect([403, 404]).toContain(theirs.status);
    await user().delete(`${PATH}/${id}`);
    expect(await onHost("echo still here")).toBe("still here");
  });

  it("keeps folders", async () => {
    const folder = unique("sf");
    const made = await user().call("POST", `${PATH}/folders`, {
      body: { name: folder, color: "#00ff00", icon: "Folder" },
    });
    expect([200, 201]).toContain(made.status);
    await user().put(`${PATH}/folders/${folder}/metadata`, {
      color: "#0000ff",
      icon: "Star",
    });
    const folders = () => user().get(`${PATH}/folders`);
    expect(await folders()).toContainEqual(
      expect.objectContaining({
        name: folder,
        color: "#0000ff",
        icon: "Star",
      }),
    );
    await user().put(`${PATH}/folders/rename`, {
      oldName: folder,
      newName: `${folder}-2`,
    });
    await user().delete(`${PATH}/folders/${folder}-2`);
    expect(
      (await folders()).filter((row) => row.name.startsWith(folder)),
    ).toEqual([]);
    await user().want(400, "POST", `${PATH}/folders`, { body: {} });
    await user().want(400, "PUT", `${PATH}/folders/rename`, { body: {} });
  });
});
