#!/usr/bin/env bash
# Builds ../index.html (the live site): Tailwind CSS, Firebase SDK and config.js all inlined into one file.
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --silent
npx tailwindcss -c tailwind.config.js -i src/input.css -o .build.css --minify 2>/dev/null
# The Excel library's codepage tables (old .xls text encodings, ~800 KB) are left out, as before.
node -e 'require("esbuild").build({ entryPoints: ["src/fb.js"], bundle: true, minify: true, format: "iife", outfile: ".fb.js", logLevel: "warning",
  plugins: [{ name: "no-codepages", setup(b) { b.onResolve({ filter: /cpexcel/ }, a => ({ path: a.path, namespace: "no-cp" })); b.onLoad({ filter: /.*/, namespace: "no-cp" }, () => ({ contents: "module.exports = undefined;" })); } }] }).catch(() => process.exit(1))'
# build <config file> <output file>
build() { CFG="$1" OUT="$2" node -e '
const fs=require("fs");
const esc=(s)=>s.replace(/<\/script/gi,"<\\/script");
let html=fs.readFileSync("src/app.html","utf8");
html=html.replace("/*__TAILWIND__*/",()=>fs.readFileSync(".build.css","utf8"));
html=html.replace("/*__FIREBASE__*/",()=>esc(fs.readFileSync(".fb.js","utf8")));
const png=(f)=>"data:image/png;base64,"+fs.readFileSync(f).toString("base64");
html=html.replace("__FAVICON__",()=>png("src/img/favicon.png")).replace("__APPLE_ICON__",()=>png("src/img/apple-touch-icon.png"));
html=html.replace("__LOGO_DARK__",()=>png("src/img/logo-dark.png")).replace("__LOGO__",()=>png("src/img/logo.png"));
html=html.replace("<script src=\"config.js\"></script>",()=>"<script>\n"+esc(fs.readFileSync(process.env.CFG,"utf8"))+"</script>");
fs.mkdirSync(require("path").dirname(process.env.OUT),{recursive:true});
fs.writeFileSync(process.env.OUT,html);'; echo "Built $2"; }
build config.js ../index.html
# The test site: same app, its own Firebase project (config.test.js), served at /test/.
if [ -f config.test.js ]; then
  live=$(grep -o 'projectId: *"[^"]*"' config.js); test=$(grep -o 'projectId: *"[^"]*"' config.test.js)
  if [ "$live" = "$test" ]; then echo "config.test.js must use a different Firebase project than config.js" >&2; exit 1; fi
  build config.test.js ../test/index.html
fi
rm -f .build.css .fb.js
