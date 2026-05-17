# Clean Clone agent notes

## Spotify Web API is source-controlled here

- Local OpenAPI spec: `resources/spotify-openapi.yaml`
- Upstream spec URL: https://developer.spotify.com/reference/web-api/open-api-schema.yaml
- Before changing Spotify API paths, params, request bodies, response field names, or scopes, inspect the local spec first. Do not guess endpoints.
- If behavior differs from the spec, capture runtime evidence with `agent-browser network requests` or `curl`, then document the delta in the relevant code comment or task notes.

## Current Spotify API receipts

- Optional local-only env override: `SPOTIFY_SOURCE_ACCESS_TOKEN` can be used for source playlist reads while the app's Better Auth token is still used for playlist creation/search/add-items. This exists because Exportify's OAuth client can read some followed playlists that this app's OAuth client gets 403 for.

- Exportify runtime capture, logged in as Joel, successfully fetches Barbara hiphop with:
  - `GET https://api.spotify.com/v1/playlists/6oDGGWVdVaFpOHyhfUY3U8/tracks?offset=0&limit=100` → `200`
  - OAuth client id: `d99b082b01d74d61a100c9a0e056380b`
  - scopes from auth URL: `playlist-read-private playlist-read-collaborative user-library-read`
- Our app token for the same Spotify user currently gets:
  - `GET /v1/playlists/6oDGGWVdVaFpOHyhfUY3U8/tracks?offset=0&limit=2` → `403`
  - `GET /v1/playlists/6oDGGWVdVaFpOHyhfUY3U8/items?offset=0&limit=2` → `403`
- Our app can create and modify owned playlists:
  - `POST /v1/me/playlists` → `201`
  - `POST /v1/playlists/{playlist_id}/items` → `201`

## Endpoint rules currently relevant to this app

- Create playlist: `POST /v1/me/playlists`
- Add items: `POST /v1/playlists/{playlist_id}/items`
- Playlist item read per current spec: `GET /v1/playlists/{playlist_id}/items`
- Exportify still uses old `GET /v1/playlists/{playlist_id}/tracks` successfully at runtime; treat this as observed behavior, not permission to guess other deprecated endpoints.
- The app reads source playlists with `GET /items` first, then falls back to deprecated `GET /tracks` only after a 403, because runtime evidence shows both endpoints work with Exportify's token but both fail with the current app token for Barbara hiphop.
