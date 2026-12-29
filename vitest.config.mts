import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Tests don't need styles, and postcss.config.mjs names its plugins in a way that only Next can read.
  css: { postcss: { plugins: [] } },
});
