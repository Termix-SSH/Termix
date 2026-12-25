/** An OpenSSH client config, with the key files picked along with it. */

import { parseSshConfig } from "../../../hosts/import/ssh-config.js";
import {
  attachKey,
  folderParts,
  type ImportFile,
  type ImportWarning,
  type ParsedHost,
  type ParseOutput,
  type SkippedEntry,
} from "./types.js";

export function looksLikeSshConfig(text: string): boolean {
  return /^[ \t]*Host[ \t=]+\S/im.test(text);
}

function baseName(file: ImportFile): string {
  return folderParts(file.name).pop() ?? file.name;
}

/** The file named "config", or the first that reads like one. */
function mainFile(files: ImportFile[]): ImportFile {
  const depth = (file: ImportFile) => folderParts(file.name).length;
  return (
    files
      .filter((file) => baseName(file) === "config")
      .sort((a, b) => depth(a) - depth(b))[0] ??
    files.find((file) => looksLikeSshConfig(file.content)) ??
    files[0]
  );
}

export function parseSshConfigFiles(files: ImportFile[]): ParseOutput {
  const config = parseSshConfig(mainFile(files).content, files);
  const skipped: SkippedEntry[] = [];
  const warnings: ImportWarning[] = [];
  for (const { name, code, detail } of config.warnings) {
    if (code === "noHostName") skipped.push({ name, code: "noHost" });
    else warnings.push({ name, code, ...(detail ? { detail } : {}) });
  }

  const hosts: ParsedHost[] = config.hosts.map((entry) => {
    const host: ParsedHost = {
      name: entry.name,
      ip: entry.hostname,
      port: entry.port ?? 22,
      username: entry.user ?? "",
      folder: [],
      tags: [],
      notes: "",
      connectionType: "ssh",
      hops: entry.hops,
    };
    if (entry.implied) host.implied = true;
    const sshOptions = {
      ...(entry.forwardAgent ? { agentForwarding: true } : {}),
      ...(entry.serverAliveInterval
        ? { keepaliveInterval: entry.serverAliveInterval }
        : {}),
      ...(entry.serverAliveCountMax
        ? { keepaliveCountMax: entry.serverAliveCountMax }
        : {}),
    };
    if (Object.keys(sshOptions).length) host.sshOptions = sshOptions;
    if (entry.identityFile && entry.identityFile !== "none") {
      attachKey(host, files, entry.identityFile, warnings);
    }
    return host;
  });

  return { hosts, skipped, warnings };
}
