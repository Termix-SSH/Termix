import {
  ImportFormatError,
  parseAuto,
  type AppFormat,
  type ImportFile,
  type ParseOutput,
} from "./index.js";

export interface AppInput {
  files: ImportFile[];
  format: AppFormat | null;
  password?: string;
}

type Parsed = ParseOutput & { format: AppFormat };

export type AppAnswer =
  { parsed: Parsed } | { error: string; code?: ImportFormatError["code"] };

/** An error keeps its code this way when it leaves a worker. */
export function readApp({ files, format, password }: AppInput): AppAnswer {
  try {
    return { parsed: parseAuto(files, format, password) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      ...(error instanceof ImportFormatError ? { code: error.code } : {}),
    };
  }
}
