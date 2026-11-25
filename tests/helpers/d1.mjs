// A small stand-in for Cloudflare D1 over Node's built-in SQLite, for tests. It supports
// what the shop's server uses: prepare/bind/first/all/run, RETURNING, and batch as one
// transaction, which is how D1 runs a batch.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }

  named() {
    // D1 uses ?1, ?2. node:sqlite accepts them as anonymous-index parameters too.
    return this.params.map((v) => (v === undefined ? null : v));
  }

  async first() {
    const row = this.db.prepare(this.sql).get(...this.named());
    return row ? { ...row } : null;
  }

  async all() {
    return { results: this.db.prepare(this.sql).all(...this.named()).map((r) => ({ ...r })), success: true };
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.named());
    return { success: true, meta: { changes: Number(info.changes) } };
  }
}

export class TestD1 {
  constructor(file = ":memory:") {
    this.db = new DatabaseSync(file);
    this.db.exec(readFileSync(new URL("../../shop/server/schema.sql", import.meta.url), "utf8"));
    this.failNext = null;
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }

  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const out = [];
      for (const s of statements) {
        out.push(await s.run());
      }
      this.db.exec("COMMIT");
      return out;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
