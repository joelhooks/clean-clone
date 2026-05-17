<script lang="ts">
	import { authClient } from '$lib/auth-client';

	let { data, form } = $props();

	const spotifyScopes = [
		'user-read-email',
		'user-read-private',
		'user-library-read',
		'playlist-read-private',
		'playlist-read-collaborative',
		'playlist-modify-private',
		'playlist-modify-public'
	];

	async function connectSpotify() {
		const result = await authClient.signIn.social({
			provider: 'spotify',
			callbackURL: '/',
			scopes: spotifyScopes
		});

		if (result.data?.url) window.location.href = result.data.url;
	}

	async function signOut() {
		await authClient.signOut();
		window.location.href = '/';
	}
</script>

<svelte:head>
	<title>Clean Clone</title>
	<meta name="description" content="Clone a Spotify playlist and swap explicit tracks for clean alternatives." />
</svelte:head>

<main>
	<section class="hero">
		<p class="eyebrow">Spotify playlist janitor 🐀</p>
		<h1>Clone a playlist, swap the explicit tracks for clean-ish alternatives.</h1>
		<p>
			Paste a Spotify playlist URL. We copy the safe tracks, search for non-explicit matches for the
			spicy ones, create a private clone, and show receipts for anything unresolved.
		</p>
	</section>

	{#if data.authed}
		<div class="card">
			<div class="account-row">
				<p>Connected as <strong>{data.me?.name ?? data.me?.email ?? 'Spotify user'}</strong></p>
				<div class="actions">
					<button class="ghost" onclick={signOut}>Sign out</button>
					<a class="ghost-link" href="/reconnect">Force reconnect</a>
				</div>
			</div>

			<form method="POST" action="?/clone" enctype="multipart/form-data">
				<label for="playlist">Playlist URL or ID</label>
				<input id="playlist" name="playlist" placeholder="https://open.spotify.com/playlist/..." />
				<label for="csv">Or upload Exportify CSV</label>
				<input id="csv" name="csv" type="file" accept=".csv,text/csv" />
				<label for="sourceName">CSV playlist name</label>
				<input id="sourceName" name="sourceName" placeholder="Barbara hiphop" />
				<button type="submit">Clone clean playlist</button>
			</form>
		</div>
	{:else}
		<div class="card">
			<p>Connect Spotify with playlist read/write permissions first.</p>
			<button onclick={connectSpotify}>Connect Spotify</button>
		</div>
	{/if}

	{#if form?.message}
		<p class="error">{form.message}</p>
	{/if}

	{#if data.jobs?.length}
		<section class="report">
			<h2>Recent jobs</h2>
			<ul>
				{#each data.jobs as job}
					<li><a href={`/jobs/${job.id}`}>{job.sourcePlaylistName ?? job.sourcePlaylistId}</a> — {job.status}</li>
				{/each}
			</ul>
		</section>
	{/if}
</main>

<style>
	:global(body) {
		margin: 0;
		font-family: Inter, ui-sans-serif, system-ui, sans-serif;
		background: #101014;
		color: #f6f3ea;
	}

	main {
		width: min(920px, calc(100vw - 32px));
		margin: 0 auto;
		padding: 72px 0;
	}

	.hero {
		margin-bottom: 32px;
	}

	.eyebrow {
		color: #1ed760;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}

	h1 {
		max-width: 780px;
		font-size: clamp(2.5rem, 8vw, 5.7rem);
		line-height: 0.92;
		margin: 0 0 24px;
	}

	.hero p:not(.eyebrow) {
		max-width: 680px;
		font-size: 1.2rem;
		color: #cfc8ba;
	}

	.card,
	.report {
		border: 1px solid #34323a;
		background: #181820;
		border-radius: 24px;
		padding: 24px;
		box-shadow: 0 30px 90px #0008;
	}

	.account-row {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		align-items: center;
		margin-bottom: 20px;
	}

	.actions {
		display: flex;
		gap: 10px;
		align-items: center;
		flex-wrap: wrap;
	}

	form {
		display: grid;
		gap: 12px;
	}

	label {
		font-weight: 800;
	}

	input {
		font: inherit;
		padding: 16px 18px;
		border-radius: 14px;
		border: 1px solid #4c4854;
		background: #0f0f14;
		color: #fff;
	}

	button {
		cursor: pointer;
		border: 0;
		border-radius: 999px;
		padding: 14px 20px;
		font: inherit;
		font-weight: 900;
		background: #1ed760;
		color: #07130a;
	}

	button.ghost,
	.ghost-link {
		background: transparent;
		border: 1px solid #4c4854;
		color: #f6f3ea;
		text-decoration: none;
		border-radius: 999px;
		padding: 12px 16px;
		font-weight: 900;
	}

	.error {
		padding: 16px;
		border-radius: 14px;
		background: #411;
		color: #ffd5d5;
	}

	.report {
		margin-top: 24px;
	}

	a {
		color: #1ed760;
	}
</style>
