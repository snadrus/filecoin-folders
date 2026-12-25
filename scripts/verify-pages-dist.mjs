import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.resolve(process.argv[2] || "apps/provenstorage/dist");
const routes = ["/", "/identity/", "/provenclub/", "/person/", "/slack/callback/", "/wallet/", "/trepen/", "/tregrid/", "/felarumi/", "/felanumio/", "/fipen/", "/figrid/", "/ficlub/", "/fideploy/", "/provendeploy/", "/proofpen/", "/proofgrid/", "/provenpen/", "/provengrid/", "/provendeck/", "/provensign/", "/provenboard/", "/deck/", "/pdf/", "/board/"];

function localFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split("?")[0]);
  const rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
  const full = path.resolve(dist, rel);
  if (full !== dist && !full.startsWith(dist + path.sep)) return null;
  if (fs.existsSync(full) && fs.statSync(full).isDirectory()) return path.join(full, "index.html");
  return full;
}

function assets(html, pageUrl) {
  const found = new Set();
  for (const match of html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)) {
    const value = match[1];
    if (!value || value.startsWith("data:") || value.startsWith("#") || value.startsWith("mailto:")) continue;
    const url = new URL(value, pageUrl);
    if (url.origin !== pageUrl.origin) continue;
    found.add(url.pathname);
  }
  return [...found];
}

const server = http.createServer((req, res) => {
  const file = localFile(req.url || "/");
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end("missing");
    return;
  }
  res.writeHead(200, { "content-type": typeOf(file) });
  fs.createReadStream(file).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;
const missing = [];

for (const [file, needle] of [
  ["felarumi/index.html", "/provenpen/"],
  ["felanumio/index.html", "/provengrid/"],
  ["fipen/index.html", "/provenpen/"],
  ["figrid/index.html", "/provengrid/"],
  ["trepen/index.html", "/provenpen/"],
  ["tregrid/index.html", "/provengrid/"],
  ["proofpen/index.html", "/provenpen/"],
  ["proofgrid/index.html", "/provengrid/"],
  ["deck/index.html", "/provendeck/"],
  ["pdf/index.html", "/provensign/"],
  ["board/index.html", "/provenboard/"],
  ["ficlub/index.html", "/provenclub/"],
  ["fideploy/index.html", "/provendeploy/"],
  ["404.html", "/provenpen"],
  ["404.html", "/proofpen"],
  ["404.html", "/fipen"],
  ["404.html", "/trepen"],
  ["404.html", "/tregrid"],
  ["provenpen/favicon.svg", "#0090FF"],
  ["provengrid/favicon.svg", "#178F4B"],
  ["provendeck/favicon.svg", "#C5221F"],
  ["provendeck/index.html", "ProvenDeck"],
  ["provendeck/index.html", "provendeck-host.js"],
  ["provendeck/app.js", "blankDeck"],
  ["provensign/favicon.svg", "#C5221F"],
  ["provensign/index.html", "ProvenSign"],
  ["provensign/index.html", "provenpdf-host.js"],
  ["provensign/app.js", "pdf.worker"],
  ["provensign/pdf.worker.min.mjs", "pdfjs"],
  ["provenboard/favicon.svg", "#C5221F"],
  ["provenboard/index.html", "ProvenBoard"],
  ["provenboard/index.html", "provenboard-host.js"],
  ["provenboard/app.js", "blankBoard"],
  ["_redirects", "/proofpen/*"],
  ["_redirects", "/provenpen/:splat"],
  ["_redirects", "/trepen/*"],
  ["_redirects", "/fipen"],
  ["_redirects", "/figrid"],
  ["_redirects", "/felarumi"],
  ["_redirects", "/felanumio"],
  ["_redirects", "/deck"],
  ["_redirects", "/pdf"],
  ["_redirects", "/board"],
  ["404.html", "/provendeck"],
  ["404.html", "/provensign"],
  ["404.html", "/provenboard"],
]) {
  const full = path.join(dist, file);
  if (!fs.existsSync(full)) {
    missing.push(`${file} missing`);
    continue;
  }
  if (!fs.readFileSync(full, "utf8").includes(needle)) missing.push(`${file} missing ${needle}`);
}

for (const route of routes) {
  const page = await fetch(origin + route);
  if (page.status !== 200) missing.push(`${route} -> ${page.status}`);
  const html = await page.text();
  const pageUrl = new URL(route, origin);
  for (const asset of assets(html, pageUrl)) {
    const response = await fetch(origin + asset);
    if (response.status !== 200) missing.push(`${route} asset ${asset} -> ${response.status}`);
    const body = Buffer.from(await response.arrayBuffer());
    if (asset.endsWith(".css")) {
      const css = body.toString("utf8");
      for (const match of css.matchAll(/url\((['"]?)([^)'"]+)\1\)/g)) {
        const value = match[2];
        if (!value || value.startsWith("data:")) continue;
        const url = new URL(value, new URL(asset, origin));
        if (url.origin !== origin) continue;
        const font = await fetch(url);
        if (font.status !== 200) missing.push(`${asset} url ${url.pathname} -> ${font.status}`);
        await font.arrayBuffer();
      }
    }
  }
}

server.close();

const slugFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/provenstorage/sponsor/demo-primer.ts");
const slugMatch = fs.readFileSync(slugFile, "utf8").match(/DEMO_PRIMER_SLUG = "([a-zA-Z0-9]{16,})"/);
if (!slugMatch) missing.push("could not read DEMO_PRIMER_SLUG");
else {
  const primerDir = path.join(dist, "demo_primer");
  const primerPage = path.join(primerDir, slugMatch[1], "index.html");
  const isCal = fs.existsSync(path.join(dist, "robots.txt"));
  if (isCal) {
    if (!fs.existsSync(primerPage)) missing.push("calibration dist missing demo_primer page");
    else {
      const html = fs.readFileSync(primerPage, "utf8");
      if (!html.includes("noindex")) missing.push("demo_primer page missing noindex");
      if (!html.includes(slugMatch[1])) missing.push("demo_primer page missing slug");
      if (!html.includes("fast-cal.scionbase.ai")) missing.push("demo_primer page must call the Cal sponsor");
      if (/navigator\.credentials|PublicKeyCredential|webauthn/i.test(html)) missing.push("demo_primer page must not touch passkeys");
    }
  } else if (fs.existsSync(primerDir)) {
    missing.push("demo_primer must not ship in the mainnet dist");
  }
}

if (missing.length) {
  console.error(missing.join("\n"));
  process.exit(1);
}

const headersFile = path.join(dist, "_headers");
if (!fs.existsSync(headersFile)) {
  console.error("missing dist/_headers (Cloudflare Pages anti-framing rules)");
  process.exit(1);
}
const headersText = fs.readFileSync(headersFile, "utf8");
for (const need of ["frame-ancestors 'self'", "X-Frame-Options: SAMEORIGIN", "/wallet/", "! X-Frame-Options", "! Content-Security-Policy"]) {
  if (!headersText.includes(need)) {
    console.error(`dist/_headers missing ${need}`);
    process.exit(1);
  }
}

console.log(`verified ${routes.join(", ")} with no missing assets`);

function typeOf(file) {
  if (file.endsWith(".html")) return "text/html";
  if (file.endsWith(".js") || file.endsWith(".mjs")) return "text/javascript";
  if (file.endsWith(".css")) return "text/css";
  return "application/octet-stream";
}
