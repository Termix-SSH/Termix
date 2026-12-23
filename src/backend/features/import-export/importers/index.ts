import { looksLikeCsv, parseCsvHosts } from "./csv.js";
import { looksLikeMobaXterm, parseMobaXterm } from "./mobaxterm.js";
import { looksLikeMremoteng, parseMremoteng } from "./mremoteng.js";
import { looksLikePutty, parsePutty } from "./putty.js";
import {
  looksLikeSecureCrtIni,
  looksLikeSecureCrtXml,
  parseSecureCrt,
} from "./securecrt.js";
import {
  APP_FORMATS,
  ImportFormatError,
  type AppFormat,
  type ImportFile,
  type Importer,
  type ParseOutput,
  type ParsedHost,
} from "./types.js";

export * from "./types.js";

/**
 * The apps hosts can be imported from. Guessing goes down the list, so the
 * loosest check comes last.
 */
const IMPORTERS: Record<AppFormat, Importer> = {
  mremoteng: { looksLike: looksLikeMremoteng, parse: parseMremoteng },
  securecrt: {
    looksLike: (text) =>
      looksLikeSecureCrtXml(text) || looksLikeSecureCrtIni(text),
    parse: parseSecureCrt,
  },
  putty: { looksLike: looksLikePutty, parse: parsePutty },
  mobaxterm: { looksLike: looksLikeMobaXterm, parse: parseMobaXterm },
  termius: { looksLike: looksLikeCsv, parse: parseCsvHosts },
};

export function isAppFormat(value: unknown): value is AppFormat {
  return APP_FORMATS.includes(value as AppFormat);
}

/** Guesses the app from the first file's content. */
export function detectFormat(files: ImportFile[]): AppFormat | null {
  const text = files[0]?.content ?? "";
  const formats = Object.keys(IMPORTERS) as AppFormat[];
  return formats.find((format) => IMPORTERS[format].looksLike(text)) ?? null;
}

export function parseApp(
  format: AppFormat,
  files: ImportFile[],
  password?: string,
): ParseOutput {
  return IMPORTERS[format].parse(files, password);
}

export function parseAuto(
  files: ImportFile[],
  format: AppFormat | null,
  password?: string,
): ParseOutput & { format: AppFormat } {
  const picked = format ?? detectFormat(files);
  if (!picked) {
    throw new ImportFormatError(
      "unknownFormat",
      "The file is not from a supported app",
    );
  }
  return { format: picked, ...parseApp(picked, files, password) };
}

const FOLDER_SEPARATOR = " / ";

/** A Termix bulk import row. */
export function toTermixRow(
  host: ParsedHost,
  defaultUsername: string,
): Record<string, unknown> {
  const ssh = host.connectionType === "ssh";
  const username = host.username || (ssh ? defaultUsername : "");
  return {
    name: host.name,
    ip: host.ip,
    port: host.port,
    username,
    folder: host.folder.join(FOLDER_SEPARATOR) || undefined,
    tags: host.tags,
    notes: host.notes || undefined,
    connectionType: host.connectionType,
    authType: host.password ? "password" : "none",
    ...(host.password ? { password: host.password } : {}),
    enableSsh: ssh,
    enableTerminal: ssh,
    enableFileManager: ssh,
  };
}
