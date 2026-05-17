import { db } from '$lib/server/db';
import { cloneJob, cloneJobTrack } from '$lib/server/db/schema';
import type { CloneJobStatus } from '$lib/server/job-status-machine';
import { and, desc, eq } from 'drizzle-orm';

export type TrackStatus = 'copied' | 'replaced' | 'unresolved' | 'failed';

export async function createCloneJob(input: { userId: string; sourcePlaylistId: string }) {
	const now = new Date();
	const id = crypto.randomUUID();
	await db.insert(cloneJob).values({
		id,
		userId: input.userId,
		sourcePlaylistId: input.sourcePlaylistId,
		status: 'queued',
		createdAt: now,
		updatedAt: now
	});
	return id;
}

export async function updateCloneJob(id: string, values: Partial<typeof cloneJob.$inferInsert>) {
	await db
		.update(cloneJob)
		.set({ ...values, updatedAt: new Date() })
		.where(eq(cloneJob.id, id));
}

export async function setCloneJobStatus(id: string, status: CloneJobStatus, error?: string) {
	await updateCloneJob(id, { status, error });
}

export async function addCloneJobTrack(input: {
	jobId: string;
	sourceTrackId?: string | null;
	sourceName: string;
	sourceArtist: string;
	sourceExplicit: boolean;
	targetTrackId?: string | null;
	targetName?: string | null;
	targetArtist?: string | null;
	status: TrackStatus;
	score?: number | null;
	notes?: string | null;
}) {
	await db.insert(cloneJobTrack).values({
		id: crypto.randomUUID(),
		createdAt: new Date(),
		...input
	});
}

export async function getCloneJob(jobId: string) {
	const rows = await db.select().from(cloneJob).where(eq(cloneJob.id, jobId)).limit(1);
	return rows[0] ?? null;
}

export async function getCloneJobForUser(jobId: string, userId: string) {
	const rows = await db
		.select()
		.from(cloneJob)
		.where(and(eq(cloneJob.id, jobId), eq(cloneJob.userId, userId)))
		.limit(1);
	return rows[0] ?? null;
}

export async function getCloneJobTracks(jobId: string) {
	return db.select().from(cloneJobTrack).where(eq(cloneJobTrack.jobId, jobId));
}

export async function listCloneJobsForUser(userId: string) {
	return db
		.select()
		.from(cloneJob)
		.where(eq(cloneJob.userId, userId))
		.orderBy(desc(cloneJob.createdAt))
		.limit(10);
}
