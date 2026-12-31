// CACHE_NAME carries the package version so a new release always gets a fresh
// cache: the activate handler below deletes every cache whose name differs
// from this one, which is what evicts a previous build's entries. Both
// placeholders on these lines are stamped by scripts/stamp-sw-build-info.cjs
// during `npm run build` - vite copies public/ verbatim and never transforms it.
//
// The app itself is never cached: only icons, and the words and colors of the
// "can't reach the server" page. No API answer is ever kept.
const CACHE_NAME = "termix-static-" + "__TERMIX_CACHE_VERSION__";
const WORDS_CACHE = "termix-words";
const BASE_PATH = "__TERMIX_SW_BASE_PATH__";
const STATIC_ASSETS = [
  `${BASE_PATH}/favicon.ico`,
  `${BASE_PATH}/icons/48x48.png`,
  `${BASE_PATH}/icons/128x128.png`,
  `${BASE_PATH}/icons/256x256.png`,
  `${BASE_PATH}/icons/512x512.png`,
];
const WORDS_KEY = `${BASE_PATH}/__termix/words`;
// A navigation with this goes straight to the network, so a certificate
// warning or a sign in page shows as the browser would show it.
const DIRECT = "termix-direct";
// A proxy in front saying the server behind it is not there.
const DOWN = [502, 503, 504, 520, 521, 522, 523, 524, 530];

const DEFAULTS = {
  lang: "en",
  words: {
    downTitle: "Can't reach the server",
    downText: "This device is online, but the Termix server is not answering.",
    offlineTitle: "You're offline",
    offlineText: "Check this device's network connection.",
    waiting: "Trying again by itself.",
    retry: "Retry",
    direct: "Open without this page",
    newAlert: "You have a new alert",
  },
  colors: {
    content: "#09090b",
    fg: "#fafafa",
    dim: "#a1a1aa",
    primary: "#3574f0",
    primaryFg: "#ffffff",
    line: "#27272a",
  },
};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => {
        return cache.addAll(STATIC_ASSETS);
      })
      .then(() => {
        return self.skipWaiting();
      }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name !== CACHE_NAME && name !== WORDS_CACHE)
            .map((name) => {
              return caches.delete(name);
            }),
        );
      })
      .then(() => {
        return self.clients.claim();
      }),
  );
});

/** Only strings that look like what the page sends are kept. */
function pick(defaults, given, valid) {
  const out = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const value = given ? given[key] : undefined;
    if (typeof value === "string" && valid(value)) out[key] = value;
  }
  return out;
}

const isText = (value) => value.length > 0 && value.length <= 300;
const isColor = (value) => /^[#a-zA-Z0-9(),.%/ -]{1,64}$/.test(value);
const isLang = (value) => /^[A-Za-z-]{2,16}$/.test(value);

function shape(saved) {
  return {
    lang: isLang(String(saved?.lang ?? "")) ? saved.lang : DEFAULTS.lang,
    words: pick(DEFAULTS.words, saved?.words, isText),
    colors: pick(DEFAULTS.colors, saved?.colors, isColor),
  };
}

async function storedWords() {
  try {
    const cache = await caches.open(WORDS_CACHE);
    const saved = await cache.match(WORDS_KEY);
    return shape(saved ? await saved.json() : null);
  } catch {
    return DEFAULTS;
  }
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "termix:words") return;
  event.waitUntil(
    caches.open(WORDS_CACHE).then((cache) =>
      cache.put(
        WORDS_KEY,
        new Response(JSON.stringify(shape(event.data)), {
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
});

const escapeHtml = (value) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );

async function unreachablePage(url, offline) {
  const { lang, words, colors } = await storedWords();
  const nonce = crypto.randomUUID(); // secure-context-ok: workers need one
  const direct = new URL(url);
  direct.searchParams.set(DIRECT, "1");
  const title = offline ? words.offlineTitle : words.downTitle;
  const text = offline ? words.offlineText : words.downText;
  const html = `<!doctype html>
<html lang="${escapeHtml(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${escapeHtml(colors.content)}">
<title>Termix</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;background:${colors.content};color:${colors.fg};font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;text-align:center}
main{max-width:28rem;display:flex;flex-direction:column;align-items:center;gap:12px}
img{width:64px;height:64px}
h1{margin:0;font-size:18px}
p{margin:0;color:${colors.dim}}
button,a{font:inherit;min-height:44px;min-width:12rem;display:inline-flex;align-items:center;justify-content:center;padding:0 16px;border-radius:6px;cursor:pointer}
button{border:1px solid ${colors.primary};background:${colors.primary};color:${colors.primaryFg}}
a{border:1px solid ${colors.line};color:${colors.fg};text-decoration:none}
</style>
</head>
<body>
<main>
<img src="${BASE_PATH}/icons/128x128.png" alt="">
<h1 id="title">${escapeHtml(title)}</h1>
<p id="text">${escapeHtml(text)}</p>
<p>${escapeHtml(words.waiting)}</p>
<button id="retry" type="button">${escapeHtml(words.retry)}</button>
<a href="${escapeHtml(direct.pathname + direct.search + direct.hash)}">${escapeHtml(words.direct)}</a>
</main>
<script nonce="${nonce}">
const words = ${JSON.stringify(words).replace(/</g, "\\u003c")};
const down = ${JSON.stringify(DOWN)};
let wait = 3000;
let timer;
function show() {
  const offline = navigator.onLine === false;
  document.getElementById("title").textContent = offline ? words.offlineTitle : words.downTitle;
  document.getElementById("text").textContent = offline ? words.offlineText : words.downText;
}
async function check() {
  clearTimeout(timer);
  show();
  try {
    const answer = await fetch(location.href, { redirect: "manual", cache: "no-store" });
    // A redirect is a sign in proxy answering, which the reload follows.
    if (answer.type === "opaqueredirect" || !down.includes(answer.status) || answer.headers.has("cf-mitigated")) {
      location.reload();
      return;
    }
  } catch {}
  wait = Math.min(wait * 1.5, 30000);
  timer = setTimeout(check, wait);
}
function now() {
  wait = 3000;
  void check();
}
document.getElementById("retry").addEventListener("click", now);
addEventListener("online", now);
addEventListener("offline", show);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") now();
});
timer = setTimeout(check, wait);
</script>
</body>
</html>`;
  return new Response(html, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * A page load. Anything the server or a proxy answers is passed through,
 * redirects and refusals included. Only no answer at all, or a gateway saying
 * the server is gone, gets our page.
 */
async function loadPage(request) {
  try {
    const response = await fetch(request);
    if (
      DOWN.includes(response.status) &&
      !response.headers.has("cf-mitigated")
    ) {
      return unreachablePage(request.url, false);
    }
    return response;
  } catch {
    return unreachablePage(request.url, self.navigator.onLine === false);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET") {
    return;
  }

  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws")) {
    return;
  }

  // API routes, including sign-in pages proxied through plugin routes.
  if (
    url.pathname.startsWith("/plugin-api/") ||
    url.pathname.startsWith("/host/")
  ) {
    return;
  }

  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    // Only the app's own window, not frames inside it.
    if (request.destination !== "document" || url.searchParams.has(DIRECT)) {
      return;
    }
    event.respondWith(loadPage(request));
    return;
  }

  const isStaticAsset = STATIC_ASSETS.some((asset) => url.pathname === asset);

  if (!isStaticAsset) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }

      return fetch(request).then((response) => {
        if (!response || response.status !== 200 || response.type !== "basic") {
          return response;
        }

        const responseClone = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(request, responseClone);
        });

        return response;
      });
    }),
  );
});

/** Every push shows something, which browsers require. */
async function showPush(data) {
  let message = {};
  try {
    message = data?.json() ?? {};
  } catch {
    message = {};
  }
  const { words, lang } = await storedWords();
  const tag = message.id ? `termix-alert-${Number(message.id)}` : undefined;
  await self.registration.showNotification(message.title || "Termix", {
    body: message.title ? message.body || "" : words.newAlert,
    icon: `${BASE_PATH}/icons/256x256.png`,
    lang,
    tag,
    // A repeat of the same alert should be heard again.
    renotify: !!tag,
    requireInteraction: message.severity === "critical",
    data: { id: Number(message.id) || null },
  });
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPush(event.data));
});

/** Brings the app forward on the alert, or opens it. */
async function openAlert(id) {
  const root = `${self.location.origin}${BASE_PATH}/`;
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const app = windows.find((client) => {
    const url = new URL(client.url);
    return client.url.startsWith(root) && !url.searchParams.has("view");
  });
  if (app) {
    app.postMessage({ type: "termix:open", open: "alerts", alert: id });
    await app.focus().catch(() => {});
    return;
  }
  await self.clients.openWindow(
    `${BASE_PATH}/?open=alerts${id ? `&alert=${id}` : ""}`,
  );
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openAlert(event.notification.data?.id ?? null));
});
