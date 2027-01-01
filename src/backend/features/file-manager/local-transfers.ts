/** Copies between this computer and a host, in the desktop app. */
import { once } from "node:events";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable, type Writable } from "node:stream";
import type { Express } from "express";
import type { PluginLocalResponse } from "../../plugins/sdk/backend.js";
import type { LocalDeps } from "./local-deps.js";

const PROGRESS_INTERVAL_MS = 150;

// The two streaming routes a transfer may call.
const TRANSFER_ROUTES = Object.freeze({
  uploadFileStream: "/uploadFileStream",
  downloadFileStream: "/downloadFileStream",
});

const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

interface ActiveTransfer {
  userId: string;
  abort: () => void;
}

function describeHttpError(statusCode: number, bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText);
    if (parsed && typeof parsed.error === "string") return parsed.error;
    if (parsed && typeof parsed.message === "string") return parsed.message;
  } catch {
    // not JSON
  }
  return bodyText?.trim() || `Request failed with status ${statusCode}`;
}

function resolveTransfer(
  body: Record<string, unknown>,
  route: keyof typeof TRANSFER_ROUTES,
) {
  const origin = body.origin;
  if (origin !== "local" && origin !== "remote") {
    throw new Error(`Unknown transfer origin: ${String(origin)}`);
  }
  const deviceId = body.deviceId;
  const headers: Record<string, string> = {};
  if (deviceId !== undefined && deviceId !== null && deviceId !== "") {
    if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) {
      throw new Error("Invalid device id");
    }
    headers["X-Termix-Device-ID"] = deviceId;
  }
  return {
    origin: origin as "local" | "remote",
    headers,
    subPath: TRANSFER_ROUTES[route],
  };
}

async function readText(response: PluginLocalResponse): Promise<string> {
  return response.text().catch(() => "");
}

export function registerLocalTransfers(
  app: Express,
  { ctx, handle, emit }: LocalDeps,
): void {
  const activeTransfers = new Map<string, ActiveTransfer>();
  ctx.disposables.add(() => {
    for (const state of activeTransfers.values()) state.abort();
  });

  // Progress for the owner's transfers, throttled.
  const progressReporter = (userId: string, transferId: string) => {
    let lastSentAt = 0;
    return (transferred: number, total?: number, force = false) => {
      const now = Date.now();
      if (!force && now - lastSentAt < PROGRESS_INTERVAL_MS) return;
      lastSentAt = now;
      emit(userId, { type: "progress", transferId, transferred, total });
    };
  };

  /**
   * @openapi
   * /plugin-api/file-manager/local/upload:
   *   post:
   *     summary: Copy a file from this computer to a host
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [transferId, localPath]
   *             properties:
   *               transferId:
   *                 type: string
   *               localPath:
   *                 type: string
   *               fileName:
   *                 type: string
   *               url:
   *                 type: string
   *                 description: Where on the server to send the file
   *               fields:
   *                 type: object
   *                 description: Extra form fields
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/upload",
    handle(async (req, userId) => {
      const body = req.body as Record<string, unknown>;
      const transferId = String(body.transferId ?? "");
      const localPath = String(body.localPath ?? "");
      if (!transferId || !localPath) {
        throw new Error("Missing upload parameters");
      }
      const { origin, headers, subPath } = resolveTransfer(
        body,
        "uploadFileStream",
      );

      const { stream: fileStream, size } =
        await ctx.desktop.local.fs.openRead(localPath);
      const boundary = `----TermixLocalUpload${Date.now()}${Math.random()
        .toString(36)
        .slice(2)}`;
      const safeName = String(body.fileName || path.basename(localPath))
        .replace(/[\r\n]/g, " ")
        .replace(/"/g, "%22");
      let preamble = "";
      for (const [key, value] of Object.entries(
        (body.fields as Record<string, unknown>) ?? {},
      )) {
        if (value === undefined || value === null) continue;
        preamble +=
          `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="${key.replace(/["\r\n]/g, "")}"\r\n\r\n` +
          `${String(value)}\r\n`;
      }
      preamble +=
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${safeName}"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\n`;

      const report = progressReporter(userId, transferId);
      const controller = new AbortController();
      const source = fileStream as unknown as Readable;
      activeTransfers.set(transferId, {
        userId,
        abort: () => {
          controller.abort();
          source.destroy();
        },
      });

      let sent = 0;
      async function* multipart() {
        yield Buffer.from(preamble, "utf8");
        for await (const chunk of source as AsyncIterable<Buffer>) {
          sent += chunk.length;
          report(sent, size);
          yield chunk;
        }
        yield Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
      }

      try {
        const response = await ctx.desktop.local.pluginFetch(origin, subPath, {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": `multipart/form-data; boundary=${boundary}`,
          },
          body: Readable.from(multipart()),
          signal: controller.signal,
        });
        const text = await readText(response);
        if (!response.ok) {
          throw new Error(describeHttpError(response.status, text));
        }
        report(size, size, true);
        return { bytes: size };
      } catch (error) {
        source.destroy();
        if (controller.signal.aborted) throw new Error("Transfer cancelled");
        throw error;
      } finally {
        activeTransfers.delete(transferId);
      }
    }),
  );

  /**
   * @openapi
   * /plugin-api/file-manager/local/download:
   *   post:
   *     summary: Copy a file from a host to this computer
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [transferId, destPath]
   *             properties:
   *               transferId:
   *                 type: string
   *               destPath:
   *                 type: string
   *               rootPath:
   *                 type: string
   *               url:
   *                 type: string
   *                 description: Where on the server to read from
   *               body:
   *                 type: object
   *                 description: Sent with that request
   *               overwrite:
   *                 type: boolean
   *               expectedSize:
   *                 type: integer
   *               modified:
   *                 type: number
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/download",
    handle(async (req, userId) => {
      const body = req.body as Record<string, unknown>;
      const transferId = String(body.transferId ?? "");
      const destPath = String(body.destPath ?? "");
      if (!transferId || !destPath) {
        throw new Error("Missing download parameters");
      }
      const { origin, headers, subPath } = resolveTransfer(
        body,
        "downloadFileStream",
      );

      const download = await ctx.desktop.local.fs.openDownload({
        rootPath: String(body.rootPath ?? ""),
        destPath,
        transferId,
        overwrite: body.overwrite === true,
      });

      const report = progressReporter(userId, transferId);
      const controller = new AbortController();
      activeTransfers.set(transferId, {
        userId,
        abort: () => controller.abort(),
      });

      try {
        const response = await ctx.desktop.local.pluginFetch(origin, subPath, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(body.body ?? {}),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(
            describeHttpError(response.status, await readText(response)),
          );
        }
        const total =
          Number(response.headers.get("content-length")) ||
          Number(body.expectedSize) ||
          undefined;
        let received = 0;
        const sink = download.stream as unknown as Writable;
        if (response.body) {
          for await (const chunk of response.body) {
            received += chunk.length;
            if (!sink.write(chunk)) {
              // A sink that already failed never drains.
              if (sink.destroyed)
                throw sink.errored ?? new Error("The file was not written");
              await once(sink, "drain", { signal: controller.signal });
            }
            report(received, total);
          }
        }
        report(received, total ?? received, true);
        const published = await download.publish();
        const modified = Number(body.modified);
        if (body.modified !== undefined && Number.isFinite(modified)) {
          await fsp
            .utimes(published, new Date(), new Date(modified))
            .catch(() => {});
        }
        return { path: published };
      } catch (error) {
        await download.abort();
        if (controller.signal.aborted) throw new Error("Transfer cancelled");
        throw error;
      } finally {
        activeTransfers.delete(transferId);
      }
    }),
  );

  /**
   * @openapi
   * /plugin-api/file-manager/local/cancel:
   *   post:
   *     summary: Stop a running copy
   *     description: Desktop app only. A server answers 404.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [transferId]
   *             properties:
   *               transferId:
   *                 type: string
   *     responses:
   *       200: { description: Done. }
   *       400: { description: Missing or invalid parameters. }
   *       404: { description: Not the desktop app. }
   */
  app.post(
    "/local/cancel",
    handle(async (req, userId) => {
      const state = activeTransfers.get(String(req.body.transferId));
      if (!state || state.userId !== userId) return { cancelled: false };
      state.abort();
      return { cancelled: true };
    }),
  );
}
