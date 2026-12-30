<script lang="ts">
	import { untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { requestJson } from './api';
	import type { Sources } from './types';

	let {
		sources,
		path: activePath,
		recordId,
		loadError
	}: {
		sources: Sources | null;
		/** The file that holds the selected record, or an empty text without a selection. */
		path: string;
		recordId: string;
		loadError: string;
	} = $props();
	let textarea = $state<HTMLTextAreaElement>();
	let saving = $state(false);
	const drafts = new SvelteMap<string, string>();
	const saved = new SvelteMap<string, string>();
	const results = new SvelteMap<string, { message: string; failed: boolean }>();
	const original = $derived(sourceContent(activePath));
	const draft = $derived(drafts.get(activePath) ?? original);
	const dirty = $derived(draft !== original);
	const result = $derived(results.get(activePath));

	// A file of several records opens at the selected one, with the comments above it.
	$effect(() => {
		if (!textarea || !recordId) return;
		const lines = untrack(() => draft).split('\n');
		let line = lines.findIndex((text) => text.trimStart().startsWith(`${recordId}:`));
		while (line > 0 && lines[line - 1].trimStart().startsWith('#')) line--;
		textarea.scrollTop =
			Math.max(line, 0) * Number.parseFloat(getComputedStyle(textarea).lineHeight);
	});

	function sourceContent(path: string) {
		return saved.get(path) ?? sources?.get(path) ?? '';
	}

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
			saved.set(path, content);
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
		if (!saving && !Array.from(drafts).some(([path, content]) => content !== sourceContent(path)))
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
	{#if loadError}
		<p class="status error" role="alert">{loadError}</p>
	{:else if !sources}
		<p class="status" role="status">Loading source files…</p>
	{:else if activePath && !sources.has(activePath)}
		<p class="empty">
			The source no longer has this file. Build the catalog and reload the page to update the graph.
		</p>
	{:else if activePath}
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
	{:else}
		<p class="empty">Select a node to edit its source.</p>
	{/if}
</section>
