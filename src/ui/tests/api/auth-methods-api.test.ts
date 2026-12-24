import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/main-axios", () => ({ authApi: { get }, handleApiError: vi.fn() }));

import {
  getLoginMethods,
  getPublicSecondFactors,
  getRememberDeviceAllowed,
  getRestoringLogins,
} from "@/api/auth-methods-api";

const all = () =>
  Promise.all([
    getLoginMethods(),
    getPublicSecondFactors(),
    getRestoringLogins(),
    getRememberDeviceAllowed(),
  ]);

beforeEach(() => get.mockReset());

describe("the public login methods", () => {
  it("come from one request when asked at the same time", async () => {
    get.mockResolvedValue({
      data: {
        methods: [{ id: "sso" }],
        secondFactors: [{ id: "totp" }],
        restoring: [{ name: "LDAP", failed: false }],
        rememberDevice: false,
      },
    });
    expect(await all()).toEqual([
      [{ id: "sso" }],
      [{ id: "totp" }],
      [{ name: "LDAP", failed: false }],
      false,
    ]);
    expect(get).toHaveBeenCalledTimes(1);
    await getLoginMethods();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("fall back when the server does not answer, or answers oddly", async () => {
    get.mockRejectedValueOnce(new Error("offline"));
    expect(await all()).toEqual([[], [], [], true]);
    get.mockResolvedValueOnce({ data: "<html>" });
    expect(await all()).toEqual([[], [], [], true]);
  });
});
