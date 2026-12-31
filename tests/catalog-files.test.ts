import { describe, expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalJson } from '../source/scripts/canonical-json.mjs';
import {
	CATALOG_CHAINS_LIMIT,
	CATALOG_CHAINS_SCHEMA,
	CATALOG_PART_LIMIT,
	CATALOG_PART_SCHEMA,
	CATALOG_SCHEMA,
	SHARED_FACTS,
	WHOLE_KINDS,
	assembleCatalog,
	catalogOfRecords,
	isRetired,
	openCatalogRoot,
	partRecords,
	partsInEffect,
	partsOfRecords,
	retiredFrom,
	type CatalogChains,
	type CatalogPart,
	type CatalogRoot,
	type CatalogRootFile
} from '../source/scripts/catalog-files.mjs';
import { PART_BYTES, partitionCatalog, retirementDates } from '../source/scripts/catalog-parts.mjs';
import { chainHashes } from '../source/scripts/chain-hashes.mjs';
import { catalogAt } from '../source/scripts/schedule.mjs';
import { catalogFileList } from '../source/scripts/release-format.mjs';
import type { Locations } from '../source/scripts/locations.mjs';
import { catalog as built } from './generated-catalog';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Catalog JSON of any shape, which these tests read and change in place.
type Nodes = Record<string, Record<string, any>>;
type Source = {
	locations: Locations;
	companies: Record<string, { name: string; headquarteredCountry: string }>;
	graph: Record<string, Nodes>;
	schedule: { start: string; graph: Record<string, Nodes> }[];
	periods: object[];
};
const mib = 1024 * 1024;
const day = (index: number) => new Date(Date.UTC(2027, 0, 1 + index)).toISOString().slice(0, 10);

/** The checkout's catalog, as the build partitions it. */
function source(): Source {
	return structuredClone({
		locations: built.locations,
		companies: built.companies,
		graph: built.graph,
		schedule: built.schedule,
		periods: built.periods
	});
}

/** The checkout's catalog with `copies` providers in place of each of its own. */
function scaled(copies: number): Source {
	const catalog = source();
	const { deployments, providers, routes } = built.graph;
	for (let index = 1; index < copies; index++) {
		const copy = `copy-${index}`;
		for (const [id, provider] of Object.entries(providers!))
			catalog.graph.providers![`${id}-${copy}`] = provider;
		for (const [id, route] of Object.entries(routes!))
			catalog.graph.routes![`${id}-${copy}`] = {
				...route,
				providerId: `${route.providerId}-${copy}`
			};
		for (const [id, deployment] of Object.entries(deployments!))
			catalog.graph.deployments![`${id}-${copy}`] = {
				...deployment,
				routes: Object.fromEntries(
					Object.entries(deployment.routes).map(([routeId, served]) => [
						`${routeId}-${copy}`,
						served
					])
				)
			};
	}
	return catalog;
}

/**
 * `count` deployments of one model, of about `bytes` each, spread over 40 providers, each retiring
 * on the date that `date` gives it.
 */
function synthetic(
	count: number,
	bytes = 1500,
	date: (index: number) => string | null = () => null
): Source {
	const providers = Array.from({ length: 40 }, (_, index) => index);
	return {
		locations: { world: { name: 'World', kind: 'world', parentIds: [] } },
		companies: {},
		graph: {
			authors: { author: { aliases: [], name: 'Author' } },
			groups: {},
			models: {
				model: {
					aliases: [],
					authorId: 'author',
					groupIds: [],
					name: 'Model',
					releaseDate: '2026-01-01'
				}
			},
			providers: Object.fromEntries(
				providers.map((index) => [
					`provider-${index}`,
					{ accountOptions: [], aliases: [], name: `Provider ${index}` }
				])
			),
			routes: Object.fromEntries(
				providers.map((index) => [
					`route-${index}`,
					{
						interface: 'responses',
						providerId: `provider-${index}`,
						stogasByok: true,
						stogasManaged: false
					}
				])
			),
			deployments: Object.fromEntries(
				Array.from({ length: count }, (_, index) => [
					`deployment-${index}`,
					{
						modelId: 'model',
						retirementDate: date(index),
						stogasByok: true,
						stogasManaged: false,
						routes: {
							[`route-${index % providers.length}`]: {
								accountOptions: [],
								extendedPromptCaching: 'x'.repeat(bytes)
							}
						}
					}
				])
			)
		},
		schedule: [],
		periods: []
	};
}

type Served = Record<string, unknown> & { routes: Record<string, Record<string, unknown>> };

/** The root and parts that a reader gets from their files. */
function files({ root, parts }: { root: object; parts: { json: string }[] }) {
	const file = canonicalJson(root);
	return {
		root: openCatalogRoot(JSON.parse(file), Buffer.byteLength(file)),
		parts: parts.map(({ json }) => JSON.parse(json) as CatalogPart)
	};
}

/**
 * The locations, companies, graph, schedule and periods of a catalog, as canonical JSON, without
 * the root's summaries.
 */
function whole({ locations, companies, graph, schedule, periods }: Source) {
	return canonicalJson({
		locations,
		companies,
		graph,
		schedule: schedule.map(({ start, graph: changed }) => ({ start, graph: changed })),
		periods
	});
}

function digests(catalog: Source) {
	return partitionCatalog(catalog).parts.map(({ sha512 }) => sha512);
}

/** The deployments that each part holds. */
function deploymentsOf(parts: CatalogPart[]) {
	return parts.map((part) => Object.keys(part.graph.deployments ?? {}));
}

describe('catalog parts', () => {
	test('share the version of the root’s schema, which alone says whether a reader reads them', () => {
		const version = /^stogas\.catalog\.(v[1-9][0-9]*)$/.exec(CATALOG_SCHEMA)?.[1];
		expect(version).toBeDefined();
		expect(CATALOG_PART_SCHEMA).toBe(`stogas.catalog.part.${version}`);
		expect(CATALOG_CHAINS_SCHEMA).toBe(`stogas.catalog.chains.${version}`);
	});

	test('name each part by the SHA-512 and size of its exact bytes, and its latest date', () => {
		const catalog = synthetic(3000, 1500, (index) => (index % 3 ? null : day(index % 400)));
		const partitioned = partitionCatalog(catalog);
		const { root, parts } = files(partitioned);
		expect(partitioned.parts.length).toBeGreaterThan(10);
		partitioned.parts.forEach((part, index) => {
			expect(part.sha512).toBe(createHash('sha512').update(part.json).digest('hex'));
			expect(part.size).toBe(Buffer.byteLength(part.json));
			expect(root.parts[index]).toEqual({
				sha512: part.sha512,
				size: part.size,
				through: root.parts[index]!.through,
				stogasByok: true,
				stogasManaged: false
			});
		});
		deploymentsOf(parts).forEach((ids, index) => {
			const dates = ids.map((id) => catalog.graph.deployments![id]!.retirementDate);
			expect(root.parts[index]!.through).toBe(
				dates.length && !dates.includes(null) ? dates.sort().at(-1) : null
			);
		});
	});

	test('rebuild the build’s exact files from the catalog that they assemble to', () => {
		const { root, parts, chains } = partitionCatalog(source());
		expect(canonicalJson(root)).toBe(readFileSync('generated/catalog.json', 'utf8'));
		for (const { json, sha512 } of [...parts, chains])
			expect(json).toBe(readFileSync(`generated/catalog.parts/${sha512}.json`, 'utf8'));
	});

	test('are listed in the root with their deployments, which a reader summarizes by ID', () => {
		const catalog = source();
		const partitioned = partitionCatalog(catalog);
		const listed: CatalogRootFile = JSON.parse(canonicalJson(partitioned.root));
		const { root, parts } = files(partitioned);
		expect(listed.summaries).not.toHaveProperty('deployments');
		const { deployments } = root.summaries;
		const ids: string[] = [];
		listed.parts.forEach(({ deployments: lists }, part) => {
			// Those with the same routes and retirement date are in one list, by model.
			const shared = lists.map(({ models: _, ...facts }) => canonicalJson(facts));
			expect(new Set(shared).size).toBe(shared.length);
			for (const { models, retirementDate, routeIds } of lists) {
				expect(routeIds).toEqual(routeIds.toSorted());
				for (const [modelId, of] of Object.entries(models)) {
					expect(of.length).toBeGreaterThan(0);
					expect(of).toEqual(of.toSorted());
					for (const id of of) {
						expect(deployments[id]).toEqual({
							part,
							modelId,
							routeIds,
							...(retirementDate && { retirementDate })
						});
						// A model's deployments in one list share a summary, however many there are.
						expect(deployments[id]).toBe(deployments[of[0]!]!);
						ids.push(id);
					}
				}
			}
		});
		expect(ids.toSorted()).toEqual(Object.keys(catalog.graph.deployments!));
		expect(Object.keys(deployments).toSorted()).toEqual(ids.toSorted());
		deploymentsOf(parts).forEach((held, part) => {
			for (const id of held) expect(deployments[id]!.part).toBe(part);
		});
		for (const [id, record] of Object.entries(catalog.graph.deployments!)) {
			expect(deployments[id]!.retirementDate ?? null).toBe(record.retirementDate);
			expect(deployments[id]!.routeIds).toEqual(Object.keys(record.routes).sort());
		}
	});

	test('hold each distinct fact of their deployments once, which a reader puts back', () => {
		const { root, parts } = files(partitionCatalog(source()));
		for (const { facts, graph, schedule } of parts) {
			expect(Object.keys(facts).sort()).toEqual([...SHARED_FACTS]);
			const named = Object.fromEntries(SHARED_FACTS.map((field) => [field, new Set<number>()]));
			for (const state of [graph, ...schedule.map(({ graph }) => graph)])
				for (const deployment of Object.values(state.deployments ?? {}))
					for (const record of [deployment, ...Object.values((deployment as Served).routes)])
						for (const field of SHARED_FACTS)
							if (Object.hasOwn(record, field)) named[field]!.add(record[field] as number);
			for (const field of SHARED_FACTS) {
				const values = facts[field].map((value) => canonicalJson(value));
				expect(new Set(values).size).toBe(values.length);
				// Every value serves a record, and every record names a value.
				expect([...named[field]!].sort((a, b) => a - b)).toEqual([...values.keys()]);
			}
		}
		// Each record gets its value back, which records that share it share too.
		const { graph } = assembleCatalog<Source>(root, parts);
		expect(canonicalJson(graph.deployments)).toBe(canonicalJson(built.graph.deployments));
		const [first, second] = ['openai-gpt-5.6-sol', 'openai-gpt-5.6-terra'].map(
			(id) => graph.deployments![id]!.routes['openai-responses']
		);
		expect(first.dataHandling).toBe(second.dataHandling);
		// A part read twice gives the same records, so a reader keeps what it derived from one.
		expect(assembleCatalog<Source>(root, parts).graph.deployments!['openai-gpt-5.6-sol']).toBe(
			graph.deployments!['openai-gpt-5.6-sol']!
		);
	});

	test('assemble to exactly the whole catalog, in the order of the IDs, at every scale', () => {
		for (const copies of [1, 10, 30]) {
			const catalog = scaled(copies);
			const partitioned = partitionCatalog(catalog);
			expect(partitioned.parts.every(({ size }) => size <= CATALOG_PART_LIMIT)).toBe(true);
			const { root, parts } = files(partitioned);
			const assembled = assembleCatalog<Source>(root, parts);
			expect(whole(assembled)).toBe(whole(catalog));
			for (const kind of ['models', 'routes', 'deployments'])
				expect(Object.keys(assembled.graph[kind]!)).toEqual(
					Object.keys(root.summaries[kind as 'models']).sort()
				);
		}
		const empty = synthetic(0);
		for (const kind of Object.keys(empty.graph)) empty.graph[kind] = {};
		const { root, parts } = files(partitionCatalog(empty));
		expect(parts).toEqual([]);
		expect(whole(assembleCatalog<Source>(root, parts))).toBe(whole(empty));
	}, 60_000);

	test('take their average size whatever the size of their records, within the limit', () => {
		for (const [count, bytes] of [
			[40_000, 300],
			[9000, 1500],
			[1200, 10_000]
		] as const) {
			const sizes = partitionCatalog(synthetic(count, bytes)).parts.map(({ size }) => size);
			const average = sizes.reduce((sum, size) => sum + size, 0) / sizes.length;
			expect(average).toBeGreaterThan(PART_BYTES * 0.6);
			expect(average).toBeLessThan(PART_BYTES * 1.4);
			expect(sizes.every((size) => size <= CATALOG_PART_LIMIT)).toBe(true);
		}
		// A record of the average size or more starts a part, and one over the limit fails.
		const { parts } = files(partitionCatalog(synthetic(3, 600_000)));
		expect(deploymentsOf(parts).map((ids) => ids.length)).toEqual([0, 1, 1, 1]);
		expect(() => partitionCatalog(synthetic(1, mib))).toThrow('the limit is 1048576');
	}, 60_000);

	test('keep each provider in consecutive parts', () => {
		const catalog = synthetic(9000);
		const { parts } = files(partitionCatalog(catalog));
		// A part's file lists records by ID, so its providers are sorted here.
		const order = deploymentsOf(parts).flatMap((ids) =>
			[
				...new Set(
					ids.map(
						(id) =>
							catalog.graph.routes![Object.keys(catalog.graph.deployments![id]!.routes)[0]!]!
								.providerId
					)
				)
			].sort()
		);
		const providers = [...new Set(order)];
		expect(providers).toHaveLength(40);
		for (const provider of providers) {
			const run = order.slice(order.indexOf(provider), order.lastIndexOf(provider) + 1);
			expect(run.every((each) => each === provider)).toBe(true);
		}
	});

	test('change only the parts around a changed, added or removed record', () => {
		const catalog = synthetic(4500);
		const before = new Set(digests(catalog));
		expect(before.size).toBeGreaterThan(20);
		const edits: ((copy: Source) => void)[] = [];
		for (let index = 50; index < 4500; index += 450) {
			const id = `deployment-${index}`;
			edits.push((copy) => {
				copy.graph.deployments![id]!.routes[`route-${index % 40}`].extendedPromptCaching =
					'changed';
			});
			edits.push((copy) => {
				copy.graph.deployments![`${id}-added`] = catalog.graph.deployments![id]!;
			});
			edits.push((copy) => {
				delete copy.graph.deployments![id];
			});
		}
		const changed = edits.map((edit) => {
			const copy = structuredClone(catalog);
			edit(copy);
			return digests(copy).filter((digest) => !before.has(digest)).length;
		});
		expect(Math.min(...changed)).toBe(1);
		expect(Math.max(...changed)).toBeLessThanOrEqual(2);
		expect(changed.filter((count) => count > 1).length).toBeLessThanOrEqual(changed.length / 10);
	}, 60_000);

	test('hold records without a date first and the others by date, never together', () => {
		const catalog = synthetic(6000, 1500, (index) => (index % 2 ? day(index % 300) : null));
		const { root, parts } = files(partitionCatalog(catalog));
		const dates = deploymentsOf(parts).map((ids) =>
			ids.map((id) => catalog.graph.deployments![id]!.retirementDate as string | null)
		);
		const undated = dates.filter((part) => part.every((date) => date === null)).length;
		expect(undated).toBeGreaterThan(5);
		expect(dates.slice(0, undated).flat().includes(null)).toBe(true);
		const later = dates.slice(undated);
		expect(later.length).toBeGreaterThan(5);
		later.forEach((part, index) => {
			expect(part.includes(null)).toBe(false);
			if (index) expect(part.sort()[0]! >= later[index - 1]!.sort().at(-1)!).toBe(true);
		});
		// The model and the routes have undated deployments, so they never retire.
		expect(root.summaries.models.model!.part).toBeLessThan(undated);
		expect(root.parts.slice(undated).every(({ through }) => through !== null)).toBe(true);
	});

	test('keep every earlier part when records that retire later join', () => {
		const later = new Set(digests(synthetic(3600, 1500, day)));
		const { parts } = partitionCatalog(synthetic(3000, 1500, day));
		// Only the parts with the model or a route change, because these now retire later.
		const kept = parts.filter(({ json }) => {
			const { graph } = JSON.parse(json) as CatalogPart;
			return !graph.models && !graph.routes;
		});
		expect(kept.length).toBeGreaterThan(parts.length * 0.9);
		expect(kept.every(({ sha512 }) => later.has(sha512))).toBe(true);
	});

	// A deployment that Stogas serves, because only served deployments have chain hashes, of a
	// model with a second served deployment, and that model's author.
	const served = Object.entries(built.graph.deployments!).filter(([, record]) => record.stogasByok);
	const [deploymentId, deployment] = served.find(([id, record]) =>
		served.some(([other, { modelId: of }]) => other !== id && of === record.modelId)
	)!;
	const modelId = deployment.modelId as string;
	const model = built.graph.models![modelId]!;
	const authorId = model.authorId as string;
	const author = built.graph.authors![authorId]!;
	const renamed = { ...model, name: 'Renamed' };
	const repriced = { ...deployment, pricing: {} };
	const renamedAuthor = { ...author, name: 'Renamed author' };
	/**
	 * The checkout's catalog with a renamed model and a repriced deployment from December, a renamed
	 * author from January, and all of them as they were from February, but for the price.
	 */
	function scheduled() {
		const catalog = source();
		catalog.schedule = [
			{
				start: '2026-12-01T00:00:00Z',
				graph: { models: { [modelId]: renamed }, deployments: { [deploymentId]: repriced } }
			},
			{ start: '2027-01-01T00:00:00Z', graph: { authors: { [authorId]: renamedAuthor } } },
			{
				start: '2027-02-01T00:00:00Z',
				graph: { models: { [modelId]: model }, authors: { [authorId]: author } }
			}
		];
		return catalog;
	}

	test('keep every start in the root and changes beside the parts that hold them', () => {
		const catalog = scheduled();
		const { root, parts } = files(partitionCatalog(catalog));
		const { authors, deployments, models } = root.summaries;
		const summary = models[modelId]!;
		expect(root.schedule).toEqual([
			{
				start: '2026-12-01T00:00:00Z',
				summaries: { models: { [modelId]: { ...summary, name: 'Renamed' } } }
			},
			{
				start: '2027-01-01T00:00:00Z',
				summaries: { authors: { [authorId]: { ...authors[authorId]!, name: 'Renamed author' } } }
			},
			{
				start: '2027-02-01T00:00:00Z',
				summaries: { authors: { [authorId]: authors[authorId] }, models: { [modelId]: summary } }
			}
		]);
		// A part lists only the dates that change its own records.
		const changes = (part: number, kind: 'deployments' | 'models', id: string) =>
			parts[part]!.schedule.flatMap(({ start, graph }) =>
				graph[kind]?.[id] ? [[start, graph[kind]![id]] as const] : []
			);
		expect(changes(summary.part, 'models', modelId)).toEqual([
			['2026-12-01T00:00:00Z', renamed],
			['2027-02-01T00:00:00Z', model]
		]);
		const { part } = deployments[deploymentId]!;
		const [[start, dated], ...rest] = changes(part, 'deployments', deploymentId) as [
			readonly [string, Nodes[string]]
		];
		expect([start, rest]).toEqual(['2026-12-01T00:00:00Z', []]);
		expect(parts[part]!.facts.pricing[dated.pricing as number]).toEqual({});
		for (const { schedule } of parts)
			expect(schedule.map(({ start }) => start)).not.toContain('2027-01-01T00:00:00Z');
		expect(whole(assembleCatalog<Source>(root, parts))).toBe(whole(catalog));
	});

	test('give the state at an instant from each change that has started', () => {
		const { root, parts } = files(partitionCatalog(scheduled()));
		const catalog = assembleCatalog<Source>(root, parts);
		const at = (time: string) => {
			const { authors, deployments, models } = catalogAt(catalog, Date.parse(time));
			return [models![modelId], authors![authorId], deployments![deploymentId]];
		};
		expect(at('2026-11-30T23:59:59Z')).toEqual([model, author, deployment]);
		expect(at('2026-12-01T00:00:00Z')).toEqual([renamed, author, repriced]);
		expect(at('2027-01-31T23:59:59Z')).toEqual([renamed, renamedAuthor, repriced]);
		expect(at('2027-02-01T00:00:00Z')).toEqual([model, author, repriced]);
	});

	test('leave the chain hashes to a file that only the gateway reads', () => {
		const catalog = scheduled();
		const { root, chains } = partitionCatalog(catalog);
		expect(root.chains).toEqual({
			sha512: createHash('sha512').update(chains.json).digest('hex'),
			size: Buffer.byteLength(chains.json)
		});
		const file: CatalogChains = JSON.parse(chains.json);
		expect(file).toEqual(chainHashes(catalog) as never);
		expect(file.schema).toBe(CATALOG_CHAINS_SCHEMA);
		expect(JSON.stringify(partitionCatalog(catalog).parts)).not.toContain('sha512:');
		// The renamed model is in the chain of each of its deployments, whose own records stay.
		const [december, january, february] = file.schedule;
		const renamedOnly = Object.entries(catalog.graph.deployments!).filter(
			([id, { modelId: of }]) => of === modelId && id !== deploymentId && file.graph[id]
		);
		expect(renamedOnly.length).toBeGreaterThan(0);
		for (const [id] of renamedOnly) {
			expect(december!.graph[id]).toBeDefined();
			expect(december!.graph[id]).not.toEqual(file.graph[id]!);
		}
		expect(Object.keys(january!.graph).length).toBeGreaterThan(Object.keys(december!.graph).length);
		expect(february!.start).toBe('2027-02-01T00:00:00Z');
		// The names return, and with them the hash of each chain that nothing else changed.
		for (const [id] of renamedOnly) expect(february!.graph[id]).toEqual(file.graph[id]!);
	});

	test('refuse parts that do not match their root', () => {
		const { root, parts } = files(partitionCatalog(scheduled()));
		const { part } = root.summaries.deployments[deploymentId]!;
		const modelPart = root.summaries.models[modelId]!.part;
		const assembling = (change: (copy: { root: CatalogRoot; parts: CatalogPart[] }) => unknown) => {
			const copy = structuredClone({ root, parts });
			change(copy);
			return () => assembleCatalog(copy.root, copy.parts);
		};
		const entry = (copy: { parts: CatalogPart[] }, index: number) =>
			copy.parts[index]!.schedule.find(({ start }) => start === '2026-12-01T00:00:00Z')!;
		// The deployments of a list share a summary, so a change to one gives it its own.
		const summarize = (root: CatalogRoot, change: object) => {
			const { deployments } = root.summaries;
			deployments[deploymentId] = { ...deployments[deploymentId]!, ...change };
		};
		expect(assembling(() => {})).not.toThrow();
		expect(assembling((copy) => copy.parts.pop())).toThrow('parts differ from the root');
		expect(assembling((copy) => (copy.root.schema = 'stogas.catalog.v8' as never))).toThrow(
			'root is invalid'
		);
		expect(assembling((copy) => (copy.parts[part]!.schema = 'other' as never))).toThrow(
			'part is invalid'
		);
		expect(
			assembling((copy) => delete (copy.parts[part]!.facts as object as Nodes).pricing)
		).toThrow('part is invalid');
		// A deployment that names a value which its part does not hold.
		for (const position of [-1, 1.5, 100_000, '0', null, 'length'])
			expect(
				assembling(
					(copy) =>
						((copy.parts[part]!.graph.deployments![deploymentId] as Nodes[string]).pricing =
							position)
				)
			).toThrow(`holds no pricing at ${JSON.stringify(position)}`);
		expect(
			assembling((copy) => {
				const file = copy.root.parts[part]!;
				file.stogasManaged = !file.stogasManaged;
			})
		).toThrow('is served in other ways');
		expect(assembling((copy) => delete copy.parts[part]!.graph.deployments![deploymentId])).toThrow(
			`The catalog parts omit deployments ${deploymentId}.`
		);
		expect(assembling(({ root }) => summarize(root, { part: part + 1 }))).toThrow(
			'is not in this part'
		);
		expect(
			assembling((copy) => (copy.parts[part]!.graph.authors = { [authorId]: author }) as never)
		).toThrow(`authors ${authorId} is not in this part`);
		expect(
			assembling(
				({ parts }) =>
					(parts[part]!.graph.deployments!.unknown = parts[part]!.graph.deployments![deploymentId]!)
			)
		).toThrow('deployments unknown is not in this part');
		expect(
			assembling(
				(copy) => (copy.parts[part]!.graph.deployments![deploymentId]!.modelId = 'another-model')
			)
		).toThrow('differs from its summary');
		expect(
			assembling(
				(copy) => (copy.parts[part]!.graph.deployments![deploymentId]!.routes = { another: {} })
			)
		).toThrow('differs from its summary');
		// A deployment's own date is the one that readers retire it by.
		expect(
			assembling(
				(copy) =>
					(copy.parts[part]!.graph.deployments![deploymentId]!.retirementDate = '2099-01-01')
			)
		).toThrow('differs from its summary');
		expect(assembling(({ root }) => summarize(root, { part: parts.length }))).toThrow(
			`deployments ${deploymentId} names no part of the root`
		);
		expect(
			assembling((copy) => (entry(copy, modelPart).graph.models![modelId]!.name = 'Other'))
		).toThrow('differs from its summary');
		expect(
			assembling(
				(copy) =>
					(copy.parts[modelPart]!.schedule = copy.parts[modelPart]!.schedule.filter(
						({ graph }) => !graph.models
					))
			)
		).toThrow(`The catalog parts omit a change of models ${modelId}.`);
		expect(assembling((copy) => (entry(copy, part).start = '2027-01-02T00:00:00Z'))).toThrow(
			'is not in the root'
		);
	});

	test('assemble the records of the parts read, beside every summary', () => {
		const catalog = synthetic(6000, 1500, (index) => (index % 2 ? day(index % 300) : null));
		const { root, parts } = files(partitionCatalog(catalog));
		const assembled = assembleCatalog(
			root,
			parts.map((part, index) => (index % 2 ? part : null))
		);
		expect(Object.keys(assembled.graph.deployments!)).toEqual(
			Object.entries(root.summaries.deployments)
				.flatMap(([id, { part }]) => (part % 2 ? [id] : []))
				.sort()
		);
		expect(assembled.read).toEqual(parts.flatMap((_, index) => (index % 2 ? [index] : [])));
		for (const id of Object.keys(assembled.graph.deployments!))
			expect(assembled.graph.deployments![id]).toEqual(catalog.graph.deployments![id]!);
		expect(assembled.summaries).toEqual(root.summaries);
		expect(assembled.graph.providers).toEqual(catalog.graph.providers!);
		expect(
			assembleCatalog<Source>(
				root,
				parts.map(() => null)
			).graph.deployments
		).toEqual({});
	});

	test('assemble the records that a reader keeps of each part, with their changes', () => {
		const { root, parts } = files(partitionCatalog(scheduled()));
		const entire = assembleCatalog<Source>(root, parts);
		const wanted: Record<string, string[]> = {
			deployments: [deploymentId],
			models: [modelId]
		};
		const pick = (graph: Source['graph']) =>
			Object.fromEntries(
				Object.entries(wanted).map(([kind, ids]) => [
					kind,
					Object.fromEntries(
						ids.flatMap((id) => (graph[kind]?.[id] ? [[id, graph[kind][id]] as const] : []))
					)
				])
			);
		const kept = parts.map((part, index) => {
			const { graph, schedule } = partRecords<Source['graph']>(root, index, part);
			return {
				graph: pick(graph),
				schedule: schedule.map(({ start, graph }) => ({ start, graph: pick(graph) }))
			};
		});
		const catalog = catalogOfRecords<Source & { read: number[] }, Source['graph']>(root, kept);
		expect(catalog.read).toEqual([]);
		for (const time of ['2026-11-30', '2026-12-01', '2027-01-15', '2027-02-01']) {
			const [some, all] = [catalog, entire].map((read) => catalogAt(read, Date.parse(time)));
			expect(some!.deployments).toEqual({ [deploymentId]: all!.deployments![deploymentId] });
			expect(some!.models).toEqual({ [modelId]: all!.models![modelId] });
			expect(some!.routes).toEqual({});
			for (const kind of WHOLE_KINDS) expect(some![kind]).toEqual(all![kind]);
		}
		// A part that differs from its root is refused whatever a reader keeps of it.
		const { part } = root.summaries.deployments[deploymentId]!;
		const broken = structuredClone(parts[part]!);
		delete broken.graph.deployments![deploymentId];
		expect(() => partRecords(root, part, broken)).toThrow(
			`The catalog parts omit deployments ${deploymentId}.`
		);
		// A part that matched one root is checked again for another.
		const other = structuredClone(root);
		other.summaries.deployments[deploymentId] = {
			...root.summaries.deployments[deploymentId]!,
			modelId: 'another-model'
		};
		expect(() => partRecords(other, part, parts[part]!)).toThrow('differs from its summary');
	});
});

describe('retirement', () => {
	test('retires a record once its date has ended everywhere on Earth', () => {
		// The date ends last at 24:00 in UTC−12, which is 12:00 UTC on the next day.
		expect(retiredFrom('2027-03-01')).toBe(Date.parse('2027-03-02T12:00:00Z'));
		expect(isRetired('2027-03-01', Date.parse('2027-03-02T11:59:59.999Z'))).toBe(false);
		expect(isRetired('2027-03-01', Date.parse('2027-03-02T12:00:00Z'))).toBe(true);
		expect(isRetired('2027-03-01', new Date('2027-03-02T12:00:00Z'))).toBe(true);
		expect(isRetired('2027-12-31', Date.parse('2028-01-01T12:00:00Z'))).toBe(true);
		expect(isRetired(null, Date.parse('2100-01-01T00:00:00Z'))).toBe(false);
	});

	test('dates each record by the records that it exists for', () => {
		const graph = {
			authors: { author: {}, empty: {} },
			groups: {
				parent: { parentIds: [] },
				child: { parentIds: ['parent'] },
				empty: { parentIds: [] }
			},
			models: {
				grouped: { authorId: 'author', groupIds: ['child'] },
				listed: { authorId: 'author', groupIds: [] },
				unserved: { authorId: 'author', groupIds: [] }
			},
			providers: { provider: { accountOptions: [{ id: 'held' }, { id: 'early' }] }, empty: {} },
			routes: { first: { providerId: 'provider' }, second: { providerId: 'provider' } },
			deployments: {
				early: {
					modelId: 'grouped',
					retirementDate: '2027-01-01',
					accountOptions: ['early'],
					routes: { first: {} }
				},
				late: {
					modelId: 'grouped',
					retirementDate: '2027-02-01',
					accountOptions: ['early', 'held'],
					routes: { first: {}, second: {} }
				},
				lasting: {
					modelId: 'listed',
					retirementDate: null,
					accountOptions: ['held'],
					routes: { second: {} }
				}
			}
		};
		expect(retirementDates(graph)).toEqual({
			authors: { author: null, empty: null },
			groups: { parent: '2027-02-01', child: '2027-02-01', empty: null },
			models: { grouped: '2027-02-01', listed: null, unserved: null },
			providers: { provider: null, empty: null },
			routes: { first: '2027-02-01', second: null },
			deployments: { early: '2027-01-01', late: '2027-02-01', lasting: null },
			options: { provider: { held: null, early: '2027-02-01' }, empty: {} }
		});
		graph.deployments.lasting.retirementDate = '2027-03-01' as never;
		delete (graph.models as Record<string, unknown>).unserved;
		expect(retirementDates(graph)).toMatchObject({
			authors: { author: '2027-03-01' },
			models: { listed: '2027-03-01' },
			providers: { provider: '2027-03-01' },
			routes: { second: '2027-03-01' },
			options: { provider: { held: '2027-03-01' } }
		});
	});

	test('a route retires on its own date before the records it exists for', () => {
		// The build has applied the dates that a provider names for a route or for itself to the
		// route and to the deployments that it ends.
		const graph = {
			authors: { author: {} },
			groups: {},
			models: { model: { authorId: 'author', groupIds: [] } },
			// An option retires with the last deployment that it reaches, and an option of another
			// provider with the same ID retires on its own.
			providers: {
				closing: { accountOptions: [{ id: 'shared-id' }] },
				lasting: { accountOptions: [{ id: 'old-only' }, { id: 'shared-id' }] }
			},
			routes: {
				old: { providerId: 'lasting', retirementDate: '2027-03-01' },
				next: { providerId: 'lasting' },
				closing: { providerId: 'closing', retirementDate: '2027-05-01' }
			},
			deployments: {
				both: {
					modelId: 'model',
					retirementDate: null,
					accountOptions: ['shared-id'],
					routes: { old: {}, next: {} }
				},
				ended: {
					modelId: 'model',
					retirementDate: '2027-03-01',
					accountOptions: ['old-only', 'shared-id'],
					routes: { old: {} }
				},
				closed: {
					modelId: 'model',
					retirementDate: '2027-05-01',
					accountOptions: ['shared-id'],
					routes: { closing: {} }
				}
			}
		};
		expect(retirementDates(graph)).toEqual({
			authors: { author: null },
			groups: {},
			models: { model: null },
			providers: { closing: '2027-05-01', lasting: null },
			routes: { old: '2027-03-01', next: null, closing: '2027-05-01' },
			deployments: { both: null, ended: '2027-03-01', closed: '2027-05-01' },
			options: {
				closing: { 'shared-id': '2027-05-01' },
				lasting: { 'old-only': '2027-03-01', 'shared-id': null }
			}
		});
	});

	test('leaves each part out once all its records have retired', () => {
		const { root } = files(
			partitionCatalog(synthetic(6000, 1500, (index) => (index % 2 ? day(index % 300) : null)))
		);
		const [[index, through]] = root.parts.flatMap(({ through }, position) =>
			through ? [[position, through] as const] : []
		);
		expect(partsInEffect(root, retiredFrom(through) - 1)).toContain(index);
		expect(partsInEffect(root, retiredFrom(through))).not.toContain(index);
		expect(partsInEffect(root, Date.parse('2100-01-01T00:00:00Z'))).toEqual(
			root.parts.flatMap(({ through }, position) => (through === null ? [position] : []))
		);
	});

	test('finds the parts that hold given records, once each', () => {
		const { root } = files(partitionCatalog(synthetic(6000)));
		const { part } = root.summaries.deployments['deployment-5999']!;
		expect(
			partsOfRecords(root, [
				['deployments', 'deployment-5999'],
				['deployments', 'deployment-5999'],
				['models', 'model'],
				['deployments', 'missing']
			])
		).toEqual([...new Set([root.summaries.models.model!.part, part])].sort((a, b) => a - b));
	});
});

describe('catalog limits', () => {
	const file = (sha512 = 'a'.repeat(128), size = 1, through: string | null = null) => ({
		sha512,
		size,
		through,
		stogasByok: true,
		stogasManaged: false,
		deployments: []
	});
	const root = (parts: unknown, fields: object = {}) =>
		Buffer.from(
			JSON.stringify({
				schema: 'stogas.catalog.v1',
				locations: {},
				companies: {},
				summaries: {},
				parts,
				chains,
				...fields
			})
		);
	const chains = { sha512: 'f'.repeat(128), size: 1 };

	test('list every file that a root names, and refuse an invalid one', () => {
		const parts = [file(), file('b'.repeat(128), mib / 2, '2027-01-01')];
		expect(catalogFileList(root(parts))).toEqual([
			...parts.map(({ sha512, size }) => ({ sha512, size })),
			chains
		]);
		expect(catalogFileList(root([]))).toEqual([chains]);
		for (const invalid of [
			root(undefined),
			root({}),
			root([], { schema: 'stogas.catalog.v9' }),
			root([], { locations: undefined }),
			root([], { companies: undefined }),
			root([], { summaries: [] })
		])
			expect(() => catalogFileList(invalid)).toThrow('root is invalid');
		for (const invalid of [
			[file('A'.repeat(128))],
			[file('a'.repeat(127))],
			[file('a'.repeat(64))],
			[file(undefined, 0)],
			[file(undefined, 1.5)],
			[file(undefined, mib + 1)],
			[file(undefined, 1, '2027-02-30')],
			[file(undefined, 1, '2027-1-01')],
			[{ sha512: 'a'.repeat(128), size: 1 }],
			[{ ...file(), sha512: undefined, sha256: 'a'.repeat(64) }],
			[{ ...file(), deployments: undefined }],
			[{ ...file(), deployments: {} }],
			[{ ...file(), extra: true }]
		])
			expect(() => catalogFileList(root(invalid))).toThrow('names an invalid part');
		for (const invalid of [
			undefined,
			{ sha512: chains.sha512 },
			{ sha256: 'f'.repeat(64), size: 1 },
			{ ...chains, sha512: 'F'.repeat(128) },
			{ ...chains, size: 0 },
			{ ...chains, size: CATALOG_CHAINS_LIMIT + 1 },
			{ ...chains, through: null }
		])
			expect(() => catalogFileList(root([], { chains: invalid }))).toThrow(
				'names an invalid file of chain hashes'
			);
		for (const repeated of [[file(), file()], [file(chains.sha512)]])
			expect(() => catalogFileList(root(repeated))).toThrow('names a file twice');
	});

	test('refuse a root that lists a deployment twice', () => {
		const listing = (sha512: string, ...lists: Record<string, string[]>[]) => ({
			...file(sha512),
			deployments: lists.map((models, index) => ({ routeIds: [`route-${index}`], models }))
		});
		const [first, second] = ['a'.repeat(128), 'b'.repeat(128)] as const;
		expect(() =>
			catalogFileList(root([listing(first, { m: ['x'], n: ['y'] }), listing(second, { m: ['z'] })]))
		).not.toThrow();
		for (const parts of [
			[listing(first, { m: ['x', 'x'] })],
			[listing(first, { m: ['x'], n: ['x'] })],
			[listing(first, { m: ['x'] }, { m: ['x'] })],
			[listing(first, { m: ['x'] }), listing(second, { n: ['x'] })]
		])
			expect(() => catalogFileList(root(parts))).toThrow('lists the deployment x twice');
	});

	test('bound the root, the chain hashes and the catalog with every file, warning past three quarters', () => {
		const warn = spyOn(console, 'warn').mockImplementation(() => {});
		const parts = (count: number) =>
			Array.from({ length: count }, (_, index) => file(index.toString(16).padStart(128, '0'), mib));
		try {
			catalogFileList(root(parts(128)));
			expect(warn).not.toHaveBeenCalled();
			catalogFileList(root(parts(200)));
			expect(warn.mock.calls.at(-1)?.[0]).toContain('78% of its 256 MiB limit');
			expect(() => catalogFileList(root(parts(256)))).toThrow('the limit is 268435456');
			catalogFileList(root([], { padding: 'x'.repeat(13 * mib) }));
			expect(warn.mock.calls.at(-1)?.[0]).toContain('81% of its 16 MiB limit');
			catalogFileList(root([], { chains: { ...chains, size: 28 * mib } }));
			expect(warn.mock.calls.at(-1)?.[0]).toContain(
				'The file of chain hashes is 29360128 bytes, 87% of its 32 MiB limit'
			);
			expect(() => catalogFileList(root([], { padding: 'x'.repeat(16 * mib) }))).toThrow(
				'the limit is 16777216'
			);
		} finally {
			warn.mockRestore();
		}
	});
});
