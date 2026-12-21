import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();

vi.mock("@/api/client", () => ({
  authApi: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
  },
  forgetClientAuth: vi.fn(),
  markUserAuthenticated: vi.fn(),
  handleApiError: (error: unknown) => {
    throw error;
  },
}));
vi.mock("@/main-axios", () => ({
  authApi: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
  },
  handleApiError: (error: unknown) => {
    throw error;
  },
}));

const { getUserInfo } = await import("@/api/auth-api");
const { getUiPreferences, saveUiPreferences, forgetUiPreferences } =
  await import("@/api/ui-preferences-api");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  forgetUiPreferences();
});

describe("getUserInfo", () => {
  it("shares one request between callers asking at once", async () => {
    const reply = deferred<{ data: { username: string } }>();
    get.mockReturnValue(reply.promise);
    const a = getUserInfo();
    const b = getUserInfo();
    reply.resolve({ data: { username: "ana" } });
    expect(await a).toEqual({ username: "ana" });
    expect(await b).toEqual({ username: "ana" });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("asks again once the earlier request is done", async () => {
    get.mockResolvedValue({ data: { username: "ana" } });
    await getUserInfo();
    await getUserInfo();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failure", async () => {
    get.mockRejectedValueOnce(new Error("down"));
    await expect(getUserInfo()).rejects.toThrow("down");
    get.mockResolvedValue({ data: { username: "ana" } });
    expect(await getUserInfo()).toEqual({ username: "ana" });
  });
});

describe("getUiPreferences", () => {
  it("reuses a read from a moment ago", async () => {
    get.mockResolvedValue({ data: { preferences: {} } });
    await getUiPreferences();
    await getUiPreferences();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("reads again after a save", async () => {
    get.mockResolvedValue({ data: { preferences: {} } });
    put.mockResolvedValue({});
    await getUiPreferences();
    await saveUiPreferences({});
    await getUiPreferences();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("reads again after it is forgotten at sign out", async () => {
    get.mockResolvedValue({ data: { preferences: {} } });
    await getUiPreferences();
    forgetUiPreferences();
    await getUiPreferences();
    expect(get).toHaveBeenCalledTimes(2);
  });
});
