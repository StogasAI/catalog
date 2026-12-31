<script lang="ts">
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { isRecord, requestJson } from './api';

	let {
		path: activePath,
		recordId
	}: {
		/** The file that holds the selected record, or an empty text without a selection. */
		path: string;
		recordId: string;
	} = $props();
	let textarea = $state<HTMLTextAreaElement>();
	let saving = $state(false);
	// Each file that a selection opened, as it was read or last saved, or why it could not be read.
	const files = new SvelteMap<string, string>();
	const failures = new SvelteMap<string, string>();
	const drafts = new SvelteMap<string, string>();
	const results = new SvelteMap<string, { message: string; failed: boolean }>();
	const original = $derived(files.get(activePath) ?? '');
	const draft = $derived(drafts.get(activePath) ?? original);
	const failure = $derived(failures.get(activePath));
	const dirty = $derived(draft !== original);
	const result = $derived(results.get(activePath));

	$effect(() => {
		const path = activePath;
		if (!path || untrack(() => files.has(path))) return;
		failures.delete(path);
		const controller = new AbortController();
		requestJson(`api/catalog/source?path=${encodeURIComponent(path)}`, {
			signal: controller.signal
		})
			.then((file) => {
				if (!isRecord(file) || typeof file.content !== 'string')
					throw new Error('Catalog editor API returned an invalid source file');
				files.set(path, file.content);
			})
			.catch((error) => {
				if (!controller.signal.aborted)
					failures.set(path, error instanceof Error ? error.message : String(error));
			});
		return () => controller.abort();
	});

	// A file of several records opens at the selected one, with the comments above it.
	$effect(() => {
		if (!textarea || !recordId) return;
		const lines = untrack(() => draft).split('\n');
		let line = lines.findIndex((text) => text.trimStart().startsWith(`${recordId}:`));
		while (line > 0 && lines[line - 1].trimStart().startsWith('#')) line--;
		textarea.scrollTop =
			Math.max(line, 0) * Number.parseFloat(getComputedStyle(textarea).lineHeight);
	});

	function edit(content: string) {
		drafts.set(activePath, content);
		results.delete(activePath);
	}

	async function save() {
		if (!activePath || saving || !dirty) return;
		const path = activePath;
		const content = draft;
		saving = true;
		results.set(path, { message: 'Saving…', failed: false });
		try {
			await requestJson('api/catalog/source', {
				body: JSON.stringify({ path, content }),
				headers: { 'content-type': 'application/json' },
				method: 'PUT'
			});
			files.set(path, content);
			if (drafts.get(path) === content) drafts.delete(path);
			results.set(path, { message: 'Saved', failed: false });
		} catch (error) {
			results.set(path, {
				message: error instanceof Error ? error.message : 'Could not save the source. Try again.',
				failed: true
			});
		} finally {
			saving = false;
		}
	}

	function protectDrafts(event: BeforeUnloadEvent) {
		if (!saving && !Array.from(drafts).some(([path, content]) => content !== files.get(path)))
			return;
		event.preventDefault();
		event.returnValue = '';
	}
</script>

<svelte:window onbeforeunload={protectDrafts} />

<section class="source-card" aria-label="Raw source file">
	<div class="source-head">
		<div>
			<h3>Source</h3>
			{#if activePath}<span class="source-path">{activePath}</span>{/if}
		</div>
		<button type="button" onclick={save} disabled={!dirty || saving} aria-busy={saving}>
			Save
		</button>
	</div>
	{#if !activePath}
		<p class="empty">Select a node to edit its source.</p>
	{:else if failure}
		<p class="status error" role="alert">{failure}</p>
	{:else if !files.has(activePath)}
		<p class="status" role="status">Loading the source file…</p>
	{:else}
		<textarea
			bind:this={textarea}
			value={draft}
			oninput={(event) => edit(event.currentTarget.value)}
			spellcheck="false"
			aria-label="Raw catalog source"></textarea>
		{#if result?.failed}
			<p class="status error" role="alert">{result.message}</p>
		{:else}
			<p class="status" role="status">
				{saving && result?.message === 'Saving…'
					? result.message
					: dirty
						? 'Unsaved changes'
						: (result?.message ?? '')}
			</p>
		{/if}
	{/if}
</section>
