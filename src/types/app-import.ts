/** Hosts from other apps, for the server and the UI. */

/** The most hosts one import takes. */
export const MAX_IMPORT_HOSTS = 10_000;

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
  "guacamole",
  "nexterm",
  "xpipe",
  "activedirectory",
] as const;

export type AppFormat = (typeof APP_FORMATS)[number];

export type ConnectionType = "ssh" | "telnet" | "rdp" | "vnc";

/** Why an entry was left out. The UI turns the code into text. */
export interface SkippedEntry {
  name: string;
  code:
    | "noHost"
    | "protocol"
    | "password"
    | "invalid"
    | "proxmox"
    | "sealed"
    | "os"
    | "sshConfig";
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
    | "vault"
    /** Settings Termix has no place for, by name. */
    | "notTaken"
    /** Fields holding a ${...} token instead of a value. */
    | "token"
    /** A password or key only the other app can open. */
    | "sealed"
    /** The file has saved logins that need a key to read. */
    | "secretKey";
  /** The line or path it is about. */
  detail?: string;
}
