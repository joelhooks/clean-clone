# clean-clone

Janky local Spotify playlist surgery rig. 🐀

This is **not** a polished product. It is a hacked-together SvelteKit/SQLite/Spotify utility plus one-off scripts used to clean, clone, cull, and split workout rap playlists.

## What it does

- Auths with Spotify through Better Auth
- Reads/writes owned Spotify playlists
- Imports CSV playlist exports
- Builds clean-ish playlist variants
- Applies rough AI-assisted culling reports
- Creates derived workout playlists like:
  - `Workout Rap: Heavy`
  - `Workout Rap: Bounce`
  - `Workout Rap: Clean Gym`
  - `Workout Rap: Weird Mode`
  - `Workout Rap: Classics That Still Hit`

## Jank warning

This repo contains workflow residue:

- one-off scripts in `scripts/`
- generated reports in `reports/`
- local assumptions about Joel's playlists
- Spotify API workaround notes
- half-finished Inngest experiments

It got the job done. Treat it as a receipt pile, not a framework.

## Setup

```sh
pnpm install
cp .env.example .env
pnpm db:init
pnpm dev
```

Fill `.env` with Spotify + Better Auth credentials.

## Important files

- `AGENTS.md` — operational notes and Spotify API gotchas
- `resources/spotify-openapi.yaml` — local Spotify OpenAPI spec snapshot
- `scripts/` — import/cull/export/playlist creation scripts
- `reports/` — generated CSV/Markdown reports from the cleanup process

## Safety

Do not commit local secrets or SQLite state. `.env` and `*.sqlite` are ignored.
