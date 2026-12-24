/**
 * The words for the pages and notifications the service worker draws, in the
 * picked language. English is built into the worker.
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

export const workerWords = (): Record<string, string> =>
  Object.fromEntries(WORDS.map((key) => [key, i18n.t(`offlinePage.${key}`)]));
