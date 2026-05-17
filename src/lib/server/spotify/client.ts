import { Effect, Schema } from 'effect';

export class SpotifyApiError extends Schema.TaggedError<SpotifyApiError>()('SpotifyApiError', {
	message: Schema.String,
	status: Schema.optional(Schema.Number)
}) {}

export type SpotifyTrack = {
	id: string;
	uri: string;
	name: string;
	explicit: boolean;
	duration_ms: number;
	artists: { name: string }[];
	album: { name: string };
};

type PlaylistItem = { track: SpotifyTrack | null };
type Page<T> = { items: T[]; next: string | null };

const spotifyFetch = <T>(accessToken: string, url: string, init?: RequestInit) =>
	Effect.tryPromise({
		try: async () => fetchJson<T>(accessToken, url, init),
		catch: (error) =>
			error instanceof SpotifyApiError
				? error
				: new SpotifyApiError({ message: String(error) })
	});

async function fetchJson<T>(accessToken: string, url: string, init?: RequestInit, attempt = 0): Promise<T> {
	const response = await fetch(url, {
		...init,
		headers: {
			Authorization: `Bearer ${accessToken}`,
			'Content-Type': 'application/json',
			...init?.headers
		}
	});

	if (response.status === 429 && attempt < 5) {
		const retryAfter = Number(response.headers.get('Retry-After') ?? '1');
		await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfter, 1) * 1000 * 2 ** attempt));
		return fetchJson<T>(accessToken, url, init, attempt + 1);
	}

	if (!response.ok) {
		const body = await response.text();
		throw new SpotifyApiError({
			message: `${response.status} ${response.statusText} from ${url}: ${body}`,
			status: response.status
		});
	}

	return (await response.json()) as T;
}

export const getMe = (accessToken: string) =>
	spotifyFetch<{ id: string; display_name: string }>(accessToken, 'https://api.spotify.com/v1/me');

export const getPlaylist = (accessToken: string, playlistId: string) =>
	spotifyFetch<{ name: string; description: string | null; public: boolean; items?: { total: number; href: string } }>(
		accessToken,
		`https://api.spotify.com/v1/playlists/${playlistId}?fields=name,description,public,items(total,href)`
	);

export const getPlaylistTracks = (accessToken: string, playlistId: string) =>
	readPlaylistItems(accessToken, playlistId, 'items').pipe(
		Effect.catchTag('SpotifyApiError', (error) => {
			if (error.status !== 403) return Effect.fail(error);

			// Current Spotify OpenAPI says /items is the replacement endpoint.
			// Exportify runtime evidence still shows /tracks returning 200 for followed playlists
			// with its older PKCE client. Try the deprecated endpoint as a compatibility fallback,
			// then surface the original /items denial if this app/token cannot use either path.
			return readPlaylistItems(accessToken, playlistId, 'tracks').pipe(
				Effect.catchTag('SpotifyApiError', () => Effect.fail(error))
			);
		})
	);

const readPlaylistItems = (accessToken: string, playlistId: string, endpoint: 'items' | 'tracks') =>
	Effect.gen(function* () {
		let url: string | null = `https://api.spotify.com/v1/playlists/${playlistId}/${endpoint}?limit=100&additional_types=track&fields=items(track(id,uri,name,explicit,duration_ms,artists(name),album(name))),next`;
		const tracks: SpotifyTrack[] = [];

		while (url) {
			const page: Page<PlaylistItem> = yield* spotifyFetch<Page<PlaylistItem>>(accessToken, url);
			tracks.push(...page.items.flatMap((item) => (item.track ? [item.track] : [])));
			url = page.next;
		}

		return tracks;
	});

export const createPlaylist = (accessToken: string, _userId: string, name: string, description: string) =>
	spotifyFetch<{ id: string; external_urls: { spotify: string } }>(
		accessToken,
		'https://api.spotify.com/v1/me/playlists',
		{
			method: 'POST',
			body: JSON.stringify({ name, description, public: false })
		}
	);

export const addTracks = (accessToken: string, playlistId: string, uris: string[]) =>
	Effect.forEach(
		chunk(uris, 100),
		(batch) =>
			spotifyFetch<{ snapshot_id: string }>(accessToken, `https://api.spotify.com/v1/playlists/${playlistId}/items`, {
				method: 'POST',
				body: JSON.stringify({ uris: batch })
			}),
		{ concurrency: 1 }
	);

export const searchCleanAlternative = (accessToken: string, source: SpotifyTrack) =>
	findCleanAlternative(accessToken, source).pipe(Effect.map((result) => result?.candidate ?? null));

export const findCleanAlternative = (accessToken: string, source: SpotifyTrack) =>
	Effect.gen(function* () {
		const artist = source.artists[0]?.name ?? '';
		const queries = [
			`track:${source.name} artist:${artist}`,
			`track:${stripVersionNoise(source.name)} artist:${artist}`,
			`track:${stripFeatureCredit(source.name)} artist:${artist}`,
			`${stripVersionNoise(source.name)} ${artist} clean`,
			`${stripVersionNoise(source.name)} ${artist} radio edit`
		];
		const seen = new Map<string, { candidate: SpotifyTrack; score: number }>();

		for (const query of [...new Set(queries.map((item) => item.trim()).filter(Boolean))]) {
			const result = yield* spotifyFetch<{ tracks: { items: SpotifyTrack[] } }>(
				accessToken,
				`https://api.spotify.com/v1/search?${new URLSearchParams({ type: 'track', limit: '10', q: query })}`
			);

			for (const [rank, candidate] of result.tracks.items.entries()) {
				if (candidate.explicit) continue;
				const score = scoreCandidate(source, candidate, rank);
				const previous = seen.get(candidate.id);
				if (!previous || score > previous.score) seen.set(candidate.id, { candidate, score });
			}
		}

		return [...seen.values()].sort((a, b) => b.score - a.score)[0] ?? null;
	});

export const cloneWithCleanTracks = (accessToken: string, playlistId: string) =>
	Effect.gen(function* () {
		const me = yield* getMe(accessToken);
		const playlist = yield* getPlaylist(accessToken, playlistId);
		const tracks = yield* getPlaylistTracks(accessToken, playlistId);

		const selected: string[] = [];
		const replaced: { from: SpotifyTrack; to: SpotifyTrack }[] = [];
		const unresolved: SpotifyTrack[] = [];

		for (const track of tracks) {
			if (!track.explicit) {
				selected.push(track.uri);
				continue;
			}

			const clean = yield* searchCleanAlternative(accessToken, track);
			if (clean) {
				selected.push(clean.uri);
				replaced.push({ from: track, to: clean });
			} else {
				unresolved.push(track);
			}
		}

		const clone = yield* createPlaylist(
			accessToken,
			me.id,
			`${playlist.name} - Clean`,
			`Clean clone generated from “${playlist.name}”. ${unresolved.length} explicit track(s) had no confident clean match.`
		);
		yield* addTracks(accessToken, clone.id, selected);

		return {
			playlistName: playlist.name,
			cloneUrl: clone.external_urls.spotify,
			total: tracks.length,
			copied: tracks.length - replaced.length - unresolved.length,
			replaced,
			unresolved
		};
	});

export function extractPlaylistId(input: string) {
	const trimmed = input.trim();
	const match = trimmed.match(/playlist\/([A-Za-z0-9]+)/);
	return match?.[1] ?? trimmed;
}

function scoreCandidate(source: SpotifyTrack, candidate: SpotifyTrack, searchRank = 9) {
	const sourceName = normalizeTitle(source.name);
	const candidateName = normalizeTitle(candidate.name);
	const sourceAlbum = normalizeTitle(source.album.name);
	const candidateAlbum = normalizeTitle(candidate.album.name);
	const sameTitle = sourceName === candidateName ? 70 : sourceName.includes(candidateName) || candidateName.includes(sourceName) ? 35 : 0;
	const sameArtist = candidate.artists.some((artist) => normalizeTitle(artist.name) === normalizeTitle(source.artists[0]?.name ?? '')) ? 35 : 0;
	const sameAlbum = sourceAlbum && candidateAlbum && sourceAlbum === candidateAlbum ? 20 : 0;
	const durationPenalty = Math.min(35, Math.abs(source.duration_ms - candidate.duration_ms) / 1000);
	const cleanTitleBoost = /clean|radio edit|edited|amended/i.test(candidate.name + ' ' + candidate.album.name) ? 25 : 0;
	const searchRankBoost = Math.max(0, 10 - searchRank);
	const sourceIsRemix = /remix|live|instrumental/i.test(source.name + ' ' + source.album.name);
	const badVersionPenalty = !sourceIsRemix && /remix|live|instrumental|karaoke|tribute|sped up|slowed|nightcore|re-record/i.test(candidate.name + ' ' + candidate.album.name) ? 75 : 0;
	const badTitlePenalty = /commentary|interlude|skit/i.test(candidate.name) && !/commentary|interlude|skit/i.test(source.name) ? 40 : 0;

	return sameTitle + sameArtist + sameAlbum + cleanTitleBoost + searchRankBoost - durationPenalty - badVersionPenalty - badTitlePenalty;
}

function normalizeTitle(title: string) {
	return stripVersionNoise(title).toLowerCase().trim();
}

function stripVersionNoise(title: string) {
	return title.replace(/\s*\([^)]*(explicit|clean|radio edit|edited|remaster|deluxe|bonus)[^)]*\)/gi, '').replace(/\s*-\s*(explicit|clean|radio edit|edited version|\d{4} remaster|remastered).*/gi, '').trim();
}

function stripFeatureCredit(title: string) {
	return title.replace(/\s*\((feat\.|featuring|with)[^)]*\)/gi, '').replace(/\s+(feat\.|featuring|with)\s+.*$/i, '').trim();
}

function chunk<T>(items: T[], size: number) {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
	return chunks;
}
