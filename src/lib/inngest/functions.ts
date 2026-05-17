import { env } from '$env/dynamic/private';
import { auth, spotifyScopes } from '$lib/auth';
import { cloneJobChannel } from '$lib/inngest/channels';
import { cleanCloneRequested, inngest } from '$lib/inngest/client';
import {
	addCloneJobTrack,
	getCloneJob,
	getCloneJobTracks,
	setCloneJobStatus,
	updateCloneJob
} from '$lib/server/clone-jobs';
import {
	addTracks,
	createPlaylist,
	findCleanAlternative,
	getMe,
	getPlaylist,
	getPlaylistTracks
} from '$lib/server/spotify/client';
import { Effect } from 'effect';
import { NonRetriableError } from 'inngest';

export const processCleanClone = inngest.createFunction(
	{
		id: 'process-clean-playlist-clone',
		triggers: [cleanCloneRequested],
		idempotency: 'event.data.jobId',
		concurrency: [{ key: 'event.data.userId', limit: 1 }],
		throttle: { key: 'event.data.userId', limit: 1, period: '5s' },
		retries: 3
	},
	async ({ event, step }) => {
		const { jobId, userId, sourcePlaylistId } = event.data;
		const channel = cloneJobChannel({ jobId });

		const token = await step.run('get-spotify-access-token', async () => {
			const token = await auth.api.getAccessToken({ body: { providerId: 'spotify', userId } });
			const missingScopes = spotifyScopes.filter((scope) => !token.scopes.includes(scope));
			if (missingScopes.length > 0) {
				throw new NonRetriableError(`Reconnect Spotify. Missing scopes: ${missingScopes.join(', ')}`);
			}
			return token.accessToken;
		});
		const sourceReadToken = env.SPOTIFY_SOURCE_ACCESS_TOKEN || token;

		await step.run('mark-fetching-source', () => setCloneJobStatus(jobId, 'fetching-source-playlist'));
		await step.realtime.publish('status-fetching-source', channel.status, {
			status: 'fetching-source-playlist',
			message: 'Fetching source playlist from Spotify...'
		});

		const source = await step.run('fetch-source-playlist', async () => {
			if (event.data.tracks?.length) {
				const playlist = {
					name: event.data.sourcePlaylistName ?? 'Uploaded CSV',
					description: null,
					public: false
				};
				await updateCloneJob(jobId, {
					sourcePlaylistName: playlist.name,
					totalTracks: event.data.tracks.length
				});
				return { playlist, tracks: event.data.tracks };
			}

			try {
				const [playlist, tracks] = await Promise.all([
					Effect.runPromise(getPlaylist(sourceReadToken, sourcePlaylistId)),
					Effect.runPromise(getPlaylistTracks(sourceReadToken, sourcePlaylistId))
				]);
				await updateCloneJob(jobId, {
					sourcePlaylistName: playlist.name,
					totalTracks: tracks.length
				});
				return { playlist, tracks };
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				await updateCloneJob(jobId, { status: 'failed', error: message });
				await inngest.realtime.publish(channel.status, {
					status: 'failed',
					message: `Spotify failed while fetching source playlist: ${message}`
				});
				throw error;
			}
		});

		await step.run('mark-creating-target', () => setCloneJobStatus(jobId, 'creating-target-playlist'));
		await step.realtime.publish('status-creating-target', channel.status, {
			status: 'creating-target-playlist',
			message: `Creating clean clone for ${source.playlist.name}...`,
			total: source.tracks.length
		});

		const target = await step.run('create-target-playlist', async () => {
			try {
				const existingJob = await getCloneJob(jobId);
				if (existingJob?.targetPlaylistId && existingJob.targetPlaylistUrl) {
					return {
						id: existingJob.targetPlaylistId,
						external_urls: { spotify: existingJob.targetPlaylistUrl }
					};
				}

				const me = await Effect.runPromise(getMe(token));
				const playlist = await Effect.runPromise(
					createPlaylist(
						token,
						me.id,
						`${source.playlist.name} - Clean`,
						`Clean clone generated from “${source.playlist.name}”. Explicit tracks are replaced when a clean match is found.`
					)
				);
				await updateCloneJob(jobId, {
					targetPlaylistId: playlist.id,
					targetPlaylistUrl: playlist.external_urls.spotify
				});
				return playlist;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				await updateCloneJob(jobId, { status: 'failed', error: message });
				await inngest.realtime.publish(channel.status, {
					status: 'failed',
					message: `Spotify failed while creating target playlist: ${message}`
				});
				throw error;
			}
		});

		await step.run('mark-processing-tracks', () => setCloneJobStatus(jobId, 'processing-tracks'));
		await step.realtime.publish('status-processing-tracks', channel.status, {
			status: 'processing-tracks',
			message: 'Replacing explicit tracks...',
			processed: 0,
			total: source.tracks.length,
			copied: 0,
			replaced: 0,
			unresolved: 0
		});

		const existingTracks = await getCloneJobTracks(jobId);
		const existingBySource = new Map(
			existingTracks.map((track) => [track.sourceTrackId ?? `${track.sourceName}\n${track.sourceArtist}`, track])
		);
		const selectedUris = existingTracks.flatMap((track) =>
			track.status === 'copied' || track.status === 'replaced'
				? track.targetTrackId
					? [`spotify:track:${track.targetTrackId}`]
					: []
				: []
		);
		let copiedCount = existingTracks.filter((track) => track.status === 'copied').length;
		let replacedCount = existingTracks.filter((track) => track.status === 'replaced').length;
		let unresolvedCount = existingTracks.filter((track) => track.status === 'unresolved').length;

		for (const [index, track] of source.tracks.entries()) {
			const artist = track.artists.map((item) => item.name).join(', ');
			const sourceKey = track.id ?? `${track.name}\n${artist}`;
			const existing = existingBySource.get(sourceKey);
			const eventKey = `${index}-${track.id ?? track.uri}`;

			if (existing) {
				await inngest.realtime.publish(channel.status, {
					status: 'processing-tracks',
					message: `Resumed past ${track.name}`,
					processed: index + 1,
					total: source.tracks.length,
					copied: copiedCount,
					replaced: replacedCount,
					unresolved: unresolvedCount
				});
				continue;
			}

			if (!track.explicit) {
				selectedUris.push(track.uri);
				copiedCount++;
				await addCloneJobTrack({
					jobId,
					sourceTrackId: track.id,
					sourceName: track.name,
					sourceArtist: artist,
					sourceExplicit: false,
					targetTrackId: track.id,
					targetName: track.name,
					targetArtist: artist,
					status: 'copied'
				});
				await inngest.realtime.publish(channel.track, {
					status: 'copied',
					sourceName: track.name,
					sourceArtist: artist,
					targetName: track.name,
					targetArtist: artist
				});
			} else {
				const replacement = await Effect.runPromise(findCleanAlternative(token, track));

				if (replacement && replacement.score > 35) {
					selectedUris.push(replacement.candidate.uri);
					replacedCount++;
					await addCloneJobTrack({
						jobId,
						sourceTrackId: track.id,
						sourceName: track.name,
						sourceArtist: artist,
						sourceExplicit: true,
						targetTrackId: replacement.candidate.id,
						targetName: replacement.candidate.name,
						targetArtist: replacement.candidate.artists.map((item) => item.name).join(', '),
						status: 'replaced',
						score: replacement.score
					});
					await inngest.realtime.publish(channel.track, {
						status: 'replaced',
						sourceName: track.name,
						sourceArtist: artist,
						targetName: replacement.candidate.name,
						targetArtist: replacement.candidate.artists.map((item) => item.name).join(', '),
						score: replacement.score
					});
				} else {
					unresolvedCount++;
					await addCloneJobTrack({
						jobId,
						sourceTrackId: track.id,
						sourceName: track.name,
						sourceArtist: artist,
						sourceExplicit: true,
						status: 'unresolved',
						score: replacement?.score ?? null,
						notes: 'No clean candidate cleared the confidence threshold.'
					});
					await inngest.realtime.publish(channel.track, {
						status: 'unresolved',
						sourceName: track.name,
						sourceArtist: artist,
						score: replacement?.score ?? null
					});
				}
			}

			await updateCloneJob(jobId, { copiedCount, replacedCount, unresolvedCount });
			await inngest.realtime.publish(channel.status, {
				status: 'processing-tracks',
				message: `Processed ${track.name}`,
				processed: index + 1,
				total: source.tracks.length,
				copied: copiedCount,
				replaced: replacedCount,
				unresolved: unresolvedCount
			});
		}

		await step.realtime.publish('status-adding-tracks', channel.status, {
			status: 'processing-tracks',
			message: 'Adding selected tracks to cloned playlist...',
			processed: source.tracks.length,
			total: source.tracks.length,
			copied: copiedCount,
			replaced: replacedCount,
			unresolved: unresolvedCount
		});

		await step.run('add-selected-tracks', async () => {
			try {
				await Effect.runPromise(addTracks(token, target.id, selectedUris));
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				await updateCloneJob(jobId, { status: 'failed', error: message });
				await inngest.realtime.publish(channel.status, {
					status: 'failed',
					message: `Spotify failed while adding tracks: ${message}`
				});
				throw error;
			}
		});

		await step.run('mark-complete', () =>
			updateCloneJob(jobId, {
				status: 'completed',
				copiedCount,
				replacedCount,
				unresolvedCount
			})
		);
		await step.realtime.publish('status-complete', channel.status, {
			status: 'completed',
			message: 'Clean clone complete.',
			processed: source.tracks.length,
			total: source.tracks.length,
			copied: copiedCount,
			replaced: replacedCount,
			unresolved: unresolvedCount,
			targetPlaylistUrl: target.external_urls.spotify
		});

		return { jobId, targetPlaylistUrl: target.external_urls.spotify };
	}
);

export const functions = [processCleanClone];
