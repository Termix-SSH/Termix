import { inject } from "vitest";
import { other, unique, user } from "./helpers/client.ts";
import { makeHost, sshHost } from "./helpers/hosts.ts";
import { leavesNothingOpen } from "./helpers/server.ts";
import { target } from "./helpers/env.ts";
import { greeting } from "./helpers/ssh.ts";

describe("host status", () => {
  it("says which hosts answer", async () => {
    const host = await sshHost();
    const off = await makeHost(user(), { name: unique("off"), port: 9 });
    await user().post("/host/status/refresh");
    await expect
      .poll(async () => (await user().get("/host/status"))[off.id]?.status, {
        timeout: 30_000,
      })
      .toBe("offline");
    const all = await user().get("/host/status");
    expect(["online", "reachable"]).toContain(all[host.id].status);
    expect(all[host.id].lastChecked).toEqual(expect.any(String));
    expect(await user().get(`/host/status/${host.id}`)).toMatchObject({
      status: all[host.id].status,
    });
    expect((await other().get("/host/status"))[host.id]).toBeUndefined();
    const theirs = await other().call("GET", `/host/status/${host.id}`);
    expect([403, 404]).toContain(theirs.status);
    await user().delete(`/host/db/host/${off.id}`);
  });
});

describe("metrics", () => {
  const METRICS = "/plugin-api/host-metrics/metrics";

  it("reads a host while someone looks, then lets go of it", async () => {
    const { id } = await sshHost();
    await user().put(`/plugins/host-metrics/settings/host/${id}`, {
      metricsEnabled: true,
    });
    await leavesNothingOpen(async () => {
      const started = await user().post(`${METRICS}/start/${id}`);
      expect(started).toMatchObject({ success: true });
      const viewerSessionId =
        started.viewerSessionId ??
        (await user().post(`${METRICS}/register-viewer`, { hostId: id }))
          .viewerSessionId;
      expect(viewerSessionId).toEqual(expect.any(String));
      let shown: any;
      await expect
        .poll(
          async () => {
            const answer = await user().call("GET", `${METRICS}/${id}`);
            shown = answer.json;
            return shown?.cpu?.percent;
          },
          { timeout: 40_000 },
        )
        .toEqual(expect.any(Number));
      expect(shown).toMatchObject({
        cpu: { percent: expect.any(Number), cores: expect.any(Number) },
        memory: {
          percent: expect.any(Number),
          usedGiB: expect.any(Number),
          totalGiB: expect.any(Number),
        },
        disk: { percent: expect.any(Number) },
        lastChecked: expect.any(String),
      });
      if (shown.network)
        expect(shown.network.interfaces).toEqual(expect.any(Array));
      await user().post(`${METRICS}/heartbeat`, { viewerSessionId });
      expect(await user().get(`${METRICS}/summary`)).toContainEqual(
        expect.objectContaining({
          hostId: id,
          cpu: expect.any(Number),
          memory: expect.any(Number),
          lastChecked: expect.any(String),
        }),
      );
      await user().post(`${METRICS}/unregister-viewer`, {
        hostId: id,
        viewerSessionId,
      });
      await user().post(`${METRICS}/stop/${id}`, { viewerSessionId });
    }, 90_000);
  }, 180_000);

  it("gives history for each range the app offers", async () => {
    const { id } = await sshHost();
    for (const range of ["1h", "6h", "24h", "7d"]) {
      const { rows } = await user().get(`${METRICS}/history/${id}`, { range });
      expect(rows).toEqual(expect.any(Array));
      for (const row of rows)
        expect(row).toMatchObject({
          ts: expect.anything(),
        });
      // A sample can miss one number, but the row still names it.
      for (const row of rows)
        for (const key of ["cpu_percent", "mem_percent", "disk_percent"])
          expect(row).toHaveProperty(key);
    }
    const theirs = await other().call("GET", `${METRICS}/history/${id}`);
    expect([403, 404]).toContain(theirs.status);
  });

  it("samples a host live", async () => {
    const { id } = await sshHost();
    expect(
      await user().get(
        `/plugin-api/host-metrics/host-metrics/managers/live/${id}`,
      ),
    ).toEqual(expect.any(Object));
    await user().want(400, "GET", `${METRICS}/nope`);
    await user().want(400, "POST", `${METRICS}/connect-totp`, { body: {} });
    await user().want(400, "POST", `${METRICS}/register-viewer`, { body: {} });
  });
});

describe("tunnels", () => {
  const TUNNELS = "/plugin-api/tunnels";

  it("saves one, runs it, carries data and stops it", async () => {
    const host = await sshHost();
    const sourcePort = 38_000 + Math.floor(Math.random() * 900);
    const connection = {
      scope: "s2s",
      mode: "local",
      sourcePort,
      endpointHost: host.name,
      endpointPort: target.port,
      maxRetries: 1,
      retryInterval: 5,
      autoStart: false,
    };
    await user().put(`${TUNNELS}/saved/${host.id}`, {
      connections: [connection],
    });
    const saved = await user().get(`${TUNNELS}/saved`);
    expect(saved).toContainEqual(
      expect.objectContaining({
        hostId: host.id,
        connections: [
          expect.objectContaining({ sourcePort, endpointPort: target.port }),
        ],
      }),
    );

    const name = `${host.id}::0::${host.name}::${sourcePort}::${host.name}::${target.port}`;
    const state = async () => (await user().get(`${TUNNELS}/status`))[name];
    await leavesNothingOpen(async () => {
      await user().post(`${TUNNELS}/connect`, {
        ...connection,
        name,
        sourceHostId: host.id,
        tunnelIndex: 0,
        retryInterval: 5000,
      });
      await expect
        .poll(async () => (await state())?.status, { timeout: 40_000 })
        .toMatch(/^connected$/i);
      // Back to the host itself, so it listens where Termix runs.
      if (inject("pid"))
        expect(await greeting(sourcePort)).toMatch(/^SSH-2\.0/);
      await other().want(403, "POST", `${TUNNELS}/connect`, {
        body: {
          ...connection,
          name,
          sourceHostId: host.id,
          tunnelIndex: 0,
        },
      });
      expect((await other().get(`${TUNNELS}/status`))[name]).toBeUndefined();
      await user().post(`${TUNNELS}/disconnect`, { tunnelName: name });
      await expect
        .poll(async () => (await state())?.status ?? "disconnected")
        .toMatch(/^disconnected$/i);
      await user().post(`${TUNNELS}/cancel`, { tunnelName: name });
    });
    if (inject("pid"))
      await expect(greeting(sourcePort)).rejects.toThrow("ECONNREFUSED");
    await user().put(`${TUNNELS}/saved/${host.id}`, { connections: [] });
  });

  it("refuses bad ones, and has no gateways", async () => {
    for (const path of ["connect", "disconnect", "cancel"])
      await user().want(400, "POST", `${TUNNELS}/${path}`, { body: {} });
    expect(await user().get(`${TUNNELS}/gateways`)).toEqual([]);
  });
});
