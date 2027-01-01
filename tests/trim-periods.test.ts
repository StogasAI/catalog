import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
	cpSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { buildCatalog } from '../source/scripts/build.mjs';
import { chainHashes } from '../source/scripts/chain-hashes.mjs';
import { sourceGraph } from '../source/scripts/source-files.mjs';
import { trimPeriods } from '../source/scripts/trim-periods.mjs';

// Each case compiles the whole catalog twice.
setDefaultTimeout(60_000);

const catalogRoot = fileURLToPath(new URL('..', import.meta.url));
// Before every period of the source, so that only those which a case adds are over.
const AT = Date.parse('2026-10-15T00:00:00Z');
const DEPLOYMENTS = 'providers/openai/deployments/gpt-5.6-sol.yaml';
const MODEL = 'authors/openai/models/gpt-5.6-sol.yaml';
const PROVIDER = 'providers/openai/provider.yaml';

type Edit = readonly [path: string, from: string, to: string];

/** The source files with a text in place of another, which its file holds once. */
function sourceWith(edits: readonly Edit[], directory = join(catalogRoot, 'source/data')) {
	const files = new Map(
		readdirSync(directory, { recursive: true })
			.map(String)
			.filter((path) => path.endsWith('.yaml'))
			.sort()
			.map((path) => [path, readFileSync(join(directory, path), 'utf8')])
	);
	for (const [path, from, to] of edits) {
		const parts = files.get(path)!.split(from);
		if (parts.length !== 2) throw new Error(`${path} must hold this once:\n${from}`);
		files.set(path, parts.join(to));
	}
	return files;
}

/** The hashes of the chains that a gateway records: now, and those that change on each later date. */
function chainsFrom(files: ReadonlyMap<string, string>, at: number) {
	const facts = new Map([...files].map(([path, text]) => [path, parse(text)]));
	const { graph, schedule } = chainHashes(buildCatalog(sourceGraph(facts).source));
	const started = schedule.filter(({ start }) => Date.parse(start) <= at);
	return {
		now: Object.assign({}, graph, ...started.map((entry) => entry.graph)),
		later: schedule.slice(started.length)
	};
}

// What providers announced, as [file, text before it, periods, text once the periods are over].
const announced = [
	// A list with a price that lasts, a promotion that has ended and one that runs. What stands above
	// the list tells of all of them, so it goes with the last one.
	[
		DEPLOYMENTS,
		`    output_tokens: { per_1m_tokens: '30', per_1m_tokens_context_gt_272k: '45' }
`,
		`  # OpenAI's three announcements.
  periods:
    - name: Cheaper output
      start: 2026-10-01T00:00:00Z
      set:
        pricing:
          output_tokens: { per_1m_tokens: '28' }
    - name: September price
      start: 2026-09-01T00:00:00Z
      end: 2026-10-01T00:00:00Z
      set:
        pricing:
          input_tokens: { per_1m_tokens: '4' }
    # Longer than the one in September.
    - name: October price
      start: 2026-10-01T00:00:00Z
      end: 2026-11-15T00:00:00Z
      set:
        pricing:
          input_tokens: { per_1m_tokens: '3' }
`,
		`    output_tokens: { per_1m_tokens: '28', per_1m_tokens_context_gt_272k: '45' }
  # OpenAI's three announcements.
  periods:
    # Longer than the one in September.
    - name: October price
      start: 2026-10-01T00:00:00Z
      end: 2026-11-15T00:00:00Z
      set:
        pricing:
          input_tokens: { per_1m_tokens: '3' }
`
	],
	// The one period of a deployment that costs a multiple of the shared prices.
	[
		DEPLOYMENTS,
		`    upstream: { serviceTier: fast }
    priceMultiplier: '2'
`,
		`    # Fast cost as much as Standard in its first week.
    periods:
      - name: Launch week
        start: 2026-08-01T00:00:00Z
        end: 2026-08-08T00:00:00Z
        set: { pricing: { input_tokens: { per_1m_tokens: '5' } } }
`,
		`    upstream: { serviceTier: fast }
    priceMultiplier: '2'
`
	],
	// A model that gains a fact and changes two.
	[
		MODEL,
		`  asyncTools: false
`,
		`periods:
  - name: October update
    start: 2026-10-10T00:00:00Z
    set:
      promptCacheMinimumTokens: 512
      capabilities: { videoRead: true }
      reasoningDefault: low
`,
		`  asyncTools: false
  videoRead: true
`
	],
	// A service, whose periods are those of each of its routes. A list changes as a whole.
	[
		PROVIDER,
		`      certifications: [soc2-type2, iso-27001, iso-27017, iso-27018, iso-27701]
`,
		`    periods:
      - name: New audits
        start: 2026-10-10T00:00:00Z
        set: { dataHandling: { storageLocation: US, certifications: [soc2-type2, iso-27001] } }
`,
		`      certifications: [soc2-type2, iso-27001]
`
	]
] as const;
const stated = announced.map(([path, text, periods]): Edit => [path, text, text + periods]);
/** The other lines that lasting changes of a case replace. */
const replaced: Edit[] = [
	[MODEL, 'promptCacheMinimumTokens: 1024', 'promptCacheMinimumTokens: 512'],
	[MODEL, 'reasoningDefault: medium', 'reasoningDefault: low'],
	[PROVIDER, 'storageLocation: unknown', 'storageLocation: US']
];

describe('trimming the periods that are over', () => {
	test('leaves the source as a person would write it, and every chain with its hash', async () => {
		const source = sourceWith(stated);
		const { files, over } = await trimPeriods(source, AT);
		const expected = sourceWith([
			...announced.map(([path, text, , trimmed]): Edit => [path, text, trimmed]),
			...replaced
		]);
		for (const path of [DEPLOYMENTS, MODEL, PROVIDER])
			expect(files.get(path), path).toBe(expected.get(path)!);
		expect(files.size).toBe(3);
		expect(over.sort()).toEqual([
			`${MODEL}: "October update" started 2026-10-10T00:00:00Z and has no end`,
			`${DEPLOYMENTS}: "Cheaper output" started 2026-10-01T00:00:00Z and has no end`,
			`${DEPLOYMENTS}: "Launch week" ended 2026-08-08T00:00:00Z`,
			`${DEPLOYMENTS}: "September price" ended 2026-10-01T00:00:00Z`,
			`${PROVIDER}: "New audits" started 2026-10-10T00:00:00Z and has no end`
		]);
		const chains = chainsFrom(source, AT);
		expect(chains.later[0]!.start).toBe('2026-11-15T00:00:00Z');
		expect(chainsFrom(expected, AT)).toEqual(chains);
		// The chains of the dates before are others, so equal hashes say something.
		expect(chainsFrom(source, Date.parse('2026-09-02T00:00:00Z')).now).not.toEqual(chains.now);
		// Nothing is over any more.
		expect(await trimPeriods(expected, AT)).toEqual({ files: new Map(), over: [] });
	});

	test.each([
		// A deployment costs a multiple of the shared prices or a list of its own, never both.
		[
			'openai-gpt-5.6-sol-fast',
			`input_tokens: { per_1m_tokens: '12' }`,
			`the source does not build: ${DEPLOYMENTS}: openai-gpt-5.6-sol-fast states both pricing and priceMultiplier`
		],
		// Its own list takes the place of the shared one, whose price of 12-hour cache writes this one
		// leaves out.
		[
			'openai-gpt-5.6-sol-pro',
			`input_tokens: { per_1m_tokens: '6' }, cached_input_tokens: { per_1m_tokens: '0.6' }, output_tokens: { per_1m_tokens: '36' }`,
			'the catalog would state other facts.'
		]
	])('changes nothing when a person has to say what %s costs', async (id, prices, reason) => {
		const period = `
    periods:
      - name: Dearer
        start: 2026-10-01T00:00:00Z
        set: { pricing: { ${prices} } }`;
		const source = sourceWith([[DEPLOYMENTS, `  ${id}:`, `  ${id}:${period}`]]);
		await expect(trimPeriods(source, AT)).rejects.toThrow(
			`No file changed. Without the periods below, ${reason}\n${DEPLOYMENTS}: "Dearer" started 2026-10-01T00:00:00Z and has no end`
		);
	});

	describe('on its command line', () => {
		const parent = mkdtempSync(join(tmpdir(), 'stogas-catalog-trim-'));
		afterAll(() => rmSync(parent, { force: true, recursive: true }));
		cpSync(join(catalogRoot, 'source'), join(parent, 'source'), {
			recursive: true,
			filter: (path) => !path.includes('.tmp-')
		});
		for (const name of ['.prettierrc.json', 'node_modules'])
			symlinkSync(join(catalogRoot, name), join(parent, name));
		const data = join(parent, 'source/data');
		const trim = async () => {
			const clock = `data:text/javascript,Date.now=()=>${AT}`;
			const command = Bun.spawn({
				cmd: ['node', '--import', clock, 'source/scripts/trim-periods.mjs'],
				cwd: parent,
				stderr: 'pipe',
				stdout: 'pipe'
			});
			const [output, error] = await Promise.all([command.stdout.text(), command.stderr.text()]);
			return { code: await command.exited, error, output };
		};

		test('writes the files that change and names the periods', async () => {
			const [path, text, periods] = announced[1];
			const source = readFileSync(join(data, path), 'utf8');
			writeFileSync(join(data, path), source.replace(text, text + periods));
			expect(await trim()).toEqual({
				code: 0,
				error: '',
				output: `Trimmed these periods:\n${path}: "Launch week" ended 2026-08-08T00:00:00Z\n`
			});
			expect(sourceWith([], data)).toEqual(sourceWith([]));
			expect(await trim()).toEqual({ code: 0, error: '', output: 'No period is over.\n' });
		});
	});
});
