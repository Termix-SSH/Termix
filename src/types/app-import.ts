/** Hosts from other apps, for the server and the UI. */
export const APP_FORMATS = [
  "termius",
  "mobaxterm",
  "putty",
  "securecrt",
  "mremoteng",
  "royalts",
  "remmina",
  "tabby",
  "asbru",
  "sshconfig",
  "rdp",
] as const;

export type AppFormat = (typeof APP_FORMATS)[number];

export type ConnectionType = "ssh" | "telnet" | "rdp" | "vnc";

/** Why an entry was left out. The UI turns the code into text. */
export interface SkippedEntry {
  name: string;
  code: "noHost" | "protocol" | "password" | "invalid";
  detail?: string;
}

/** Something about a host that could not be brought over. */
export interface ImportWarning {
  name: string;
  code:
    | "proxyCommand"
    | "proxyJump"
    | "jump"
    | "match"
    | "include"
    | "keyFile"
    | "password"
    | "vault";
  /** The line or path it is about. */
  detail?: string;
}
