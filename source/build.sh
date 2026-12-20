#!/usr/bin/env bash
# Builds ../index.html (the live site): Tailwind CSS, Firebase SDK and config.js all inlined into one file.
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --silent
npx tailwindcss -c tailwind.config.js -i src/input.css -o .build.css --minify 2>/dev/null
npx esbuild src/fb.js --bundle --minify --format=iife --outfile=.fb.js --log-level=warning
node -e '
const fs=require("fs");
const esc=(s)=>s.replace(/<\/script/gi,"<\\/script");
let html=fs.readFileSync("src/app.html","utf8");
html=html.replace("/*__TAILWIND__*/",()=>fs.readFileSync(".build.css","utf8"));
html=html.replace("/*__FIREBASE__*/",()=>esc(fs.readFileSync(".fb.js","utf8")));
const png=(f)=>"data:image/png;base64,"+fs.readFileSync(f).toString("base64");
html=html.replace("__FAVICON__",()=>png("src/img/favicon.png")).replace("__APPLE_ICON__",()=>png("src/img/apple-touch-icon.png"));
html=html.replace("__LOGO_DARK__",()=>png("src/img/logo-dark.png")).replace("__LOGO__",()=>png("src/img/logo.png"));
html=html.replace("<script src=\"config.js\"></script>",()=>"<script>\n"+esc(fs.readFileSync("config.js","utf8"))+"</script>");
fs.writeFileSync("../index.html",html);'
rm -f .build.css .fb.js
echo "Built ../index.html"
