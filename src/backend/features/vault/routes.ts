import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { AuthSessions } from "./auth-session.js";
import type {
  ProfileInput,
  ProfileRow,
  ProfileStore,
} from "./profile-store.js";
import { sendResultPage } from "../opkssh/result-page.js";
import { normalizeCaUrl, normalizeFingerprint } from "./step-ca-client.js";
import { isProvider, isStepCa, PROVIDERS } from "./vault-client.js";
import {
  asObject,
  asString,
  isHttpUrl,
  isNonEmptyString,
} from "../../utils/values.js";
import { getErrorMessage } from "../../utils/error-message.js";

/**
 * The signer sends the browser back here without a Termix session: the
 * sign-in is matched by the state the signer issued.
 */
export const PUBLIC_PATHS = ["/oidc/callback"];

const providerError = `provider must be one of ${PROVIDERS.join(", ")}`;

const NULLABLE_FIELDS = [
  "description",
  "folder",
  "vaultNamespace",
  "oidcMount",
  "oidcRole",
  "sshMount",
  "validPrincipals",
  "keyType",
  "fingerprint",
  "provisioner",
] as const;

function readTags(value: unknown): string {
  return Array.isArray(value)
    ? value.filter(isNonEmptyString).join(",")
    : asString(value);
}

/** The fields a request sets. The ones it left out are not in the answer. */
function readFields(body: Record<string, unknown>): ProfileInput {
  const fields: ProfileInput = {};
  for (const key of ["name", "vaultAddr", "sshRole"] as const) {
    if (body[key] !== undefined) fields[key] = asString(body[key]).trim();
  }
  for (const key of NULLABLE_FIELDS) {
    if (body[key] !== undefined)
      fields[key] = asString(body[key]).trim() || null;
  }
  if (body.tags !== undefined) fields.tags = readTags(body.tags);
  if (isProvider(body.provider)) fields.provider = body.provider;
  if (body.requireUsernamePrincipal !== undefined)
    fields.requireUsernamePrincipal = body.requireUsernamePrincipal !== false;
  if (body.shared !== undefined) fields.shared = !!body.shared;
  return fields;
}

/** An address with a login in it would be shown to everyone who sees it. */
function hasLogin(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { username, password } = new URL(address);
  return !!(username || password);
}

/**
 * Checks a profile as it will be saved and tidies its step-ca fields. A
 * step-ca profile needs an https CA URL, the root fingerprint and the
 * provisioner; a Vault or OpenBao one needs the SSH role.
 */
function checkProfile(
  profile: ProfileInput,
): { error: string } | { fields: ProfileInput } {
  const vaultAddr = profile.vaultAddr?.trim() ?? "";
  if (!isNonEmptyString(profile.name) || !vaultAddr) {
    return { error: "name, vaultAddr and sshRole are required" };
  }
  if (hasLogin(vaultAddr)) {
    return { error: "vaultAddr must not hold a user name or password" };
  }
  if (!isStepCa(profile.provider)) {
    if (!isNonEmptyString(profile.sshRole)) {
      return { error: "name, vaultAddr and sshRole are required" };
    }
    if (!isHttpUrl(vaultAddr)) {
      return { error: "vaultAddr must be an http or https URL" };
    }
    return { fields: {} };
  }
  if (!isNonEmptyString(profile.provisioner)) {
    return { error: "A step-ca profile needs fingerprint and provisioner" };
  }
  try {
    return {
      fields: {
        vaultAddr: normalizeCaUrl(vaultAddr),
        fingerprint: normalizeFingerprint(profile.fingerprint ?? ""),
        sshRole: "",
      },
    };
  } catch (error) {
    return { error: getErrorMessage(error) };
  }
}

function formatProfile(row: ProfileRow, userId: string) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    folder: row.folder,
    tags: row.tags ? row.tags.split(",").filter(Boolean) : [],
    provider: row.provider ?? "vault",
    vaultAddr: row.vaultAddr,
    vaultNamespace: row.vaultNamespace,
    oidcMount: row.oidcMount,
    oidcRole: row.oidcRole,
    sshMount: row.sshMount,
    sshRole: row.sshRole,
    validPrincipals: row.validPrincipals,
    keyType: row.keyType,
    fingerprint: row.fingerprint,
    provisioner: row.provisioner,
    requireUsernamePrincipal: !!row.requireUsernamePrincipal,
    shared: !!row.shared,
    owned: row.userId === userId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parseId(req: Request): number | null {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function registerRoutes(
  ctx: FeatureContext,
  router: Router,
  profiles: ProfileStore,
  sessions: AuthSessions,
): void {
  const userId = () => ctx.currentActor() as string;

  /** What is wrong with the fields a request sent, before anything is read. */
  const refuse = async (
    body: Record<string, unknown>,
  ): Promise<{ status: number; error: string } | null> => {
    if (body.provider !== undefined && !isProvider(body.provider)) {
      return { status: 400, error: providerError };
    }
    if (body.shared && !(await ctx.rbac.has("share"))) {
      return {
        status: 403,
        error: "You are not allowed to share certificate profiles",
      };
    }
    return null;
  };

  /**
   * @openapi
   * /plugin-api/vault/oidc/callback:
   *   get:
   *     summary: OIDC callback
   *     description: Public. The redirect URI a Vault or OpenBao OIDC role allows. Matches the sign-in by the state the signer issued, has it sign the ephemeral key and tells the terminal to reconnect.
   *     tags: [SSH Certificates]
   *     parameters:
   *       - in: query
   *         name: state
   *         schema:
   *           type: string
   *       - in: query
   *         name: code
   *         schema:
   *           type: string
   *       - in: query
   *         name: error
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Signed in; an HTML page that closes itself.
   *       400:
   *         description: The sign-in failed or is no longer active.
   */
  router.get("/oidc/callback", async (req: Request, res: Response) => {
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const error = typeof req.query.error === "string" ? req.query.error : "";

    const reply = (ok: boolean, message: string) =>
      sendResultPage(res, ok ? 200 : 400, { ok, detail: message });

    if (error) {
      const message = `Sign-in returned: ${error}`;
      sessions.refuse(state, message);
      return reply(false, message);
    }
    if (!state || !code) return reply(false, "Missing state or code.");
    const result = await sessions.complete(state, code);
    return reply(result.ok, result.message);
  });

  router.use("/profiles", ctx.rbac.require("use") as never);

  /**
   * @openapi
   * /plugin-api/vault/profiles:
   *   get:
   *     summary: List certificate profiles
   *     description: The caller's own Vault, OpenBao and step-ca profiles and every shared one. Needs vault.use.
   *     tags: [SSH Certificates]
   *     responses:
   *       200:
   *         description: Array of certificate profile objects.
   *       403:
   *         description: Missing vault.use.
   */
  router.get("/profiles", async (_req: Request, res: Response) => {
    const rows = await profiles.listVisible(userId());
    res.json(rows.map((row) => formatProfile(row, userId())));
  });

  /**
   * @openapi
   * /plugin-api/vault/profiles:
   *   post:
   *     summary: Create a certificate profile
   *     description: Creates a Vault, OpenBao or step-ca profile owned by the caller. For step-ca, vaultAddr is the https CA URL and fingerprint and provisioner are required instead of sshRole. Needs vault.use, and vault.share to mark it shared.
   *     tags: [SSH Certificates]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, vaultAddr]
   *             properties:
   *               name:
   *                 type: string
   *               provider:
   *                 type: string
   *                 enum: [vault, openbao, step-ca]
   *                 default: vault
   *               vaultAddr:
   *                 type: string
   *               vaultNamespace:
   *                 type: string
   *               oidcMount:
   *                 type: string
   *               oidcRole:
   *                 type: string
   *               sshMount:
   *                 type: string
   *               sshRole:
   *                 type: string
   *               validPrincipals:
   *                 type: string
   *               keyType:
   *                 type: string
   *               fingerprint:
   *                 type: string
   *                 description: step-ca only. The root certificate's SHA-256.
   *               provisioner:
   *                 type: string
   *                 description: step-ca only. The OIDC provisioner's name.
   *               requireUsernamePrincipal:
   *                 type: boolean
   *                 default: true
   *                 description: step-ca only. The certificate must name the host's login user.
   *               shared:
   *                 type: boolean
   *     responses:
   *       201:
   *         description: The created profile.
   *       400:
   *         description: Missing or invalid fields, or an unknown provider.
   *       403:
   *         description: Missing vault.use, or vault.share for a shared profile.
   */
  router.post("/profiles", async (req: Request, res: Response) => {
    const body = asObject(req.body);
    const refused = await refuse(body);
    if (refused) {
      return res.status(refused.status).json({ error: refused.error });
    }
    const fields = readFields(body);
    const input = {
      provider: "vault",
      tags: "",
      requireUsernamePrincipal: true,
      shared: false,
      ...fields,
      name: fields.name ?? "",
      vaultAddr: fields.vaultAddr ?? "",
      sshRole: fields.sshRole ?? "",
    };
    const checked = checkProfile(input);
    if ("error" in checked) {
      return res.status(400).json({ error: checked.error });
    }
    const row = await profiles.create(userId(), {
      ...input,
      ...checked.fields,
    });
    res.status(201).json(formatProfile(row, userId()));
  });

  /**
   * @openapi
   * /plugin-api/vault/profiles/{id}:
   *   put:
   *     summary: Update a certificate profile
   *     description: Only the owner may edit a profile. Needs vault.use, and vault.share to mark it shared.
   *     tags: [SSH Certificates]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *     responses:
   *       200:
   *         description: The updated profile.
   *       400:
   *         description: Invalid profile id or fields, or an unknown provider.
   *       403:
   *         description: Not the owner, or sharing without vault.share.
   *       404:
   *         description: Profile not found.
   */
  router.put("/profiles/:id", async (req: Request, res: Response) => {
    const id = parseId(req);
    if (id === null)
      return res.status(400).json({ error: "Invalid profile id" });
    const existing = await profiles.findById(id);
    if (!existing) return res.status(404).json({ error: "Profile not found" });
    if (existing.userId !== userId()) {
      return res
        .status(403)
        .json({ error: "Only the owner can edit this profile" });
    }

    const body = asObject(req.body);
    const refused = await refuse(body);
    if (refused) {
      return res.status(refused.status).json({ error: refused.error });
    }
    const fields = readFields(body);
    const checked = checkProfile({ ...existing, ...fields });
    if ("error" in checked) {
      return res.status(400).json({ error: checked.error });
    }
    const updated = await profiles.update(id, { ...fields, ...checked.fields });
    if (!updated) return res.status(404).json({ error: "Profile not found" });
    res.json(formatProfile(updated, userId()));
  });

  /**
   * @openapi
   * /plugin-api/vault/profiles/{id}:
   *   delete:
   *     summary: Delete a certificate profile
   *     description: Deletes a profile and every certificate cached for it. Only the owner may delete it. Needs vault.use.
   *     tags: [SSH Certificates]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Deleted.
   *       400:
   *         description: Invalid profile id.
   *       403:
   *         description: Not the owner.
   *       404:
   *         description: Profile not found.
   */
  router.delete("/profiles/:id", async (req: Request, res: Response) => {
    const id = parseId(req);
    if (id === null)
      return res.status(400).json({ error: "Invalid profile id" });
    const existing = await profiles.findById(id);
    if (!existing) return res.status(404).json({ error: "Profile not found" });
    if (existing.userId !== userId()) {
      return res
        .status(403)
        .json({ error: "Only the owner can delete this profile" });
    }
    await profiles.remove(existing);
    res.json({ success: true });
  });
}
