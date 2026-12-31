import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('graph selection and resizing work with a keyboard; both themes reflow', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/');
	const node = page.locator('.node-card').first();
	await expect(node).toBeVisible();
	const key = await node.evaluate((element) =>
		element.closest('.svelte-flow__node')!.getAttribute('data-id')!
	);
	await node.focus();
	await node.press('Enter');
	await expect(page.getByRole('combobox', { name: 'Node on this page' })).toHaveValue(key);
	await expect(page.locator('.inspector h2')).toHaveText(key.slice(key.indexOf(':') + 1));
	await expect(node).toHaveAttribute('aria-pressed', 'true');
	const splitter = page.getByRole('separator', { name: 'Resize details panel' });
	await splitter.focus();
	await splitter.press('Home');
	await expect(splitter).toHaveAttribute('aria-valuenow', '360');
	await splitter.press('ArrowLeft');
	await expect
		.poll(async () => Number(await splitter.getAttribute('aria-valuenow')))
		.toBeGreaterThan(360);
	for (const width of [1440, 320]) {
		await page.setViewportSize({ width, height: 900 });
		for (const theme of ['Light', 'Dark']) {
			await page.getByRole('button', { name: theme, exact: true }).click();
			await expect
				.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
				.toBe(0);
			const audit = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
				.analyze();
			expect(audit.violations).toEqual([]);
		}
	}
});

test('a file of several deployments opens at the selected one', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/');
	const picker = page.getByRole('combobox', { name: 'Node on this page' });
	const editor = page.getByRole('textbox', { name: 'Raw catalog source' });
	const showsLineOf = (id: string) =>
		editor.evaluate((element, line) => {
			const { value, scrollTop, clientHeight } = element as HTMLTextAreaElement;
			const { lineHeight, paddingTop } = getComputedStyle(element);
			const height = Number.parseFloat(lineHeight);
			const top = Number.parseFloat(paddingTop) + value.split('\n').indexOf(line) * height;
			return top >= scrollTop && top + height <= scrollTop + clientHeight;
		}, `  ${id}:`);
	// The last deployment of the file and then its first, so that the source scrolls down and back up.
	for (const id of ['azure-gpt-5.6-sol-us-gov', 'azure-gpt-5.6-sol']) {
		await page.getByRole('searchbox', { name: 'Search catalog' }).fill(id);
		await picker.selectOption(`deployment:${id}`);
		await expect(page.locator('.source-path')).toHaveText(
			'providers/azure/deployments/gpt-5.6-sol.yaml'
		);
		await expect.poll(() => showsLineOf(id)).toBe(true);
	}
});

test('a deployment shows what the build compiled of it, on the route that the selection names', async ({
	page
}) => {
	await page.goto('/');
	const compiled = page.getByRole('region', { name: 'Compiled deployment' });
	await expect(compiled).toHaveCount(0);
	const id = 'openai-gpt-5.6-sol';
	await page.getByRole('searchbox', { name: 'Search catalog' }).fill(id);
	const picker = page.getByRole('combobox', { name: 'Node on this page' });
	const shown = async () => JSON.parse(await compiled.locator('code').innerText());
	await picker.selectOption(`deployment:${id}`);
	await expect.poll(async () => (await shown()).modelId).toBe('gpt-5.6-sol');
	const routes = Object.keys((await shown()).routes);
	expect(routes.length).toBeGreaterThan(1);
	await picker.selectOption(`route:${routes[1]}`);
	await expect.poll(async () => Object.keys((await shown()).routes)).toEqual([routes[1]]);
});

test('a source file that is gone says what to do, and no path leads out of the source', async ({
	page,
	request
}) => {
	const file = 'authors/anthropic/author.yaml';
	const path = join(process.env.CATALOG_BROWSER_CHECKOUT!, 'source/data', file);
	const content = readFileSync(path);
	await page.goto('/');
	const picker = page.getByRole('combobox', { name: 'Node on this page' });
	const editor = page.getByRole('textbox', { name: 'Raw catalog source' });
	rmSync(path);
	try {
		await picker.selectOption('author:anthropic');
		await expect(page.getByRole('alert')).toHaveText(
			'The source no longer has this file. Build the catalog and reload the page to update the graph.'
		);
		await expect(editor).toHaveCount(0);
	} finally {
		writeFileSync(path, content);
	}
	// The next selection reads it again.
	await picker.selectOption('provider:anthropic');
	await expect(editor).not.toHaveValue('');
	await picker.selectOption('author:anthropic');
	await expect(editor).toHaveValue(String(content));

	const read = (at: string) =>
		request.get(`/api/catalog/source?${new URLSearchParams({ path: at })}`);
	expect(await (await read(file)).json()).toEqual({ content: String(content) });
	for (const outside of ['', '.', 'authors', '../scripts/build.mjs', '../../package.json', path])
		expect((await read(outside)).status(), outside).toBe(outside === path ? 200 : 404);
});

test.describe('touch editing', () => {
	test.use({ hasTouch: true, viewport: { width: 320, height: 844 } });

	test('drafts survive selection and a late save, then persist through the real source API', async ({
		page
	}) => {
		await page.goto('/');
		const picker = page.getByRole('combobox', { name: 'Node on this page' });
		await picker.selectOption('author:anthropic');
		const editor = page.getByRole('textbox', { name: 'Raw catalog source' });
		await expect(editor).not.toHaveValue('');
		await expect(editor).toHaveCSS('font-size', '16px');
		const original = await editor.inputValue();
		const submitted = `${original.trimEnd()}\n# Browser save regression\n`;
		const newer = `${submitted}# Additional unsaved edit\n`;
		await editor.fill(submitted);
		await picker.selectOption('provider:anthropic');
		await expect(editor).not.toHaveValue(submitted);
		await picker.selectOption('author:anthropic');
		await expect(editor).toHaveValue(submitted);
		let release!: () => void;
		const held = new Promise<void>((resolve) => (release = resolve));
		let saved!: () => void;
		const received = new Promise<void>((resolve) => (saved = resolve));
		await page.route(
			'**/api/catalog/source',
			async (route) => {
				const response = await route.fetch();
				saved();
				await held;
				await route.fulfill({ response });
			},
			{ times: 1 }
		);
		try {
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await received;
			// Reverting to the old baseline is still a newer edit than the pending save.
			await editor.fill(original);
			release();
			await expect(editor).toHaveValue(original);
			await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
			const save = page.getByRole('button', { name: 'Save', exact: true });
			await expect(save).toBeEnabled();
			await editor.fill(newer);
			await save.click();
			await expect(page.getByText('Saved', { exact: true })).toBeVisible();
			await page.reload();
			await picker.selectOption('author:anthropic');
			await expect(editor).toHaveValue(newer);
			await expect(save).toBeDisabled();
		} finally {
			release();
		}
	});
});
