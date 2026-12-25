import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { databaseLogger } from "../logging/logger.js";
import { setAppShellHeaders } from "../http/security-headers.js";
import { staticCacheControl } from "../http/static-cache.js";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** The built web app, and its page for every address no route answers. */
export function serveFrontend(app: Express): void {
  const frontendDistPaths = [
    path.join(__dirname, "../../../dist"),
    path.join(__dirname, "../../dist"),
    path.join(process.cwd(), "dist"),
  ];

  const frontendDist = frontendDistPaths.find((p) =>
    fs.existsSync(path.join(p, "index.html")),
  );

  if (frontendDist) {
    databaseLogger.info(`Serving frontend from: ${frontendDist}`, {
      operation: "static_files",
    });
    app.use(
      express.static(frontendDist, {
        setHeaders: (res, filePath) => {
          setAppShellHeaders(res);
          const relativePath = path
            .relative(frontendDist, filePath)
            .replaceAll(path.sep, "/");

          const cacheControl = staticCacheControl(relativePath);
          if (cacheControl) res.setHeader("Cache-Control", cacheControl);
        },
      }),
    );

    app.use((req, res, next) => {
      if (
        req.method === "GET" &&
        req.accepts("html") &&
        !req.headers.authorization
      ) {
        res.setHeader(
          "Cache-Control",
          "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
        );
        setAppShellHeaders(res);
        res.sendFile(path.join(frontendDist, "index.html"));
      } else {
        next();
      }
    });
  }
}
