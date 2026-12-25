import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { DEMO_PRIMER_SLUG } from "./sponsor/demo-primer.js";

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
      const html = readFileSync(resolve(__dirname, "demo-primer.html"), "utf8")
        .replaceAll("%%DEMO_PRIMER_SLUG%%", DEMO_PRIMER_SLUG)
        .replaceAll("%%DEMO_PRIMER_SPONSOR%%", "https://fast-cal.scionbase.ai");
      const dir = resolve(outDir, "demo_primer", DEMO_PRIMER_SLUG);
      mkdirSync(dir, { recursive: true });
      writeFileSync(resolve(dir, "index.html"), html);
    },
  };
}

// libProven connector (/provenconnect/). Built only when VITE_PROVENCONNECT=1 (Calibration first; mainnet once it passes).
const provenconnect: Record<string, string> = process.env.VITE_PROVENCONNECT === "1" ? { provenconnect: resolve(__dirname, "provenconnect/index.html") } : {};

const EDITOR_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

/** Serve staged `/provensign/` (and the other editors) from dist during e2e, when Pages staging has run. */
function stagedEditorsPlugin(): Plugin {
  const dist = resolve(__dirname, "dist");
  return {
    name: "provenstorage-staged-editors",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const raw = (req.url || "").split("?")[0] || "";
        if (!/^\/(provensign|provenpen|provengrid|provendeck|provenboard)(\/|$)/.test(raw)) {
          next();
          return;
        }
        const rel = raw.replace(/^\/+/, "");
        let file = resolve(dist, rel);
        if (file !== dist && !file.startsWith(dist + "/")) {
          next();
          return;
        }
        if (existsSync(file) && statSync(file).isDirectory()) file = resolve(file, "index.html");
        if (!existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader("content-type", EDITOR_MIME[extname(file)] || "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [networkSitePlugin(), stagedEditorsPlugin()],
  server: { host: "127.0.0.1", port: 4173 },
  build: {
    target: "es2022",
    rollupOptions: {
      // /identity/ is its own page and bundle; shared helpers split into common chunks.
      input: { main: resolve(__dirname, "index.html"), identity: resolve(__dirname, "identity/index.html"), provenclub: resolve(__dirname, "provenclub/index.html"), provendeploy: resolve(__dirname, "provendeploy/index.html"), person: resolve(__dirname, "person/index.html"), share: resolve(__dirname, "share/index.html"), slack: resolve(__dirname, "slack/callback/index.html"), wallet: resolve(__dirname, "wallet/index.html"), ...provenconnect },
    },
  },
});
