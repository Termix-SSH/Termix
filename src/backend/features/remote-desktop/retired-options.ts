/** Settings hosts still carry that no protocol uses. */
const NEVER_USED = [
  "guacd-hostname",
  "guacd-port",
  "enable-audio-input",
  "disable-bitmap-caching",
  "disable-offscreen-caching",
  "disable-glyph-caching",
  "enable-gfx",
  "disable-gfx",
  "enable-touch",
  "font-name",
];

/** One host's protocols share their settings, so these depend on which runs. */
const NOT_FOR: Partial<Record<RemoteProtocol, string[]>> = {
  vnc: [
    "disable-audio",
    "server-audio",
    "microphone",
    "server-layout",
    "resize-method",
  ],
  ard: [
    "disable-audio",
    "server-audio",
    "microphone",
    "server-layout",
    "resize-method",
  ],
};

/** Leaves out what the host form no longer offers, without a word about it. */
export function withoutRetired(
  config: Record<string, unknown>,
  protocol?: RemoteProtocol,
): Record<string, unknown> {
  const gone = new Set([
    ...NEVER_USED,
    ...((protocol && NOT_FOR[protocol]) ?? []),
  ]);
  return Object.fromEntries(
    Object.entries(config).filter(([key]) => !gone.has(key)),
  );
}

/** Old security choices as the ones that replaced them. */
export function currentSecurity(value: string): string {
  if (value === "rdp") return "any";
  return value === "nla-ext" ? "nla" : value;
}

export type RemoteProtocol = "rdp" | "vnc" | "ard" | "telnet" | "rustdesk";
