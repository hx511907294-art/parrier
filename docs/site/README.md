# Parrier documentation site

[Fumadocs](https://fumadocs.dev) on Next.js, exported as static files and
served by Vercel at https://parrier.udp.re.

- `content/docs/**/*.mdx`: hand-written pages. Sidebar order is `content/docs/meta.json`.
- `content/docs/guides|reference/*.md`: generated from `docs/*.md` by
  `scripts/sync-docs.mjs` on every `dev` and `build` (gitignored). Edit the
  source in `docs/`, not these.
- `src/app`: routes. The home page is `src/components/Home.tsx`; doc pages are
  served at the root (`/start/quick-start/`), with no `/docs` prefix.
- `public/`: favicon and mark. The sync script also copies `assets/logo.png`,
  `assets/home.png` (to `public/brand/`) and the installers from `install/`.
- `vercel.json`: build settings, and the `/install` rewrite by User-Agent to
  `/install.ps1` or `/install.sh`. Never publish a static `/install`.

## Commands

```bash
npm ci
npm run dev          # local server at http://localhost:3000
npm run build        # static export in out/
npm run preview      # serve out/
npm run types:check  # TypeScript, no emit
```
