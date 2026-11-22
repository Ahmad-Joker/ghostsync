import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/dist-scan.test.ts", "tests/dist-assets.test.ts", "tests/dist-attachments.test.ts"],
  },
});
