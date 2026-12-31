/**
 * ssh://, rdp:// and vnc:// links and .rdp files, which anyone can hand to the
 * desktop app.
 */
import assert from "node:assert";
import { createRequire } from "node:module";
import { fuzz, hostile } from "../fuzz/harness.js";

const { parseConnectLink, parseRdpFile, rdpPath, linkScheme } = createRequire(
  import.meta.url,
)("../../../../electron/connect-request.cjs");

type Request = Record<string, unknown> | null;

/** Whatever got through is safe to show and to dial. */
function sound(request: Request): void {
  if (!request) return;
  assert.match(String(request.host), /^[[\]a-z0-9_.:-]+$/i);
  for (const key of ["port", "gatewayPort"]) {
    const port = request[key];
    if (port === undefined) continue;
    assert(Number.isInteger(port) && (port as number) > 0);
    assert((port as number) < 65536);
  }
  for (const value of Object.values(request)) {
    // Nothing that turns text around or ends a line reaches the page.
    if (typeof value === "string") {
      assert.doesNotMatch(value, /[\p{C}\p{Zl}\p{Zp}]/u);
    }
  }
  assert(!("password" in request));
}

const rdp = [
  "screen mode id:i:2",
  "full address:s:desk.example:3390",
  "username:s:CORP\\ada",
  "password 51:b:0100",
  "gatewayhostname:s:gw.example.com:8443",
  "gatewayusagemethod:i:1",
  "remoteapplicationmode:i:1",
  "remoteapplicationprogram:s:||Excel",
  "remoteapplicationcmdline:s:/e",
  "loadbalanceinfo:s:tsv://MS Terminal Services Plugin.1.Farm",
  "drivestoredirect:s:*",
].join("\r\n");

fuzz({
  name: "connect-link",
  input: hostile(
    [
      "ssh://ada:secret@host.example.com:2222",
      "rdp://CORP%5Cada@[2001:db8::1]:3390/",
      "vnc://10.0.0.1",
      "ssh://bücher.example",
    ],
    {
      words: [
        "%",
        "%00",
        "%E2%80%AE",
        "\u202e",
        "@",
        "[",
        "]",
        ":",
        "\\",
        "-",
        "xn--",
        "65536",
      ],
    },
  ),
  run(input) {
    const link = input.toString("utf8");
    linkScheme(link);
    sound(parseConnectLink(link));
    rdpPath(link, "/tmp");
    rdpPath(`${link}.rdp`, "/tmp");
  },
});

fuzz({
  name: "rdp-file",
  input: hostile(
    [
      rdp,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(rdp, "utf16le")]),
    ],
    {
      words: [
        "full address:s:",
        "server port:i:",
        ":i:99999999999",
        "\r\n",
        ":",
        "[",
        "\u202e",
        "username:s:-x",
      ],
    },
  ),
  run(input) {
    sound(parseRdpFile(input, "a\u202efile.rdp"));
  },
});
