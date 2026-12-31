import type { SyncRow } from "../../../plugins/sdk/backend.js";
import { ALICE, TEST_USER } from "../../trash/trash-world.js";
import {
  advance,
  wireOf,
  type Desktop,
  type Random,
  type Raw,
  type Side,
  type Sides,
} from "./sides.js";

/**
 * People working on every side at once, and a ledger of what they made.
 *
 * Every text a person types holds a mark of its own. A mark is done with once
 * somebody who saw it replaces it or deletes it for good. Any other mark has
 * to be somewhere they can find it: in the data, in a conflict or in a trash.
 */

const FOLDERS = ["web", "db", "web / eu", "web / us", "lab"];
const MARK = /T\d+T/g;

export const marksIn = (value: unknown): Set<string> =>
  new Set(JSON.stringify(value ?? "").match(MARK) ?? []);

/** A plain table a person adds to, edits and deletes from. */
interface Simple {
  type: string;
  table: string;
  columns: (mark: string) => Record<string, unknown>;
  edit: (mark: string) => Record<string, unknown>;
  /** Known by name: one of each on a side, and no ledger for it. */
  named?: boolean;
}

const RULES = JSON.stringify({ match: "all", rules: [] });
const TABS = JSON.stringify({
  version: 1,
  tabs: [
    {
      slotId: "tab-0",
      type: "terminal",
      hostSyncId: null,
      hostNameSnapshot: null,
      label: "terminal",
    },
  ],
  activeSlotId: null,
});

const scriptFolder = (mark: string) =>
  ["scripts", "tools", "checks", "backup"][Number(mark.slice(1, -1)) % 4];

const SIMPLE: Simple[] = [
  {
    type: "snippets",
    table: "p_snippets_snippets",
    columns: (mark) => ({ name: `snippet ${mark}`, content: "uptime" }),
    edit: (mark) => ({ name: `snippet ${mark}` }),
  },
  {
    type: "snippetFolders",
    table: "p_snippets_snippet_folders",
    columns: (mark) => ({ name: scriptFolder(mark) }),
    edit: (mark) => ({ name: scriptFolder(mark) }),
    named: true,
  },
  {
    type: "smartFolders",
    table: "smart_folders",
    columns: (mark) => ({ name: `smart ${mark}`, rules: RULES }),
    edit: (mark) => ({ name: `smart ${mark}` }),
  },
  {
    type: "hostTemplates",
    table: "host_templates",
    columns: (mark) => ({
      name: `template ${mark}`,
      setup: JSON.stringify({
        username: "deploy",
        defaultOverrides: { core: [] },
      }),
    }),
    edit: (mark) => ({ name: `template ${mark}` }),
  },
  {
    type: "savedWorkspaces",
    table: "p_saved_workspaces_workspaces",
    columns: (mark) => ({ name: `space ${mark}`, payload: TABS }),
    edit: (mark) => ({ name: `space ${mark}` }),
  },
];

export class People {
  /** Marks nobody replaced or threw away yet, and where they came from. */
  readonly ledger = new Map<string, string>();
  readonly story: string[] = [];
  private marks = 0;
  /** Sync ids somebody deleted for good, on whichever side. */
  private readonly goneForGood = new Set<unknown>();
  /** Marks that were only in a trash at the last look, and of which record. */
  private lastTrash = new Map<string, unknown>();

  constructor(
    private readonly sides: Sides,
    private readonly rng: Random,
  ) {}

  private mark(side: Side, what: string): string {
    const mark = `T${++this.marks}T`;
    this.ledger.set(mark, `${what} on ${side.name}`);
    return mark;
  }

  private forget(value: unknown, but?: unknown): void {
    const keep = marksIn(but);
    for (const mark of marksIn(value)) {
      if (!keep.has(mark)) this.ledger.delete(mark);
    }
  }

  private tell(side: Side, what: string): void {
    this.story.push(`${side.name}: ${what}`);
  }

  private get repo() {
    return this.sides.modules.factory;
  }

  private any(side: Side, sql: string, ...args: unknown[]): Raw | null {
    const rows = side.rows(`${sql} ORDER BY id`, ...args);
    return rows.length ? this.rng.pick(rows) : null;
  }

  /** One thing done by somebody, somewhere. */
  async act(side: Side): Promise<void> {
    advance(this.rng.int(20) * 60_000);
    const { rng } = this;
    const roll = rng.int(100);
    await side.run(async () => {
      if (roll < 18) await this.addHost(side);
      else if (roll < 44) await this.editHost(side);
      else if (roll < 52) await this.deleteHost(side);
      else if (roll < 58) await this.restore(side);
      else if (roll < 63) await this.dressFolder(side);
      else if (roll < 67) await this.renameFolder(side);
      else if (roll < 69) await this.deleteFolder(side);
      else if (roll < 73) await this.addCredential(side);
      else if (roll < 78) await this.editCredential(side);
      else if (roll < 80) await this.deleteCredential(side);
      else if (roll < 97) await this.simple(side, rng.pick(SIMPLE));
      else await this.emptyOneFromTrash(side);
    });
  }

  /** Few rows, so people keep running into each other. */
  private plenty(side: Side, table: string): boolean {
    const [{ count }] = side.rows(
      `SELECT count(*) AS count FROM ${table} WHERE user_id = ?`,
      TEST_USER,
    );
    return Number(count) > 6;
  }

  private async addHost(side: Side): Promise<void> {
    if (this.plenty(side, "ssh_data")) return this.editHost(side);
    const mark = this.mark(side, "host");
    const secret = this.mark(side, "password");
    const credential = this.rng.chance(0.3)
      ? this.any(
          side,
          "SELECT id FROM ssh_credentials WHERE user_id = ? AND shared_source IS NULL",
          TEST_USER,
        )
      : null;
    this.tell(side, `adds host ${mark}`);
    await this.repo
      .createCurrentHostRepository()
      .createEncryptedForUser(TEST_USER, {
        userId: TEST_USER,
        syncId: crypto.randomUUID(),
        connectionType: "ssh",
        name: `host ${mark}`,
        ip: `10.0.${this.rng.int(250)}.${this.rng.int(250)}`,
        port: 22,
        username: "root",
        authType: credential ? "credential" : "password",
        password: credential ? null : `pw ${secret}`,
        credentialId: credential ? Number(credential.id) : null,
        folder: this.rng.chance(0.7) ? this.rng.pick(FOLDERS) : null,
      } as never);
    if (credential) this.ledger.delete(secret);
  }

  private ownHost(side: Side): Raw | null {
    return this.any(
      side,
      "SELECT * FROM ssh_data WHERE user_id = ? AND shared_source IS NULL",
      TEST_USER,
    );
  }

  private async editHost(side: Side): Promise<void> {
    const found = this.ownHost(side);
    if (!found) return;
    const id = Number(found.id);
    const hosts = this.repo.createCurrentHostRepository();
    const [stored] = (await hosts.listDecryptedByUserId(TEST_USER)).filter(
      (host) => host.id === id,
    );
    const { rng } = this;
    const change: Record<string, unknown> = {};
    const what = rng.int(8);
    if (what === 0) change.name = `host ${this.mark(side, "host name")}`;
    else if (what === 1) change.notes = `note ${this.mark(side, "host note")}`;
    else if (what === 2) {
      Object.assign(change, {
        authType: "password",
        credentialId: null,
        password: `pw ${this.mark(side, "password")}`,
      });
    } else if (what === 3) {
      change.folder = rng.chance(0.2) ? null : rng.pick(FOLDERS);
    } else if (what === 4) change.pin = !stored.pin;
    else if (what === 5) {
      const credential = this.any(
        side,
        "SELECT id FROM ssh_credentials WHERE user_id = ? AND shared_source IS NULL",
        TEST_USER,
      );
      if (!credential) return;
      Object.assign(change, {
        authType: "credential",
        credentialId: Number(credential.id),
        password: null,
      });
    } else if (what === 6) {
      const jump = this.ownHost(side);
      if (!jump || jump.id === id) return;
      change.jumpHosts = JSON.stringify([{ hostId: Number(jump.id) }]);
    } else {
      change.tags = `prod,${this.mark(side, "tags")}`;
    }
    this.tell(side, `edits ${stored.name}: ${Object.keys(change).join(", ")}`);
    for (const field of Object.keys(change)) {
      this.forget(stored[field as keyof typeof stored]);
    }
    await hosts.updateEncryptedForUser(TEST_USER, id, change as never);
  }

  /** Decrypts what a stored row says, for the ledger. */
  private plain(row: Raw): Raw {
    const { DataCrypto } = this.sides.modules.dataCrypto;
    const { FieldCrypto } = this.sides.modules.fieldCrypto;
    const key = DataCrypto.getUserDataKey(TEST_USER)!;
    const out = { ...row };
    for (const [column, field] of [
      ["password", "password"],
      ["key", "key"],
    ]) {
      const value = out[column];
      if (typeof value !== "string" || !FieldCrypto.isEncrypted(value)) {
        continue;
      }
      const sealedFor = FieldCrypto.sealedRecordId(value) ?? String(row.id);
      out[column] = FieldCrypto.decryptField(value, key, sealedFor, field);
    }
    return out;
  }

  private async deleteHost(side: Side): Promise<void> {
    const host = this.ownHost(side);
    if (!host) return;
    const mode = this.rng.chance(0.25) ? "forGood" : "trash";
    this.tell(side, `deletes ${String(host.name)} (${mode})`);
    if (mode === "forGood") {
      this.forget(this.plain(host));
      this.forgetTrashOf(host.sync_id);
      this.goneForGood.add(host.sync_id);
    }
    await this.sides.modules.deleteHost.deleteOwnedHost(
      TEST_USER,
      Number(host.id),
      { mode },
    );
  }

  /** What a person drops for good leaves every trash. */
  private forgetTrashOf(syncId: unknown, but?: unknown): void {
    if (!syncId) return;
    for (const side of [this.sides.server, ...this.sides.desktops]) {
      for (const row of this.trashRows(side)) {
        if (row.sync_id === syncId) this.forget(this.plain(row), but);
      }
    }
  }

  private trashRows(side: Side): Raw[] {
    return side
      .rows(
        "SELECT payload FROM trash_items WHERE user_id = ? AND payload IS NOT NULL",
        TEST_USER,
      )
      .flatMap(({ payload }) => {
        const parsed = JSON.parse(String(payload)) as unknown;
        const list = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
          rows: Array<{ row: Raw }>;
        }>;
        return list.map((entry) => entry.rows[0].row);
      });
  }

  private async restore(side: Side): Promise<void> {
    const { trash } = this.sides.modules;
    const items = await trash.listTrash(TEST_USER, [
      "host",
      "folder",
      "credential",
    ]);
    if (items.length === 0) return;
    const item = this.rng.pick(items);
    this.tell(side, `restores ${item.kind} ${item.name}`);
    const payloads = side
      .rows(
        "SELECT payload FROM trash_items WHERE id = ? OR parent_id = ?",
        item.id,
        item.id,
      )
      .flatMap(({ payload }) => {
        const parsed = JSON.parse(String(payload ?? "[]")) as unknown;
        return (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
          rows: Array<{ row: Raw }>;
        }>;
      });
    // The one brought back is the one they want.
    for (const { rows } of payloads) {
      const row = this.plain(rows[0].row);
      this.forgetTrashOf(row.sync_id, row);
    }
    await trash.restoreFromTrash(TEST_USER, item.id, [
      "host",
      "folder",
      "credential",
    ]);
  }

  private async emptyOneFromTrash(side: Side): Promise<void> {
    const { trash } = this.sides.modules;
    const items = await trash.listTrash(TEST_USER, ["host", "credential"]);
    if (items.length === 0) return;
    const item = this.rng.pick(items);
    const [stored] = side.rows(
      "SELECT sync_id FROM trash_items WHERE id = ?",
      item.id,
    );
    this.tell(side, `empties ${item.kind} ${item.name} from the trash`);
    this.forgetTrashOf(stored.sync_id);
    this.goneForGood.add(stored.sync_id);
    await trash.purgeTrash(TEST_USER, ["host", "credential"], [item.id]);
  }

  private async dressFolder(side: Side): Promise<void> {
    const name = this.rng.pick(FOLDERS);
    const color = `#${this.rng.int(0xffffff).toString(16).padStart(6, "0")}`;
    this.tell(side, `colors folder ${name}`);
    await this.repo
      .createCurrentHostFolderRepository()
      .upsertMetadata(TEST_USER, name, color, "server");
  }

  private async renameFolder(side: Side): Promise<void> {
    const from = this.rng.pick(FOLDERS);
    const to = this.rng.pick(FOLDERS);
    if (from === to || to.startsWith(from) || from.startsWith(to)) return;
    this.tell(side, `renames folder ${from} to ${to}`);
    await this.repo
      .createCurrentHostFolderRepository()
      .renameFolder(TEST_USER, from, to);
  }

  private async deleteFolder(side: Side): Promise<void> {
    const name = this.rng.pick(FOLDERS);
    this.tell(side, `deletes folder ${name}`);
    await this.sides.modules.deleteFolder.deleteFolderWithHosts(
      TEST_USER,
      name,
    );
  }

  private async addCredential(side: Side): Promise<void> {
    if (this.plenty(side, "ssh_credentials")) return this.editCredential(side);
    const mark = this.mark(side, "credential");
    this.tell(side, `adds credential ${mark}`);
    await this.repo
      .createCurrentCredentialRepository()
      .createEncryptedForUser(TEST_USER, {
        userId: TEST_USER,
        syncId: crypto.randomUUID(),
        name: `login ${mark}`,
        authType: "password",
        username: "deploy",
        password: `pw ${this.mark(side, "credential password")}`,
        usageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as never);
  }

  private ownCredential(side: Side): Raw | null {
    return this.any(
      side,
      "SELECT * FROM ssh_credentials WHERE user_id = ? AND shared_source IS NULL",
      TEST_USER,
    );
  }

  private async editCredential(side: Side): Promise<void> {
    const found = this.ownCredential(side);
    if (!found) return;
    const row = this.plain(found);
    const change = this.rng.chance(0.5)
      ? { name: `login ${this.mark(side, "credential name")}` }
      : { password: `pw ${this.mark(side, "credential password")}` };
    this.tell(side, `edits ${String(row.name)}: ${Object.keys(change)[0]}`);
    this.forget(row[Object.keys(change)[0]]);
    await this.repo
      .createCurrentCredentialRepository()
      .updateEncryptedForUser(TEST_USER, Number(row.id), change as never);
  }

  private async deleteCredential(side: Side): Promise<void> {
    const row = this.ownCredential(side);
    if (!row) return;
    this.tell(side, `deletes ${String(row.name)}`);
    await this.sides.modules.deleteCredential.deleteOwnedCredential(
      TEST_USER,
      Number(row.id),
    );
  }

  private async simple(side: Side, kind: Simple): Promise<void> {
    const mark = this.mark(side, kind.type);
    if (kind.named) {
      this.ledger.delete(mark);
      const { name } = kind.columns(mark);
      if (
        side.rows(
          `SELECT id FROM ${kind.table} WHERE user_id = ? AND name = ?`,
          TEST_USER,
          name,
        ).length > 0
      ) {
        return;
      }
    }
    const own =
      kind.type === "snippets"
        ? "user_id = ? AND shared_source IS NULL"
        : "user_id = ?";
    const row =
      this.rng.chance(0.4) && !this.plenty(side, kind.table)
        ? null
        : this.any(side, `SELECT * FROM ${kind.table} WHERE ${own}`, TEST_USER);
    if (!row) {
      const values: Raw = {
        ...kind.columns(mark),
        user_id: TEST_USER,
        sync_id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      this.tell(side, `adds ${kind.type} ${String(values.name)}`);
      const names = Object.keys(values);
      side.exec(
        `INSERT INTO ${kind.table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
        ...Object.values(values),
      );
      return;
    }
    // These have no trash: deleting one is for good.
    if (this.rng.chance(0.3)) {
      this.tell(side, `deletes ${kind.type} ${String(row.name)}`);
      this.ledger.delete(mark);
      this.forget(row);
      side.exec(`DELETE FROM ${kind.table} WHERE id = ?`, row.id);
      return;
    }
    const change = kind.edit(mark);
    this.tell(side, `edits ${kind.type} ${String(row.name)}`);
    for (const column of Object.keys(change)) this.forget(row[column]);
    side.exec(
      `UPDATE ${kind.table} SET ${Object.keys(change)
        .map((column) => `${column} = ?`)
        .join(", ")} WHERE id = ?`,
      ...Object.values(change),
      row.id,
    );
  }

  /** Somebody else gives, changes or takes back access to a host of theirs. */
  async shareSomething(): Promise<void> {
    const { server } = this.sides;
    await server.run(async () => {
      const host = this.any(
        server,
        "SELECT id, name FROM ssh_data WHERE user_id = ?",
        ALICE,
      );
      if (!host) return;
      const access = this.repo.createCurrentRbacAccessRepository();
      if (this.rng.chance(0.3)) {
        this.tell(server, `alice stops sharing ${String(host.name)}`);
        await access.deleteHostAccessForHost(Number(host.id));
        return;
      }
      if (this.rng.chance(0.3)) {
        server.exec(
          "UPDATE ssh_data SET notes = ? WHERE id = ?",
          `alice ${this.rng.int(1000)}`,
          host.id,
        );
        return;
      }
      const permissionLevel = this.rng.pick([
        "connect",
        "view",
        "edit",
        "manage",
      ]);
      this.tell(
        server,
        `alice shares ${String(host.name)}: ${permissionLevel}`,
      );
      await access.upsertHostAccess({
        hostId: Number(host.id),
        targetType: "user",
        targetUserId: TEST_USER,
        grantedBy: ALICE,
        permissionLevel,
        expiresAt: null,
      });
    });
  }

  /** What the Sync page does with a conflict. */
  async settle(desktop: Desktop): Promise<void> {
    await desktop.run(async () => {
      const { conflicts, writeRow, resolvers, loadRow } = desktop.host.replica;
      const all = await conflicts.list(TEST_USER);
      if (all.length === 0) return;
      const conflict = this.rng.pick(all);
      const row = JSON.parse(conflict.localRow) as SyncRow;
      const mine = this.rng.chance(0.5);
      this.tell(
        desktop,
        `keeps ${mine ? "mine" : "the server's"} of ${conflict.entityType} ${String(row.name)}`,
      );
      const find = resolvers(TEST_USER);
      const live = await loadRow(
        conflict.entityType,
        TEST_USER,
        conflict.syncId,
        find,
      );
      if (mine) {
        this.forget(live?.wire, row);
        this.forgetTrashOf(conflict.syncId, row);
        await writeRow(
          conflict.entityType,
          TEST_USER,
          { ...row, syncId: conflict.syncId },
          find,
        );
      } else {
        this.forget(row, live?.wire);
      }
      await conflicts.delete(TEST_USER, conflict.id);
    });
  }

  /**
   * Marks nobody can find anymore: not in the data, a conflict or a trash.
   * True at any moment, synced or not. What waits in a trash may still go when
   * somebody deletes that record for good on another side.
   */
  async lost(): Promise<Array<[string, string]>> {
    const found = new Set<string>();
    const trashed = new Map<string, unknown>();
    for (const side of [this.sides.server, ...this.sides.desktops]) {
      for (const rows of (await wireOf(this.sides, side)).values()) {
        for (const mark of marksIn([...rows.values()])) found.add(mark);
      }
      await side.run(async () => {
        for (const row of this.trashRows(side)) {
          for (const mark of marksIn(this.plain(row))) {
            trashed.set(mark, row.sync_id);
          }
        }
      });
    }
    for (const desktop of this.sides.desktops) {
      await desktop.run(async () => {
        const { conflicts } = desktop.host.replica;
        for (const { localRow } of await conflicts.list(TEST_USER)) {
          for (const mark of marksIn(localRow)) found.add(mark);
        }
      });
    }
    const lost = [];
    for (const [mark, what] of this.ledger) {
      if (found.has(mark) || trashed.has(mark)) continue;
      if (this.goneForGood.has(this.lastTrash.get(mark))) {
        this.ledger.delete(mark);
      } else {
        lost.push([mark, what] as [string, string]);
      }
    }
    this.lastTrash = new Map([...trashed].filter(([mark]) => !found.has(mark)));
    return lost;
  }
}
