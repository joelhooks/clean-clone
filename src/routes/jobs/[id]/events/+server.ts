import { cloneJobChannel } from '$lib/inngest/channels';
import { inngest } from '$lib/inngest/client';
import { getCloneJobForUser } from '$lib/server/clone-jobs';
import { error, redirect } from '@sveltejs/kit';

export async function GET({ locals, params }) {
	if (!locals.session) redirect(302, '/');

	const job = await getCloneJobForUser(params.id, locals.session.userId);
	if (!job) error(404, 'Clone job not found');

	const stream = await inngest.realtime.subscribe({
		channel: cloneJobChannel({ jobId: job.id }),
		topics: ['status', 'track']
	});

	return new Response(stream.getEncodedStream(), {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			Connection: 'keep-alive'
		}
	});
}
