import path from "path";
import fs from "fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import cors from "cors";
import { desktopMetaCsp } from "./src/backend/http/security-headers";
import { firstLoadFiles } from "./scripts/first-load.mjs";
import { localeSplit } from "./scripts/vite-locale-split.mjs";
import { pluginIconFiles } from "./scripts/vite-plugin-icon-files.mjs";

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

/**
 * Packages the first page load needs, in files of their own: they change far
 * less often than Termix, so an update leaves them in the browser's cache.
 * First group wins. React goes first or the editor's file would hold it.
 */
const PACKAGE_GROUPS: Record<string, RegExp> = {
  "react-vendor": /^(react|react-dom|scheduler)$/,
  "text-vendor": /^(i18next.*|react-i18next|axios)$/,
  "ui-vendor":
    /^(@radix-ui\/(?!react-slider).*|radix-ui|@floating-ui\/.*|aria-hidden|react-remove-scroll.*|react-style-singleton|use-callback-ref|use-sidecar|get-nonce|tailwind-merge|clsx|class-variance-authority|sonner)$/,
  codemirror:
    /^(@uiw\/react-codemirror|@codemirror\/(view|state|language|theme-one-dark))$/,
};

const slashes = (id: string) => id.replaceAll("\\", "/");
const packageOf = (id: string) =>
  /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(slashes(id))?.[1];

/**
 * The app's own code for the login page and for the first screen after it, in
 * one file each. As some 200 small files it was a tenth bigger and took many
 * more requests.
 */
const firstLoad = firstLoadFiles(__dirname);
const earlyFiles = new Set([...firstLoad.early].map(slashes));
const loginFiles = new Set([...firstLoad.login].map(slashes));
const firstFiles = new Set([...firstLoad.all].map(slashes));

const chunkGroups = [
  // Packages add styles as they load, so what makes those work runs first.
  {
    name: "early",
    priority: 30,
    test: (id: string) => earlyFiles.has(slashes(id)),
  },
  ...Object.entries(PACKAGE_GROUPS).map(([name, packages], index) => ({
    name,
    priority: 20 - index,
    test: (id: string) => packages.test(packageOf(id) ?? ""),
  })),
  {
    name: "login",
    priority: 9,
    test: (id: string) => loginFiles.has(slashes(id)),
  },
  {
    name: "app",
    priority: 8,
    test: (id: string) => firstFiles.has(slashes(id)),
  },
  // Each feature's few strings for the first screen.
  {
    name: "strings",
    priority: 8,
    test: /virtual:termix-en-feature\//,
  },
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
 * Each Octicon ships a drawing per size, and Termix shows the 16 pixel one
 * nearly everywhere. The bigger ones double the size of the icon file.
 */
function smallIcons() {
  return {
    name: "termix-small-icons",
    apply: "build" as const,
    transform(code: string, id: string) {
      if (!/octicons-react[\\/]dist[\\/]icons[\\/]/.test(id)) return null;
      const heights = [...code.matchAll(/^\t"(\d+)": \{$/gm)].map((m) => m[1]);
      if (heights.length < 2) return null;
      const keep = heights.includes("16") ? "16" : heights[0];
      const next = code
        .replace(/var heights = \[[^\]]*\]/, `var heights = ["${keep}"]`)
        .replace(/^\t"(\d+)": \{$[\s\S]*?^\t\},?$/gm, (drawing, height) =>
          height === keep ? drawing : "",
        );
      return { code: next, map: null };
    },
  };
}

/**
 * axios carries a second way to send requests, over fetch, for places without
 * XMLHttpRequest. Every browser has that, and it is a fifth of axios.
 */
function axiosWithoutFetch() {
  return {
    name: "termix-axios-without-fetch",
    apply: "build" as const,
    transform(_code: string, id: string) {
      if (!slashes(id).endsWith("/axios/lib/adapters/fetch.js")) return null;
      return {
        code: "export const getFetch = () => null; export const isFetchAdapter = () => false;",
        map: null,
      };
    },
  };
}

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
    smallIcons(),
    axiosWithoutFetch(),
    pluginIconFiles(),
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
        // Many web servers, nginx too, don't know .mjs and send it with a
        // type the browser refuses to run.
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith(".mjs"))
            ? "assets/[name]-[hash].js"
            : "assets/[name]-[hash][extname]",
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
