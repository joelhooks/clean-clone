import type { SpotifyTrack } from '$lib/server/spotify/client';

export function parseExportifyCsv(input: string): SpotifyTrack[] {
	const rows = parseCsv(input.replace(/^\uFEFF/, '').trim());
	if (rows.length < 2) return [];

	const headers = rows[0].map((header) => header.trim());
	const index = (name: string) => headers.findIndex((header) => header.toLowerCase() === name.toLowerCase());
	const uriIndex = index('Track URI');
	const nameIndex = index('Track Name');
	const artistIndex = index('Artist Name(s)');
	const explicitIndex = index('Explicit');
	const durationIndex = index('Duration (ms)');
	const albumIndex = index('Album Name');

	if (uriIndex < 0 || nameIndex < 0 || artistIndex < 0) {
		throw new Error('Expected Exportify CSV headers: Track URI, Track Name, Artist Name(s).');
	}

	return rows.slice(1).flatMap((row) => {
		const uri = row[uriIndex]?.trim();
		const name = row[nameIndex]?.trim();
		const artists = row[artistIndex]?.trim();
		if (!uri || !name || !artists) return [];
		const id = uri.split(':').at(-1) ?? uri;
		return [
			{
				id,
				uri,
				name,
				explicit: /^true$/i.test(row[explicitIndex] ?? ''),
				duration_ms: Number(row[durationIndex] ?? 0) || 0,
				artists: artists.split(';').map((artist) => ({ name: artist.trim() })).filter((artist) => artist.name),
				album: { name: row[albumIndex] ?? '' }
			}
		];
	});
}

function parseCsv(input: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;

	for (let i = 0; i < input.length; i++) {
		const char = input[i];
		const next = input[i + 1];

		if (quoted) {
			if (char === '"' && next === '"') {
				field += '"';
				i++;
			} else if (char === '"') {
				quoted = false;
			} else {
				field += char;
			}
			continue;
		}

		if (char === '"') quoted = true;
		else if (char === ',') {
			row.push(field);
			field = '';
		} else if (char === '\n') {
			row.push(field.replace(/\r$/, ''));
			rows.push(row);
			row = [];
			field = '';
		} else {
			field += char;
		}
	}

	row.push(field.replace(/\r$/, ''));
	rows.push(row);
	return rows.filter((item) => item.some((field) => field.trim() !== ''));
}
