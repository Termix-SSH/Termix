import type { Request, RequestHandler, Response, Router } from "express";
import ssh2 from "ssh2";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  generateSshKeyPair,
  publicKeyFromPrivate,
  type GeneratedSshKeyPair,
  type SshKeyKind,
} from "../../plugins/sdk/ssh-keys.js";
import { authLogger } from "../../logging/logger.js";
import { RemoteError } from "../change/types.js";
import { findUsableCredential } from "../../hosts/usable-credential.js";
import {
  unsupportedKeyMessage,
  unsupportedKeyType,
} from "../../hosts/unsupported-key.js";

const KEY_KINDS: SshKeyKind[] = [
  "ssh-ed25519",
  "ssh-rsa",
  "ecdsa-sha2-nistp256",
];

/** One authorized_keys line: type, base64 body, optional comment. */
const PUBLIC_KEY_LINE =
  /^(?:ssh-[a-z0-9-]+|ecdsa-sha2-[a-z0-9]+|sk-[a-z0-9@.-]+) [A-Za-z0-9+/]+={0,3}(?: [^\r\n]*)?$/;

/** ssh2 makes an RSA key off the main thread, where 8192 bits take seconds. */
function makeRsaPair(
  bits: number,
  passphrase: string | undefined,
  comment: string | undefined,
): Promise<GeneratedSshKeyPair> {
  return new Promise((resolve, reject) => {
    ssh2.utils.generateKeyPair(
      "rsa",
      {
        bits,
        comment: comment ?? "",
        ...(passphrase ? { passphrase, cipher: "aes256-ctr" } : {}),
      },
      (error, pair) => {
        if (error) return reject(error);
        resolve({
          privateKey: pair.private,
          publicKey: pair.public.trim(),
          keyType: "ssh-rsa",
        });
      },
    );
  });
}

export function isPublicKeyLine(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length < 16384 &&
    PUBLIC_KEY_LINE.test(value.trim())
  );
}

/** The credential's public key, from the saved one or its private key. */
export function credentialPublicKey(record: {
  publicKey?: string | null;
  privateKey?: string | null;
  key?: string | null;
  keyPassword?: string | null;
}): string | null {
  if (isPublicKeyLine(record.publicKey)) return record.publicKey.trim();
  const privateKey = record.privateKey || record.key;
  if (!privateKey) return null;
  return publicKeyFromPrivate(privateKey, record.keyPassword ?? undefined);
}

function text(value: unknown, max = 1024): string | undefined {
  return typeof value === "string" && value.length <= max ? value : undefined;
}

export function registerCredentialKeyRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
  requireCreatePermission: RequestHandler,
  requireViewPermission: RequestHandler,
): void {
  /**
   * @openapi
   * /credentials/keys/generate:
   *   post:
   *     summary: Make an SSH key pair
   *     description: Makes a new key pair and returns both halves. Nothing is saved.
   *     tags:
   *       - Credentials
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               type:
   *                 type: string
   *                 enum: [ssh-ed25519, ssh-rsa, ecdsa-sha2-nistp256]
   *               bits:
   *                 type: integer
   *               passphrase:
   *                 type: string
   *               comment:
   *                 type: string
   *     responses:
   *       200:
   *         description: The new key pair.
   *       400:
   *         description: Unknown key type or bad size.
   *       500:
   *         description: Could not make the key.
   * /credentials/generate-key-pair:
   *   post:
   *     summary: Make an SSH key pair, the old address
   *     description: Same as /credentials/keys/generate, for phone app 1.6.
   *     deprecated: true
   *     tags:
   *       - Credentials
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               keyType:
   *                 type: string
   *                 enum: [ssh-ed25519, ssh-rsa, ecdsa-sha2-nistp256]
   *               keySize:
   *                 type: integer
   *               passphrase:
   *                 type: string
   *     responses:
   *       200:
   *         description: The new key pair.
   *       400:
   *         description: Unknown key type or bad size.
   *       500:
   *         description: Could not make the key.
   */
  router.post(
    ["/keys/generate", "/generate-key-pair"],
    authenticateJWT,
    requireCreatePermission,
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const type = (body.type ?? body.keyType) as SshKeyKind;
      if (!KEY_KINDS.includes(type)) {
        return res.status(400).json({ error: "Unknown key type" });
      }
      const size = body.bits ?? body.keySize;
      const bits = size === undefined ? undefined : Number(size);
      if (
        type === "ssh-rsa" &&
        bits !== undefined &&
        (!Number.isInteger(bits) || bits < 2048 || bits > 8192)
      ) {
        return res
          .status(400)
          .json({ error: "RSA keys need 2048 to 8192 bits" });
      }
      try {
        const passphrase = text(body.passphrase);
        const comment = text(body.comment, 256);
        res.json(
          type === "ssh-rsa"
            ? await makeRsaPair(bits ?? 4096, passphrase, comment)
            : generateSshKeyPair(type, { passphrase, comment }),
        );
      } catch (error) {
        authLogger.error("Failed to generate an SSH key", error);
        res.status(500).json({ error: "Could not make the key" });
      }
    },
  );

  /**
   * @openapi
   * /credentials/keys/public:
   *   post:
   *     summary: Get the public key of a private key
   *     tags:
   *       - Credentials
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               privateKey:
   *                 type: string
   *               passphrase:
   *                 type: string
   *     responses:
   *       200:
   *         description: The public key line.
   *       400:
   *         description: The key could not be read.
   * /credentials/generate-public-key:
   *   post:
   *     summary: Get the public key of a private key, the old address
   *     description: Same as /credentials/keys/public, for phone app 1.6.
   *     deprecated: true
   *     tags:
   *       - Credentials
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               privateKey:
   *                 type: string
   *               keyPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: The public key line.
   *       400:
   *         description: The key could not be read.
   */
  router.post(
    ["/keys/public", "/generate-public-key"],
    authenticateJWT,
    requireViewPermission,
    (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const privateKey = text(body.privateKey, 65536);
      const type = privateKey ? unsupportedKeyType(privateKey) : null;
      if (type) {
        return res.status(400).json({ error: unsupportedKeyMessage(type) });
      }
      const publicKey = privateKey
        ? publicKeyFromPrivate(
            privateKey,
            text(body.passphrase ?? body.keyPassword),
          )
        : null;
      if (!publicKey) {
        return res.status(400).json({ error: "The key could not be read" });
      }
      res.json({ publicKey });
    },
  );

  /**
   * @openapi
   * /credentials/{id}/deploy:
   *   post:
   *     summary: Put a credential's public key on a host
   *     description: Connects to the host as the caller and adds the public key once to the key file its SSH server reads.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Whether the key was added or was already there.
   *       400:
   *         description: The credential has no public key.
   *       404:
   *         description: Credential or host not found.
   *       502:
   *         description: Could not connect or the command failed.
   *       500:
   *         description: Could not put the key on the host.
   */
  router.post(
    "/:id/deploy",
    authenticateJWT,
    requireViewPermission,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const credentialId = Number(req.params.id);
      const hostId = Number((req.body as { hostId?: unknown })?.hostId);
      if (!Number.isInteger(credentialId) || !Number.isInteger(hostId)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      try {
        const record = await findUsableCredential(credentialId, userId);
        if (!record) {
          return res.status(404).json({ error: "Credential not found" });
        }
        const publicKey = credentialPublicKey(record);
        if (!publicKey) {
          return res
            .status(400)
            .json({ error: "This credential has no public key" });
        }
        const { connectHost, resolveConnectHost, SshHostNotFoundError } =
          await import("../../hosts/connect/connect-host.js");
        const { classifyTestError } =
          await import("../../hosts/connect/test-connection.js");
        const { RemoteLogin } = await import("../change/remote.js");
        let connection;
        try {
          const host = await resolveConnectHost(hostId, userId);
          connection = await connectHost(host, {
            userId,
            purpose: "deploy-key",
            profile: "background",
            timeoutMs: 15000,
          });
        } catch (error) {
          if (error instanceof SshHostNotFoundError) {
            return res.status(404).json({ error: "Host not found" });
          }
          return res
            .status(502)
            .json({ ok: false, reason: classifyTestError(error) });
        }
        try {
          const remote = await RemoteLogin.open(connection.client, null);
          const added = await remote.addKey({ publicKey }, null);
          res.json({ ok: true, added });
        } catch (error) {
          const reason =
            error instanceof RemoteError ? error.reason : "command";
          res.status(502).json({ ok: false, reason });
        } finally {
          connection.dispose();
        }
      } catch (error) {
        authLogger.error("Failed to put a key on a host", error);
        res.status(500).json({ error: "Could not put the key on the host" });
      }
    },
  );
}
