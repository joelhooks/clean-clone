import { setup } from 'xstate';

export type CloneJobStatus =
	| 'queued'
	| 'fetching-source-playlist'
	| 'creating-target-playlist'
	| 'processing-tracks'
	| 'completed'
	| 'failed'
	| 'cancelled';

export type CloneJobEvent =
	| { type: 'FETCH_SOURCE' }
	| { type: 'CREATE_TARGET' }
	| { type: 'PROCESS_TRACKS' }
	| { type: 'COMPLETE' }
	| { type: 'FAIL' }
	| { type: 'CANCEL' };

export const cloneJobMachine = setup({
	types: {} as { events: CloneJobEvent }
}).createMachine({
	id: 'clone-job',
	initial: 'queued',
	states: {
		queued: { on: { FETCH_SOURCE: 'fetching-source-playlist', CANCEL: 'cancelled', FAIL: 'failed' } },
		'fetching-source-playlist': { on: { CREATE_TARGET: 'creating-target-playlist', CANCEL: 'cancelled', FAIL: 'failed' } },
		'creating-target-playlist': { on: { PROCESS_TRACKS: 'processing-tracks', CANCEL: 'cancelled', FAIL: 'failed' } },
		'processing-tracks': { on: { COMPLETE: 'completed', CANCEL: 'cancelled', FAIL: 'failed' } },
		completed: { type: 'final' },
		failed: { type: 'final' },
		cancelled: { type: 'final' }
	}
});
