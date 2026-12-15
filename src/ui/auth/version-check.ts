import { useEffect, useState } from "react";
import { isElectron } from "@/lib/electron";

const ENTRY = /<script[^>]+type="module"[^>]+src="([^"]+)"/;

function loadedEntry(): HTMLScriptElement | null {
  return document.querySelector('script[type="module"][src*="/assets/"]');
}

/**
 * Whether the server now serves a newer build than this open page, which
 * happens when a login tab stays open across an update. Compares the entry
 * script in index.html with the one this page loaded.
 */
export async function serverHasNewerBuild(): Promise<boolean> {
  const script = loadedEntry();
  if (!script || isElectron()) return false;
  const current = new URL(script.src, document.baseURI);
  const index = new URL(
    current.pathname.replace(/assets\/[^/]+$/, ""),
    current.origin,
  );
  try {
    const response = await fetch(index, { cache: "no-store" });
    if (!response.ok) return false;
    const match = ENTRY.exec(await response.text());
    if (!match) return false;
    return new URL(match[1], index).pathname !== current.pathname;
  } catch {
    return false;
  }
}

/** Checks once, then each time the page comes back into view. */
export function useNewerBuild(): boolean {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    let stopped = false;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      void serverHasNewerBuild().then((value) => {
        if (!stopped && value) setNewer(true);
      });
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return newer;
}
