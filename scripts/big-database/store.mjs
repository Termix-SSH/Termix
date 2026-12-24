// The few things the big database scripts do to a database, the same on all
// three kinds. Reads give plain rows, inserts take many at once.

const BATCH = 2000;

function* batches(rows) {
  let batch = [];
  for (const row of rows) {
    batch.push(row);
    if (batch.length === BATCH) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

async function sqlite(target) {
  const { default: Database } = await import("better-sqlite3");
  const db = typeof target === "string" ? new Database(target) : target;
  return {
    bool: (value) => (value ? 1 : 0),
    all: (text) => db.prepare(text).all(),
    run: (text) => void db.prepare(text).run(),
    script: (text) => void db.exec(text),
    tables: () =>
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .pluck()
        .all(),
    write(table, rows) {
      const columns = Object.keys(rows[0]);
      const insert = db.prepare(
        `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join()}) VALUES (${columns.map(() => "?").join()})`,
      );
      db.transaction(() => {
        for (const row of rows) insert.run(columns.map((c) => row[c]));
      })();
    },
    finish: () => {},
    close: () => db.close(),
  };
}

async function postgres(url) {
  const { default: pg } = await import("pg");
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const all = async (text) => (await db.query(text)).rows;
  return {
    bool: Boolean,
    all,
    run: (text) => db.query(text),
    script: (text) => db.query(text),
    tables: async () =>
      (
        await all(
          "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema()",
        )
      ).map((row) => row.t),
    write(table, rows) {
      const columns = Object.keys(rows[0])
        .map((c) => `"${c}"`)
        .join();
      return db.query(
        `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM json_populate_recordset(null::"${table}", $1)`,
        [JSON.stringify(rows)],
      );
    },
    async finish(tables) {
      for (const table of tables) {
        const [column] = await all(
          `SELECT 1 FROM information_schema.columns WHERE table_name = '${table}' AND column_name = 'id' AND column_default LIKE 'nextval%'`,
        );
        if (column) {
          await db.query(
            `SELECT setval(pg_get_serial_sequence('"${table}"', 'id'), (SELECT MAX(id) FROM "${table}"))`,
          );
        }
      }
      await db.query("ANALYZE");
    },
    close: () => db.end(),
  };
}

async function mysql(url) {
  const { default: driver } = await import("mysql2/promise");
  const db = await driver.createConnection({
    uri: url,
    multipleStatements: true,
  });
  const all = async (text) => (await db.query(text))[0];
  return {
    quote: "`",
    bool: (value) => (value ? 1 : 0),
    all,
    run: (text) => db.query(text),
    script: (text) => db.query(text),
    tables: async () =>
      (
        await all(
          "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()",
        )
      ).map((row) => row.t),
    write(table, rows) {
      const columns = Object.keys(rows[0]);
      return db.query(
        `INSERT INTO \`${table}\` (${columns.map((c) => `\`${c}\``).join()}) VALUES ?`,
        [rows.map((row) => columns.map((c) => row[c]))],
      );
    },
    finish: () => {},
    close: () => db.end(),
  };
}

export async function openStore(dialect, target) {
  const store = await { sqlite, postgres, mysql }[dialect](target);
  const quote = store.quote ?? '"';
  const name = (text) => `${quote}${text}${quote}`;
  return {
    ...store,
    name,
    async insert(table, rows) {
      let count = 0;
      for (const batch of batches(rows)) {
        await store.write(table, batch);
        count += batch.length;
      }
      return count;
    },
    async nextId(table) {
      const [row] = await store.all(`SELECT MAX(id) AS id FROM ${name(table)}`);
      return Number(row.id ?? 0) + 1;
    },
    /** Every table with its row count. */
    async counts() {
      const counts = {};
      for (const table of await store.tables()) {
        const [row] = await store.all(
          `SELECT COUNT(*) AS n FROM ${name(table)}`,
        );
        counts[table] = Number(row.n);
      }
      return counts;
    },
    async finish(tables) {
      await store.finish(tables);
      await store.close();
    },
  };
}
