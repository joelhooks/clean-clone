import { getCloneJobForUser, getCloneJobTracks } from '$lib/server/clone-jobs';
import { error, redirect } from '@sveltejs/kit';

export async function load({ locals, params }) {
	if (!locals.session) redirect(302, '/');

	const job = await getCloneJobForUser(params.id, locals.session.userId);
	if (!job) error(404, 'Clone job not found');

	const tracks = await getCloneJobTracks(job.id);
	return { job, tracks };
}
