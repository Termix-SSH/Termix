// The TLS the desktop app hands to its own Node, over real pipes. Windows
// treats those differently, and the unit tests only run on Linux.
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { once } from "node:events";
import { startCertificateTls } from "../../src/backend/features/remote-desktop/engine/worker/node-tls.ts";

const SIZE = 3_000_000;
const fixture = (name) =>
  fs.readFileSync(
    new URL(
      "../../src/backend/tests/features/remote-desktop/engine/worker/rdp/fixtures/" +
        name,
      import.meta.url,
    ),
  );
const late = setTimeout(() => {
  console.error("The TLS through the shipped Node hangs");
  process.exit(1);
}, 20_000);

const server = tls.createServer(
  {
    key: fixture("no-signature-key.pem"),
    cert: fixture("no-signature-cert.pem"),
  },
  (socket) => {
    socket.on("error", () => {});
    socket.pipe(socket);
  },
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const raw = net.connect(server.address().port, "127.0.0.1");
await once(raw, "connect");
await new Promise((done, failed) => {
  let back = 0;
  const plain = startCertificateTls(
    raw,
    process.execPath,
    { rejectUnauthorized: false, host: "127.0.0.1" },
    () => {
      plain.on("data", (chunk) => {
        back += chunk.length;
        if (back === SIZE) done();
      });
      plain.write(Buffer.alloc(SIZE, "x"));
    },
  );
  plain.on("error", failed);
});
clearTimeout(late);
console.log("TLS through the shipped Node works");
process.exit(0);
