<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { onDestroy, onMount } from 'svelte';

	type StatusMessage = {
		status: string;
		message: string;
		processed?: number;
		total?: number;
		copied?: number;
		replaced?: number;
		unresolved?: number;
		targetPlaylistUrl?: string;
	};
	type TrackMessage = {
		status: string;
		sourceName: string;
		sourceArtist: string;
		targetName?: string;
		targetArtist?: string;
		score?: number | null;
	};

	let { data } = $props();
	let source: EventSource | undefined;
	let liveStatus = $state<StatusMessage | null>(null);
	let liveTracks = $state<TrackMessage[]>([]);
	let connection = $state<'idle' | 'open' | 'error'>('idle');
	let fallbackPoll: ReturnType<typeof setInterval> | undefined;

	const processed = $derived(
		liveStatus?.processed ?? data.job.copiedCount + data.job.replacedCount + data.job.unresolvedCount
	);
	const total = $derived(liveStatus?.total ?? data.job.totalTracks);
	const copied = $derived(liveStatus?.copied ?? data.job.copiedCount);
	const replaced = $derived(liveStatus?.replaced ?? data.job.replacedCount);
	const unresolved = $derived(liveStatus?.unresolved ?? data.job.unresolvedCount);
	const status = $derived(liveStatus?.status ?? data.job.status);
	const targetPlaylistUrl = $derived(liveStatus?.targetPlaylistUrl ?? data.job.targetPlaylistUrl);
	const progress = $derived(total ? Math.round((processed / total) * 100) : 0);

	onMount(() => {
		if (['completed', 'failed', 'cancelled'].includes(data.job.status)) return;

		source = new EventSource(`/jobs/${data.job.id}/events`);
		source.onopen = () => {
			connection = 'open';
		};
		source.onerror = () => {
			connection = 'error';
			if (!fallbackPoll) fallbackPoll = setInterval(() => invalidateAll(), 2500);
		};
		source.onmessage = (event) => {
			const parsed = JSON.parse(event.data);
			const topic = parsed.topic ?? parsed.name;
			if (topic === 'status') liveStatus = parsed.data;
			if (topic === 'track') liveTracks = [parsed.data, ...liveTracks].slice(0, 40);
			if (parsed.data?.status && ['completed', 'failed', 'cancelled'].includes(parsed.data.status)) {
				source?.close();
				void invalidateAll();
			}
		};
	});

	onDestroy(() => {
		source?.close();
		if (fallbackPoll) clearInterval(fallbackPoll);
	});
</script>

<svelte:head>
	<title>Clean Clone Dashboard</title>
</svelte:head>

<main>
	<a href="/">← back</a>
	<div class="topline">
		<p class="pill">Realtime: {connection}</p>
		<p class="pill">{status}</p>
	</div>

	<h1>{data.job.sourcePlaylistName ?? 'Clean clone dashboard'}</h1>
	<p class="lede">{liveStatus?.message ?? 'Waiting for workflow updates...'}</p>

	<div class="bar" aria-label="progress">
		<div style={`width: ${progress}%`}></div>
	</div>
	<p>{processed} / {total} tracks processed</p>

	<ul class="stats">
		<li><strong>{total}</strong><span>tracks</span></li>
		<li><strong>{copied}</strong><span>copied</span></li>
		<li><strong>{replaced}</strong><span>replaced</span></li>
		<li><strong>{unresolved}</strong><span>unresolved</span></li>
	</ul>

	{#if targetPlaylistUrl}
		<p><a href={targetPlaylistUrl} target="_blank" rel="noreferrer">Open target playlist</a></p>
	{/if}

	{#if data.job.error}
		<pre>{data.job.error}</pre>
	{/if}

	<section class="grid">
		<div>
			<h2>Live stream</h2>
			<ul class="tracks">
				{#each liveTracks as track}
					<li class={track.status}>
						<strong>{track.status}</strong>
						<span>{track.sourceName} — {track.sourceArtist}</span>
						{#if track.targetName}
							<small>→ {track.targetName} — {track.targetArtist} {track.score ? `(${Math.round(track.score)})` : ''}</small>
						{/if}
					</li>
				{/each}
			</ul>
		</div>

		<div>
			<h2>DB receipts</h2>
			<ul class="tracks">
				{#each data.tracks as track}
					<li class={track.status}>
						<strong>{track.status}</strong>
						<span>{track.sourceName} — {track.sourceArtist}</span>
						{#if track.targetName}
							<small>→ {track.targetName} — {track.targetArtist} {track.score ? `(${Math.round(track.score)})` : ''}</small>
						{/if}
					</li>
				{/each}
			</ul>
		</div>
	</section>
</main>

<style>
	:global(body) { margin: 0; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: #101014; color: #f6f3ea; }
	main { width: min(1120px, calc(100vw - 32px)); margin: 0 auto; padding: 40px 0; }
	a { color: #1ed760; }
	.topline { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 20px; }
	.pill { display: inline-block; padding: 8px 12px; border-radius: 999px; background: #1ed760; color: #08130b; font-weight: 900; }
	h1 { font-size: clamp(2.3rem, 7vw, 4.8rem); line-height: 0.95; margin-bottom: 12px; }
	.lede { color: #cfc8ba; font-size: 1.15rem; }
	.bar { height: 14px; background: #25252f; border-radius: 999px; overflow: hidden; }
	.bar div { height: 100%; background: #1ed760; transition: width 180ms ease; }
	.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; padding: 0; list-style: none; }
	.stats li, .tracks li { padding: 16px; border-radius: 18px; background: #181820; border: 1px solid #34323a; }
	.stats strong, .stats span, .tracks strong, .tracks span, .tracks small { display: block; }
	.stats strong { font-size: 2rem; }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 18px; margin-top: 32px; }
	.tracks { display: grid; gap: 10px; padding: 0; list-style: none; max-height: 55vh; overflow: auto; }
	.replaced strong { color: #1ed760; }
	.unresolved strong, .failed strong { color: #ff7d7d; }
</style>
