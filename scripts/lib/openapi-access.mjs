// Adds what authz.json already knows to the OpenAPI document, so no route has
// to repeat it: who needs a login (401) and who needs a permission (403).
const plain = (route) =>
  route.replace(/:[^/]+|\{[^}]+\}/g, "{}").replace(/\/$/, "");

export function addAccess(spec, authz) {
  const entries = new Map();
  for (const [key, entry] of Object.entries(authz.routes)) {
    const [method, route] = key.split(" ");
    entries.set(`${method} ${plain(route)}`, entry);
  }
  for (const [route, operations] of Object.entries(spec.paths ?? {})) {
    for (const [method, operation] of Object.entries(operations)) {
      const entry =
        entries.get(`${method.toUpperCase()} ${plain(route)}`) ??
        entries.get(`ALL ${plain(route)}`);
      if (!entry) continue;
      if (entry.access === "public") {
        operation.security ??= [];
        continue;
      }
      operation.responses ??= {};
      operation.responses["401"] ??= { description: "Not signed in." };
      if (entry.access === "admin" || entry.permission || entry.resource)
        operation.responses["403"] ??= { description: "Not allowed." };
    }
  }
  return spec;
}
