import { describe, expect, it } from "vitest";
import { addAccess } from "./lib/openapi-access.mjs";

const routes = {
  "GET /open": { access: "public" },
  "GET /things/:id": { access: "user" },
  "DELETE /things/:id": { access: "user", permission: "things.delete" },
  "ALL /admin": { access: "admin" },
};

const spec = (path: string, method: string, responses = {}) => ({
  paths: { [path]: { [method]: { responses: { ...responses } } } },
});

describe("access in the API document", () => {
  it("asks for no login on a public route", () => {
    const { paths } = addAccess(spec("/open", "get"), { routes });
    expect(paths["/open"].get).toEqual({ responses: {}, security: [] });
  });

  it("adds 401 where a login is needed, and 403 where a permission is", () => {
    const read = addAccess(spec("/things/{thing}", "get"), { routes });
    expect(Object.keys(read.paths["/things/{thing}"].get.responses)).toEqual([
      "401",
    ]);
    const remove = addAccess(spec("/things/{thing}", "delete"), { routes });
    expect(
      Object.keys(remove.paths["/things/{thing}"].delete.responses),
    ).toEqual(["401", "403"]);
    const admin = addAccess(spec("/admin", "post"), { routes });
    expect(Object.keys(admin.paths["/admin"].post.responses)).toEqual([
      "401",
      "403",
    ]);
  });

  it("keeps what a route says itself, and leaves unknown routes alone", () => {
    const own = addAccess(
      spec("/things/{id}", "get", { 401: { description: "Own words" } }),
      { routes },
    );
    expect(own.paths["/things/{id}"].get.responses[401].description).toBe(
      "Own words",
    );
    const other = addAccess(spec("/other", "get"), { routes });
    expect(other.paths["/other"].get).toEqual({ responses: {} });
  });
});
