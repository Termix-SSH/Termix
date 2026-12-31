import type { Request, Response, Router } from "express";
import {
  PluginCapabilityError,
  type PluginHostImportResult,
} from "../../plugins/sdk/backend.js";
import type { FeatureContext } from "../types.js";
import { logAndFail } from "../shared/responses.js";
import { jumpChains } from "../../hosts/import/jump-chains.js";
import { renderSshConfig } from "../../hosts/import/ssh-config-export.js";
import type { ImportFile } from "./importers/types.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { MAX_IMPORT_HOSTS } from "../../../types/app-import.js";

// Remmina and SecureCRT keep one file for each host.
const MAX_APP_FILES = 2500;
const MAX_APP_FILE_CHARS = 10 * 1024 * 1024;

function summary(result: PluginHostImportResult): string {
  return `Import completed: ${result.success} created, ${result.updated} updated, ${result.skipped} skipped, ${result.failed} failed`;
}

function importResponse(result: PluginHostImportResult) {
  return {
    message: summary(result),
    success: result.success,
    updated: result.updated,
    skipped: result.skipped,
    failed: result.failed,
    errors: result.errors,
  };
}

function fail(
  ctx: FeatureContext,
  res: Response,
  error: unknown,
  status: 400 | 500 = 400,
) {
  if (error instanceof PluginCapabilityError) {
    return res.status(403).json({ error: error.message });
  }
  const message = getErrorMessage(error);
  if (/lacks the .* permission/.test(message)) {
    return res.status(403).json({ error: message });
  }
  if (status === 500) return logAndFail(ctx, res, "Export failed", error);
  return res.status(400).json({ error: message });
}

export function registerRoutes(router: Router, ctx: FeatureContext): void {
  router.use(ctx.rbac.require("use") as never);

  /**
   * @openapi
   * /plugin-api/import-export/bulk-import:
   *   post:
   *     summary: Import hosts from Termix JSON rows
   *     description: Imports up to 10000 hosts for the signed-in user. The user needs the host create and edit permissions.
   *     tags:
   *       - Import and Export
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - hosts
   *             properties:
   *               hosts:
   *                 type: array
   *                 items:
   *                   type: object
   *               overwrite:
   *                 type: boolean
   *                 description: Update a host that matches on address, port and username instead of skipping it.
   *               credentials:
   *                 type: array
   *                 description: Credential placeholders the hosts can refer to by credentialAlias.
   *                 items:
   *                   type: object
   *     responses:
   *       200:
   *         description: Import completed.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: Not allowed to import hosts.
   */
  router.post("/bulk-import", async (req: Request, res: Response) => {
    const { hosts, overwrite, credentials } = req.body ?? {};
    if (!Array.isArray(hosts) || hosts.length === 0) {
      return res
        .status(400)
        .json({ error: "Hosts array is required and must not be empty" });
    }
    if (hosts.length > MAX_IMPORT_HOSTS) {
      return res.status(400).json({
        error: `Maximum ${MAX_IMPORT_HOSTS} hosts allowed per import`,
      });
    }
    try {
      const result = await ctx.hosts.importAll(hosts, {
        overwrite: overwrite === true,
        credentials: Array.isArray(credentials) ? credentials : undefined,
      });
      res.json(importResponse(result));
    } catch (error) {
      fail(ctx, res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/import-export/ssh-config-import:
   *   post:
   *     summary: Import hosts from an OpenSSH config file
   *     description: Parses the text of an OpenSSH config file and imports the hosts it defines.
   *     tags:
   *       - Import and Export
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - content
   *             properties:
   *               content:
   *                 type: string
   *                 description: The text of the config file.
   *               overwrite:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Import completed.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: Not allowed to import hosts.
   */
  router.post("/ssh-config-import", async (req: Request, res: Response) => {
    const { content, overwrite } = req.body ?? {};
    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({ error: "Config content is required" });
    }
    try {
      const result = await ctx.hosts.importSshConfig(content, {
        overwrite: overwrite === true,
      });
      res.json(importResponse(result));
    } catch (error) {
      fail(ctx, res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/import-export/app-import:
   *   post:
   *     summary: Import hosts from another app
   *     description: Reads hosts from an OpenSSH config, Termius or another CSV, MobaXterm, PuTTY, SecureCRT, mRemoteNG, Royal TS, Remmina, Tabby, Asbru, .rdp files, Apache Guacamole, Nexterm, XPipe or an Active Directory computer list. With preview set it only returns what it found. Otherwise the hosts are imported with the same rules as bulk-import, up to 10000 at once, and jump hosts are matched to existing hosts or added. Nothing in a file is run. The user needs the host create and edit permissions.
   *     tags:
   *       - Import and Export
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - files
   *             properties:
   *               files:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     name:
   *                       type: string
   *                     content:
   *                       type: string
   *                       description: The text of the file. Include key files, an SSH config's Include files or remmina.pref to have them read.
   *               format:
   *                 type: string
   *                 enum: [auto, termius, mobaxterm, putty, securecrt, mremoteng, royalts, remmina, tabby, asbru, sshconfig, rdp, guacamole, nexterm, xpipe, activedirectory]
   *               password:
   *                 type: string
   *                 description: The mRemoteNG master password, the Tabby vault passphrase or the Nexterm ENCRYPTION_KEY.
   *               defaultUsername:
   *                 type: string
   *                 description: Used for SSH hosts the file has no username for.
   *               overwrite:
   *                 type: boolean
   *               preview:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: What was found, or the import result, with what was left out and what could not be brought over. needsPassword is set when the file needs a password.
   *       400:
   *         description: The files could not be read.
   *       403:
   *         description: Not allowed to import hosts.
   */
  router.post("/app-import", async (req: Request, res: Response) => {
    const { files, format, password, defaultUsername, overwrite, preview } =
      req.body ?? {};
    if (
      !Array.isArray(files) ||
      files.length === 0 ||
      files.length > MAX_APP_FILES ||
      !files.every(
        (file) =>
          file &&
          typeof file.name === "string" &&
          typeof file.content === "string" &&
          file.content.length <= MAX_APP_FILE_CHARS,
      )
    ) {
      return res.status(400).json({ error: "Files are required" });
    }
    const [{ ImportFormatError, isAppFormat, toTermixRow }, { openApp }] =
      await Promise.all([
        import("./importers/index.js"),
        import("./importers/open.js"),
      ]);
    if (format !== undefined && format !== "auto" && !isAppFormat(format)) {
      return res.status(400).json({ error: "Unknown format" });
    }
    let parsed: Awaited<ReturnType<typeof openApp>>;
    try {
      parsed = await openApp({
        files: (files as ImportFile[]).map(({ name, content }) => ({
          name,
          content,
        })),
        format: isAppFormat(format) ? format : null,
        password:
          typeof password === "string" && password ? password : undefined,
      });
    } catch (error) {
      if (error instanceof ImportFormatError) {
        if (error.code === "needsPassword") {
          return res.json({ needsPassword: true });
        }
        return res.status(400).json({ error: error.message, code: error.code });
      }
      return fail(ctx, res, error);
    }
    if (parsed.hosts.length > MAX_IMPORT_HOSTS) {
      return res.status(400).json({
        error: `Maximum ${MAX_IMPORT_HOSTS} hosts allowed per import`,
        code: "tooMany",
      });
    }
    const fallbackUser =
      typeof defaultUsername === "string" ? defaultUsername.trim() : "";
    const graph = parsed.hosts.map((host) => ({
      row: toTermixRow(host, fallbackUser),
      hops: host.hops ?? [],
      implied: host.implied,
    }));
    const warnings = parsed.warnings ?? [];
    try {
      if (preview === true) {
        const { chains } = jumpChains(graph.map((host) => host.hops));
        const existing = await ctx.hosts.findImpliedHosts(graph);
        return res.json({
          format: parsed.format,
          hosts: parsed.hosts.map((host, index) => ({
            name: host.name,
            ip: host.ip,
            port: host.port,
            username: host.username,
            folder: host.folder,
            connectionType: host.connectionType,
            hasPassword: !!host.password,
            hasKey: !!host.key,
            implied: !!host.implied,
            existing: existing.get(index)?.name,
            via: chains[index].map(
              (hop) => existing.get(hop)?.name ?? parsed.hosts[hop].name,
            ),
          })),
          skipped: parsed.skipped,
          warnings,
        });
      }
      const result = await ctx.hosts.importGraph(graph, {
        overwrite: overwrite === true,
        // ssh uses the local user name when a config gives none, and matched
        // hosts in a config by address, port and user alone.
        ...(parsed.format === "sshconfig"
          ? { anyUsernameOptional: true, matchJumps: false }
          : {}),
      });
      res.json({
        format: parsed.format,
        ...importResponse(result),
        notImported: parsed.skipped,
        warnings,
      });
    } catch (error) {
      fail(ctx, res, error);
    }
  });

  /**
   * @openapi
   * /plugin-api/import-export/ssh-config-export:
   *   post:
   *     summary: Export SSH hosts as an OpenSSH config
   *     description: Writes the signed-in user's SSH hosts as an OpenSSH client config, with their jump hosts. Passwords are never included. Private keys come back as separate files only when includeKeys is set, only for keys the user may reveal, and that is written to the audit log.
   *     tags:
   *       - Import and Export
   *     requestBody:
   *       required: false
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostIds:
   *                 type: array
   *                 description: The hosts to write, all of them when left out. Their jump hosts are added.
   *                 items:
   *                   type: integer
   *               includeKeys:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: The config text, the key files and the number of hosts written.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: Not allowed to export hosts.
   *       500:
   *         description: Export failed.
   */
  router.post("/ssh-config-export", async (req: Request, res: Response) => {
    const { hostIds, includeKeys } = req.body ?? {};
    if (
      hostIds !== undefined &&
      !(
        Array.isArray(hostIds) &&
        hostIds.every((id) => Number.isInteger(id) && id > 0)
      )
    ) {
      return res.status(400).json({ error: "Invalid host ids" });
    }
    try {
      // All hosts, since a chosen host can jump through any of them.
      const exported = await ctx.hosts.exportMany();
      const result = renderSshConfig(
        exported.hosts as Record<string, unknown>[],
        { hostIds, includeKeys: includeKeys === true },
      );
      if (result.keys.length) {
        await ctx.audit.record({
          action: "reveal_secret",
          resourceType: "host",
          resourceId: "all",
          resourceName: "SSH config export",
          details: JSON.stringify({
            fields: ["key"],
            hosts: result.keys.length,
          }),
          success: true,
          request: req,
        });
      }
      res.json(result);
    } catch (error) {
      fail(ctx, res, error, 500);
    }
  });

  /**
   * @openapi
   * /plugin-api/import-export/export:
   *   get:
   *     summary: Export all of the signed-in user's hosts
   *     description: By default the hosts come with their passwords and keys decrypted. With share set, every secret is left out and hosts that use a saved credential point at a scrubbed credentials list by name. Every export is written to the audit log.
   *     tags:
   *       - Import and Export
   *     parameters:
   *       - in: query
   *         name: share
   *         required: false
   *         schema:
   *           type: string
   *         description: Set to 1 to export without secrets.
   *     responses:
   *       200:
   *         description: The exported hosts.
   *       403:
   *         description: Not allowed to export hosts.
   *       500:
   *         description: Export failed.
   */
  router.get("/export", async (req: Request, res: Response) => {
    const share = req.query.share === "1" || req.query.share === "true";
    try {
      const exported = await ctx.hosts.exportMany({ share });
      if (!share && exported.hosts.length > 0) {
        await ctx.audit.record({
          action: "reveal_secret",
          resourceType: "host",
          resourceId: "all",
          resourceName: "all hosts",
          details: JSON.stringify({
            fields: ["export"],
            hosts: exported.hosts.length,
          }),
          success: true,
          request: req,
        });
      }
      res.json(share ? exported : { hosts: exported.hosts });
    } catch (error) {
      fail(ctx, res, error, 500);
    }
  });

  /**
   * @openapi
   * /plugin-api/import-export/export/{id}:
   *   get:
   *     summary: Export one host with its passwords and keys
   *     tags:
   *       - Import and Export
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The exported host.
   *       400:
   *         description: Invalid host id.
   *       403:
   *         description: Not allowed to export hosts.
   *       404:
   *         description: Host not found.
   * /plugin-api/import-export/db/host/{id}/export:
   *   get:
   *     summary: Export one host, the old address
   *     description: Same as /plugin-api/import-export/export/{id}. Phone apps reach it through /host/db/host/{id}/export.
   *     deprecated: true
   *     tags:
   *       - Import and Export
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The exported host.
   *       400:
   *         description: Invalid host id.
   *       403:
   *         description: Not allowed to export hosts.
   *       404:
   *         description: Host not found.
   */
  router.get(
    ["/export/:id", "/db/host/:id/export"],
    async (req: Request, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({ error: "Invalid host id" });
      }
      try {
        const exported = await ctx.hosts.exportMany({ hostIds: [id] });
        const host = exported.hosts[0];
        if (!host) return res.status(404).json({ error: "SSH host not found" });
        await ctx.audit.record({
          action: "reveal_secret",
          resourceType: "host",
          resourceId: String(id),
          resourceName: typeof host.name === "string" ? host.name : undefined,
          details: JSON.stringify({ fields: ["export"] }),
          success: true,
          request: req,
        });
        res.json(host);
      } catch (error) {
        fail(ctx, res, error, 500);
      }
    },
  );
}
