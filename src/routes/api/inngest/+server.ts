import { inngest } from '$lib/inngest/client';
import { functions } from '$lib/inngest/functions';
import { serve } from 'inngest/sveltekit';

const handler = serve({ client: inngest, functions });

export const GET = handler.GET;
export const POST = handler.POST;
export const PUT = handler.PUT;
