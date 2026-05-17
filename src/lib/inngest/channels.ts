import { realtime } from 'inngest';
import { z } from 'zod';

export const cloneJobChannel = realtime.channel({
	name: ({ jobId }: { jobId: string }) => `clone-job:${jobId}`,
	topics: {
		status: {
			schema: z.object({
				status: z.string(),
				message: z.string(),
				processed: z.number().optional(),
				total: z.number().optional(),
				copied: z.number().optional(),
				replaced: z.number().optional(),
				unresolved: z.number().optional(),
				targetPlaylistUrl: z.string().optional()
			})
		},
		track: {
			schema: z.object({
				status: z.string(),
				sourceName: z.string(),
				sourceArtist: z.string(),
				targetName: z.string().optional(),
				targetArtist: z.string().optional(),
				score: z.number().nullable().optional()
			})
		}
	}
});
