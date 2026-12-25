import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const editorDist = path.resolve(process.argv[2] || path.join(root, "collab-edit/p2p/dist"));
const site = path.join(root, "apps/provenstorage/dist");

if (!fs.existsSync(path.join(editorDist, "index.html"))) {
  console.error(`missing editor build at ${editorDist}`);
  process.exit(1);
}

const servedPen = path.join(site, "provenpen");
const servedGrid = path.join(site, "provengrid");
const servedDeck = path.join(site, "provendeck");
const servedPdf = path.join(site, "provensign");
const servedBoard = path.join(site, "provenboard");
const legacyDoc = path.join(site, "felarumi");
const legacySheet = path.join(site, "felanumio");
// Former editor paths. They keep working as one-hop redirects that carry the query string and hash.
const oldPen = path.join(site, "fipen");
const oldGrid = path.join(site, "figrid");
const trepen = path.join(site, "trepen");
const tregrid = path.join(site, "tregrid");
const proofPen = path.join(site, "proofpen");
const proofGrid = path.join(site, "proofgrid");
const legacyDeck = path.join(site, "deck");
const legacyPdf = path.join(site, "pdf");
const legacyBoard = path.join(site, "board");
for (const dir of [servedPen, servedGrid, servedDeck, servedPdf, servedBoard, legacyDoc, legacySheet, legacyDeck, legacyPdf, legacyBoard, oldPen, oldGrid, trepen, tregrid, proofPen, proofGrid]) fs.rmSync(dir, { recursive: true, force: true });
copyTree(editorDist, servedPen, (name) => name === "sheets" || name === "deck" || name === "pdf" || name === "board");
copyTree(path.join(editorDist, "fonts"), path.join(servedGrid, "fonts"));
copyTree(path.join(editorDist, "ui"), path.join(servedGrid, "ui"));
for (const name of fs.readdirSync(editorDist)) {
  const from = path.join(editorDist, name);
  if (name === "sheets" || name === "index.html" || fs.statSync(from).isDirectory()) continue;
  fs.copyFileSync(from, path.join(servedGrid, name));
}
fs.copyFileSync(path.join(editorDist, "sheets/app.css"), path.join(servedGrid, "app.css"));
// ProvenGrid's bundle lives one level up from its build folder: rewrite every chunk reference (from, side-effect, dynamic).
const sheetJs = fs
  .readFileSync(path.join(editorDist, "sheets/app.js"), "utf8")
  .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\.\//g, "$1$2./");
fs.writeFileSync(path.join(servedGrid, "app.js"), sheetJs);

if (!fs.existsSync(path.join(editorDist, "deck/index.html"))) {
  console.error(`missing ProvenDeck build at ${path.join(editorDist, "deck")}`);
  process.exit(1);
}
copyTree(editorDist, servedDeck, (name) => name === "sheets" || name === "deck" || name === "pdf" || name === "board" || name === "index.html");
copyTree(path.join(editorDist, "fonts"), path.join(servedDeck, "fonts"));
copyTree(path.join(editorDist, "ui"), path.join(servedDeck, "ui"));
fs.copyFileSync(path.join(editorDist, "deck/app.css"), path.join(servedDeck, "app.css"));
const deckJs = fs
  .readFileSync(path.join(editorDist, "deck/app.js"), "utf8")
  .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\.\//g, "$1$2./");
fs.writeFileSync(path.join(servedDeck, "app.js"), deckJs);
if (fs.existsSync(path.join(editorDist, "p2p.js"))) fs.copyFileSync(path.join(editorDist, "p2p.js"), path.join(servedDeck, "p2p.js"));

if (!fs.existsSync(path.join(editorDist, "pdf/index.html"))) {
  console.error(`missing ProvenSign build at ${path.join(editorDist, "pdf")}`);
  process.exit(1);
}
copyTree(editorDist, servedPdf, (name) => name === "sheets" || name === "deck" || name === "pdf" || name === "board" || name === "index.html");
copyTree(path.join(editorDist, "fonts"), path.join(servedPdf, "fonts"));
copyTree(path.join(editorDist, "ui"), path.join(servedPdf, "ui"));
copyTree(path.join(editorDist, "pdf"), servedPdf, (name) => name === "index.html");
fs.copyFileSync(path.join(editorDist, "pdf/app.css"), path.join(servedPdf, "app.css"));
const pdfJs = fs
  .readFileSync(path.join(editorDist, "pdf/app.js"), "utf8")
  .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\.\//g, "$1$2./")
  // pdf.js builds worker/wasm/font URLs with `new URL("/pdf/...", location.origin)`, so keep them origin-absolute under /provensign/.
  .replaceAll('"/pdf/pdf.worker.min.mjs"', '"/provensign/pdf.worker.min.mjs"')
  .replaceAll("'/pdf/pdf.worker.min.mjs'", "'/provensign/pdf.worker.min.mjs'")
  .replaceAll('"/pdf/wasm/"', '"/provensign/wasm/"')
  .replaceAll("'/pdf/wasm/'", "'/provensign/wasm/'")
  .replaceAll('"/pdf/standard_fonts/"', '"/provensign/standard_fonts/"')
  .replaceAll("'/pdf/standard_fonts/'", "'/provensign/standard_fonts/'")
  .replaceAll('"/pdf/cmaps/"', '"/provensign/cmaps/"')
  .replaceAll("'/pdf/cmaps/'", "'/provensign/cmaps/'");
fs.writeFileSync(path.join(servedPdf, "app.js"), pdfJs);
if (fs.existsSync(path.join(editorDist, "p2p.js"))) fs.copyFileSync(path.join(editorDist, "p2p.js"), path.join(servedPdf, "p2p.js"));

if (!fs.existsSync(path.join(editorDist, "board/index.html"))) {
  console.error(`missing ProvenBoard build at ${path.join(editorDist, "board")}`);
  process.exit(1);
}
copyTree(editorDist, servedBoard, (name) => name === "sheets" || name === "deck" || name === "pdf" || name === "board" || name === "index.html");
copyTree(path.join(editorDist, "fonts"), path.join(servedBoard, "fonts"));
copyTree(path.join(editorDist, "ui"), path.join(servedBoard, "ui"));
fs.copyFileSync(path.join(editorDist, "board/app.css"), path.join(servedBoard, "app.css"));
const boardJs = fs
  .readFileSync(path.join(editorDist, "board/app.js"), "utf8")
  .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\.\//g, "$1$2./");
fs.writeFileSync(path.join(servedBoard, "app.js"), boardJs);
if (fs.existsSync(path.join(editorDist, "p2p.js"))) fs.copyFileSync(path.join(editorDist, "p2p.js"), path.join(servedBoard, "p2p.js"));

const trepenSvg = fs.readFileSync(path.join(root, "apps/provenstorage/public/trepen.svg"));
const tregridSvg = fs.readFileSync(path.join(root, "apps/provenstorage/public/tregrid.svg"));
const tredeckSvg = fs.readFileSync(path.join(root, "apps/provenstorage/public/tredeck.svg"));
const tresignSvg = fs.readFileSync(path.join(root, "apps/provenstorage/public/tresign.svg"));
const treboardSvg = fs.readFileSync(path.join(root, "apps/provenstorage/public/treboard.svg"));
fs.writeFileSync(path.join(servedPen, "trepen.svg"), trepenSvg);
fs.writeFileSync(path.join(servedPen, "favicon.svg"), trepenSvg);
fs.writeFileSync(path.join(servedGrid, "tregrid.svg"), tregridSvg);
fs.writeFileSync(path.join(servedGrid, "favicon.svg"), tregridSvg);
fs.writeFileSync(path.join(servedDeck, "tredeck.svg"), tredeckSvg);
fs.writeFileSync(path.join(servedDeck, "favicon.svg"), tredeckSvg);
fs.writeFileSync(path.join(servedPdf, "tresign.svg"), tresignSvg);
fs.writeFileSync(path.join(servedPdf, "favicon.svg"), tresignSvg);
fs.writeFileSync(path.join(servedBoard, "treboard.svg"), treboardSvg);
fs.writeFileSync(path.join(servedBoard, "favicon.svg"), treboardSvg);
const hostSrc = path.join(root, "apps/provenstorage/public/provendeck-host.js");
if (fs.existsSync(hostSrc)) fs.copyFileSync(hostSrc, path.join(servedDeck, "provendeck-host.js"));
else if (fs.existsSync(path.join(site, "provendeck-host.js"))) fs.copyFileSync(path.join(site, "provendeck-host.js"), path.join(servedDeck, "provendeck-host.js"));
const pdfHostSrc = path.join(root, "apps/provenstorage/public/provenpdf-host.js");
if (fs.existsSync(pdfHostSrc)) fs.copyFileSync(pdfHostSrc, path.join(servedPdf, "provenpdf-host.js"));
else if (fs.existsSync(path.join(site, "provenpdf-host.js"))) fs.copyFileSync(path.join(site, "provenpdf-host.js"), path.join(servedPdf, "provenpdf-host.js"));
const boardHostSrc = path.join(root, "apps/provenstorage/public/provenboard-host.js");
if (fs.existsSync(boardHostSrc)) fs.copyFileSync(boardHostSrc, path.join(servedBoard, "provenboard-host.js"));
else if (fs.existsSync(path.join(site, "provenboard-host.js"))) fs.copyFileSync(path.join(site, "provenboard-host.js"), path.join(servedBoard, "provenboard-host.js"));

fs.writeFileSync(path.join(servedPen, "index.html"), brandDoc(relativize(fs.readFileSync(path.join(servedPen, "index.html"), "utf8"), "./", "../provengrid/")));
fs.writeFileSync(
  path.join(servedGrid, "index.html"),
  brandSheet(relativize(fs.readFileSync(path.join(editorDist, "sheets/index.html"), "utf8"), "../provenpen/", "./")),
);
fs.writeFileSync(
  path.join(servedDeck, "index.html"),
  brandDeck(relativizeDeck(fs.readFileSync(path.join(editorDist, "deck/index.html"), "utf8"))),
);
fs.writeFileSync(
  path.join(servedPdf, "index.html"),
  brandPdf(relativizePdf(fs.readFileSync(path.join(editorDist, "pdf/index.html"), "utf8"))),
);
fs.writeFileSync(
  path.join(servedBoard, "index.html"),
  brandBoard(relativizeBoard(fs.readFileSync(path.join(editorDist, "board/index.html"), "utf8"))),
);
for (const dir of [servedPen, servedGrid, servedDeck, servedPdf, servedBoard]) {
  const css = path.join(dir, "fonts/fonts.css");
  if (fs.existsSync(css)) {
    fs.writeFileSync(css, fs.readFileSync(css, "utf8").replaceAll("url(/fonts/", "url(").replaceAll('url("/fonts/', 'url("'));
  }
}

for (const [dir, title, target] of [
  [legacyDoc, "ProvenPen", "/provenpen/"],
  [legacySheet, "ProvenGrid", "/provengrid/"],
  [oldPen, "ProvenPen", "/provenpen/"],
  [oldGrid, "ProvenGrid", "/provengrid/"],
  [trepen, "ProvenPen", "/provenpen/"],
  [tregrid, "ProvenGrid", "/provengrid/"],
  [proofPen, "ProvenPen", "/provenpen/"],
  [proofGrid, "ProvenGrid", "/provengrid/"],
  [legacyDeck, "ProvenDeck", "/provendeck/"],
  [legacyPdf, "ProvenSign", "/provensign/"],
  [legacyBoard, "ProvenBoard", "/provenboard/"],
]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), redirectPage(title, target));
}

fs.writeFileSync(
  path.join(site, "404.html"),
  `<!doctype html>
<meta charset="utf-8">
<title>ProvenStorage</title>
<script>
(function () {
  var path = location.pathname;
  var rules = [["/felanumio", "/provengrid"], ["/felarumi", "/provenpen"], ["/figrid", "/provengrid"], ["/fipen", "/provenpen"], ["/tregrid", "/provengrid"], ["/trepen", "/provenpen"], ["/proofgrid", "/provengrid"], ["/proofpen", "/provenpen"], ["/deck", "/provendeck"], ["/pdf", "/provensign"], ["/board", "/provenboard"], ["/provengrid", "/provengrid"], ["/provenpen", "/provenpen"], ["/provendeck", "/provendeck"], ["/provensign", "/provensign"], ["/provenboard", "/provenboard"]];
  var from = "";
  var to = "";
  for (var i = 0; i < rules.length; i++) {
    var prefix = rules[i][0];
    if (path === prefix || path.indexOf(prefix + "/") === 0) {
      from = prefix;
      to = rules[i][1];
      break;
    }
  }
  if (!from) { location.replace("/"); return; }
  var rest = path.slice(from.length) || "/";
  var params = new URLSearchParams(location.search);
  if (rest !== "/") params.set("spa", rest);
  var query = params.toString();
  location.replace(to + "/" + (query ? "?" + query : "") + location.hash);
})();
</script>
`,
);

console.log(`staged editors into ${site}`);

function redirectPage(title, target) {
  return `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<link rel="canonical" href="${target}">
<script>location.replace(${JSON.stringify(target)} + location.search + location.hash);</script>
`;
}

function brandDoc(html) {
  return html
    // Safety: older editor builds still ship Proof*/Tre* labels; 79845fc already uses Proven*.
    .replaceAll("ProofPen", "ProvenPen")
    .replaceAll("ProofGrid", "ProvenGrid")
    .replaceAll("<title>TrePen</title>", "<title>ProvenPen</title>")
    .replaceAll('alt="TrePen"', 'alt="ProvenPen"')
    .replaceAll("TrePen home", "ProvenPen home")
    .replaceAll(">TreGrid<", ">ProvenGrid<")
    .replaceAll("<title>Felarumi</title>", "<title>ProvenPen</title>")
    .replaceAll('alt="Felarumi"', 'alt="ProvenPen"')
    .replaceAll("Felarumi home", "ProvenPen home")
    .replaceAll(">Felanumio<", ">ProvenGrid<")
    .replaceAll('href="favicon.png" type="image/png"', 'href="favicon.svg" type="image/svg+xml"')
    .replaceAll('href="favicon.png"', 'href="favicon.svg"')
    .replaceAll('href="icon.png"', 'href="favicon.svg"')
    .replaceAll('src="logo.png"', 'src="trepen.svg"');
}

function relativizeDeck(html) {
  return html
    .replaceAll('href="/deck/app.css"', 'href="app.css"')
    .replaceAll('src="/deck/app.js"', 'src="app.js"')
    .replaceAll('src="/p2p.js"', 'src="p2p.js"')
    .replaceAll('href="/provendeck/"', 'href="./"')
    .replaceAll('="/', '="')
    .replaceAll("='/", "='");
}

function brandDeck(html) {
  let next = html
    .replaceAll('href="favicon.png" type="image/png"', 'href="favicon.svg" type="image/svg+xml"')
    .replaceAll('href="favicon.png"', 'href="favicon.svg"')
    .replaceAll('src="logo.png"', 'src="tredeck.svg"')
    .replaceAll('src="/tredeck.svg"', 'src="tredeck.svg"')
    .replaceAll('src="tredeck.svg"', 'src="tredeck.svg"');
  if (!next.includes("provendeck-host.js")) {
    next = next.replace("</body>", '  <script src="provendeck-host.js"></script>\n</body>');
  }
  if (!next.includes('rel="icon"')) {
    next = next.replace("<head>", '<head>\n  <link rel="icon" href="favicon.svg" type="image/svg+xml">');
  }
  return next;
}

function relativizePdf(html) {
  return html
    .replaceAll('href="/pdf/app.css"', 'href="app.css"')
    .replaceAll('src="/pdf/app.js"', 'src="app.js"')
    .replaceAll('src="/p2p.js"', 'src="p2p.js"')
    .replaceAll('href="/provensign/"', 'href="./"')
    .replaceAll('href="/provensign/?', 'href="./?')
    .replaceAll('href="/fonts/', 'href="fonts/')
    .replaceAll('href="/ui/', 'href="ui/')
    .replaceAll('src="/tresign.svg"', 'src="tresign.svg"')
    .replaceAll('="/', '="')
    .replaceAll("='/", "='");
}

function brandPdf(html) {
  let next = html
    .replaceAll('href="favicon.png" type="image/png"', 'href="favicon.svg" type="image/svg+xml"')
    .replaceAll('href="favicon.png"', 'href="favicon.svg"')
    .replaceAll('src="logo.png"', 'src="tresign.svg"')
    .replaceAll('src="/tresign.svg"', 'src="tresign.svg"');
  if (!next.includes("provenpdf-host.js")) {
    next = next.replace("</body>", '  <script src="provenpdf-host.js"></script>\n</body>');
  }
  if (!next.includes('rel="icon"')) {
    next = next.replace("<head>", '<head>\n  <link rel="icon" href="favicon.svg" type="image/svg+xml">');
  }
  return next;
}

function relativizeBoard(html) {
  return html
    .replaceAll('href="/board/app.css"', 'href="app.css"')
    .replaceAll('src="/board/app.js"', 'src="app.js"')
    .replaceAll('src="/p2p.js"', 'src="p2p.js"')
    .replaceAll('href="/provenboard/"', 'href="./"')
    .replaceAll('href="/provenboard/?', 'href="./?')
    .replaceAll('href="/fonts/', 'href="fonts/')
    .replaceAll('href="/ui/', 'href="ui/')
    .replaceAll('src="/treboard.svg"', 'src="treboard.svg"')
    .replaceAll('="/', '="')
    .replaceAll("='/", "='");
}

function brandBoard(html) {
  let next = html
    .replaceAll('href="favicon.png" type="image/png"', 'href="favicon.svg" type="image/svg+xml"')
    .replaceAll('href="favicon.png"', 'href="favicon.svg"')
    .replaceAll('src="logo.png"', 'src="treboard.svg"')
    .replaceAll('src="/treboard.svg"', 'src="treboard.svg"');
  if (!next.includes("provenboard-host.js")) {
    next = next.replace("</body>", '  <script src="provenboard-host.js"></script>\n</body>');
  }
  if (!next.includes('rel="icon"')) {
    next = next.replace("<head>", '<head>\n  <link rel="icon" href="favicon.svg" type="image/svg+xml">');
  }
  return next;
}

function brandSheet(html) {
  let next = html
    .replaceAll("ProofGrid", "ProvenGrid")
    .replaceAll("ProofPen", "ProvenPen")
    .replaceAll("<title>TreGrid</title>", "<title>ProvenGrid</title>")
    .replaceAll("<strong>TreGrid</strong>", "<strong>ProvenGrid</strong>")
    .replaceAll("TreGrid home", "ProvenGrid home")
    .replaceAll(">TrePen<", ">ProvenPen<")
    .replaceAll("<title>Felanumio</title>", "<title>ProvenGrid</title>")
    .replaceAll("<strong>Felanumio</strong>", "<strong>ProvenGrid</strong>")
    .replaceAll(">Felarumi<", ">ProvenPen<")
    .replaceAll('<a class="mark" href="./">F</a>', '<a class="mark" href="./" aria-label="ProvenGrid home"><img src="tregrid.svg" alt=""></a>');
  if (!next.includes('rel="icon"')) {
    next = next.replace("<head>", '<head>\n  <link rel="icon" href="favicon.svg" type="image/svg+xml">');
  }
  return next;
}

function relativize(html, home, sheets) {
  return html
    .replaceAll('href="/sheets"', `href="${sheets}"`)
    .replaceAll("href='/sheets'", `href='${sheets}'`)
    .replaceAll('href="/"', `href="${home}"`)
    .replaceAll("href='/'", `href='${home}'`)
    .replaceAll('src="/sheets/app.js"', 'src="app.js"')
    .replaceAll('href="/sheets/app.css"', 'href="app.css"')
    .replaceAll('="/', '="')
    .replaceAll("='/", "='");
}

function copyTree(from, to, skip) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (skip?.(name)) continue;
    const src = path.join(from, name);
    const dest = path.join(to, name);
    if (fs.statSync(src).isDirectory()) copyTree(src, dest);
    else fs.copyFileSync(src, dest);
  }
}
