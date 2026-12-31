/**
 * Keeps the service worker told which language and colors to use while the
 * app is not running.
 */

import i18n from "@/i18n/i18n";

const COLORS = {
  content: "content",
  fg: "fg",
  dim: "fg-dim",
  primary: "primary",
  primaryFg: "primary-fg",
  line: "line",
};

export async function workerLook() {
  const style = getComputedStyle(document.documentElement);
  const lang = (i18n.language || "en").replace(/_/g, "-");
  return {
    type: "termix:words",
    lang,
    words: lang.startsWith("en")
      ? undefined
      : (await import("@/lib/sw-words")).workerWords(),
    colors: Object.fromEntries(
      Object.entries(COLORS).map(([key, name]) => [
        key,
        style.getPropertyValue(`--tmx-${name}`).trim(),
      ]),
    ),
  };
}

/** Sends them now and after each language or theme change. */
export function keepWorkerWords(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = "";
  const send = async () => {
    const worker = (await navigator.serviceWorker.ready).active;
    const look = await workerLook();
    const text = JSON.stringify(look);
    if (!worker || text === last) return;
    last = text;
    worker.postMessage(look);
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void send().catch(() => {}), 500);
  };
  const theme = new MutationObserver(soon);
  theme.observe(document.documentElement, { attributes: true });
  i18n.on("languageChanged", soon);
  soon();
  return () => {
    if (timer) clearTimeout(timer);
    theme.disconnect();
    i18n.off("languageChanged", soon);
  };
}
