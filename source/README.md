# Portal source

The live site is the single file `../index.html`, served by GitHub Pages. It is generated from this folder; do not edit it by hand.

- `src/app.html`: the app (UI, calculations, Firebase calls). Placeholders `/*__TAILWIND__*/` and `/*__FIREBASE__*/` are filled at build time.
- `src/fb.js`: thin wrapper around the Firebase SDK (bundled with esbuild).
- `config.js`: Firebase web app settings (public identifiers, not secrets). Inlined into `index.html` at build time.
- `firestore.rules`: Firestore security rules. Paste into Firebase console > Firestore > Rules and click Publish after any change.
- `GUIDE-AR.md`: setup guide in Arabic.

Build: `cd source && ./build.sh` (needs Node 18+), then commit `index.html`.
