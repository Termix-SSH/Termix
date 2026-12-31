import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { UpdateCheckError } from "../../updates/latest-release.js";
import { routeCall } from "../fixtures/route-source.js";

const { ast, call: route } = routeCall("updates/version-routes.ts", "/version");
const callback = route.arguments[2];

async function invoke(
  fetchLatestRelease: ReturnType<typeof vi.fn>,
  channel = "stable",
) {
  const handler = runInNewContext(
    ts.transpileModule(`(${callback.getText(ast)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      getLocalVersion: () => "2.7.1",
      databaseLogger: { warn: vi.fn(), error: vi.fn() },
      fetchLatestRelease,
      UpdateCheckError,
      getCoreChannel: async () => channel,
      updateStatus: () => "requires_update",
    },
  );
  const res = { json: vi.fn(), status: vi.fn(), send: vi.fn() };
  res.status.mockReturnValue(res);
  await handler({ query: {} }, res);
  return res;
}

it("keeps the installed version when the update service is unreachable", async () => {
  const res = await invoke(vi.fn().mockRejectedValue(new Error("offline")));
  expect(res.json).toHaveBeenCalledWith({
    localVersion: "2.7.1",
    status: "unknown",
  });
  expect(res.status).not.toHaveBeenCalled();
});
it("keeps the installed version if the release has no parseable version", async () => {
  const res = await invoke(vi.fn().mockResolvedValue(null));
  expect(res.json).toHaveBeenCalledWith({
    localVersion: "2.7.1",
    status: "unknown",
    channel: "stable",
  });
});
it("still reports a newer release when the check succeeds", async () => {
  const res = await invoke(
    vi.fn().mockResolvedValue({ version: "2.8.0", tagName: "v2.8.0" }),
  );
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({
      localVersion: "2.7.1",
      status: "requires_update",
      remoteVersion: "2.8.0",
      channel: "stable",
    }),
  );
});
it("checks the channel the instance is on", async () => {
  const fetchLatest = vi
    .fn()
    .mockResolvedValue({ version: "2.8.0-beta.1", tagName: "v2.8.0-beta.1" });
  const res = await invoke(fetchLatest, "beta");
  expect(fetchLatest).toHaveBeenCalledWith("beta");
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({ channel: "beta", remoteVersion: "2.8.0-beta.1" }),
  );
});

it("keeps the page of the release feed within bounds", async () => {
  const { ast: file, call } = routeCall(
    "updates/version-routes.ts",
    "/releases/rss",
  );
  const asked: string[] = [];
  const handler = runInNewContext(
    ts.transpileModule(`(${call.arguments[2].getText(file)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      clamp: (value: number, low: number, high: number) =>
        Math.min(high, Math.max(low, value)),
      databaseLogger: { warn: vi.fn(), error: vi.fn() },
      REPO_OWNER: "o",
      REPO_NAME: "r",
      publishedReleases: () => [],
      UpdateCheckError,
      fetchGitHubAPI: async (path: string) => {
        asked.push(path);
        return { data: [], cached: false };
      },
    },
  );
  const res = { json: vi.fn(), status: vi.fn() };
  res.status.mockReturnValue(res);
  await handler({ query: { page: "99999", per_page: "-5" } }, res);
  expect(asked).toEqual(["/repos/o/r/releases?page=50&per_page=1"]);
});

it("answers the releases page without an error when GitHub is unreachable", async () => {
  const { ast: file, call } = routeCall(
    "updates/version-routes.ts",
    "/version/releases",
  );
  const error = vi.fn();
  const handler = runInNewContext(
    ts.transpileModule(`(${call.arguments[2].getText(file)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      getLocalVersion: () => "27.1.0",
      databaseLogger: { error },
      UpdateCheckError,
      fetchLatestRelease: () =>
        Promise.reject(new UpdateCheckError(new Error("offline"))),
    },
  );
  const res = { json: vi.fn(), status: vi.fn() };
  await handler({}, res);
  expect(res.json).toHaveBeenCalledWith({
    localVersion: "27.1.0",
    stable: null,
    beta: null,
    checked: false,
  });
  expect(res.status).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});
