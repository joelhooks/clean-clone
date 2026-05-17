import { DATABASE_URL } from '$env/static/private';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { appSchema } from './db/schema';

export const client = createClient({ url: DATABASE_URL });

export const db = drizzle(client, { schema: appSchema });
export type Db = typeof db;
