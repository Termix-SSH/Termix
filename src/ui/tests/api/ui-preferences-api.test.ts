import { afterEach, expect, it, vi } from "vitest";
import { saveUiPreferences } from "@/api/ui-preferences-api";

afterEach(() => vi.unstubAllGlobals());

it("sends a save that outlives the page", async () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  await saveUiPreferences({ density: "compact" }, true);

  const [url, init] = fetchMock.mock.calls[0] as unknown as [
    string,
    RequestInit,
  ];
  expect(url).toMatch(/\/ui-preferences$/);
  expect(init).toMatchObject({
    method: "PUT",
    body: '{"density":"compact"}',
    keepalive: true,
    credentials: "include",
  });
  const headers = new Headers(init.headers);
  expect(headers.get("content-type")).toBe("application/json");
  expect(headers.get("x-termix-device-id")).toBeTruthy();
});
