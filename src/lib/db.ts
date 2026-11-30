// Copy-as-is from apps/tracker (blueprint v1.2 starter), with one deployment deviation documented in
// briefs/R11b-helpdesk-netlify.md: on Netlify Database the platform injects NETLIFY_DB_URL (read-write),
// so the pool prefers it and falls back to DATABASE_URL for local docker-compose development.
import { Pool } from "pg";

// Server-only. The connection string is read from the environment and never exposed to the client bundle.
const globalForPool = globalThis as unknown as { __trackerPool?: Pool };

export function getPool(): Pool {
  if (!globalForPool.__trackerPool) {
    const connectionString = process.env.NETLIFY_DB_URL || process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    const pool = new Pool({ connectionString, connectionTimeoutMillis: 2000, max: 5 });
    // Idle-client errors (e.g. DB stopped) must not crash the process.
    pool.on("error", (err) => console.error("[db] idle client error:", err.message));
    globalForPool.__trackerPool = pool;
  }
  return globalForPool.__trackerPool;
}
