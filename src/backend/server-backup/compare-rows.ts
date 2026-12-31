/**
 * A count and a hash of the rows of a table that come out the same on every
 * type of database and in any order, to see that a move left nothing behind.
 */

import crypto from "node:crypto";
import { commonText, type ColumnKind, type RowValue } from "./rows.js";

const SIZE = 1n << 256n;

export class RowsHash {
  rows = 0;
  private sum = 0n;

  add(columns: Array<{ kind: ColumnKind }>, row: RowValue[]): void {
    const text = JSON.stringify(
      row.map((value, i) => commonText(value, columns[i].kind)),
    );
    const hash = crypto.createHash("sha256").update(text).digest("hex");
    // Added up, so the order of the rows does not count and a double does.
    this.sum = (this.sum + BigInt(`0x${hash}`)) % SIZE;
    this.rows++;
  }

  get hash(): string {
    return this.sum.toString(16).padStart(64, "0");
  }
}
