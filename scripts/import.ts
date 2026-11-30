// Restores an export file: validates the whole file first, then inserts by id in one transaction (never overwrites).
import { readFileSync } from "node:fs";
import { loadEnv } from "./db";
import { getPool } from "../src/lib/db";
import { importTickets } from "../src/lib/issues";
import { parseImport } from "../src/lib/validation";

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) throw new Error("usage: npm run db:import -- <export-file.json>");
  loadEnv();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
  const parsed = parseImport(raw);
  if (!parsed.ok) throw new Error(`import rejected, nothing inserted: ${parsed.error}`);
  const { inserted, skipped } = await importTickets(parsed.value);
  console.log(`import done: ${inserted} inserted, ${skipped} skipped (already present)`);
  await getPool().end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
