import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function jwt(payload: Record<string, unknown>): string {
  const part = btoa(JSON.stringify(payload))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `h.${part}.s`;
}

const LINKED = jwt({ userId: "u1", sessionId: "s1" });
const linked = vi.hoisted(() => ({
  value: null as { serverUrl: string; token: string } | null,
}));

vi.mock("@/lib/linked-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/linked-server")>()),
  getLinkedSession: async () => linked.value,
}));

import {
  RemoteFrameError,
  remoteFrameRequest,
} from "@/plugin-host/frames/frame-remote-api";
import { dropFrameToken } from "@/plugin-host/frames/frame-token";

let issued = 0;
let calls: Array<{ url: string; init: RequestInit }> = [];
let answer: (url: string, init: RequestInit) => Response;

function frameToken(): string {
  issued += 1;
  return jwt({ userId: "u1", sessionId: "s1", n: issued });
}

beforeEach(() => {
  dropFrameToken();
  issued = 0;
  calls = [];
  linked.value = { serverUrl: "https://linked.example/termix", token: LINKED };
  vi.stubGlobal("electronAPI", { isElectron: true });
  answer = () =>
    new Response('{"ok":true}', {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (url.endsWith("/plugins/frame-tokens")) {
        const id = JSON.parse(String(init.body)).ids[0];
        return new Response(
          JSON.stringify({
            tokens: { [id]: { token: frameToken(), expiresIn: 300 } },
          }),
          { status: 200 },
        );
      }
      calls.push({ url, init });
      return answer(url, init);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("remoteFrameRequest", () => {
  it("calls the plugin's route on the linked server with a plugin token", async () => {
    const result = await remoteFrameRequest("session-sharing", {
      method: "post",
      url: "/create?x=1",
      params: { y: 2 },
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer stolen",
        Cookie: "jwt=x",
      },
      data: '{"hostId":4}',
    });
    expect(result).toMatchObject({ status: 200, data: '{"ok":true}' });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0];
    expect(url).toBe(
      "https://linked.example/termix/plugin-api/session-sharing/create?x=1&y=2",
    );
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toMatch(/^Bearer h\./);
    expect(headers.get("authorization")).not.toBe(`Bearer ${LINKED}`);
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("content-type")).toBe("application/json");
    expect(init.credentials).toBe("omit");
    expect(init.method).toBe("POST");
  });

  it("keeps a request inside the plugin's own routes", async () => {
    for (const url of ["/../other/create", "/%2e%2e/other/create", "/.."]) {
      await expect(
        remoteFrameRequest("session-sharing", { method: "get", url }),
      ).rejects.toBeInstanceOf(RemoteFrameError);
    }
    expect(calls).toHaveLength(0);
    for (const url of ["/..%2f..%2fusers", "https://evil.example/x"]) {
      await remoteFrameRequest("session-sharing", { method: "get", url });
    }
    for (const call of calls) {
      expect(call.url).toMatch(
        /^https:\/\/linked\.example\/termix\/plugin-api\/session-sharing\//,
      );
    }
  });

  it("refuses methods and bodies it does not know", async () => {
    await expect(
      remoteFrameRequest("session-sharing", { method: "TRACE", url: "/" }),
    ).rejects.toThrow("method");
    await expect(
      remoteFrameRequest("session-sharing", {
        method: "post",
        url: "/",
        data: { raw: true },
      }),
    ).rejects.toThrow("body");
  });

  it("reuses the token and asks again once when the server refuses it", async () => {
    await remoteFrameRequest("session-sharing", { method: "get", url: "/a" });
    await remoteFrameRequest("session-sharing", { method: "get", url: "/b" });
    expect(issued).toBe(1);

    let refused = false;
    answer = () => {
      if (!refused) {
        refused = true;
        return new Response("", { status: 401 });
      }
      return new Response("{}", { status: 200 });
    };
    const result = await remoteFrameRequest("session-sharing", {
      method: "get",
      url: "/c",
    });
    expect(result.status).toBe(200);
    expect(issued).toBe(2);
  });

  it("asks for a new token when the link moves to another server", async () => {
    await remoteFrameRequest("session-sharing", { method: "get", url: "/a" });
    linked.value = { serverUrl: "https://other.example", token: LINKED };
    await remoteFrameRequest("session-sharing", { method: "get", url: "/a" });
    expect(issued).toBe(2);
    expect(calls[1].url).toBe(
      "https://other.example/plugin-api/session-sharing/a",
    );
  });

  it("fails when this desktop is not linked", async () => {
    linked.value = null;
    await expect(
      remoteFrameRequest("session-sharing", { method: "get", url: "/a" }),
    ).rejects.toThrow("not linked");
    expect(calls).toHaveLength(0);
  });

  it("rebuilds form entries as multipart without a frame content type", async () => {
    await remoteFrameRequest("file-manager", {
      method: "post",
      url: "/upload",
      headers: { "Content-Type": "multipart/form-data" },
      data: {
        form: [
          ["path", "/tmp"],
          ["file", new Blob(["hi"]), "a.txt"],
        ],
      },
    });
    const { init } = calls[0];
    expect(init.body).toBeInstanceOf(FormData);
    const body = init.body as FormData;
    expect(body.get("path")).toBe("/tmp");
    expect((body.get("file") as File).name).toBe("a.txt");
    expect(new Headers(init.headers).get("content-type")).toBeNull();
  });

  // A picked file keeps its path on disk across postMessage, and the shell's
  // renderer may not read it, so fetch cannot size the part and streams it.
  it("sends a picked file as its bytes, not as the file on disk", async () => {
    const picked = new File(["hi"], "a.txt", { type: "text/plain" });
    const append = vi.spyOn(FormData.prototype, "append");
    await remoteFrameRequest("file-manager", {
      method: "post",
      url: "/upload",
      data: { form: [["file", picked, "a.txt"]] },
    });
    const sent = append.mock.calls[0][1] as Blob;
    append.mockRestore();
    expect(sent).not.toBeInstanceOf(File);
    expect(sent.size).toBe(picked.size);
    expect(sent.type).toBe("text/plain");
    const file = (calls[0].init.body as FormData).get("file") as File;
    expect(file.name).toBe("a.txt");
  });
});
