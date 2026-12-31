/** Why a backup was refused. The code is what the UI and the API answer. */
export type BackupProblemCode =
  | "notABackup"
  | "newerFormat"
  | "wrongPassphrase"
  | "damaged"
  | "tooBig"
  | "noSpace"
  | "newerVersion"
  | "otherDatabase"
  | "unsafeContent"
  | "keyNeeded"
  | "wrongKey"
  | "notEmpty"
  | "busy"
  | "passphrase"
  | "failed";

export class BackupProblem extends Error {
  constructor(
    readonly code: BackupProblemCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "BackupProblem";
  }
}

export const damaged = (what = "The backup file is damaged or cut off") =>
  new BackupProblem("damaged", what);
