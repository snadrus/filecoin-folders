import { defineConfig } from "vitest/config";

// `pnpm test:devnet`: integration tests against a running FOC devnet (see README.md). One sponsor wallet, so files run
// one after another.
export default defineConfig({
  test: {
    environment: "node",
    root: new URL("..", import.meta.url).pathname,
    include: ["integration/**/*.devnet.test.ts"],
    globalSetup: ["integration/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 15 * 60_000,
    hookTimeout: 15 * 60_000,
    reporters: ["default", "./integration/requirements-reporter.ts"],
  },
});
