// VERBATIM COPY-AS-IS from apps/tracker (blueprint v1.2 starter).
import { readFileSync } from "node:fs";
import { withClient } from "./db";

withClient((c) => c.query(readFileSync("db/schema.sql", "utf8")))
  .then(() => console.log("schema applied"))
  .catch((e) => { console.error("migrate failed:", e.message); process.exit(1); });
