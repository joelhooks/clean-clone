import { Inngest, eventType } from 'inngest';
import { z } from 'zod';

export const cleanCloneRequested = eventType('playlist/clean-clone.requested', {
	schema: z.object({
		jobId: z.string(),
		userId: z.string(),
		sourcePlaylistId: z.string(),
		sourcePlaylistName: z.string().optional(),
		tracks: z
			.array(
				z.object({
					id: z.string(),
					uri: z.string(),
					name: z.string(),
					explicit: z.boolean(),
					duration_ms: z.number(),
					artists: z.array(z.object({ name: z.string() })),
					album: z.object({ name: z.string() })
				})
			)
			.optional()
	})
});

export const inngest = new Inngest({
	id: 'clean-clone',
	isDev: true
});
