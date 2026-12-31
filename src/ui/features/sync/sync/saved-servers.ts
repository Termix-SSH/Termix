import { readLocalJson, saveLocalJson } from "@/lib/local-storage";
// Same key as 2.8, so a desktop keeps the servers it already used.
const SAVED_URLS_KEY = "termix_saved_server_urls";
const MAX_SAVED_URLS = 5;

export function getSavedServerUrls(): string[] {
  const saved = readLocalJson(SAVED_URLS_KEY);
  return Array.isArray(saved)
    ? saved.filter((url): url is string => typeof url === "string")
    : [];
}

function write(urls: string[]): void {
  saveLocalJson(SAVED_URLS_KEY, urls);
}

export function rememberServerUrl(url: string): string[] {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed) return getSavedServerUrls();
  const urls = [
    trimmed,
    ...getSavedServerUrls().filter((saved) => saved !== trimmed),
  ].slice(0, MAX_SAVED_URLS);
  write(urls);
  return urls;
}

export function forgetServerUrl(url: string): string[] {
  const urls = getSavedServerUrls().filter((saved) => saved !== url);
  write(urls);
  return urls;
}
