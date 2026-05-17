import { inngest } from '$lib/inngest/client';
import { createCloneJob, listCloneJobsForUser, updateCloneJob } from '$lib/server/clone-jobs';
import { parseExportifyCsv } from '$lib/server/csv';
import { extractPlaylistId } from '$lib/server/spotify/client';
import { fail, redirect } from '@sveltejs/kit';

export async function load({ locals }) {
	return {
		authed: Boolean(locals.session),
		me: locals.user,
		jobs: locals.session ? await listCloneJobsForUser(locals.session.userId) : []
	};
}

export const actions = {
	clone: async ({ request, locals }) => {
		if (!locals.session) return fail(401, { message: 'Connect Spotify first.' });

		const form = await request.formData();
		const playlistInput = String(form.get('playlist') ?? '');
		const csvFile = form.get('csv');
		const sourceName = String(form.get('sourceName') ?? 'Uploaded CSV');
		const playlistId = extractPlaylistId(playlistInput);
		let tracks: ReturnType<typeof parseExportifyCsv> | undefined;
		let sourcePlaylistId = playlistId;

		if (csvFile instanceof File && csvFile.size > 0) {
			tracks = parseExportifyCsv(await csvFile.text());
			if (!tracks.length) return fail(400, { message: 'CSV had no usable Exportify tracks.' });
			sourcePlaylistId = `csv:${crypto.randomUUID()}`;
		} else if (!playlistId) {
			return fail(400, { message: 'Paste a Spotify playlist URL/ID or upload an Exportify CSV.' });
		}

		const jobId = await createCloneJob({ userId: locals.session.userId, sourcePlaylistId });

		try {
			await inngest.send({
				id: `clean-clone-${jobId}`,
				name: 'playlist/clean-clone.requested',
				data: {
					jobId,
					userId: locals.session.userId,
					sourcePlaylistId,
					sourcePlaylistName: tracks ? sourceName : undefined,
					tracks
				}
			});
		} catch (error) {
			const message =
				error instanceof Error && error.message === 'fetch failed'
					? 'Inngest dev server is not reachable. Run `pnpm dev:all` or start `pnpm inngest:dev` in a second terminal.'
					: error instanceof Error
						? error.message
						: String(error);
			await updateCloneJob(jobId, { status: 'failed', error: message });
			return fail(503, { message });
		}

		redirect(303, `/jobs/${jobId}`);
	}
};
