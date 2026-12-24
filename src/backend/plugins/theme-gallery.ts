/**
 * Community themes from Termix-Registry's themes folder, and themes imported
 * from a URL. A theme holds no code and every one is read by theme-file.ts,
 * so they are not signed: the listed sha256 only catches a file that does
 * not match the index.
 */

import {
  readBodyLimited,
  ResponseTooLargeError,
} from "../utils/read-limited.js";
import crypto from "node:crypto";
import {
  cleanColor,
  parseThemeFile,
  THEME_FILE_MAX_BYTES,
  type ThemeBase,
  type ThemeFile,
  type ThemeFileError,
} from "../../ui/theme/theme-file.js";
import { safeOutboundFetch } from "../network/safe-outbound-fetch.js";
import { pluginLogger } from "../logging/logger.js";
import { fetchFollowing } from "./registry-index.js";
import { getErrorMessage } from "../utils/error-message.js";

const THEMES_INDEX_URL =
  "https://raw.githubusercontent.com/Termix-SSH/Termix-Registry/main/themes/index.json";
const CACHE_MS = 10 * 60_000;
const MAX_INDEX_BYTES = 256 * 1024;
const MAX_THEMES = 500;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

export interface GalleryTheme {
  id: string;
  name: string;
  author: string;
  base: ThemeBase;
  preview: {
    background: string;
    panel: string;
    text: string;
    accent: string;
  };
  sha256: string;
}

type ThemeImportError = ThemeFileError | "bad-url" | "fetch-failed";

export type ThemeImportResult =
  { ok: true; theme: ThemeFile } | { ok: false; error: ThemeImportError };

let cached: { url: string; themes: GalleryTheme[]; at: number } | null = null;
const files = new Map<string, ThemeFile>();

function indexUrl(): string {
  return process.env.TERMIX_THEMES_REGISTRY_URL || THEMES_INDEX_URL;
}

export function resetThemeGallery(): void {
  cached = null;
  files.clear();
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 60) : "";
}

function parseEntry(raw: unknown): GalleryTheme | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const id = typeof entry.id === "string" ? entry.id : "";
  const sha256 = typeof entry.sha256 === "string" ? entry.sha256 : "";
  const name = text(entry.name);
  if (!ID_PATTERN.test(id) || !/^[a-f0-9]{64}$/.test(sha256) || !name)
    return null;
  const preview = (entry.preview ?? {}) as Record<string, unknown>;
  const colors = {
    background: cleanColor(preview.background),
    panel: cleanColor(preview.panel),
    text: cleanColor(preview.text),
    accent: cleanColor(preview.accent),
  };
  if (Object.values(colors).some((color) => !color)) return null;
  return {
    id,
    name,
    author: text(entry.author),
    base: entry.base === "light" ? "light" : "dark",
    preview: colors as GalleryTheme["preview"],
    sha256,
  };
}

async function fetchIndex(url: string): Promise<GalleryTheme[]> {
  const response = await fetchFollowing(url, TIMEOUT_MS);
  const body = await readBodyLimited(response, MAX_INDEX_BYTES);
  const raw = JSON.parse(body.toString("utf8")) as { themes?: unknown };
  if (!Array.isArray(raw?.themes)) throw new Error("no themes list");
  return raw.themes
    .slice(0, MAX_THEMES)
    .map(parseEntry)
    .filter((entry): entry is GalleryTheme => !!entry);
}

/** The listed themes. An older list is served when the registry is down. */
export async function listCommunityThemes(): Promise<GalleryTheme[]> {
  const url = indexUrl();
  const known = cached?.url === url ? cached : null;
  if (known && Date.now() - known.at < CACHE_MS) return known.themes;
  try {
    const themes = await fetchIndex(url);
    cached = { url, themes, at: Date.now() };
    return themes;
  } catch (error) {
    pluginLogger.warn("Could not read the community themes", {
      operation: "community_themes",
      error: getErrorMessage(error),
    });
    if (known) return known.themes;
    throw error;
  }
}

/** One listed theme, checked against the index. Null when it is not listed. */
export async function getCommunityTheme(id: string): Promise<ThemeFile | null> {
  const entry = (await listCommunityThemes()).find((theme) => theme.id === id);
  if (!entry) return null;
  const known = files.get(entry.sha256);
  if (known) return known;
  const url = new URL(`${entry.id}.json`, indexUrl()).toString();
  const response = await fetchFollowing(url, TIMEOUT_MS);
  const body = await readBodyLimited(response, THEME_FILE_MAX_BYTES);
  if (crypto.createHash("sha256").update(body).digest("hex") !== entry.sha256) {
    // The index is older or newer than the file: read it again next time.
    cached = null;
    throw new Error(`${id}.json does not match the themes index`);
  }
  const parsed = parseThemeFile(body.toString("utf8"));
  if (parsed.ok === false) throw new Error(`${id}.json: ${parsed.error}`);
  if (files.size >= MAX_THEMES) files.clear();
  files.set(entry.sha256, parsed.theme);
  return parsed.theme;
}

/**
 * Reads a theme file from a URL someone typed. Public addresses only, checked
 * again on every redirect, and what the address answered is never passed on.
 */
export async function importThemeFromUrl(
  input: string,
): Promise<ThemeImportResult> {
  let current: URL;
  try {
    current = new URL(input.trim());
  } catch {
    return { ok: false, error: "bad-url" };
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (
        !["http:", "https:"].includes(current.protocol) ||
        current.username ||
        current.password
      ) {
        return { ok: false, error: "bad-url" };
      }
      const response = await safeOutboundFetch(current.toString(), {
        redirect: "manual",
        headers: { "User-Agent": "Termix" },
        signal,
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel().catch(() => {});
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        break;
      }
      let body: Buffer;
      try {
        body = await readBodyLimited(response, THEME_FILE_MAX_BYTES);
      } catch (error) {
        const big = error instanceof ResponseTooLargeError;
        return { ok: false, error: big ? "too-big" : "fetch-failed" };
      }
      const parsed = parseThemeFile(body.toString("utf8"));
      return parsed.ok === false
        ? { ok: false, error: parsed.error }
        : { ok: true, theme: parsed.theme };
    }
  } catch {
    // A refused address, a dead host and a timeout all read the same.
  }
  return { ok: false, error: "fetch-failed" };
}
