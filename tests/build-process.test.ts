import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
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

// These cases launch real compilers, a few at a time, and each case waits for its turn within its
// bound. A build that hangs ends at a bound of its own.
const BUILD_TIMEOUT_MS = 60_000;
const BUILDS_AT_ONCE = 4;
setDefaultTimeout(5 * BUILD_TIMEOUT_MS);

const catalogRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Builds running in this checkout keep `.tmp-` paths in these folders; copy only catalog inputs.
const copyInputs = {
	recursive: true,
	filter: (path: string) => !basename(path).includes('.tmp-')
};
const temporaryParents = new Set<string>();

afterAll(() => {
	for (const path of temporaryParents) rmSync(path, { force: true, recursive: true });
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

let running = 0;
const waiting: Array<() => void> = [];

async function runBuild(
	root: string,
	args: string[] = [],
	environment: Record<string, string> = {}
) {
	const env = Object.fromEntries(
		Object.entries(process.env).filter((entry): entry is [string, string] => Boolean(entry[1]))
	);
	delete env.CUE_BIN;
	// A build that ends hands its place to the next.
	if (running < BUILDS_AT_ONCE) running++;
	else await new Promise<void>((resolve) => waiting.push(resolve));
	try {
		const build = Bun.spawn({
			cmd: ['node', 'source/scripts/build.mjs', ...args],
			cwd: root,
			env: { ...env, ...environment },
			stderr: 'pipe',
			stdout: 'pipe',
			timeout: BUILD_TIMEOUT_MS
		});
		const [stdout, stderr, exitCode] = await Promise.all([
			build.stdout.text(),
			build.stderr.text(),
			build.exited
		]);
		return { exitCode, output: `${stdout}${stderr}` };
	} finally {
		const next = waiting.shift();
		if (next) next();
		else running--;
	}
}

function expectBuildSuccess(result: Awaited<ReturnType<typeof runBuild>>) {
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

/** Replaces a text in a file below source/data/. */
function replaceSource(root: string, path: string, from: string | RegExp, to: string) {
	const absolutePath = join(root, 'source/data', path);
	const source = readFileSync(absolutePath, 'utf8');
	const changed = source.replace(from, () => to);
	if (changed === source) throw new Error(`${path} does not contain the expected fixture text`);
	writeFileSync(absolutePath, changed);
}

describe.concurrent('catalog build process boundaries', () => {
	test('rejects an invalid file name before reading a file', async () => {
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
			const path = join(root, `source/data/authors/openai/models/${id}.yaml`);
			writeFileSync(path, 'unknown: true\n');
			const result = await runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain(`invalid node ID ${JSON.stringify(id)}`);
			expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
			rmSync(path);
		}
	});

	test('names both files when another author gives a model an ID that the catalog holds', async () => {
		const root = catalogCopy();
		const held = 'authors/openai/models/gpt-5.6-sol.yaml';
		const added = 'authors/z-ai/models/gpt-5.6-sol.yaml';
		cpSync(join(root, 'source/data', held), join(root, 'source/data', added));
		const result = await runBuild(root, ['--validate-only']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain(
			`${added}: ${held} has the ID gpt-5.6-sol. End the ID of the one that is new with its author's ID, because an ID never changes what it names`
		);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	const deploymentsFile = 'providers/openai/deployments/gpt-5.6-sol.yaml';
	const groupsFile = 'authors/openai/groups.yaml';
	for (const { name, path, content, error } of [
		{
			name: 'a file where the catalog has none',
			path: 'authors/openai/models.yaml',
			content: () => 'gpt: {}\n',
			error: 'authors/openai/models.yaml: the catalog has no source file at this path'
		},
		{
			name: 'a file with the other suffix of YAML',
			path: 'authors/openai/models/gpt-new.yml',
			content: () => 'name: GPT New\n',
			error: 'authors/openai/models/gpt-new.yml: the catalog has no source file at this path'
		},
		{
			name: 'an empty file',
			path: 'authors/openai/models/gpt-new.yaml',
			content: () => '',
			error: 'gpt-new.yaml'
		},
		{
			name: 'a file of comments alone',
			path: 'authors/openai/models/gpt-new.yaml',
			content: () => '# Not reviewed yet.\n',
			error: 'authors/openai/models/gpt-new.yaml: the file states no facts'
		},
		{
			name: 'two YAML documents in a file',
			path: groupsFile,
			content: (source: string) => `${source}---\ngpt-new: { name: GPT New, type: family }\n`,
			error: `data/${groupsFile} must hold one YAML document`
		},
		{
			name: 'a key that a file states twice',
			path: groupsFile,
			content: (source: string) => `${source}gpt-oss: { name: gpt-oss again, type: family }\n`,
			error: 'conflicting values'
		},
		{
			name: 'text that is no YAML',
			path: groupsFile,
			content: (source: string) => `${source}gpt-new: { name: GPT New\n`,
			error: groupsFile
		},
		{
			name: 'an invalid ID among the records of a file',
			path: groupsFile,
			content: (source: string) => `${source}'GPT New': { name: GPT New, type: family }\n`,
			error: `${groupsFile}: invalid node ID "GPT New"`
		},
		{
			name: "an account option with the name of an account's Regions",
			path: 'providers/openai/provider.yaml',
			content: (source: string) => source.replace(/- id: \S+/, '- id: regions'),
			error: 'out of bound !="regions"'
		},
		{
			name: 'a deployment that replaces a shared fact',
			path: deploymentsFile,
			content: (source: string) =>
				source.replace('  openai-gpt-5.6-sol:\n', '$&    upstream: { model: gpt-5.6 }\n'),
			error: `${deploymentsFile}: openai-gpt-5.6-sol states upstream.model, which shared already states`
		},
		{
			name: 'a shared fact that changes none of the deployments',
			path: deploymentsFile,
			content: (source: string) => source.replace('shared:\n', '$&  sampling: { topK: false }\n'),
			error: `${deploymentsFile}: shared.sampling.topK does not change what a deployment serves`
		}
	]) {
		test(`rejects ${name}`, async () => {
			const root = catalogCopy();
			const file = join(root, 'source/data', path);
			const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
			const after = content(before ?? '');
			expect(after).not.toBe(before);
			writeFileSync(file, after);
			const result = await runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain(error);
			expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
		});
	}

	test('keeps IDs that YAML could otherwise read as other values', async () => {
		const root = catalogCopy();
		const ids = ['null', 'true', '123', '1e3', 'no'];
		for (const id of ids) {
			mkdirSync(join(root, `source/data/authors/${id}`));
			writeFileSync(
				join(root, `source/data/authors/${id}/author.yaml`),
				'name: Plain identifier\nwebsiteUrl: https://example.com\ncompanyId: openai\n'
			);
		}
		writeFileSync(
			join(root, 'source/data/authors/null/groups.yaml'),
			ids.map((id) => `${id}: { name: Group ${id}, type: family }\n`).join('')
		);
		expectBuildSuccess(await runBuild(root));
		const { graph } = readCatalog(join(root, 'generated')).catalog;
		for (const id of ids) {
			expect(graph.authors![id]!.name).toBe('Plain identifier');
			expect(graph.groups![id]).toMatchObject({ authorId: 'null', name: `Group ${id}` });
		}
	});

	test('validates, checks and cleans without changing the generated artifacts', async () => {
		const root = catalogCopy();
		const catalog = readFileSync(join(root, 'generated/catalog.json'), 'utf8');

		expectBuildSuccess(await runBuild(root, ['--validate-only']));
		expect(readFileSync(join(root, 'generated/catalog.json'), 'utf8')).toBe(catalog);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);

		expectBuildSuccess(await runBuild(root, ['--check']));
		rmSync(join(root, 'generated'), { recursive: true });
		expectBuildSuccess(await runBuild(root));
		expect(readFileSync(join(root, 'generated/catalog.json'), 'utf8')).toBe(catalog);
		expect(readCatalog(join(root, 'generated')).catalog).toEqual(
			readCatalog(join(catalogRoot, 'generated')).catalog
		);
		mkdirSync(join(root, 'source/.tmp-catalog-build'));
		expectBuildSuccess(await runBuild(root, ['--clean']));
		expect(readFileSync(join(root, 'generated/catalog.json'), 'utf8')).toBe(catalog);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('rejects a stale artifact and removes temporary compiler input', async () => {
		const root = catalogCopy();
		writeFileSync(join(root, 'generated/catalog.json'), '{}\n');
		const result = await runBuild(root, ['--check']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('Generated catalog artifacts are stale');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	for (const kind of ['file', 'symlink'] as const) {
		test(`rejects a generated ${kind} before compilation`, async () => {
			const root = catalogCopy();
			rmSync(join(root, 'generated'), { recursive: true });
			if (kind === 'file') {
				writeFileSync(join(root, 'generated'), 'not a directory');
			} else {
				symlinkSync(join(root, 'source'), join(root, 'generated'), 'dir');
			}
			const result = await runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain('generated must be a regular directory');
		});
	}

	test('rejects a configured CUE binary with the wrong version and cleans temporary input', async () => {
		const root = catalogCopy();
		const result = await runBuild(root, ['--validate-only'], { CUE_BIN: '/bin/true' });
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('CUE_BIN must select CUE v0.18.1');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('accepts a configured CUE binary only at the pinned version', async () => {
		const root = catalogCopy();
		expectBuildSuccess(await runBuild(root, ['--validate-only']));
		const cue = pinnedCuePath();
		expect(cue).toBeTruthy();
		expectBuildSuccess(await runBuild(root, ['--validate-only'], { CUE_BIN: cue }));
	});

	test('ignores a stale cached CUE binary when a pinned system binary exists', async () => {
		const root = catalogCopy();
		expectBuildSuccess(await runBuild(root, ['--validate-only']));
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
			await runBuild(root, ['--validate-only'], {
				PATH: pathBin,
				STOGAS_CATALOG_TOOL_CACHE_DIR: cache
			})
		);
	});

	test('rejects a Go installation that does not produce the pinned CUE version', async () => {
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

		const result = await runBuild(root, ['--validate-only'], {
			PATH: pathBin,
			STOGAS_CATALOG_TOOL_CACHE_DIR: cache
		});
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('Installed CUE does not match v0.18.1');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('uses a successful pinned CUE installation from Go', async () => {
		const root = catalogCopy();
		expectBuildSuccess(await runBuild(root, ['--validate-only']));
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

		const result = await runBuild(root, ['--validate-only'], {
			PATH: pathBin,
			REAL_CUE: pinnedCue,
			STOGAS_CATALOG_TOOL_CACHE_DIR: cache
		});
		expectBuildSuccess(result);
		expect(existsSync(join(cache, 'cue/v0.18.1/cue'))).toBe(true);
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	test('fails cleanly when neither CUE nor Go is available', async () => {
		const root = catalogCopy();
		const tools = join(dirname(root), 'missing-cue-tools');
		const cache = join(tools, 'cache');
		const pathBin = join(tools, 'path');
		mkdirSync(pathBin, { recursive: true });
		symlinkSync(installedNodePath(), join(pathBin, 'node'));

		const result = await runBuild(root, ['--validate-only'], {
			PATH: pathBin,
			STOGAS_CATALOG_TOOL_CACHE_DIR: cache
		});
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('CUE is required');
		expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
	});

	const standard = '  openai-gpt-5.6-sol:\n';
	for (const fixture of [
		...['Unknown', 'openai'].map((format) => ({
			name: `noncanonical Azure model format ${JSON.stringify(format)}`,
			path: 'providers/azure/deployments/gpt-5.6-sol.yaml',
			from: 'modelFormat: OpenAI',
			to: `modelFormat: ${JSON.stringify(format)}`,
			error: 'modelFormat'
		})),
		{
			name: 'unknown document format property',
			path: 'providers/openai/routes/openai-chat-completions.yaml',
			from: '\ndocumentFormats:',
			to: '\ndocumentFormats:\n  unknown: true',
			error: 'unknown'
		},
		{
			name: 'provider-owned document formats',
			path: 'providers/openai/provider.yaml',
			from: '\nname: OpenAI',
			to: '\nname: OpenAI\ndocumentFormats: { extensions: [], mediaTypes: [] }',
			error: 'documentFormats'
		},
		{
			name: 'Azure upstream fields on an OpenAI deployment',
			path: deploymentsFile,
			from: '{ model: gpt-5.6-sol }',
			to: '{ model: gpt-5.6-sol, modelFormat: OpenAI }',
			error: 'modelFormat'
		},
		{
			name: "a route of another provider than the deployment's directory",
			path: deploymentsFile,
			from: 'routeIds: [openai-chat-completions, openai-responses]',
			to: 'routeIds: [openai-chat-completions, anthropic-messages]',
			error: 'route anthropic-messages belongs to anthropic, not openai'
		},
		{
			name: 'deployment that adds a document format',
			path: deploymentsFile,
			from: standard,
			to: `${standard}    documentFormats: { extensions: ['.zzz'], mediaTypes: ['application/x-zzz'] }\n`,
			error: 'may only remove a format'
		},
		{
			name: 'deployment that adds a capability',
			path: deploymentsFile,
			from: standard,
			to: `${standard}    capabilities: { streaming: true }\n`,
			error: 'streaming'
		},
		{
			name: 'empty group name',
			path: groupsFile,
			from: 'gpt-oss: { name: gpt-oss,',
			to: "gpt-oss: { name: '',",
			error: 'name'
		},
		{
			name: 'a note on a model',
			path: 'authors/affine/models/affine-i-9b.yaml',
			from: '\nreleaseDate:',
			to: '\nnote: Readers need this sentence.\nreleaseDate:',
			error: 'note'
		},
		{
			name: 'group of an unknown type',
			path: groupsFile,
			from: 'gpt-oss: { name: gpt-oss, type: family }',
			to: 'gpt-oss: { name: gpt-oss, type: series }',
			error: 'type'
		},
		{
			name: 'group execution facts',
			path: groupsFile,
			from: 'gpt-oss: {',
			to: 'gpt-oss: { dataHandling: { zeroDataRetention: true },',
			error: 'dataHandling'
		},
		{
			name: 'legacy provider moderation field',
			path: 'providers/anthropic/provider.yaml',
			from: '\ncompanyId:',
			to: '\nmoderated: true\ncompanyId:',
			error: 'moderated'
		},
		{
			name: 'a fact of a service that is not about data handling',
			path: 'providers/openai/provider.yaml',
			from: '\n  api:\n',
			to: '\n  api:\n    batch: true\n',
			error: 'batch'
		},
		{
			name: 'an unknown data handling fact of a service',
			path: 'providers/openai/provider.yaml',
			from: '\n      trainingUse: false\n',
			to: '\n      trainingUse: false\n      moderated: true\n',
			error: 'moderated'
		},
		{
			name: 'a data handling fact that neither a service nor its routes state',
			path: 'providers/openai/provider.yaml',
			from: '\n      trainingUse: false\n',
			to: '\n',
			error: 'trainingUse'
		},
		{
			name: 'legacy route moderation field',
			path: 'providers/openai/routes/openai-responses.yaml',
			from: '\nhostedTools:',
			to: '\nmoderated: true\nhostedTools:',
			error: 'moderated'
		},
		{
			name: 'token rate without a short prompt price',
			path: deploymentsFile,
			from: "input_tokens: { per_1m_tokens: '5', ",
			to: 'input_tokens: { ',
			error: 'per_1m_tokens'
		},
		{
			name: 'a deployment without the price of its input',
			path: 'providers/chutes/deployments/deepseek-v4-pro-unversioned.yaml',
			from: "      input_tokens: { per_1m_tokens: '1.6' }\n",
			to: '',
			error: 'input_tokens'
		},
		{
			name: 'a deployment without the price of its output',
			path: 'providers/chutes/deployments/deepseek-v4-pro-unversioned.yaml',
			from: "      output_tokens: { per_1m_tokens: '3.2' }\n",
			to: '',
			error: 'output_tokens'
		},
		{
			name: 'a deployment without any price, unless it says that none is published',
			path: 'providers/chutes/deployments/deepseek-v4-pro-unversioned.yaml',
			from: / {4}pricing:\n( {6}.*\n)+/,
			to: '',
			error: 'pricing'
		},
		{
			name: 'US dollars as a currency, which a price without one already means',
			path: 'providers/chutes/deployments/deepseek-v4-pro-unversioned.yaml',
			from: '    pricing:\n',
			to: '    pricing:\n      currency: USD\n',
			error: 'currency'
		},
		{
			name: 'a multiple of prices that the file does not share',
			path: deploymentsFile,
			from: / {2}pricing:\n( {4}.*\n)+/,
			to: '',
			error: 'priceMultiplier, and shared states no prices'
		},
		{
			name: 'token rate with an unknown prompt size key',
			path: deploymentsFile,
			from: "per_1m_tokens_context_gt_272k: '10'",
			to: "per_1m_tokens_context_lte_272k: '10'",
			error: 'per_1m_tokens_context_lte_272k'
		},
		{
			name: 'legacy deployment moderation field',
			path: deploymentsFile,
			from: standard,
			to: `${standard}    moderated: true\n`,
			error: 'moderated'
		}
	]) {
		test(`rejects ${fixture.name} through the closed CUE schema`, async () => {
			const root = catalogCopy();
			replaceSource(root, fixture.path, fixture.from, fixture.to);
			const result = await runBuild(root, ['--validate-only']);
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain(fixture.error);
			expect(existsSync(join(root, 'source/.tmp-catalog-build'))).toBe(false);
		});
	}

	/** A period of the standard deployment, before every period of the real catalog, so that each state here differs by this one alone. */
	const withPeriod = (deployment: string, set: string, name = 'October input discount') =>
		`${deployment}    periods:\n      - { name: '${name}', start: 2026-10-01T00:00:00Z, end: 2026-11-01T00:00:00Z, set: ${set} }\n`;
	const datedPrice = (price: string, name?: string) =>
		withPeriod(standard, `{ pricing: { input_tokens: { per_1m_tokens: '${price}' } } }`, name);

	test(
		'rewrites only the part of a changed record and removes every file of no part',
		async () => {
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
			replaceSource(root, deploymentsFile, standard, datedPrice('2'));
			expect((await runBuild(root, ['--check'])).output).toContain(
				'Generated catalog artifacts are stale'
			);
			expectBuildSuccess(await runBuild(root));
			const after = partNames();
			// The part that holds the record, and the chain hashes that its price is in.
			expect(after.filter((name) => !before.includes(name))).toHaveLength(2);
			expect(before.filter((name) => !after.includes(name))).toHaveLength(2);
			for (const { sha512, size } of catalogFiles(readCatalog(generated).root)) {
				const bytes = readFileSync(join(partsPath, `${sha512}.json`));
				expect(createHash('sha512').update(bytes).digest('hex')).toBe(sha512);
				expect(bytes.byteLength).toBe(size);
			}
			expectBuildSuccess(await runBuild(root, ['--check']));

			const partPath = join(partsPath, after[0]!);
			const part = readFileSync(partPath, 'utf8');
			writeFileSync(partPath, part.replace('"schema"', '"schema" '));
			expect((await runBuild(root, ['--check'])).output).toContain(
				'Generated catalog artifacts are stale'
			);
			writeFileSync(partPath, part);
			expectBuildSuccess(await runBuild(root, ['--check']));
			// Files of no part, and those of an older format, fail the check, and a build removes them.
			for (const stray of [
				join(partsPath, `${'0'.repeat(64)}.json`),
				join(generated, 'catalog.runtime.json'),
				join(generated, 'catalog.public.parts/part.json')
			]) {
				mkdirSync(dirname(stray), { recursive: true });
				writeFileSync(stray, '{}');
				expect((await runBuild(root, ['--check'])).output).toContain(
					'Generated catalog artifacts are stale'
				);
			}
			expectBuildSuccess(await runBuild(root));
			expect(readdirSync(generated).sort()).toEqual(['catalog.json', 'catalog.parts']);
			expect(partNames()).toEqual(after);
			expectBuildSuccess(await runBuild(root, ['--check']));
		},
		10 * BUILD_TIMEOUT_MS
	);

	test('compiles a dated period from source into the schedule', async () => {
		const root = catalogCopy();
		replaceSource(root, deploymentsFile, standard, datedPrice('2'));
		expectBuildSuccess(await runBuild(root));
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
		expect(during!.deployments![id]!.pricing.input_tokens.per_1m_tokens).toBe('2');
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

	test('compiles a dated period that withdraws an account option', async () => {
		const root = catalogCopy();
		const id = 'azure-gpt-5.6-terra';
		replaceSource(
			root,
			'providers/azure/deployments/gpt-5.6-terra.yaml',
			`  ${id}:\n`,
			withPeriod(
				`  ${id}:\n`,
				'{ accountOptions: { modified-abuse-monitoring: false } }',
				'Option withdrawn'
			)
		);
		expectBuildSuccess(await runBuild(root));
		const { catalog } = readCatalog(join(root, 'generated'));
		const record = (graph: typeof catalog.graph) => graph.deployments![id]!;
		const state = catalog.schedule.find(({ start }) => start === '2026-10-01T00:00:00Z')!;
		expect(record(catalog.graph).accountOptions).toContain('modified-abuse-monitoring');
		expect(record(state.graph).accountOptions).not.toContain('modified-abuse-monitoring');
		const chains = readGeneratedChains({ directory: join(root, 'generated') });
		const changed = chains.schedule.find(({ start }) => start === state.start)!.graph;
		expect(changed[id]!['azure-responses']).not.toBe(chains.graph[id]!['azure-responses']);
	});

	test('rejects a dated period without a name', async () => {
		const root = catalogCopy();
		replaceSource(root, deploymentsFile, standard, datedPrice('2', ''));
		const result = await runBuild(root, ['--validate-only']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('name');
	});

	test('rejects a dated state that the closed CUE schema rejects', async () => {
		const root = catalogCopy();
		replaceSource(root, deploymentsFile, standard, datedPrice('free'));
		const result = await runBuild(root, ['--validate-only']);
		expect(result.exitCode).not.toBe(0);
		expect(result.output).toContain('The catalog state from 2026-10-01T00:00:00Z is invalid');
		expect(result.output).toContain('per_1m_tokens');
	});
});
