import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const editorDist = path.resolve(process.argv[2] || path.join(root, "collab-edit/p2p/dist"));
const site = path.join(root, "apps/proofsilo/dist");

if (!fs.existsSync(path.join(editorDist, "index.html"))) {
  console.error(`missing editor build at ${editorDist}`);
  process.exit(1);
}

const proofPen = path.join(site, "proofpen");
const proofGrid = path.join(site, "proofgrid");
const legacyDoc = path.join(site, "felarumi");
const legacySheet = path.join(site, "felanumio");
// Pre-rename live paths. They keep working as redirects that carry the query string and hash.
const oldPen = path.join(site, "fipen");
const oldGrid = path.join(site, "figrid");
const trepen = path.join(site, "trepen");
const tregrid = path.join(site, "tregrid");
for (const dir of [proofPen, proofGrid, legacyDoc, legacySheet, oldPen, oldGrid, trepen, tregrid]) fs.rmSync(dir, { recursive: true, force: true });
copyTree(editorDist, proofPen, (name) => name === "sheets");
copyTree(path.join(editorDist, "fonts"), path.join(proofGrid, "fonts"));
copyTree(path.join(editorDist, "ui"), path.join(proofGrid, "ui"));
for (const name of fs.readdirSync(editorDist)) {
  const from = path.join(editorDist, name);
  if (name === "sheets" || name === "index.html" || fs.statSync(from).isDirectory()) continue;
  fs.copyFileSync(from, path.join(proofGrid, name));
}
fs.copyFileSync(path.join(editorDist, "sheets/app.css"), path.join(proofGrid, "app.css"));
// ProofGrid's bundle lives one level up from its build folder: rewrite every chunk reference (from, side-effect, dynamic).
const sheetJs = fs
  .readFileSync(path.join(editorDist, "sheets/app.js"), "utf8")
  .replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])\.\.\//g, "$1$2./");
fs.writeFileSync(path.join(proofGrid, "app.js"), sheetJs);

const trepenSvg = fs.readFileSync(path.join(root, "apps/proofsilo/public/trepen.svg"));
const tregridSvg = fs.readFileSync(path.join(root, "apps/proofsilo/public/tregrid.svg"));
fs.writeFileSync(path.join(proofPen, "trepen.svg"), trepenSvg);
fs.writeFileSync(path.join(proofPen, "favicon.svg"), trepenSvg);
fs.writeFileSync(path.join(proofGrid, "tregrid.svg"), tregridSvg);
fs.writeFileSync(path.join(proofGrid, "favicon.svg"), tregridSvg);

fs.writeFileSync(path.join(proofPen, "index.html"), brandDoc(relativize(fs.readFileSync(path.join(proofPen, "index.html"), "utf8"), "./", "../proofgrid/")));
fs.writeFileSync(
  path.join(proofGrid, "index.html"),
  brandSheet(relativize(fs.readFileSync(path.join(editorDist, "sheets/index.html"), "utf8"), "../proofpen/", "./")),
);
for (const dir of [proofPen, proofGrid]) {
  const css = path.join(dir, "fonts/fonts.css");
  if (fs.existsSync(css)) {
    fs.writeFileSync(css, fs.readFileSync(css, "utf8").replaceAll("url(/fonts/", "url(").replaceAll('url("/fonts/', 'url("'));
  }
}

for (const [dir, title, target] of [
  [legacyDoc, "ProofPen", "/proofpen/"],
  [legacySheet, "ProofGrid", "/proofgrid/"],
  [oldPen, "ProofPen", "/proofpen/"],
  [oldGrid, "ProofGrid", "/proofgrid/"],
  [trepen, "ProofPen", "/proofpen/"],
  [tregrid, "ProofGrid", "/proofgrid/"],
]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), redirectPage(title, target));
}

fs.writeFileSync(
  path.join(site, "404.html"),
  `<!doctype html>
<meta charset="utf-8">
<title>ProofSilo</title>
<script>
(function () {
  var path = location.pathname;
  var rules = [["/felanumio", "/proofgrid"], ["/felarumi", "/proofpen"], ["/figrid", "/proofgrid"], ["/fipen", "/proofpen"], ["/tregrid", "/proofgrid"], ["/trepen", "/proofpen"], ["/proofgrid", "/proofgrid"], ["/proofpen", "/proofpen"]];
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
    .replaceAll("<title>TrePen</title>", "<title>ProofPen</title>")
    .replaceAll('alt="TrePen"', 'alt="ProofPen"')
    .replaceAll("TrePen home", "ProofPen home")
    .replaceAll(">TreGrid<", ">ProofGrid<")
    .replaceAll("TrePen (.trepen)", "ProofPen (.trepen)")
    .replaceAll("<title>Felarumi</title>", "<title>ProofPen</title>")
    .replaceAll('alt="Felarumi"', 'alt="ProofPen"')
    .replaceAll("Felarumi home", "ProofPen home")
    .replaceAll(">Felanumio<", ">ProofGrid<")
    .replaceAll("Felarumi (.felarumi)", "ProofPen (.trepen)")
    .replaceAll('accept=".felarumi,', 'accept=".fipen,.trepen,.felarumi,')
    .replaceAll('href="favicon.png" type="image/png"', 'href="favicon.svg" type="image/svg+xml"')
    .replaceAll('href="favicon.png"', 'href="favicon.svg"')
    .replaceAll('href="icon.png"', 'href="favicon.svg"')
    .replaceAll('src="logo.png"', 'src="trepen.svg"');
}

function brandSheet(html) {
  let next = html
    .replaceAll("<title>TreGrid</title>", "<title>ProofGrid</title>")
    .replaceAll("<strong>TreGrid</strong>", "<strong>ProofGrid</strong>")
    .replaceAll("TreGrid home", "ProofGrid home")
    .replaceAll(">TrePen<", ">ProofPen<")
    .replaceAll("<title>Felanumio</title>", "<title>ProofGrid</title>")
    .replaceAll("<strong>Felanumio</strong>", "<strong>ProofGrid</strong>")
    .replaceAll(">Felarumi<", ">ProofPen<")
    .replaceAll('<a class="mark" href="./">F</a>', '<a class="mark" href="./" aria-label="ProofGrid home"><img src="tregrid.svg" alt=""></a>');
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
