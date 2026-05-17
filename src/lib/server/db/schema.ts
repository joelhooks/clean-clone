import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const user = sqliteTable('user', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	email: text('email').notNull().unique(),
	emailVerified: integer('emailVerified', { mode: 'boolean' }).notNull().default(false),
	image: text('image'),
	createdAt: integer('createdAt', { mode: 'timestamp' }).notNull(),
	updatedAt: integer('updatedAt', { mode: 'timestamp' }).notNull()
});

export const session = sqliteTable('session', {
	id: text('id').primaryKey(),
	expiresAt: integer('expiresAt', { mode: 'timestamp' }).notNull(),
	token: text('token').notNull().unique(),
	createdAt: integer('createdAt', { mode: 'timestamp' }).notNull(),
	updatedAt: integer('updatedAt', { mode: 'timestamp' }).notNull(),
	ipAddress: text('ipAddress'),
	userAgent: text('userAgent'),
	userId: text('userId')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' })
});

export const account = sqliteTable('account', {
	id: text('id').primaryKey(),
	accountId: text('accountId').notNull(),
	providerId: text('providerId').notNull(),
	userId: text('userId')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	accessToken: text('accessToken'),
	refreshToken: text('refreshToken'),
	idToken: text('idToken'),
	accessTokenExpiresAt: integer('accessTokenExpiresAt', { mode: 'timestamp' }),
	refreshTokenExpiresAt: integer('refreshTokenExpiresAt', { mode: 'timestamp' }),
	scope: text('scope'),
	password: text('password'),
	createdAt: integer('createdAt', { mode: 'timestamp' }).notNull(),
	updatedAt: integer('updatedAt', { mode: 'timestamp' }).notNull()
});

export const verification = sqliteTable('verification', {
	id: text('id').primaryKey(),
	identifier: text('identifier').notNull(),
	value: text('value').notNull(),
	expiresAt: integer('expiresAt', { mode: 'timestamp' }).notNull(),
	createdAt: integer('createdAt', { mode: 'timestamp' }).notNull(),
	updatedAt: integer('updatedAt', { mode: 'timestamp' }).notNull()
});

export const cloneJob = sqliteTable('cloneJob', {
	id: text('id').primaryKey(),
	userId: text('userId').notNull(),
	sourcePlaylistId: text('sourcePlaylistId').notNull(),
	sourcePlaylistName: text('sourcePlaylistName'),
	targetPlaylistId: text('targetPlaylistId'),
	targetPlaylistUrl: text('targetPlaylistUrl'),
	status: text('status').notNull(),
	totalTracks: integer('totalTracks').notNull().default(0),
	copiedCount: integer('copiedCount').notNull().default(0),
	replacedCount: integer('replacedCount').notNull().default(0),
	unresolvedCount: integer('unresolvedCount').notNull().default(0),
	error: text('error'),
	createdAt: integer('createdAt', { mode: 'timestamp' }).notNull(),
	updatedAt: integer('updatedAt', { mode: 'timestamp' }).notNull()
});

export const cloneJobTrack = sqliteTable('cloneJobTrack', {
	id: text('id').primaryKey(),
	jobId: text('jobId')
		.notNull()
		.references(() => cloneJob.id, { onDelete: 'cascade' }),
	sourceTrackId: text('sourceTrackId'),
	sourceName: text('sourceName').notNull(),
	sourceArtist: text('sourceArtist').notNull(),
	sourceExplicit: integer('sourceExplicit', { mode: 'boolean' }).notNull(),
	targetTrackId: text('targetTrackId'),
	targetName: text('targetName'),
	targetArtist: text('targetArtist'),
	status: text('status').notNull(),
	score: real('score'),
	notes: text('notes'),
	createdAt: integer('createdAt', { mode: 'timestamp' }).notNull()
});

export const authSchema = { user, session, account, verification };
export const appSchema = { ...authSchema, cloneJob, cloneJobTrack };
