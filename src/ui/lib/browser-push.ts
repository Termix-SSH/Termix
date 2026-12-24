/**
 * Alerts pushed to this browser. The server keeps one channel for it, which
 * signing out removes.
 */

import type { BrowserPush, Severity } from "../../types/alerts/types";
import { getDeviceId } from "@/lib/device-id";
import { createPluginApi } from "@/lib/plugin-transport";
import { readLocal, saveLocal } from "@/lib/local-storage";

/** Set while this browser should get alerts. */
const WANTED = "termix.browserAlerts";

const api = () => createPluginApi("alerts");

export interface PushChoices {
  minSeverity?: Severity;
  hideContent?: boolean;
}

/** Why this browser can't get alerts, or null when it can. */
export type PushProblem =
  "insecure" | "iosInstall" | "unsupported" | "blocked" | null;

function installedApp(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

function appleTouchDevice(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // iPadOS says it is a Mac, which has no touch screen.
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function pushProblem(): PushProblem {
  if (!window.isSecureContext) return "insecure";
  // Safari on a phone only offers push to an installed app.
  if (appleTouchDevice() && !installedApp()) return "iosInstall";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return "unsupported";
  }
  return Notification.permission === "denied" ? "blocked" : null;
}

/** Null where there is no service worker, as on the dev server. */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!(await navigator.serviceWorker.getRegistration())) return null;
  return navigator.serviceWorker.ready;
}

export function browserName(agent = navigator.userAgent): string {
  const browser = /Edg(e|A|iOS)?\//.test(agent)
    ? "Edge"
    : /OPR\//.test(agent)
      ? "Opera"
      : /SamsungBrowser\//.test(agent)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(agent)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(agent)
            ? "Chrome"
            : /Safari\//.test(agent)
              ? "Safari"
              : "Browser";
  const system = /Android/.test(agent)
    ? "Android"
    : /iPhone|iPod/.test(agent)
      ? "iPhone"
      : /iPad/.test(agent)
        ? "iPad"
        : /Windows/.test(agent)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(agent)
            ? "macOS"
            : /Linux/.test(agent)
              ? "Linux"
              : "";
  return system ? `${browser} | ${system}` : browser;
}

function bytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function sameKey(held: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!held) return false;
  const have = new Uint8Array(held);
  return (
    have.length === wanted.length && have.every((byte, i) => byte === wanted[i])
  );
}

/** The browser's subscription for this server's key, made if needed. */
async function subscribe(
  worker: ServiceWorkerRegistration,
): Promise<PushSubscription> {
  const { data } = await api().get<{ key: string }>("/browsers/key");
  const key = bytes(data.key);
  const held = await worker.pushManager.getSubscription();
  if (held) {
    if (sameKey(held.options.applicationServerKey, key)) return held;
    await held.unsubscribe();
  }
  return worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
}

async function save(
  subscription: PushSubscription,
  choices: PushChoices,
): Promise<BrowserPush> {
  const id = getDeviceId();
  if (!id) throw new Error("No device id");
  const { endpoint, keys } = subscription.toJSON();
  const { data } = await api().put<BrowserPush>(`/browsers/${id}`, {
    endpoint,
    keys,
    name: browserName(),
    ...choices,
  });
  return data;
}

async function onServer(): Promise<BrowserPush | null> {
  const { data } = await api().get<BrowserPush[]>("/browsers");
  return data.find((entry) => entry.installId === getDeviceId()) ?? null;
}

/** What this browser is set to, or null when alerts are off here. */
export async function browserAlerts(): Promise<BrowserPush | null> {
  if (pushProblem()) return null;
  const worker = await registration();
  if (!(await worker?.pushManager.getSubscription())) return null;
  return onServer();
}

/** Turns alerts on or changes how they come. Asks for permission first. */
export async function enableBrowserAlerts(
  choices: PushChoices = {},
): Promise<BrowserPush | "blocked" | "unavailable"> {
  // Asked straight from the click, which some browsers insist on.
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "blocked";
  const worker = await registration();
  if (!worker) return "unavailable";
  const saved = await save(await subscribe(worker), {
    ...choices,
  });
  saveLocal(WANTED, "true");
  window.dispatchEvent(new Event("termix:device"));
  return saved;
}

/** Stops the push service sending here. The server notices on its own. */
export async function dropSubscription(): Promise<void> {
  localStorage.removeItem(WANTED);
  if (!("serviceWorker" in navigator)) return;
  const worker = await navigator.serviceWorker.getRegistration();
  const held = await worker?.pushManager?.getSubscription();
  await held?.unsubscribe();
}

export async function disableBrowserAlerts(): Promise<void> {
  await api().delete(`/browsers/${getDeviceId()}`);
  await dropSubscription();
}

/**
 * Run when the app opens. Tells the server which sign in this browser is on
 * now, and gives up a subscription the server no longer knows, such as one
 * another account on this browser left behind.
 */
export async function refreshBrowserAlerts(): Promise<void> {
  if (pushProblem() || Notification.permission !== "granted") return;
  const worker = await registration();
  if (!worker) return;
  const held = await worker.pushManager.getSubscription();
  const wanted = readLocal(WANTED) === "true";
  if (!held && !wanted) return;
  if (!(await onServer())) {
    await dropSubscription();
    return;
  }
  await save(await subscribe(worker), {});
  saveLocal(WANTED, "true");
}
