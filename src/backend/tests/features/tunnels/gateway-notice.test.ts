import { expect, it } from "vitest";
import { startServer } from "./helpers.js";

it("shows the removal notice only to the owner and keeps the gateway after dismissal", async () => {
  const server = await startServer();
  try {
    const db = server.db.sqlite;
    db.prepare(
      `INSERT INTO p_tunnels_gateways(user_id,name,private_host_id,public_host_id,endpoint,listen_port,public_key,private_key,peer_public_key,peer_private_key) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      "user-1",
      "Old gateway",
      7,
      8,
      "example.test",
      54321,
      "a",
      "b",
      "c",
      "d",
    );
    expect(await server.request("GET", "/gateways")).toEqual({
      status: 200,
      body: [],
    });
    const saved = db.prepare("SELECT * FROM p_tunnels_gateways").all();
    expect(
      (await server.request("GET", "/gateway-notice", { user: "user-2" })).body,
    ).toEqual({ show: false });
    expect((await server.request("GET", "/gateway-notice")).body).toEqual({
      show: true,
    });
    expect((await server.request("POST", "/gateway-notice")).status).toBe(204);
    expect((await server.request("GET", "/gateway-notice")).body).toEqual({
      show: false,
    });
    expect(db.prepare("SELECT * FROM p_tunnels_gateways").all()).toEqual(saved);
  } finally {
    await server.close();
  }
});
