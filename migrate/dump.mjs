#!/usr/bin/env node
// Dumps a v2 sqlite database as schema + plain INSERT statements that D1 accepts.
// Usage: node migrate/dump.mjs <v2.sqlite> <out.sql>
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
const [src, out] = process.argv.slice(2);
const db = new DatabaseSync(src, { readOnly: true });
const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const L = [readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')];
for (const t of ['users', 'identities', 'tokens', 'entries', 'entry_tags', 'tags', 'links', 'settings']) {
  for (const r of db.prepare(`SELECT * FROM ${t}`).all()) L.push(`INSERT INTO ${t} (${Object.keys(r).join(',')}) VALUES (${Object.values(r).map(lit).join(',')});`);
}
writeFileSync(out, L.join('\n') + '\n');
console.log(`wrote ${L.length - 1} rows to ${out}`);
