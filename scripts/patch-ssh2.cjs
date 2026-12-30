/**
 * Fixes ssh2 after an install. Each patch throws when the ssh2 source it
 * changes looks different, so an update can never drop one silently.
 *
 * - agent.js: skip the payload of agent requests ssh2 does not know
 * - keyParser.js, agent.js, Protocol.js: FIDO security keys (sk- key types)
 * - crypto.js: send a packet and its MAC in one write
 * - Channel.js, client.js: a shell with a screen asks for less output ahead
 * - kex.js: group1-sha1 in the desktop app, whose crypto has no modp2 group
 */
const fs = require("node:fs");

const SK_ED = "sk-ssh-ed25519@openssh.com";
const SK_EC = "sk-ecdsa-sha2-nistp256@openssh.com";

function replaceOnce(source, from, to, label) {
  const first = source.indexOf(from);
  if (first === -1 || source.indexOf(from, first + 1) !== -1) {
    throw new Error(`ssh2 changed (${label}); review scripts/patch-ssh2.cjs`);
  }
  return source.replace(from, () => to);
}

const SKIP_REQUEST =
  "              // Skip the rest of a request ssh2 does not support.\n" +
  "              p += this[SYM_MSGLEN] - 1;\n";

function patchAgentRequests(source) {
  if (source.includes(SKIP_REQUEST)) return source;
  const failure =
    "            default: {\n" +
    "              const req = new AgentInboundRequest(msgType);\n" +
    "              this[SYM_REQS].push(req);\n" +
    "              this.failureReply(req);\n";
  return replaceOnce(source, failure, failure + SKIP_REQUEST, "agent requests");
}

function patchKeyParserSource(source) {
  if (source.includes("// termix-sk")) return source;
  let out = replaceOnce(
    source,
    `    case 'ecdsa-sha2-nistp521':
      return true;
    case 'ssh-ed25519':
      if (eddsaSupported)
        return true;`,
    `    case 'ecdsa-sha2-nistp521':
      return true;
    case '${SK_EC}': // termix-sk
      return true;
    case '${SK_ED}':
    case 'ssh-ed25519':
      if (eddsaSupported)
        return true;`,
    "key types",
  );
  out = replaceOnce(
    out,
    `    default:
      return new Error(\`Unsupported OpenSSH public key type: \${baseType}\`);
  }

  return new OpenSSH_Public(`,
    `    case '${SK_ED}':
    case '${SK_EC}': {
      // Public blob only; the security key signs, so there is no private half.
      const rest = data.subarray(data._pos || 0);
      const typeLen = Buffer.byteLength(baseType);
      pubSSH = Buffer.allocUnsafe(4 + typeLen + rest.length);
      writeUInt32BE(pubSSH, typeLen, 0);
      pubSSH.utf8Write(baseType, 4, typeLen);
      pubSSH.set(rest, 4 + typeLen);
      algo = baseType === '${SK_ED}' ? null : 'sha256';
      break;
    }
    default:
      return new Error(\`Unsupported OpenSSH public key type: \${baseType}\`);
  }

  return new OpenSSH_Public(`,
    "parseDER",
  );
  return out;
}

function patchAgentSignatures(source) {
  if (source.includes("skTrailer")) return source;
  return replaceOnce(
    source,
    `              binaryParser.init(signature, 0);
              binaryParser.readString(true);
              signature = binaryParser.readString();
              binaryParser.clear();`,
    `              binaryParser.init(signature, 0);
              binaryParser.readString(true);
              signature = binaryParser.readString();
              // Security key signatures end with flags and a counter.
              const skTrailer = signature === undefined
                ? undefined
                : binaryParser.readRaw();
              binaryParser.clear();
              if (skTrailer && skTrailer.length)
                signature.skTrailer = Buffer.from(skTrailer);`,
    "agent sign response",
  );
}

function patchProtocolSource(source) {
  if (source.includes("skTrailer")) return source;
  const start = source.indexOf("  authPK(username, pubKey, keyAlgo, cbSign) {");
  const end = source.indexOf("  authHostbased(", start);
  if (start === -1 || end === -1) {
    throw new Error("ssh2 changed (authPK); review the security key patch");
  }
  let region = source.slice(start, end);
  region = replaceOnce(
    region,
    `      signature = convertSignature(signature, keyType);`,
    `      const skTrailer = signature && signature.skTrailer;
      signature = convertSignature(signature, keyType);`,
    "authPK sign",
  );
  region = replaceOnce(
    region,
    `          + 4 + algoLen + 4 + sigLen
      );`,
    `          + 4 + algoLen + 4 + sigLen + (skTrailer ? skTrailer.length : 0)
      );`,
    "authPK alloc",
  );
  region = replaceOnce(
    region,
    `      writeUInt32BE(packet, 4 + algoLen + 4 + sigLen, p += pubKeyLen);`,
    `      writeUInt32BE(
        packet,
        4 + algoLen + 4 + sigLen + (skTrailer ? skTrailer.length : 0),
        p += pubKeyLen
      );`,
    "authPK length",
  );
  region = replaceOnce(
    region,
    `      packet.set(signature, p += 4);`,
    `      packet.set(signature, p += 4);
      if (skTrailer)
        packet.set(skTrailer, p + sigLen);`,
    "authPK copy",
  );
  return source.slice(0, start) + region + source.slice(end);
}

function patchAgentSource(source) {
  return patchAgentSignatures(patchAgentRequests(source));
}

// ssh2 writes a packet and its MAC to the socket in two to four pieces. Some
// SSH servers reset the connection when those arrive in separate TCP segments.
// OpenSSH sends both in one write. It also makes AES-GCM several times faster.
const ONE_WRITE = "// termix-one-write";

const CIPHERS = [
  ["ChaChaPolyCipherNative", "mac"],
  ["AESGCMCipherNative", "tag"],
  ["GenericCipherNative", "digest"],
];

function patchCipher(source, name, macVariable) {
  const review = `ssh2 changed (${name}); review the one write patch`;
  const start = source.indexOf(`class ${name} {`);
  const end = source.indexOf("\nclass ", start);
  if (start === -1 || end === -1) throw new Error(review);
  let region = source.slice(start, end);

  const guard = "    if (this._dead)\n      return;\n";
  const last = `    this._onWrite(${macVariable});\n`;
  for (const anchor of [guard, last]) {
    if (region.split(anchor).length !== 2) throw new Error(review);
  }
  if (region.indexOf("this._onWrite(", region.indexOf(last) + last.length) > 0)
    throw new Error(review);

  region = region
    .replace(last, "@@LAST@@")
    .replaceAll("this._onWrite(", "parts.push(")
    .replace(guard, `${guard}    const parts = []; ${ONE_WRITE}\n`)
    .replace(
      "@@LAST@@",
      `    parts.push(${macVariable});\n    this._onWrite(Buffer.concat(parts));\n`,
    );
  return source.slice(0, start) + region + source.slice(end);
}

function patchCryptoSource(source) {
  if (source.includes(ONE_WRITE)) return source;
  return CIPHERS.reduce(
    (out, [name, macVariable]) => patchCipher(out, name, macVariable),
    source,
  );
}

// The prime behind diffie-hellman-group1-sha1 (RFC 2409, section 6.2).
const MODP2_PRIME =
  "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74" +
  "020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F1437" +
  "4FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED" +
  "EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE65381FFFFFFFFFFFFFFFF";

function patchKexSource(source) {
  if (source.includes(MODP2_PRIME)) return source;
  return replaceOnce(
    source,
    "        this._dh = createDiffieHellmanGroup(this.groupName);\n",
    `        this._dh = this.groupName === 'modp2'
          ? createDiffieHellman(
            Buffer.from(
              '${MODP2_PRIME}',
              'hex'
            ),
            2
          )
          : createDiffieHellmanGroup(this.groupName);
`,
    "group1",
  );
}

// A shell's output that is on the way still has to be drawn after Ctrl+C. With
// ssh2's 2 MB for every channel that takes seconds, so one with a pty gets less.
const PTY_WINDOW = "256 * 1024; // termix-pty-window";

function patchChannelSource(source) {
  if (source.includes("maxWindow")) return source;
  const threshold = "channel.incoming.window <= WINDOW_THRESHOLD";
  let out = source;
  for (const [from, to, label] of [
    [
      `      highWaterMark: MAX_WINDOW,
      allowHalfOpen`,
      `      highWaterMark: info.incoming.maxWindow || MAX_WINDOW,
      allowHalfOpen`,
      "channel buffer",
    ],
    [
      `if (this._${threshold})
        windowAdjust(this._channel);`,
      "windowAdjust(this._channel);",
      "stderr window",
    ],
    [
      `if (this.incoming.window <= WINDOW_THRESHOLD)
        windowAdjust(this);`,
      "windowAdjust(this);",
      "channel window",
    ],
    [
      `  const amt = MAX_WINDOW - self.incoming.window;
  if (amt <= 0)
    return;`,
      `  const max = self.incoming.maxWindow || MAX_WINDOW;
  if (self.incoming.window > max / 2)
    return;
  const amt = max - self.incoming.window;`,
      "window size",
    ],
  ]) {
    out = replaceOnce(out, from, to, label);
  }
  return out;
}

function patchClientSource(source) {
  if (source.includes(PTY_WINDOW)) return source;
  const adjust = `          if (channel.incoming.window <= WINDOW_THRESHOLD)
            windowAdjust(channel);`;
  if (source.split(adjust).length !== 3) {
    throw new Error("ssh2 changed (window); review the pty window patch");
  }
  let out = source.replaceAll(adjust, "          windowAdjust(channel);");
  for (const [from, to, label] of [
    [
      `function openChannel(self, type, opts, cb) {`,
      `const PTY_WINDOW = ${PTY_WINDOW}

function openChannel(self, type, opts, cb) {`,
      "openChannel",
    ],
    [
      `  const initWindow = MAX_WINDOW;
  const maxPacket = PACKET_SIZE;

  if (typeof opts === 'function') {
    cb = opts;
    opts = {};
  }
`,
      `  const maxPacket = PACKET_SIZE;

  if (typeof opts === 'function') {
    cb = opts;
    opts = {};
  }
  const initWindow = opts.pty ? PTY_WINDOW : MAX_WINDOW;
`,
      "openChannel window",
    ],
    [
      `  wrapper.type = type;
`,
      `  wrapper.type = type;
  wrapper.maxWindow = initWindow;
`,
      "openChannel wrapper",
    ],
    [
      `              id: info.recipient,
              window: MAX_WINDOW,`,
      `              id: info.recipient,
              window: channel.maxWindow,
              maxWindow: channel.maxWindow,`,
      "open confirmation",
    ],
    [
      `    const extraOpts = { allowHalfOpen: (opts.allowHalfOpen !== false) };
`,
      `    const extraOpts = {
      allowHalfOpen: (opts.allowHalfOpen !== false),
      pty: !!opts.pty
    };
`,
      "exec",
    ],
    [
      `      wndopts = undefined;
    }

    openChannel(this, 'session', (err, chan) => {`,
      `      wndopts = undefined;
    }

    openChannel(this, 'session', { pty: wndopts !== false }, (err, chan) => {`,
      "shell",
    ],
  ]) {
    out = replaceOnce(out, from, to, label);
  }
  return out;
}

const PATCHES = {
  "ssh2/lib/Channel.js": patchChannelSource,
  "ssh2/lib/client.js": patchClientSource,
  "ssh2/lib/agent.js": patchAgentSource,
  "ssh2/lib/protocol/keyParser.js": patchKeyParserSource,
  "ssh2/lib/protocol/Protocol.js": patchProtocolSource,
  "ssh2/lib/protocol/crypto.js": patchCryptoSource,
  "ssh2/lib/protocol/kex.js": patchKexSource,
};

if (require.main === module) {
  for (const [id, patch] of Object.entries(PATCHES)) {
    const target = require.resolve(id);
    const source = fs.readFileSync(target, "utf8");
    const result = patch(source);
    if (result !== source) fs.writeFileSync(target, result);
  }
  console.log("[patch-ssh2] ssh2 is patched");
}

module.exports = { PATCHES, patchAgentSource, patchCryptoSource };
