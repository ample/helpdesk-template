// VERBATIM COPY-AS-IS from apps/tracker (blueprint v1.2 starter).
import { readFileSync } from "node:fs";
import { Client } from "pg";

// Tiny helper for CLI scripts: loads .env.local if DATABASE_URL is not already set.
export function loadEnv(): string {
  if (!process.env.DATABASE_URL) {
    try {
      for (const line of readFileSync(".env.local", "utf8").split("\n")) {
        const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
        if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
      }
    } catch {
      /* fall through to the check below */
    }
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
  return url;
}

export async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: loadEnv() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
