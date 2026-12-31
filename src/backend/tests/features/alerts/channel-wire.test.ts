/**
 * Every channel sends a real request (or mail) to a receiver on this machine,
 * with the awkward text an alert can hold.
 */

import { createECDH, randomBytes } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deliverToChannels } from "../../../features/alerts/send.js";
import { sendMail } from "../../../features/alerts/mail.js";
import type {
  OutgoingAlert,
  SenderDeps,
} from "../../../features/alerts/channels/types.js";
import type { DeliverableChannel } from "../../../features/alerts/repository.js";
import { generateVapidKeys } from "../../../features/alerts/web-push.js";
import {
  CHANNEL_TYPES,
  type ChannelType,
} from "../../../../types/alerts/types.js";

const browser = createECDH("prime256v1");
browser.generateKeys();

const CONFIGS: Record<ChannelType, Record<string, unknown>> = {
  ntfy: { url: "https://ntfy.example", topic: "termix", token: "tk_secret" },
  discord: { url: "https://discord.example/api/webhooks/1/secret" },
  webhook: { url: "https://hook.example/in" },
  slack: { url: "https://hooks.slack.example/services/secret" },
  teams: { url: "https://teams.example/hook" },
  gotify: { url: "https://gotify.example", token: "apptoken" },
  pushover: { token: "apptoken", userKey: "userkey" },
  telegram: { token: "123:secret", chatId: "-100" },
  matrix: {
    url: "https://matrix.example",
    token: "syt_secret",
    roomId: "!room:matrix.example",
  },
  mobile: { token: "ExpoPushToken[abc]", platform: "android" },
  webpush: {
    endpoint: "https://push.example/send/secret",
    p256dh: browser.getPublicKey("base64url"),
    auth: randomBytes(16).toString("base64url"),
  },
  email: { to: "ops@example.com, second@example.com" },
};

const AWKWARD: OutgoingAlert = {
  itemId: 7,
  title: 'Ünicode 🔥 <b>"host"</b> *bold* _x_ [y](z) & `code`',
  // As long as the hub lets a body be.
  body: `line one\nline <two> & @everyone\n${"é🔥 ".repeat(1000)}`.slice(
    0,
    3999,
  ),
  severity: "critical",
  category: "host.status",
  source: "host-status",
  link: { url: "https://termix.example/hosts/1?a=1&b=ü" },
};

interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

const received: Received[] = [];
let status = 200;
let web: http.Server;
let base = "";
const mails: string[] = [];
let smtpServer: net.Server;
let smtpPort = 0;

const listen = (server: net.Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as net.AddressInfo).port),
    ),
  );

/** Just enough of a mail server to take one message and keep it. */
function mailServer() {
  return net.createServer((socket) => {
    let data = "";
    let inData = false;
    socket.write("220 test ESMTP\r\n");
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      if (inData) {
        if (!data.endsWith("\r\n.\r\n")) return;
        mails.push(data);
        data = "";
        inData = false;
        socket.write("250 kept\r\n");
        return;
      }
      if (!data.endsWith("\r\n")) return;
      const command = data.slice(0, 4).toUpperCase();
      data = "";
      if (command === "DATA") {
        inData = true;
        socket.write("354 go on\r\n");
      } else if (command === "QUIT") {
        socket.end("221 bye\r\n");
      } else {
        socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
}

beforeAll(async () => {
  web = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        path: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      res.statusCode = status;
      res.end(status === 200 ? '{"data":{"status":"ok"},"ok":true}' : "no");
    });
  });
  base = `http://127.0.0.1:${await listen(web)}`;
  smtpServer = mailServer();
  smtpPort = await listen(smtpServer);
});

afterAll(() => {
  web.close();
  smtpServer.close();
});

beforeEach(() => {
  status = 200;
  received.length = 0;
  mails.length = 0;
});

/** The real request, sent to the receiver instead of the service. */
const toReceiver = (url: string, init?: RequestInit) => {
  const target = new URL(url);
  return fetch(`${base}${target.pathname}${target.search}`, init);
};

const senders = (): SenderDeps => ({
  fetch: (url, init) => toReceiver(url, init as RequestInit),
  webPush: {
    keys: async () => generateVapidKeys(),
    post: (url, init) =>
      toReceiver(url, {
        method: "POST",
        headers: init.headers,
        body: new Uint8Array(init.body),
      }),
  },
  privateAllowlist: async () => [],
  smtp: async () => ({
    host: "127.0.0.1",
    port: smtpPort,
    secure: false,
    user: "",
    password: "",
    from: "termix@example.com",
  }),
  sendMail,
});

const channel = (type: ChannelType): DeliverableChannel => ({
  id: 1,
  name: type,
  type,
  enabled: true,
  config: CONFIGS[type],
  quiet: null,
  summary: null,
  lastSummaryAt: null,
  createdAt: "2027-01-01T00:00:00Z",
});

const send = async (type: ChannelType) =>
  (await deliverToChannels([channel(type)], AWKWARD, senders()))[0];

const overHttp = CHANNEL_TYPES.filter((type) => type !== "email");

describe("every channel on the wire", () => {
  it.each(overHttp)("sends an awkward alert over %s", async (type) => {
    expect(await send(type)).toEqual({ channelId: 1, name: type, ok: true });
    expect(received).toHaveLength(1);
    const [request] = received;
    expect(request.body.length).toBeGreaterThan(0);
    // Every service here refuses a bigger message.
    expect(request.body.length).toBeLessThan(20_000);
    const json = /json/.test(request.headers["content-type"] ?? "");
    if (json) JSON.parse(request.body.toString("utf8"));
    // Nothing was cut through the middle of a character.
    if (type !== "webpush") {
      expect(request.body.toString("utf8")).not.toContain("\uFFFD");
    }
  });

  it("sends an awkward alert by email", async () => {
    expect(await send("email")).toMatchObject({ ok: true });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toContain("To: ops@example.com, second@example.com");
    expect(mails[0]).toMatch(/^Subject: =\?UTF-8\?/m);
    const [headers, ...rest] = mails[0].split("\r\n\r\n");
    const encoded = rest.join("\r\n\r\n");
    const text = /Content-Transfer-Encoding: base64/i.test(headers)
      ? Buffer.from(encoded, "base64").toString("utf8")
      : encoded.replace(/=\r\n/g, "");
    expect(text).toContain("line <two> & @everyone");
  });

  it.each(overHttp)(
    "tries %s again only when the refusal can pass",
    async (type) => {
      status = 429;
      const busy = await send(type);
      expect(busy).toMatchObject({ ok: false, retry: true });
      expect(busy.error).toContain("429");

      status = 401;
      const refused = await send(type);
      expect(refused.ok).toBe(false);
      expect(refused.retry).toBeUndefined();
      expect(refused.error).toContain("401");
      expect(refused.error).not.toContain("secret");
    },
  );
});
