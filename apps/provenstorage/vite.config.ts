import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

function networkSitePlugin(): Plugin {
  const network = process.env.VITE_NETWORK;
  return {
    name: "provenstorage-network-site",
    transformIndexHtml(html) {
      if (network !== "calibration") return html;
      if (html.includes('name="robots"')) return html;
      return html.replace(/<head>/i, '<head>\n    <meta name="robots" content="noindex, nofollow" />');
    },
    closeBundle() {
      if (network !== "calibration") return;
      const outDir = resolve(__dirname, "dist");
      mkdirSync(outDir, { recursive: true });
      writeFileSync(resolve(outDir, "robots.txt"), "User-agent: *\nDisallow: /\n");
    },
  };
}

// libProven connector (/provenconnect/). Built only when VITE_PROVENCONNECT=1 (Calibration first; mainnet once it passes).
const provenconnect: Record<string, string> = process.env.VITE_PROVENCONNECT === "1" ? { provenconnect: resolve(__dirname, "provenconnect/index.html") } : {};

export default defineConfig({
  base: "./",
  plugins: [networkSitePlugin()],
  server: { host: "127.0.0.1", port: 4173 },
  build: {
    target: "es2022",
    rollupOptions: {
      // /identity/ is its own page and bundle; shared helpers split into common chunks.
      input: { main: resolve(__dirname, "index.html"), identity: resolve(__dirname, "identity/index.html"), provenclub: resolve(__dirname, "provenclub/index.html"), provendeploy: resolve(__dirname, "provendeploy/index.html"), person: resolve(__dirname, "person/index.html"), share: resolve(__dirname, "share/index.html"), slack: resolve(__dirname, "slack/callback/index.html"), wallet: resolve(__dirname, "wallet/index.html"), ...provenconnect },
    },
  },
});
