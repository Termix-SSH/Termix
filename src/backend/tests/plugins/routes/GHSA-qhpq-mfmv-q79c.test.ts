/** Everything that starts a plugin goes through the wait for other admins. */
import { beforeEach, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  record: { state: "disabled", manifestJson: "{}" },
  capabilities: {} as Record<string, string[]>,
  plan: { enable: [] as string[], disable: [] as string[], missing: [] },
  hold: vi.fn(),
  retry: vi.fn(),
  setState: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../../../plugins/runtime.js", () => ({
  getPluginRuntime: () => ({
    loader: {
      list: () => [],
      get: (id: string) => ({
        state: "active",
        manifest: { id, capabilities: mocks.capabilities[id] ?? [] },
      }),
      retry: mocks.retry,
    },
  }),
}));
vi.mock("../../../plugins/safe-mode.js", () => ({
  mayRunInSafeMode: () => true,
}));
vi.mock("../../../plugins/permissions.js", () => ({
  invalidatePluginPermissionCache: () => {},
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => false,
  planStateChange: async () => mocks.plan,
  setPluginState: mocks.setState,
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentPluginRepository: () => ({
    findById: async () => mocks.record,
    update: mocks.update,
  }),
  createCurrentPluginPermissionGrantRepository: () => ({}),
}));
vi.mock("../../../auth/admin-holds.js", () => ({
  needsHold: (list: string[]) => list.filter((c) => c === "process:spawn"),
  holdIfNeeded: async (_req: unknown, res: express.Response, ask: unknown) => {
    mocks.hold(ask);
    res.status(202).json({ held: true });
    return true;
  },
}));
vi.mock("../../../plugins/routes/shared.js", () => {
  const next = (_a: unknown, _b: unknown, go: () => void) => go();
  return {
    authenticateJWT: next,
    requireManagePlugins: next,
    isManagedByLinkedServer: async () => false,
    SIGN_IN_CAPABILITIES: ["auth:provide"],
    declaredCapabilities: () => [],
    pluginName: () => "Sample",
    auditPluginAction: async () => {},
    sendManageError: (res: express.Response) => res.status(500).json({}),
    readCapabilities: () => undefined,
    readVersion: () => undefined,
  };
});

const { registerStateRoutes } =
  await import("../../../plugins/routes/state.js");

const app = express();
app.use(express.json());
const router = express.Router();
registerStateRoutes(router);
app.use("/plugins", router);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.record.state = "disabled";
  mocks.capabilities = {};
  mocks.plan = { enable: [], disable: [], missing: [] };
  mocks.setState.mockResolvedValue({ enable: [], disable: [] });
});

it("does not start a plugin that is off through retry", async () => {
  const res = await request(app).post("/plugins/sample/retry");
  expect(res.status).toBe(409);
  expect(res.body.code).toBe("PLUGIN_DISABLED");
  expect(mocks.retry).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("still starts a failed one again", async () => {
  mocks.record.state = "failed";
  expect((await request(app).post("/plugins/sample/retry")).status).toBe(200);
  expect(mocks.retry).toHaveBeenCalledWith("sample");
});

it("counts what the dependencies may do", async () => {
  mocks.plan.enable = ["runner"];
  mocks.capabilities.runner = ["process:spawn"];
  const res = await request(app)
    .patch("/plugins/sample/state")
    .send({ enabled: true });
  expect(res.status).toBe(202);
  expect(mocks.hold).toHaveBeenCalledOnce();
  expect(mocks.setState).not.toHaveBeenCalled();
});

it("counts the sign-in plugins that stop with it", async () => {
  mocks.plan.disable = ["login"];
  mocks.capabilities.login = ["auth:provide"];
  const res = await request(app)
    .patch("/plugins/sample/state")
    .send({ enabled: false });
  expect(res.status).toBe(202);
});
