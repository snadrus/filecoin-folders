import { defineConfig } from "@playwright/test";

/** Real-contract ProvenClub E2E: anvil local chain + ProvenClub deployed by e2e-anvil/setup.mjs. Run: pnpm e2e:provenclub-anvil */
export default defineConfig({
  testDir: "e2e-anvil",
  timeout: 90_000,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:4175", viewport: { width: 1280, height: 900 } },
  webServer: {
    command: "node e2e-anvil/serve.mjs",
    url: "http://127.0.0.1:4175/provenclub/",
    reuseExistingServer: false,
  },
});
