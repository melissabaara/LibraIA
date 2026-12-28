import path from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  // Component tests render with the automatic JSX runtime (tsconfig keeps JSX for Next).
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      // `server-only` throws outside a Next build: neutralise it in tests.
      "server-only": path.resolve(import.meta.dirname, "test-stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: [
      "lib/**/*.test.ts",
      "features/**/*.test.ts",
      "features/**/*.test.tsx",
      "app/**/*.test.ts",
      "components/**/*.test.tsx",
    ],
  },
});
