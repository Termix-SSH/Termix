/** Hosts from other apps, for the server and the UI. */
export const APP_FORMATS = [
  "termius",
  "mobaxterm",
  "putty",
  "securecrt",
  "mremoteng",
] as const;

export type AppFormat = (typeof APP_FORMATS)[number];

export type ConnectionType = "ssh" | "telnet" | "rdp" | "vnc";

/** Why an entry was left out. The UI turns the code into text. */
export interface SkippedEntry {
  name: string;
  code: "noHost" | "protocol" | "password" | "invalid";
  detail?: string;
}
