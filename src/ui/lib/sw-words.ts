/**
 * Keeps the service worker told which language and colors to use for the
 * pages and notifications it draws while the app is not running.
 */

import "@/i18n/parts/offline-page";
import i18n from "@/i18n/i18n";

const WORDS = [
  "downTitle",
  "downText",
  "offlineTitle",
  "offlineText",
  "waiting",
  "retry",
  "direct",
  "newAlert",
] as const;

const COLORS = {
  content: "--tmx-content",
  fg: "--tmx-fg",
  dim: "--tmx-fg-dim",
  primary: "--tmx-primary",
  primaryFg: "--tmx-primary-fg",
  line: "--tmx-line",
};

export function workerWords() {
  const style = getComputedStyle(document.documentElement);
  return {
    type: "termix:words",
    lang: (i18n.language || "en").replace(/_/g, "-"),
    words: Object.fromEntries(
      WORDS.map((key) => [key, i18n.t(`offlinePage.${key}`)]),
    ),
    colors: Object.fromEntries(
      Object.entries(COLORS).map(([key, name]) => [
        key,
        style.getPropertyValue(name).trim(),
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
    const words = workerWords();
    const text = JSON.stringify(words);
    if (!worker || text === last) return;
    last = text;
    worker.postMessage(words);
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void send(), 500);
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
