@AGENTS.md

# Ilyas Ishenaliev — portfolio site

Personal-brand portfolio. Live at https://ishenaliev.vercel.app (Vercel Hobby, free). Repo: github.com/ishenalievi/ilyas-portfolio, branch `main`. Every push to `main` deploys live in ~1 min.

## Working with the owner

- Owner new to code and hosting. Explain each step plainly. Do account actions (logins, GitHub/Vercel settings) together, never on their behalf.
- Two computers (Mac + Windows PC). Start each session with `git pull`; finish with commit + `git push` when asked. Unfinished work moving between computers goes on separate branch so it doesn't go live.
- Live editor at `/keystatic` also commits straight to GitHub: always pull before editing content files.
- Owner uses VS Code + Claude Code extension on both machines. `.vscode/tasks.json` pulls on folder open and has "Start the site" (`npm install` then `npm run dev`); keep README's VS Code steps in sync with it.

## Brief

- Showcase projects, experience, content; grow audience a little. NOT open to collabs or client work: no hire-me, services or pricing sections.
- Copy tone sarcastic/cynical. Owner writes final words; drafted copy is placeholder.
- Look: playful torn-paper collage (Vox explainer collage, Ralph Lauren Home old-money dark walnut, JoJo/Araki colour). Dark cinematic palettes, no pastels. Thick vertical stripes panning horizontally; RL navy, red, green always present, two stripes use accent colours. One palette only (booklet's first); no palette swap.
- Sound effects in English; only menacing ゴゴゴ stays Japanese (purple style).
- Layout fully fluid, phone to ultra-wide.
- No phone number or email on public site. Drawn stickers are originals; Claude never draws real copyrighted characters or logos. Owner may upload own PNGs (sheep slot is a Gromit image).

## Brand booklet

- Source of truth for branding: `content/settings/brand.json` (Keystatic → Brand → Brand booklet). Covers identity, voice, colours, palettes, type, motifs, imagery, motion, layout. Laid out at `/brand`, which only the owner can open: `proxy.ts` accepts the owner's Google sign-in pass (`owner-session`, see below) or the Keystatic GitHub sign-in (`keystatic-gh-access-token` → GitHub `/user` login `ishenalievi`, renewing expired sign-ins) and shows everyone else the 404 page. Never link to `/brand` from the site. With `npm run dev` (local editor, no sign-in) it opens freely.
- Owner sign-in: `/login` → "Sign in with Google" (`lib/google-auth.ts`, `app/api/auth/*`), only `OWNER_EMAIL` gets in, then a 30-day signed `owner-session` cookie (HMAC keyed from `GOOGLE_CLIENT_SECRET`). Settings `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_EMAIL` live in Vercel; never put the owner's email in code. Google OAuth client lists redirect URIs for ishenaliev.vercel.app, www.ishenalievi.com and localhost:3000 (`/api/auth/google/callback`).
- `/universe` is the owner's private 3D moodboard, behind the same `proxy.ts` lock as `/brand` (shared check in `lib/owner.ts`); strangers get sent to `/login` instead of the 404. Never link to it either. The list (cards + threads) lives in a private Firestore database (`lib/universe/firestore.ts`, `FIREBASE_SERVICE_ACCOUNT` in Vercel, sliced into a few records so a save is ~2 reads/writes; copies itself from Blob's `universe/index.json` the first time). Files live in a private Vercel Blob store connected to the project (`BLOB_STORE_ID`, signs in by Vercel OIDC on Vercel; uploads use presigned URLs); without the Firebase key the list falls back to Blob; `npm run dev` saves to git-ignored `.universe/`. Code: `app/universe`, `app/api/universe`, `components/universe`, `lib/universe`.
- Owner says "sync the site with the booklet" → read it, change code to match, run `npm run brand:check` until clean, then review written rules (voice, motifs, imagery) by hand.
- Any branding change made in code goes into the booklet in the same change. Run `npm run brand:check` before finishing.
- Owner rule: every push updates the booklet. Before each push, check what the push changes on the site (features, motifs, motion, imagery, copy rules, removals) and bring the booklet in line, even when `brand:check` passes.

## How it's built

- Next.js 16 App Router with `cacheComponents`, React 19, TypeScript, mostly plain CSS in `app/globals.css`.
- All text + images edited in Keystatic (`keystatic.config.ts`). Content in `content/settings/*.json` and `content/projects/*.json`, read via cached loaders in `lib/content.ts`. `npm run dev` uses local storage; production uses GitHub storage.
- `app/(site)` holds site chrome; root layout bare so `/keystatic` stays plain.
- Page transitions: `components/transitions/` (Web Animations API, cover/reveal split). Home = Tusk ACT 4, Work = Sticky Fingers zipper, project pages = Heaven's Door book, About = The World, Content = Hierophant Green Emerald Splash, external links = To Be Continued, first load = menacing "Welcome to Ilyas' portfolio" card. Keyboard navigation + reduced motion get fade.
- Easing: OUT `cubic-bezier(0.23, 1, 0.32, 1)`, IN_OUT `cubic-bezier(0.77, 0, 0.175, 1)`, POP `cubic-bezier(.3,1.6,.5,1)`; transform/opacity only, no `scale(0)`.

## Secrets

- Keystatic GitHub keys live in Vercel production env vars and git-ignored `.env` on Mac. Never print or commit them. `npm run dev` doesn't need them.
- Spotify "now spinning" (Home): `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_REFRESH_TOKEN` in `.env` and Vercel production. Get them via `npm run dev` → http://127.0.0.1:3000/api/spotify/connect (dev-only routes write `.env`). App owner needs Spotify Premium (Spotify dev-mode rule since Feb 2026). Without keys `/api/now-playing` returns 503 and the label hides.

## Gotchas

- Safari: don't combine SVG `pathLength` with `vector-effect: non-scaling-stroke` for dash animations; measure with `getTotalLength()`.
- Mac folder lives at `~/ClaudeProjects/Ilyas-Ishenaliev-Portfolio-Website`, outside iCloud (moved Oct 2026). Never put it in iCloud-synced Documents/Desktop or OneDrive: syncing creates `"* 2"` duplicates in `.next` and stale CSS. If it happens: delete them, `rm -rf .next/dev`, restart dev server.
- Preview tests: dispatch `pointerdown` before click, else click counts as keyboard navigation and gets fade.
