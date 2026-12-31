import { afterEach, describe, expect, it, vi } from "vitest";
import { ISSUER, installIdp, startServer, type TestServer } from "./helpers.js";

const DISCOVERY = `${ISSUER}/.well-known/openid-configuration`;
const PATH = "/providers/oidc-discovery";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const read = (issuer_url: unknown) =>
  server!.request("POST", PATH, { body: { issuer_url } });

describe("filling a provider from its issuer", () => {
  it("reads the endpoints, also from the address of the document", async () => {
    const idp = await installIdp();
    idp.routes.set(DISCOVERY, () =>
      Response.json({
        authorization_endpoint: `${ISSUER}/auth`,
        token_endpoint: `${ISSUER}/token`,
        something_else: "secret",
      }),
    );
    server = await startServer();
    for (const typed of [`${ISSUER}/`, DISCOVERY]) {
      const { status, body } = await read(typed);
      expect(status).toBe(200);
      expect(body).toEqual({
        issuer_url: ISSUER,
        authorization_url: `${ISSUER}/auth`,
        token_url: `${ISSUER}/token`,
      });
    }
  });

  it("says why it could not", async () => {
    const idp = await installIdp();
    server = await startServer();
    for (const bad of ["", "idp.example", "file:///etc/passwd", 4, undefined])
      expect((await read(bad)).status).toBe(400);
    idp.routes.set(DISCOVERY, () => new Response("no", { status: 404 }));
    expect((await read(ISSUER)).body.error).toContain("404");
    idp.routes.set(DISCOVERY, () => Response.json(null));
    expect((await read(ISSUER)).status).toBe(400);
    idp.routes.set(DISCOVERY, () =>
      Response.json({
        authorization_endpoint: "javascript:alert(1)",
        token_endpoint: `${ISSUER}/token`,
      }),
    );
    expect((await read(ISSUER)).status).toBe(400);
  });

  it("needs the right to manage providers", async () => {
    server = await startServer({ permissions: [] });
    expect((await read(ISSUER)).status).toBe(403);
  });
});
