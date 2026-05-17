import { createClient } from '@libsql/client';

const url = process.env.DATABASE_URL ?? 'file:clean-clone.sqlite';
const db = createClient({ url });

const statements = [
	`CREATE TABLE IF NOT EXISTS user (
		id TEXT PRIMARY KEY NOT NULL,
		name TEXT NOT NULL,
		email TEXT NOT NULL UNIQUE,
		emailVerified INTEGER NOT NULL DEFAULT 0,
		image TEXT,
		createdAt INTEGER NOT NULL,
		updatedAt INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS session (
		id TEXT PRIMARY KEY NOT NULL,
		expiresAt INTEGER NOT NULL,
		token TEXT NOT NULL UNIQUE,
		createdAt INTEGER NOT NULL,
		updatedAt INTEGER NOT NULL,
		ipAddress TEXT,
		userAgent TEXT,
		userId TEXT NOT NULL,
		FOREIGN KEY (userId) REFERENCES user(id) ON DELETE CASCADE
	)`,
	`CREATE INDEX IF NOT EXISTS session_userId_idx ON session(userId)`,
	`CREATE TABLE IF NOT EXISTS account (
		id TEXT PRIMARY KEY NOT NULL,
		accountId TEXT NOT NULL,
		providerId TEXT NOT NULL,
		userId TEXT NOT NULL,
		accessToken TEXT,
		refreshToken TEXT,
		idToken TEXT,
		accessTokenExpiresAt INTEGER,
		refreshTokenExpiresAt INTEGER,
		scope TEXT,
		password TEXT,
		createdAt INTEGER NOT NULL,
		updatedAt INTEGER NOT NULL,
		FOREIGN KEY (userId) REFERENCES user(id) ON DELETE CASCADE
	)`,
	`CREATE INDEX IF NOT EXISTS account_userId_idx ON account(userId)`,
	`CREATE TABLE IF NOT EXISTS verification (
		id TEXT PRIMARY KEY NOT NULL,
		identifier TEXT NOT NULL,
		value TEXT NOT NULL,
		expiresAt INTEGER NOT NULL,
		createdAt INTEGER NOT NULL,
		updatedAt INTEGER NOT NULL
	)`,
	`CREATE INDEX IF NOT EXISTS verification_identifier_idx ON verification(identifier)`,
	`CREATE TABLE IF NOT EXISTS cloneJob (
		id TEXT PRIMARY KEY NOT NULL,
		userId TEXT NOT NULL,
		sourcePlaylistId TEXT NOT NULL,
		sourcePlaylistName TEXT,
		targetPlaylistId TEXT,
		targetPlaylistUrl TEXT,
		status TEXT NOT NULL,
		totalTracks INTEGER NOT NULL DEFAULT 0,
		copiedCount INTEGER NOT NULL DEFAULT 0,
		replacedCount INTEGER NOT NULL DEFAULT 0,
		unresolvedCount INTEGER NOT NULL DEFAULT 0,
		error TEXT,
		createdAt INTEGER NOT NULL,
		updatedAt INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS cloneJobTrack (
		id TEXT PRIMARY KEY NOT NULL,
		jobId TEXT NOT NULL,
		sourceTrackId TEXT,
		sourceName TEXT NOT NULL,
		sourceArtist TEXT NOT NULL,
		sourceExplicit INTEGER NOT NULL,
		targetTrackId TEXT,
		targetName TEXT,
		targetArtist TEXT,
		status TEXT NOT NULL,
		score REAL,
		notes TEXT,
		createdAt INTEGER NOT NULL,
		FOREIGN KEY (jobId) REFERENCES cloneJob(id) ON DELETE CASCADE
	)`,
	`CREATE INDEX IF NOT EXISTS cloneJob_userId_idx ON cloneJob(userId)`,
	`CREATE INDEX IF NOT EXISTS cloneJobTrack_jobId_idx ON cloneJobTrack(jobId)`
];

for (const sql of statements) await db.execute(sql);
console.log(`initialized ${url}`);
