import path from "path";
import fs from "fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import cors from "cors";
import { desktopMetaCsp } from "./src/backend/http/security-headers";
import { localeSplit } from "./scripts/vite-locale-split.mjs";

const sslCertPath = path.join(process.cwd(), "ssl/termix.crt");
const sslKeyPath = path.join(process.cwd(), "ssl/termix.key");

const hasSSL = fs.existsSync(sslCertPath) && fs.existsSync(sslKeyPath);
const useHTTPS = process.env.VITE_HTTPS === "true" && hasSSL;
// Everything rides the main backend on 30001, plugins included (under
// /plugin-api and /plugin-ws).
const apiProxyPorts = [30001];
const apiProxy = Object.fromEntries(
  apiProxyPorts.map((port) => [
    `/__termix_api/${port}`,
    {
      target: `http://127.0.0.1:${port}`,
      changeOrigin: true,
      ws: true,
      rewrite: (requestPath: string) =>
        requestPath.replace(new RegExp(`^/__termix_api/${port}`), ""),
      // The backend builds browser URLs (frame CSP, sign-in callbacks) from
      // these, since changeOrigin hides the address the browser used.
      configure: (proxy: {
        on: (
          event: "proxyReq" | "proxyReqWs",
          handler: (
            proxyReq: { setHeader: (name: string, value: string) => void },
            req: { headers: Record<string, unknown> },
          ) => void,
        ) => void;
      }) => {
        const forward = (
          proxyReq: { setHeader: (name: string, value: string) => void },
          req: { headers: Record<string, unknown> },
        ) => {
          const host = req.headers.host;
          if (typeof host === "string") {
            proxyReq.setHeader("X-Forwarded-Host", host);
          }
          proxyReq.setHeader("X-Forwarded-Prefix", `/__termix_api/${port}`);
        };
        proxy.on("proxyReq", forward);
        proxy.on("proxyReqWs", forward);
      },
    },
  ]),
);
const packageJson = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
) as { version?: string };

const manualChunkGroups: Record<string, string[]> = {
  "react-vendor": ["react", "react-dom"],
  codemirror: [
    "@uiw/react-codemirror",
    "@codemirror/view",
    "@codemirror/state",
    "@codemirror/language",
    "@codemirror/theme-one-dark",
  ],
};

/**
 * Vendor chunks, first group wins. Each group also takes the packages its
 * own ones import, so React must be claimed first or it lands in codemirror
 * and the login page downloads the editor.
 */
const chunkGroups = [
  ...Object.entries(manualChunkGroups).map(([name, packages], index, all) => ({
    name,
    priority: all.length - index,
    test: (id: string) => {
      const normalized = id.replaceAll("\\", "/");
      return packages.some((p) => normalized.includes(`/node_modules/${p}/`));
    },
  })),
  // Shared icons in one file. One file each costs more to download than the
  // icons do.
  {
    name: "icons",
    priority: 0,
    test: /[\\/]octicons-react[\\/]dist[\\/]icons[\\/]/,
    minShareCount: 2,
  },
];

/**
 * The desktop loads index.html from file://, where a header can't be set, so
 * its build carries the policy as a meta tag. Server builds get it from the
 * response header, and a second copy in the page breaks behind proxies that
 * rewrite the CSP.
 */
function desktopCspMeta() {
  return {
    name: "termix-desktop-csp",
    apply: "build" as const,
    transformIndexHtml() {
      if (process.env.TERMIX_DESKTOP_BUILD !== "true") return [];
      return [
        {
          tag: "meta",
          attrs: {
            "http-equiv": "Content-Security-Policy",
            content: desktopMetaCsp(),
          },
          injectTo: "head-prepend" as const,
        },
      ];
    },
  };
}

/**
 * Vite's own CORS runs before any plugin and refuses the "null" origin of a
 * sandboxed plugin frame, so it is off and this does the same job: local
 * origins as Vite allows them, plus a frame calling its own plugin through the
 * proxy (the backend checks the frame token there).
 */
function devCors() {
  const FRAME_ROUTE = /^\/__termix_api\/\d+\/plugin-api\/[a-z][a-z0-9-]*\//;
  // Vite's default for server.cors.
  const LOCAL_ORIGIN =
    /^https?:\/\/(?:(?:[^:]+\.)?localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;
  const local = cors({ origin: LOCAL_ORIGIN });
  const frame = cors({ origin: "null", maxAge: 600 });
  return {
    name: "termix-dev-cors",
    configureServer(server: {
      middlewares: { use: (handler: cors.CorsRequestHandler) => void };
    }) {
      server.middlewares.use((req, res, next) => {
        const isFrame =
          req.headers.origin === "null" && FRAME_ROUTE.test(req.url ?? "");
        (isFrame ? frame : local)(req, res, next);
      });
    },
  };
}

export default defineConfig({
  plugins: [
    devCors(),
    react(),
    tailwindcss(),
    svgr(),
    desktopCspMeta(),
    localeSplit(),
  ],
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(
      packageJson.version || "0.0.0",
    ),
  },
  resolve: {
    alias: {
      "@/types": path.resolve(__dirname, "./src/types"),
      "@": path.resolve(__dirname, "./src/ui"),
    },
  },
  base: process.env.VITE_BASE_PATH || "./",
  build: {
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: { groups: chunkGroups },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
  server: {
    cors: false,
    https: useHTTPS
      ? {
          cert: fs.readFileSync(sslCertPath),
          key: fs.readFileSync(sslKeyPath),
        }
      : false,
    port: 5173,
    host: "localhost",
    // tailscale serve gives the dev UI an https address, which browser video
    // decoding (RustDesk) needs.
    allowedHosts: [".ts.net"],
    proxy: apiProxy,
  },
});
