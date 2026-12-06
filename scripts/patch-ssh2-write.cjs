const fs = require("node:fs");

// Some SSH servers reset the connection when a packet and its MAC arrive in
// separate TCP segments. OpenSSH sends both in one write, so do the same.
const MARK = "// termix-one-write";

function replaceOnce(source, from, to, label) {
  const first = source.indexOf(from);
  if (first === -1 || source.indexOf(from, first + 1) !== -1) {
    throw new Error(`ssh2 changed (${label}); review the one write patch`);
  }
  return source.replace(from, () => to);
}

function patchCryptoSource(source) {
  if (source.includes(MARK)) return source;
  const start = source.indexOf("class GenericCipherNative {");
  const end = source.indexOf("class GenericCipherBinding {", start);
  if (start === -1 || end === -1) {
    throw new Error(
      "ssh2 changed (GenericCipherNative); review the one write patch",
    );
  }
  let region = source.slice(start, end);
  region = replaceOnce(
    region,
    `    let mac;
    if (this._macETM) {`,
    `    let mac;
    let head; ${MARK}
    if (this._macETM) {`,
    "encrypt start",
  );
  region = replaceOnce(
    region,
    `      this._onWrite(lenBytes);
      this._onWrite(encrypted);
`,
    `      head = Buffer.concat([lenBytes, encrypted]);
`,
    "etm writes",
  );
  region = replaceOnce(
    region,
    `      const encrypted = this._cipherInstance.update(packet);
      this._onWrite(encrypted);
`,
    `      const encrypted = this._cipherInstance.update(packet);
      head = encrypted;
`,
    "packet write",
  );
  region = replaceOnce(
    region,
    `    this._onWrite(digest);
`,
    `    this._onWrite(Buffer.concat([head, digest]));
`,
    "mac write",
  );
  return source.slice(0, start) + region + source.slice(end);
}

if (require.main === module) {
  const target = require.resolve("ssh2/lib/protocol/crypto.js");
  const source = fs.readFileSync(target, "utf8");
  const result = patchCryptoSource(source);
  if (result !== source) fs.writeFileSync(target, result);
  console.log("[patch-ssh2-write] Packets and their MAC go out in one write");
}

module.exports = { patchCryptoSource };
