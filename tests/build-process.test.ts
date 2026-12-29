import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogFiles } from '../source/scripts/catalog-files.mjs';
import { readGeneratedChains } from '../source/scripts/generated-catalog.mjs';
import { readCatalog } from './generated-catalog';

// These cases launch real compilers; use the same bound as each build process, and a case that
// runs many builds adds up their bounds.
const BUILD_TIMEOUT_MS = 60_000;
setDefaultTimeout(BUILD_TIMEOUT_MS);

const catalogRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Builds running in this checkout keep `.tmp-` paths in these folders; copy only catalog inputs.
const copyInputs = {
	recursive: true,
	filter: (path: string) => !basename(path).includes('.tmp-')
};
const temporaryParents = new Set<string>();

afterEach(() => {
	for (const path of temporaryParents) rmSync(path, { force: true, recursive: true });
	temporaryParents.clear();
});

function catalogCopy() {
	const parent = mkdtempSync(join(tmpdir(), 'stogas-catalog-build-'));
	temporaryParents.add(parent);
	const root = join(parent, 'catalog');
	mkdirSync(root);
	cpSync(join(catalogRoot, 'source'), join(root, 'source'), copyInputs);
	cpSync(join(catalogRoot, 'generated'), join(root, 'generated'), copyInputs);
	return root;
}

function runBuild(root: string, args: string[] = [], environment: Record<string, string> = {}) {
	const env = Object.fromEntries(
		Object.entries(process.env).filter((entry): entry is [string, string] => Boolean(entry[1]))
	);
	delete env.CUE_BIN;
	const result = Bun.spawnSync({
		cmd: ['node', 'source/scripts/build.mjs', ...args],
		cwd: root,
		env: { ...env, ...environment },
		stderr: 'pipe',
		stdout: 'pipe',
		timeout: BUILD_TIMEOUT_MS
	});
	return {
		exitCode: result.exitCode,
		output: `${result.stdout.toString()}${result.stderr.toString()}`
	};
}

function expectBuildSuccess(result: ReturnType<typeof runBuild>) {
	if (result.exitCode !== 0) throw new Error(result.output);
}

function writeExecutable(path: string, source: string) {
	writeFileSync(path, source);
	chmodSync(path, 0o755);
}

function defaultCuePath() {
	const cacheRoot =
		process.env.STOGAS_CATALOG_TOOL_CACHE_DIR?.trim() ||
		(process.env.XDG_CACHE_HOME?.trim()
			? join(process.env.XDG_CACHE_HOME, 'stogas/catalog-tools')
			: join(homedir(), '.cache/stogas/catalog-tools'));
	return join(cacheRoot, 'cue/v0.18.1/cue');
}

function pinnedCuePath() {
	for (const path of [defaultCuePath(), Bun.which('cue')]) {
		if (!path || !existsSync(path)) continue;
		const result = Bun.spawnSync({ cmd: [path, 'version'], stderr: 'pipe', stdout: 'pipe' });
		if (result.exitCode === 0 && /^cue version v0\.18\.1$/m.test(result.stdout.toString())) {
			return path;
		}
	}
	throw new Error('a pinned CUE binary was not resolved by the successful catalog build');
}

function installedNodePath() {
	const path = Bun.which('node');
	if (!path) throw new Error('node is required for catalog build process tests');
	return path;
}

function replaceSource(root: string, path: string, from: string, to: string) {
	const absolutePath = join(root, path);
	const source = readFileSync(absolutePath, 'utf8');
	if (!source.includes(from)) throw new Error(`${path} does not contain the expected fixture text`);
	writeFileSync(absolutePath, source.replace(from, to));
}

describe('catalog build process boundaries', () => {
	test('rejects an invalid node filename before generating YAML', () => {
		const root = catalogCopy();
		for (const id of [
			'Uppercase',
			'has space',
			'kind:id',
			'line\nbreak',
			'__proto__',
			'trailing\n',
			'a'.repeat(129)
		]) {
			const path = join(root, `source/data/${id}.yaml`);
			writeFileSync(path, 'models:\n  unknown: true\n');
			const result = runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain(`invalid node ID ${JSON.stringify(id)}`);
			expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
			rmSync(path);
		}
	});

	test('names both files when another author gives a model an ID that the catalog holds', () => {
		const root = catalogCopy();
		const authors = 'data/authors';
		const held = `${authors}/openai/models/gpt-5.6-sol.yaml`;
		const added = `${authors}/z-ai/models/gpt-5.6-sol.yaml`;
		cpSync(join(root, 'source', held), join(root, 'source', added));
		const result = runBuild(root, ['--validate-only']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain(
			`${added}: ${held} has this ID. End the ID of the one that is new with its author's ID, because an ID never changes what it names`
		);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	for (const kind of ['authors', 'groups', 'models', 'providers', 'routes', 'deployments']) {
		test(`rejects invalid ${kind} labels through CUE without filename-derived IDs`, () => {
			const root = catalogCopy();
			writeFileSync(
				join(root, 'source/data/invalid-collection.yaml'),
				JSON.stringify({
					[kind]: Object.fromEntries(
						['Uppercase', 'has space', 'line\nbreak', '__proto__'].map((id) => [
							id,
							{ unknown: true }
						])
					)
				})
			);
			const result = runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain('field not allowed');
			expect(result.output).toContain(kind);
		});
	}

	test('quotes valid file-owned IDs that YAML could otherwise interpret as scalars or syntax', () => {
		const root = catalogCopy();
		for (const id of ['null', 'true', '123', '1e3']) {
			writeFileSync(
				join(root, `source/data/${id}.yaml`),
				'authors:\n  name: Quoted identifier\n  websiteUrl: https://example.com\n  companyId: openai\n'
			);
		}
		expectBuildSuccess(runBuild(root, ['--validate-only']));
	});

	test('validates, checks and cleans without changing the generated artifacts', () => {
		const root = catalogCopy();
		const catalog = readFileSync(join(root, 'generated/catalog.json'), 'utf8');

		expectBuildSuccess(runBuild(root, ['--validate-only']));
		expect(readFileSync(join(root, 'generated/catalog.json'), 'utf8')).toBe(catalog);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);

		expectBuildSuccess(runBuild(root, ['--check']));
		rmSync(join(root, 'generated'), { recursive: true });
		expectBuildSuccess(runBuild(root));
		expect(readFileSync(join(root, 'generated/catalog.json'), 'utf8')).toBe(catalog);
		expect(readCatalog(join(root, 'generated')).catalog).toEqual(
			readCatalog(join(catalogRoot, 'generated')).catalog
		);
		mkdirSync(join(root, 'source/.tmp-catalog-build'));
		expectBuildSuccess(runBuild(root, ['--clean']));
		expect(readFileSync(join(root, 'generated/catalog.json'), 'utf8')).toBe(catalog);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('rejects a stale artifact and removes temporary compiler input', () => {
		const root = catalogCopy();
		writeFileSync(join(root, 'generated/catalog.json'), '{}\n');
		const result = runBuild(root, ['--check']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('Generated catalog artifacts are stale');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	for (const kind of ['file', 'symlink'] as const) {
		test(`rejects a generated ${kind} before compilation`, () => {
			const root = catalogCopy();
			rmSync(join(root, 'generated'), { recursive: true });
			if (kind === 'file') {
				writeFileSync(join(root, 'generated'), 'not a directory');
			} else {
				symlinkSync(join(root, 'source'), join(root, 'generated'), 'dir');
			}
			const result = runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain('generated must be a regular directory');
		});
	}

	test('rejects a configured CUE binary with the wrong version and cleans temporary input', () => {
		const root = catalogCopy();
		const result = runBuild(root, ['--validate-only'], { CUE_BIN: '/bin/true' });
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('CUE_BIN must select CUE v0.18.1');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('accepts a configured CUE binary only at the pinned version', () => {
		const root = catalogCopy();
		expectBuildSuccess(runBuild(root, ['--validate-only']));
		const cue = pinnedCuePath();
		expect(cue).toBeTruthy();
		expectBuildSuccess(runBuild(root, ['--validate-only'], { CUE_BIN: cue }));
	});

	test('ignores a stale cached CUE binary when a pinned system binary exists', () => {
		const root = catalogCopy();
		expectBuildSuccess(runBuild(root, ['--validate-only']));
		const pinnedCue = pinnedCuePath();
		expect(pinnedCue).toBeTruthy();

		const tools = join(dirname(root), 'stale-cache-tools');
		const cache = join(tools, 'cache');
		const cacheBin = join(cache, 'cue/v0.18.1');
		const pathBin = join(tools, 'path');
		mkdirSync(cacheBin, { recursive: true });
		mkdirSync(pathBin);
		writeExecutable(join(cacheBin, 'cue'), "#!/bin/sh\nprintf 'cue version v0.15.0\\n'\n");
		symlinkSync(pinnedCue, join(pathBin, 'cue'));
		symlinkSync(installedNodePath(), join(pathBin, 'node'));

		expectBuildSuccess(
			runBuild(root, ['--validate-only'], {
				PATH: pathBin,
				STOGAS_CATALOG_TOOL_CACHE_DIR: cache
			})
		);
	});

	test('rejects a Go installation that does not produce the pinned CUE version', () => {
		const root = catalogCopy();
		const tools = join(dirname(root), 'wrong-installed-cue-tools');
		const cache = join(tools, 'cache');
		const pathBin = join(tools, 'path');
		mkdirSync(pathBin, { recursive: true });
		symlinkSync(installedNodePath(), join(pathBin, 'node'));
		writeExecutable(
			join(pathBin, 'go'),
			`#!/bin/sh
if [ "$1" = "version" ]; then
	printf 'go version go1.26.0 linux/amd64\\n'
	exit 0
fi
if [ "$1" = "install" ]; then
	printf '#!/bin/sh\\nprintf "cue version v0.15.0\\\\n"\\n' > "$GOBIN/cue"
	/bin/chmod 755 "$GOBIN/cue"
	exit 0
fi
exit 1
`
		);

		const result = runBuild(root, ['--validate-only'], {
			PATH: pathBin,
			STOGAS_CATALOG_TOOL_CACHE_DIR: cache
		});
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('Installed CUE does not match v0.18.1');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('uses a successful pinned CUE installation from Go', () => {
		const root = catalogCopy();
		expectBuildSuccess(runBuild(root, ['--validate-only']));
		const pinnedCue = pinnedCuePath();
		expect(pinnedCue).toBeTruthy();

		const tools = join(dirname(root), 'go-installed-cue-tools');
		const cache = join(tools, 'cache');
		const pathBin = join(tools, 'path');
		mkdirSync(pathBin, { recursive: true });
		symlinkSync(installedNodePath(), join(pathBin, 'node'));
		writeExecutable(
			join(pathBin, 'go'),
			`#!/bin/sh
if [ "$1" = "version" ]; then
	printf 'go version go1.26.0 linux/amd64\\n'
	exit 0
fi
if [ "$1" = "install" ]; then
	/bin/ln -s "$REAL_CUE" "$GOBIN/cue"
	exit 0
fi
exit 1
`
		);

		const result = runBuild(root, ['--validate-only'], {
			PATH: pathBin,
			REAL_CUE: pinnedCue,
			STOGAS_CATALOG_TOOL_CACHE_DIR: cache
		});
		expectBuildSuccess(result);
		expect(existsSync(join(cache, 'cue/v0.18.1/cue'))).toBe(true);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('fails cleanly when neither CUE nor Go is available', () => {
		const root = catalogCopy();
		const tools = join(dirname(root), 'missing-cue-tools');
		const cache = join(tools, 'cache');
		const pathBin = join(tools, 'path');
		mkdirSync(pathBin, { recursive: true });
		symlinkSync(installedNodePath(), join(pathBin, 'node'));

		const result = runBuild(root, ['--validate-only'], {
			PATH: pathBin,
			STOGAS_CATALOG_TOOL_CACHE_DIR: cache
		});
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('CUE is required');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	for (const fixture of [
		...['Unknown', 'openai'].map((format) => ({
			name: `noncanonical Azure model format ${JSON.stringify(format)}`,
			path: 'source/data/providers/azure/deployments/azure-gpt-5.6-sol.yaml',
			from: '    modelFormat: OpenAI',
			to: `    modelFormat: ${JSON.stringify(format)}`,
			error: 'modelFormat'
		})),
		{
			name: 'unknown document format property',
			path: 'source/data/providers/openai/routes/openai-chat-completions.yaml',
			from: '  documentFormats:',
			to: '  documentFormats:\n    unknown: true',
			error: 'unknown'
		},
		{
			name: 'provider-owned document formats',
			path: 'source/data/providers/openai/openai.yaml',
			from: '  name: OpenAI',
			to: '  name: OpenAI\n  documentFormats: {extensions: [], mediaTypes: []}',
			error: 'documentFormats'
		},
		{
			name: 'Azure upstream fields on an OpenAI deployment',
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: '    model: gpt-5.6-sol\n',
			to: '    model: gpt-5.6-sol\n    modelFormat: OpenAI\n',
			error: 'modelFormat'
		},
		{
			name: "a route of another provider than the deployment's directory",
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: 'routeIds: [openai-chat-completions, openai-responses]',
			to: 'routeIds: [openai-chat-completions, anthropic-messages]',
			error: 'route anthropic-messages belongs to anthropic, not openai'
		},
		{
			name: 'deployment that adds a document format',
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: '  pricing:\n',
			to: "  documentFormats: {extensions: ['.zzz'], mediaTypes: ['application/x-zzz']}\n  pricing:\n",
			error: 'may only remove a format'
		},
		{
			name: 'deployment that adds a capability',
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: '  pricing:\n',
			to: '  capabilities: {streaming: true}\n  pricing:\n',
			error: 'streaming'
		},
		{
			name: 'empty group name',
			path: 'source/data/authors/openai/groups/gpt-oss.yaml',
			from: "  name: 'gpt-oss'",
			to: "  name: ''",
			error: 'name'
		},
		{
			name: 'group of an unknown type',
			path: 'source/data/authors/openai/groups/gpt-oss.yaml',
			from: '  type: family\n',
			to: '  type: series\n',
			error: 'type'
		},
		{
			name: 'group execution facts',
			path: 'source/data/authors/openai/groups/gpt-oss.yaml',
			from: '  authorId: openai',
			to: '  authorId: openai\n  dataHandling: {zeroDataRetention: true}',
			error: 'dataHandling'
		},
		{
			name: 'legacy provider moderation field',
			path: 'source/data/providers/anthropic/anthropic.yaml',
			from: '\n  companyId:',
			to: '\n  moderated: true\n  companyId:',
			error: 'moderated'
		},
		{
			name: 'legacy route moderation field',
			path: 'source/data/providers/openai/routes/openai-responses.yaml',
			from: '  hostedTools:',
			to: '  moderated: true\n  hostedTools:',
			error: 'moderated'
		},
		{
			name: 'token rate without a short prompt price',
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: "    input_tokens:\n      per_mill_tokens: '5'\n",
			to: '    input_tokens:\n',
			error: 'per_mill_tokens'
		},
		{
			name: 'a deployment without the price of its input',
			path: 'source/data/providers/chutes/deployments/chutes-deepseek-v4-pro-unversioned-unknown-hosted.yaml',
			from: "    input_tokens:\n      per_mill_tokens: '1.6'\n",
			to: '',
			error: 'input_tokens'
		},
		{
			name: 'a deployment without the price of its output',
			path: 'source/data/providers/chutes/deployments/chutes-deepseek-v4-pro-unversioned-unknown-hosted.yaml',
			from: "    output_tokens:\n      per_mill_tokens: '3.2'\n",
			to: '',
			error: 'output_tokens'
		},
		{
			name: 'token rate with an unknown prompt size key',
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: "      per_mill_context_gt_272k: '10'",
			to: "      per_mill_context_lte_272k: '10'",
			error: 'per_mill_context_lte_272k'
		},
		{
			name: 'legacy deployment moderation field',
			path: 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml',
			from: '  pricing:\n',
			to: '  moderated: true\n  pricing:\n',
			error: 'moderated'
		}
	] as const) {
		test(`rejects ${fixture.name} through the closed CUE schema`, () => {
			const root = catalogCopy();
			replaceSource(root, fixture.path, fixture.from, fixture.to);
			const result = runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain(fixture.error);
			expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
		});
	}

	// Before every period of the real catalog, so that each state here differs by this one alone.
	const datedPrice = (price: string, name = 'October input discount') =>
		[
			'  periods:',
			`    - name: '${name}'`,
			'      start: 2026-10-01T00:00:00Z',
			'      end: 2026-11-01T00:00:00Z',
			'      set:',
			`        pricing: {input_tokens: {per_mill_tokens: '${price}'}}`,
			'  pricing:\n'
		].join('\n');

	test(
		'rewrites only the part of a changed record and removes every file of no part',
		() => {
			const root = catalogCopy();
			const generated = join(root, 'generated');
			const partsPath = join(generated, 'catalog.parts');
			const partNames = () => readdirSync(partsPath).sort();
			const before = partNames();
			expect(before).toEqual(
				catalogFiles(readCatalog(generated).root)
					.map(({ sha512 }) => `${sha512}.json`)
					.sort()
			);
			const path = 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml';
			replaceSource(root, path, '  pricing:\n', datedPrice('2'));
			expect(runBuild(root, ['--check']).output).toContain('Generated catalog artifacts are stale');
			expectBuildSuccess(runBuild(root));
			const after = partNames();
			// The part that holds the record, and the chain hashes that its price is in.
			expect(after.filter((name) => !before.includes(name))).toHaveLength(2);
			expect(before.filter((name) => !after.includes(name))).toHaveLength(2);
			for (const { sha512, size } of catalogFiles(readCatalog(generated).root)) {
				const bytes = readFileSync(join(partsPath, `${sha512}.json`));
				expect(createHash('sha512').update(bytes).digest('hex')).toBe(sha512);
				expect(bytes.byteLength).toBe(size);
			}
			expectBuildSuccess(runBuild(root, ['--check']));

			const partPath = join(partsPath, after[0]!);
			const part = readFileSync(partPath, 'utf8');
			writeFileSync(partPath, part.replace('"schema"', '"schema" '));
			expect(runBuild(root, ['--check']).output).toContain('Generated catalog artifacts are stale');
			writeFileSync(partPath, part);
			expectBuildSuccess(runBuild(root, ['--check']));
			// Files of no part, and those of an older format, fail the check, and a build removes them.
			for (const stray of [
				join(partsPath, `${'0'.repeat(64)}.json`),
				join(generated, 'catalog.runtime.json'),
				join(generated, 'catalog.public.parts/part.json')
			]) {
				mkdirSync(dirname(stray), { recursive: true });
				writeFileSync(stray, '{}');
				expect(runBuild(root, ['--check']).output).toContain(
					'Generated catalog artifacts are stale'
				);
			}
			expectBuildSuccess(runBuild(root));
			expect(readdirSync(generated).sort()).toEqual(['catalog.json', 'catalog.parts']);
			expect(partNames()).toEqual(after);
			expectBuildSuccess(runBuild(root, ['--check']));
		},
		10 * BUILD_TIMEOUT_MS
	);

	test('compiles a dated period from source into the schedule', () => {
		const root = catalogCopy();
		const path = 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml';
		replaceSource(root, path, '  pricing:\n', datedPrice('2'));
		expectBuildSuccess(runBuild(root));
		const { root: catalogFile, catalog } = readCatalog(join(root, 'generated'));
		const id = 'openai-gpt-5.6-sol';
		const starts = ['2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z'];
		const [during, after] = starts.map(
			(at) => catalog.schedule.find(({ start }) => start === at)!.graph
		);
		// Each start lists what changes then, whatever other periods run.
		expect([Object.keys(during!.deployments!), Object.keys(after!.deployments!)]).toEqual([
			[id],
			[id]
		]);
		expect(during!.deployments![id]!.pricing.input_tokens.per_mill_tokens).toBe('2');
		expect(after!.deployments![id]).toEqual(catalog.graph.deployments![id]!);
		// A price is no part of a summary, so the root keeps only the starts.
		for (const start of starts)
			expect(catalogFile.schedule).toContainEqual({ start, summaries: {} });
		expect(catalog.periods).toContainEqual({
			kind: 'deployments',
			id: 'openai-gpt-5.6-sol',
			name: 'October input discount',
			start: '2026-10-01T00:00:00Z',
			end: '2026-11-01T00:00:00Z'
		});
	});

	test('compiles a dated period that withdraws an account option', () => {
		const root = catalogCopy();
		const id = 'azure-gpt-5.6-terra';
		replaceSource(
			root,
			`source/data/providers/azure/deployments/${id}.yaml`,
			'  pricing:\n',
			[
				'  periods:',
				"    - name: 'Option withdrawn'",
				'      start: 2026-10-01T00:00:00Z',
				'      end: 2026-11-01T00:00:00Z',
				'      set:',
				'        accountOptions: {modified-abuse-monitoring: false}',
				'  pricing:\n'
			].join('\n')
		);
		expectBuildSuccess(runBuild(root));
		const { catalog } = readCatalog(join(root, 'generated'));
		const record = (graph: typeof catalog.graph) =>
			graph.deployments![id]!.routes['azure-responses'];
		const state = catalog.schedule.find(({ start }) => start === '2026-10-01T00:00:00Z')!;
		expect(record(catalog.graph).accountOptions).toContain('modified-abuse-monitoring');
		expect(record(state.graph).accountOptions).not.toContain('modified-abuse-monitoring');
		const chains = readGeneratedChains({ directory: join(root, 'generated') });
		const changed = chains.schedule.find(({ start }) => start === state.start)!.graph;
		expect(changed[id]!['azure-responses']).not.toBe(chains.graph[id]!['azure-responses']);
	});

	test('rejects a dated period without a name', () => {
		const root = catalogCopy();
		const path = 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml';
		replaceSource(root, path, '  pricing:\n', datedPrice('2', ''));
		const result = runBuild(root, ['--validate-only']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('name');
	});

	test('rejects a dated state that the closed CUE schema rejects', () => {
		const root = catalogCopy();
		const path = 'source/data/providers/openai/deployments/openai-gpt-5.6-sol.yaml';
		replaceSource(root, path, '  pricing:\n', datedPrice('free'));
		const result = runBuild(root, ['--validate-only']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('The catalog state from 2026-10-01T00:00:00Z is invalid');
		expect(result.output).toContain('per_mill_tokens');
	});
});
