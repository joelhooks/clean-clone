import { defineConfig } from 'drizzle-kit';

export default defineConfig({
	schema: './src/lib/server/db/schema.ts',
	dialect: 'sqlite',
	dbCredentials: {
		url: './clean-clone.sqlite'
	},
	out: './drizzle',
	strict: true,
	verbose: true
});
