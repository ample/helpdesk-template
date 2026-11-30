import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Route-handler tests import modules that use the "@/..." alias from tsconfig paths.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
