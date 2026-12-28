import { randomInt } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Writes exercise the real editor API against a disposable catalog checkout.
const ownsCheckout = !process.env.CATALOG_BROWSER_CHECKOUT;
const checkout =
	process.env.CATALOG_BROWSER_CHECKOUT ?? mkdtempSync(join(tmpdir(), 'catalog-browser-'));
process.env.CATALOG_BROWSER_CHECKOUT = checkout;
if (ownsCheckout) {
	for (const directory of ['source', 'generated', 'editor']) {
		cpSync(join(root, directory), join(checkout, directory), {
			recursive: true,
			filter: (path) => !['node_modules', 'dist', 'test-results'].includes(basename(path))
		});
	}
	cpSync(join(root, 'package.json'), join(checkout, 'package.json'));
	symlinkSync(join(root, 'node_modules'), join(checkout, 'node_modules'), 'dir');
	const dependencies = join(root, 'editor/node_modules');
	const isolatedDependencies = join(checkout, 'editor/node_modules');
	mkdirSync(isolatedDependencies);
	for (const entry of readdirSync(dependencies)) {
		// Each Vite server owns its optimizer cache while packages remain shared.
		if (entry !== '.vite')
			symlinkSync(join(dependencies, entry), join(isolatedDependencies, entry));
	}
	process.once('exit', () => rmSync(checkout, { recursive: true, force: true }));
}

/**
 * A free port for the server, which opens it a moment later. It lies below the ports that Linux and
 * macOS give to outgoing connections, from 32768 up, because one of those could take it first.
 */
async function freePort(): Promise<number> {
	for (;;) {
		const port = randomInt(16_384, 32_768);
		const free = await new Promise<boolean>((resolve) => {
			const probe = createServer();
			probe.once('error', () => resolve(false));
			probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
		});
		if (free) return port;
	}
}

process.env.CATALOG_BROWSER_ORIGIN ??= `http://127.0.0.1:${await freePort()}`;
const origin = process.env.CATALOG_BROWSER_ORIGIN;
const port = new URL(origin).port;

export default defineConfig({
	testDir: '.',
	testMatch: '*.spec.ts',
	workers: 1,
	forbidOnly: true,
	retries: 0,
	outputDir: `../../test-results/${basename(checkout)}`,
	projects: [
		{ name: 'chromium', use: devices['Desktop Chrome'] },
		{ name: 'firefox', use: devices['Desktop Firefox'] },
		{ name: 'webkit', use: devices['Desktop Safari'] }
	],
	use: {
		baseURL: origin,
		trace: 'off',
		screenshot: 'off',
		video: 'off'
	},
	webServer: {
		command: `bun run dev --port ${port}`,
		cwd: join(checkout, 'editor'),
		env: { VSCODE_PROXY_URI: '' },
		url: origin,
		timeout: 30_000
	}
});
