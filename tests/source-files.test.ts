import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CatalogSummaries } from '../source/scripts/catalog-files.mjs';
import { recordPath, sourceFile, sourceGraph } from '../source/scripts/source-files.mjs';
import { catalogRoot } from './generated-catalog';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Source files of any shape, which these tests read and change in place.
type Facts = Record<string, any>;

const PROVIDER = 'providers/host/provider.yaml';
const DEPLOYMENTS = 'providers/host/deployments/one-1.yaml';
const price = (input: string, output: string) => ({
	input_tokens: { per_1m_tokens: input },
	output_tokens: { per_1m_tokens: output }
});
const sale = (input: string, output: string, name = 'Sale') => ({
	name,
	start: '2026-10-01T00:00:00Z',
	end: '2026-11-01T00:00:00Z',
	set: { pricing: price(input, output) }
});

/** The files of a small catalog, with some of them replaced. */
function sourceFiles(changes: Facts = {}) {
	return new Map<string, unknown>(
		Object.entries({
			'companies.yaml': { one: { name: 'One' } },
			'locations.yaml': { world: { kind: 'world' } },
			'authors/one/author.yaml': { name: 'One' },
			'authors/one/groups.yaml': {
				one: { name: 'One', type: 'family' },
				'one-1': { name: 'One 1', type: 'generation', parentIds: ['one'] }
			},
			'authors/one/models/one-1.yaml': { name: 'One 1' },
			[PROVIDER]: { name: 'Host', services: { api: { dataHandling: { trainingUse: false } } } },
			'providers/host/routes/host-api.yaml': { service: 'api', interface: 'responses' },
			[DEPLOYMENTS]: deployments(),
			...changes
		})
	);
}

/** A model's deployments: the standard one, a batch at half its price and a fast one. */
function deployments(change: (file: Facts) => void = () => {}) {
	const file: Facts = {
		shared: { routeIds: ['host-api'], upstream: { model: 'one' }, pricing: price('5', '30') },
		deployments: {
			'host-one-1': {},
			'host-one-1-fast': {
				upstream: { serviceTier: 'fast' },
				pricing: price('12', '40')
			},
			'host-one-1-flex': { upstream: { serviceTier: 'flex' }, priceMultiplier: '0.5' }
		}
	};
	change(file);
	return file;
}

const joined = (file: unknown) =>
	sourceGraph(sourceFiles({ [DEPLOYMENTS]: file })).source.graph.deployments;

describe('the files of the catalog source', () => {
	test('hold records by the IDs of their paths and their keys', () => {
		const { source, deploymentProviders } = sourceGraph(sourceFiles());
		expect(source).toEqual({
			companies: { one: { name: 'One' } },
			locations: { world: { kind: 'world' } },
			graph: {
				authors: { one: { name: 'One' } },
				groups: {
					one: { authorId: 'one', name: 'One', type: 'family' },
					'one-1': { authorId: 'one', name: 'One 1', type: 'generation', parentIds: ['one'] }
				},
				models: { 'one-1': { authorId: 'one', name: 'One 1' } },
				providers: {
					host: { name: 'Host', services: { api: { dataHandling: { trainingUse: false } } } }
				},
				routes: {
					'host-api': {
						providerId: 'host',
						service: 'api',
						interface: 'responses',
						dataHandling: { trainingUse: false }
					}
				},
				deployments: {
					'host-one-1': {
						modelId: 'one-1',
						routeIds: ['host-api'],
						upstream: { model: 'one' },
						pricing: price('5', '30')
					},
					'host-one-1-fast': {
						modelId: 'one-1',
						routeIds: ['host-api'],
						upstream: { model: 'one', serviceTier: 'fast' },
						pricing: price('12', '40')
					},
					'host-one-1-flex': {
						modelId: 'one-1',
						routeIds: ['host-api'],
						upstream: { model: 'one', serviceTier: 'flex' },
						pricing: price('2.5', '15')
					}
				}
			}
		});
		expect([...deploymentProviders.values()]).toEqual(['host', 'host', 'host']);
	});

	test('exist without groups, routes or deployments', () => {
		expect(sourceGraph(new Map([['authors/one/author.yaml', { name: 'One' }]])).source).toEqual({
			companies: {},
			locations: {},
			graph: {
				authors: { one: { name: 'One' } },
				groups: {},
				models: {},
				providers: {},
				routes: {},
				deployments: {}
			}
		});
	});

	test('list records of a kind in the order of their IDs, wherever they stand', () => {
		const { graph } = sourceGraph(
			sourceFiles({
				'authors/two/groups.yaml': { alpha: { name: 'Alpha' } },
				'authors/two/author.yaml': { name: 'Two' }
			})
		).source;
		expect(Object.keys(graph.groups)).toEqual(['alpha', 'one', 'one-1']);
	});

	test.each([
		'author.yaml',
		'companies.yml',
		'groups.yaml',
		'authors/one/one.yaml',
		'authors/one/group.yaml',
		'authors/one/groups/one.yaml',
		'authors/one/deployments/one-1.yaml',
		'models/one-1.yaml',
		'providers/host.yaml',
		'providers/host/provider.yml',
		'providers/host/models/one-1.yaml',
		'providers/host/deployments/one/one-1.yaml',
		'providers/host/routes/host-api.yaml/copy.yaml',
		'providers/host/routes/.yaml',
		'providers//provider.yaml'
	])('have no place at %s', (path) => {
		expect(() => sourceFile(path)).toThrow(`${path}: the catalog has no source file at this path`);
		expect(() => sourceGraph(sourceFiles({ [path]: { name: 'X' } }))).toThrow(path);
	});

	test.each(['Upper', 'has space', 'kind:id', '__proto__', 'unknown', 'a'.repeat(129)])(
		'take no ID such as %s, in a path or as a key',
		(id) => {
			const message = `invalid node ID ${JSON.stringify(id)}`;
			for (const path of [
				`authors/${id}/author.yaml`,
				`authors/${id}/groups.yaml`,
				`authors/one/models/${id}.yaml`,
				`providers/${id}/provider.yaml`,
				`providers/host/routes/${id}.yaml`,
				`providers/host/deployments/${id}.yaml`
			])
				expect(() => sourceFile(path)).toThrow(message);
			const keyed = JSON.parse(`{${JSON.stringify(id)}: {"name": "X"}}`);
			expect(() => sourceGraph(sourceFiles({ 'authors/one/groups.yaml': keyed }))).toThrow(message);
			expect(() => joined({ deployments: keyed })).toThrow(message);
		}
	);

	test.each([
		['authors/two/models/one-1.yaml', { name: 'X' }, 'authors/one/models/one-1.yaml', 'one-1'],
		['authors/two/groups.yaml', { one: { name: 'X' } }, 'authors/one/groups.yaml', 'one'],
		[
			'providers/other/routes/host-api.yaml',
			{ interface: 'messages' },
			'providers/host/routes/host-api.yaml',
			'host-api'
		],
		[
			'providers/host/deployments/one-2.yaml',
			{ deployments: { 'host-one-1': { routeIds: ['host-api'] } } },
			DEPLOYMENTS,
			'host-one-1'
		]
	])('name both files that give one ID: %s', (added, facts, held, id) => {
		expect(() => sourceGraph(sourceFiles({ [added]: facts }))).toThrow(
			`${added}: ${held} has the ID ${id}. End the ID of the one that is new with its author's ID, because an ID never changes what it names`
		);
	});

	test('may give one ID to records of two kinds', () => {
		const { graph } = sourceGraph(sourceFiles()).source;
		expect([Object.keys(graph.groups), Object.keys(graph.models)]).toEqual([
			['one', 'one-1'],
			['one-1']
		]);
	});

	test('state facts', () => {
		for (const path of sourceFiles().keys())
			for (const facts of [null, undefined, {}, [], 'text', 5])
				expect(() => sourceGraph(sourceFiles({ [path]: facts }))).toThrow(
					`${path}: the file states no facts`
				);
		for (const group of [null, 'One', ['One']])
			expect(() => sourceGraph(sourceFiles({ 'authors/one/groups.yaml': { one: group } }))).toThrow(
				'authors/one/groups.yaml: one states no facts'
			);
	});

	test.each([
		['authors/one/groups.yaml', { one: { authorId: 'one', name: 'One' } }, 'authorId of one'],
		['authors/one/models/one-1.yaml', { authorId: 'two' }, 'authorId of one-1'],
		['providers/host/routes/host-api.yaml', { providerId: 'host' }, 'providerId of host-api'],
		[DEPLOYMENTS, { deployments: { 'host-one-1': { modelId: 'one-1' } } }, 'modelId of host-one-1'],
		[DEPLOYMENTS, { shared: { modelId: 'one-1' }, deployments: { a: {}, b: {} } }, 'modelId of a']
	])('state nothing that their path says: %s', (path, facts, fact) => {
		expect(() => sourceGraph(sourceFiles({ [path]: facts }))).toThrow(
			`${path}: the path states ${fact}`
		);
	});

	test('list deployments only of the provider of their directory', () => {
		expect(() =>
			sourceGraph(
				sourceFiles({
					'providers/other/provider.yaml': { name: 'Other', services: { api: {} } },
					'providers/other/routes/other-api.yaml': { service: 'api', interface: 'responses' },
					'providers/other/deployments/one-1.yaml': {
						deployments: { 'other-one-1': { routeIds: ['host-api'] } }
					}
				})
			)
		).toThrow('other-one-1: route host-api belongs to host, not other');
	});

	test('of the catalog are where the editor looks for each record', () => {
		const data = fileURLToPath(new URL('../source/data', import.meta.url));
		const files = readdirSync(data, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile())
			.map((entry) => relative(data, join(entry.parentPath, entry.name)));
		const summaries = catalogRoot.summaries as unknown as CatalogSummaries;
		const holding = new Set(
			(['authors', 'groups', 'models', 'providers', 'routes', 'deployments'] as const).flatMap(
				(kind) =>
					Object.keys(summaries[kind]).map((id) => {
						const path = recordPath(summaries, kind, id);
						const held = readFileSync(join(data, path), 'utf8');
						if (kind === 'groups' || kind === 'deployments')
							expect(held).toMatch(new RegExp(`^ *${RegExp.escape(id)}:`, 'm'));
						return path;
					})
			)
		);
		expect([...holding, 'companies.yaml', 'locations.yaml'].sort()).toEqual(files.sort());
	});
});

describe('the services of a provider', () => {
	const dated = (name: string, trainingUse = true) => ({
		name,
		start: '2027-01-01T00:00:00Z',
		set: { dataHandling: { trainingUse } }
	});
	/** The files of a provider with a service of two APIs and one that another company runs. */
	const files = (change: (provider: Facts, routes: Facts) => void = () => {}) => {
		const provider: Facts = {
			name: 'Host',
			services: {
				own: { dataHandling: { trainingUse: false, certifications: ['soc2-type2'] } },
				resold: { hosting: 'maker', dataHandling: { trainingUse: false, retentionDays: 30 } }
			}
		};
		const routes: Facts = {
			'host-api': { service: 'own', interface: 'responses', dataHandling: { retentionDays: 0 } },
			'host-batch': { service: 'own', batch: true, dataHandling: { retentionDays: 14 } },
			'host-maker': { service: 'resold', interface: 'messages' }
		};
		change(provider, routes);
		return sourceFiles({
			[PROVIDER]: provider,
			...Object.fromEntries(
				Object.entries(routes).map(([id, route]) => [`providers/host/routes/${id}.yaml`, route])
			)
		});
	};
	const routesOf = (change?: Parameters<typeof files>[0]) =>
		sourceGraph(files(change)).source.graph.routes as Record<string, Facts>;

	test('give each of their routes what they state, beside its own facts', () => {
		const audited = { trainingUse: false, certifications: ['soc2-type2'] };
		expect(routesOf()).toEqual({
			'host-api': {
				providerId: 'host',
				service: 'own',
				interface: 'responses',
				dataHandling: { ...audited, retentionDays: 0 }
			},
			'host-batch': {
				providerId: 'host',
				service: 'own',
				batch: true,
				dataHandling: { ...audited, retentionDays: 14 }
			},
			'host-maker': {
				providerId: 'host',
				service: 'resold',
				interface: 'messages',
				hosting: 'maker',
				dataHandling: { trainingUse: false, retentionDays: 30 }
			}
		});
	});

	test('leave a fact that only some of their routes have to those routes', () => {
		const { 'host-api': api, 'host-batch': batch } = routesOf((_provider, routes) => {
			routes['host-api'].dataHandling.zeroDataRetention = true;
		});
		expect(api!.dataHandling.zeroDataRetention).toBe(true);
		expect(batch!.dataHandling).not.toHaveProperty('zeroDataRetention');
	});

	test('may state nothing that all of their routes have', () => {
		const { 'host-api': api } = routesOf((provider, routes) => {
			provider.services.own = {};
			routes['host-api'].dataHandling = { trainingUse: true };
			routes['host-batch'].dataHandling = { trainingUse: false };
		});
		expect(api!.dataHandling).toEqual({ trainingUse: true });
	});

	test('give each of their routes their dated changes before its own', () => {
		const {
			'host-api': api,
			'host-batch': batch,
			'host-maker': maker
		} = routesOf((provider, routes) => {
			provider.services.own.periods = [dated('New terms')];
			routes['host-api'].periods = [dated('Old terms again', false)];
		});
		expect(api!.periods).toEqual([dated('New terms'), dated('Old terms again', false)]);
		expect(batch!.periods).toEqual([dated('New terms')]);
		expect(maker).not.toHaveProperty('periods');
	});

	test.each<[string, (provider: Facts, routes: Facts) => void, string]>([
		[
			'none',
			(provider) => delete provider.services,
			`${PROVIDER}: list the services that its routes belong to, each with its facts`
		],
		[
			'an empty list',
			(provider) => (provider.services = {}),
			`${PROVIDER}: list the services that its routes belong to, each with its facts`
		],
		[
			'one without a map',
			(provider) => (provider.services.own = null),
			`${PROVIDER}: list the services that its routes belong to, each with its facts`
		],
		[
			'a route that names none',
			(_provider, routes) => delete routes['host-api'].service,
			`host-api: service must name one of those in ${PROVIDER}: own, resold`
		],
		...['other', 'constructor', ['own']].map(
			(service) =>
				[
					`a route that names ${JSON.stringify(service)}`,
					(_provider: Facts, routes: Facts) => (routes['host-api'].service = service),
					`host-api: service must name one of those in ${PROVIDER}: own, resold`
				] as [string, (provider: Facts, routes: Facts) => void, string]
		),
		[
			'one that no route names',
			(provider) => (provider.services.idle = {}),
			`${PROVIDER}: no route names the service idle`
		],
		[
			'a route that says who runs it',
			(_provider, routes) => (routes['host-api'].hosting = 'maker'),
			'host-api states hosting, which only its service own does'
		],
		[
			'a route with an empty map of data handling',
			(_provider, routes) => (routes['host-maker'].dataHandling = {}),
			'host-maker: dataHandling states no facts'
		],
		...[false, true].map(
			(trainingUse) =>
				[
					`a route that states trainingUse ${trainingUse} beside them`,
					(_provider: Facts, routes: Facts) =>
						(routes['host-api'].dataHandling.trainingUse = trainingUse),
					'host-api states dataHandling.trainingUse, which its service own already states'
				] as [string, (provider: Facts, routes: Facts) => void, string]
		),
		[
			'a fact that every one of their routes states',
			(_provider, routes) => (routes['host-batch'].dataHandling = { retentionDays: 0 }),
			`${PROVIDER}: every route of own states dataHandling, so state it once in the service`
		],
		[
			'one fact among others that every one of their routes states',
			(_provider, routes) => {
				routes['host-api'].dataHandling.isolatedPromptCache = true;
				routes['host-batch'].dataHandling.isolatedPromptCache = true;
			},
			`${PROVIDER}: every route of own states dataHandling.isolatedPromptCache, so state it once in the service`
		],
		[
			'a fact on the only route of one',
			(_provider, routes) => (routes['host-maker'].dataHandling = { tee: true }),
			`${PROVIDER}: every route of resold states dataHandling, so state it once in the service`
		],
		[
			'a dated change that every one of their routes states',
			(_provider, routes) => {
				for (const id of ['host-api', 'host-batch']) routes[id].periods = [dated('New terms')];
			},
			`${PROVIDER}: every route of own states the period New terms, so state it once in the service`
		],
		[
			'dated changes that are no list',
			(provider) => (provider.services.own.periods = dated('New terms')),
			`${PROVIDER}: own needs periods as a list, each with the facts that it sets`
		],
		[
			'a route whose dated changes are no list',
			(_provider, routes) => (routes['host-api'].periods = dated('New terms')),
			'host-api needs periods as a list, each with the facts that it sets'
		]
	])('are refused with %s', (_name, change, message) => {
		expect(() => sourceGraph(files(change))).toThrow(message);
	});
});

describe("a file of a model's deployments", () => {
	test('gives each deployment the shared facts and its own', () => {
		const { 'host-one-1': standard, 'host-one-1-flex': flex } = joined(
			deployments((file) => {
				Object.assign(file.shared, {
					capabilities: { streaming: false },
					inputLimits: { images: { count: 5 } }
				});
				Object.assign(file.deployments['host-one-1-flex'], {
					capabilities: { toolChoice: false },
					inputLimits: { images: { bytes: 7 }, requestBytes: 9 }
				});
			})
		) as Record<string, Facts>;
		expect(standard!.capabilities).toEqual({ streaming: false });
		expect(standard!.inputLimits).toEqual({ images: { count: 5 } });
		expect(flex!.capabilities).toEqual({ streaming: false, toolChoice: false });
		expect(flex!.inputLimits).toEqual({ images: { count: 5, bytes: 7 }, requestBytes: 9 });
	});

	test('of a single deployment states everything there', () => {
		const only = { routeIds: ['host-api'], upstream: { model: 'one' }, pricing: price('1', '2') };
		expect(joined({ deployments: { 'host-one-1': only } })).toEqual({
			'host-one-1': { modelId: 'one-1', ...only }
		});
		expect(() =>
			joined({ shared: { pricing: price('1', '2') }, deployments: { 'host-one-1': {} } })
		).toThrow(`${DEPLOYMENTS}: shared needs several deployments, so state its facts in host-one-1`);
	});

	test.each([
		['a key of neither kind', { models: {}, deployments: { a: {} } }, 'models is neither'],
		['no deployments', { shared: { preview: true } }, 'the file lists no deployments'],
		['an empty list', { shared: { preview: true }, deployments: {} }, 'lists no deployments'],
		['deployments as a list', { deployments: ['host-one-1'] }, 'lists no deployments'],
		['shared without facts', { shared: null, deployments: { a: {} } }, 'shared states no facts'],
		['an empty shared', { shared: {}, deployments: { a: {}, b: {} } }, 'shared states no facts'],
		[
			'a deployment without a map',
			{ shared: { preview: true }, deployments: { a: null, b: {} } },
			'a needs a map of its own facts, {} when it adds none'
		]
	])('is refused with %s', (_name, file, message) => {
		expect(() => joined(file)).toThrow(`${DEPLOYMENTS}: `);
		expect(() => joined(file)).toThrow(message);
	});

	test('never replaces a shared fact', () => {
		for (const own of [
			{ upstream: { model: 'two' } },
			{ upstream: { model: 'one' } },
			{ upstream: null },
			{ routeIds: ['host-api'] }
		])
			expect(() =>
				joined(deployments((file) => Object.assign(file.deployments['host-one-1'], own)))
			).toThrow(
				/host-one-1 states (upstream|upstream\.model|routeIds), which shared already states/
			);
	});

	test('shares what every deployment states', () => {
		const every = (own: Facts) =>
			deployments((file) => {
				for (const deployment of Object.values<Facts>(file.deployments))
					for (const [key, value] of Object.entries(own))
						deployment[key] = { ...deployment[key], ...value };
			});
		expect(() => joined(every({ upstream: { inferenceGeo: 'us' } }))).toThrow(
			`${DEPLOYMENTS}: every deployment states upstream.inferenceGeo, so state it once in shared`
		);
		expect(() => joined(every({ capabilities: { streaming: false } }))).toThrow(
			'every deployment states capabilities, so state it once in shared'
		);
		// One of them differs, so each states its own.
		const file = every({ upstream: { inferenceGeo: 'us' } });
		file.deployments['host-one-1'].upstream.inferenceGeo = 'eu';
		expect(() => joined(file)).not.toThrow();
	});
});

describe("the prices of a model's deployments", () => {
	const prices = (file: unknown) =>
		Object.fromEntries(
			Object.entries(joined(file) as Record<string, Facts>).map(([id, { pricing, periods }]) => [
				id,
				periods ? { pricing, periods } : { pricing }
			])
		);

	test('are the shared ones, a multiple of them or their own', () => {
		expect(prices(deployments())).toEqual({
			'host-one-1': { pricing: price('5', '30') },
			'host-one-1-fast': { pricing: price('12', '40') },
			'host-one-1-flex': { pricing: price('2.5', '15') }
		});
	});

	test('may all be their own, unless one is a multiple of another', () => {
		const own = (input: string, output: string) =>
			deployments((file) => {
				delete file.shared.pricing;
				delete file.deployments['host-one-1-flex'].priceMultiplier;
				file.deployments['host-one-1'].pricing = price('5', '30');
				file.deployments['host-one-1-flex'].pricing = price(input, output);
			});
		expect(prices(own('2.5', '16'))['host-one-1-flex']).toEqual({ pricing: price('2.5', '16') });
		expect(() => joined(own('2.5', '15'))).toThrow(
			`${DEPLOYMENTS}: host-one-1-flex costs 0.5 times what host-one-1 does, so state one of the lists once in shared`
		);
	});

	test('carry a dated price of the shared ones at the multiple of each deployment', () => {
		const file = deployments((file) => {
			file.shared.periods = [sale('4', '20')];
			// A deployment with prices of its own dates them itself, and any can add a period.
			file.deployments['host-one-1-fast'].periods = [sale('10', '30')];
			file.deployments['host-one-1-flex'].periods = [
				{ name: 'Away', start: '2026-12-01T00:00:00Z', set: { accountOptions: { a: false } } }
			];
		});
		expect(prices(file)).toEqual({
			'host-one-1': { pricing: price('5', '30'), periods: [sale('4', '20')] },
			'host-one-1-fast': { pricing: price('12', '40'), periods: [sale('10', '30')] },
			'host-one-1-flex': {
				pricing: price('2.5', '15'),
				periods: [
					sale('2', '10'),
					{ name: 'Away', start: '2026-12-01T00:00:00Z', set: { accountOptions: { a: false } } }
				]
			}
		});
	});

	test('do not keep another shared dated fact from a deployment with prices of its own', () => {
		const accountOptions = { a: false };
		const period = {
			...sale('4', '20'),
			set: { ...sale('4', '20').set, accountOptions }
		};
		const result = prices(deployments((file) => (file.shared.periods = [period])));
		expect(result['host-one-1']!.periods).toEqual([period]);
		expect(result['host-one-1-fast']!.periods).toEqual([{ ...period, set: { accountOptions } }]);
	});

	test.each<[string, (file: Facts) => void, string]>([
		[
			'pricing beside a multiplier',
			(file) => (file.deployments['host-one-1-fast'].priceMultiplier = '2'),
			'host-one-1-fast states both pricing and priceMultiplier'
		],
		[
			'a multiplier without shared pricing',
			(file) => {
				delete file.shared.pricing;
				file.deployments['host-one-1'].pricing = price('5', '30');
			},
			'host-one-1-flex states priceMultiplier, and shared states no prices'
		],
		[
			'a multiple of a price that nobody knows',
			(file) => {
				file.shared.pricing = 'unknown';
				file.deployments['host-one-1-fast'] = { pricing: price('5', '30') };
			},
			'host-one-1-flex states priceMultiplier, and shared states no prices'
		],
		[
			'an unknown price that every deployment states',
			(file) => {
				delete file.shared.pricing;
				for (const deployment of Object.values(file.deployments) as Facts[]) {
					delete deployment.priceMultiplier;
					deployment.pricing = 'unknown';
				}
			},
			'every deployment states pricing, so state it once in shared'
		],
		...['0', '1', '0.50', 'half', 2, '1.23456'].map(
			(factor) =>
				[
					`the multiplier ${JSON.stringify(factor)}`,
					(file: Facts) => (file.deployments['host-one-1-flex'].priceMultiplier = factor),
					'host-one-1-flex needs a priceMultiplier above 0 other than 1, as a decimal string with at most four places'
				] as [string, (file: Facts) => void, string]
		),
		[
			'a multiple of another list as the standard price',
			(file) => {
				file.deployments['host-one-1'].priceMultiplier = '2';
				delete file.deployments['host-one-1-flex'].priceMultiplier;
			},
			'host-one-1 is the standard deployment, so state its pricing in shared and that of the others as multiples of it'
		],
		[
			'shared pricing that no deployment costs itself',
			(file) => {
				file.deployments['host-one-1'].pricing = price('7', '8');
				file.deployments['host-one-1-flex-us'] = {
					upstream: { inferenceGeo: 'us' },
					priceMultiplier: '0.55'
				};
			},
			'no deployment costs the shared pricing itself, so share that of one'
		],
		[
			'shared pricing of one deployment',
			(file) => {
				delete file.deployments['host-one-1-flex'].priceMultiplier;
				file.deployments['host-one-1-flex'].pricing = price('1', '9');
			},
			'shared states pricing that fewer than two deployments cost'
		],
		[
			'its own copy of the shared pricing',
			(file) => (file.deployments['host-one-1-fast'].pricing = price('5', '30')),
			'host-one-1-fast costs 1 times the shared pricing, so state none'
		],
		[
			'its own multiple of the shared pricing',
			(file) => (file.deployments['host-one-1-fast'].pricing = price('10', '60')),
			"host-one-1-fast costs 2 times the shared pricing, so state priceMultiplier: '2'"
		],
		[
			'a dated price without the price that it replaces',
			(file) => {
				delete file.shared.pricing;
				delete file.deployments['host-one-1-flex'].priceMultiplier;
				file.shared.periods = [sale('4', '20')];
				file.deployments['host-one-1'].pricing = price('5', '30');
				file.deployments['host-one-1-flex'].pricing = price('1', '9');
			},
			'shared.periods dates pricing that shared does not state'
		],
		[
			'a dated price at the same multiple everywhere',
			(file) => {
				file.deployments['host-one-1'].periods = [sale('4', '20')];
				file.deployments['host-one-1-flex'].periods = [sale('2', '10')];
			},
			'every deployment on the shared pricing has the period Sale, so state it once in shared'
		],
		[
			'its own multiple of the shared pricing and its dated prices',
			(file) => {
				file.shared.periods = [sale('4', '20')];
				file.deployments['host-one-1-fast'].pricing = price('10', '60');
				file.deployments['host-one-1-fast'].periods = [sale('8', '40')];
			},
			"host-one-1-fast costs 2 times the shared pricing, so state priceMultiplier: '2'"
		],
		[
			'a period without a price that every deployment has',
			(file) => {
				for (const deployment of Object.values<Facts>(file.deployments))
					deployment.periods = [{ name: 'Away', start: 'x', set: { accountOptions: {} } }];
			},
			'every deployment states the period Away, so state it once in shared'
		],
		...[{}, 'soon', [null], [{ name: 'Sale' }], [{ set: 'free' }]].map(
			(periods) =>
				[
					`the periods ${JSON.stringify(periods)}`,
					(file: Facts) => (file.deployments['host-one-1'].periods = periods),
					'host-one-1 needs periods as a list, each with the facts that it sets'
				] as [string, (file: Facts) => void, string]
		),
		[
			'shared periods that are no list',
			(file) => (file.shared.periods = { name: 'Sale' }),
			'shared needs periods as a list, each with the facts that it sets'
		]
	])('are refused with %s', (_name, change, message) => {
		expect(() => joined(deployments(change))).toThrow(`${DEPLOYMENTS}: ${message}`);
	});

	test('are their own when a dated price differs from the shared one', () => {
		// The same prices today, but a sale of another size, so no multiplier states both.
		const file = deployments((file) => {
			file.shared.periods = [sale('4', '20')];
			file.deployments['host-one-1-fast'].pricing = price('10', '60');
			file.deployments['host-one-1-fast'].periods = [sale('9', '40')];
		});
		expect(prices(file)['host-one-1-fast']).toEqual({
			pricing: price('10', '60'),
			periods: [sale('9', '40')]
		});
	});

	test('keep a dated price that only some of the deployments on the shared pricing have', () => {
		const file = deployments(
			(file) => (file.deployments['host-one-1'].periods = [sale('4', '20')])
		);
		expect(prices(file)['host-one-1-flex']).toEqual({ pricing: price('2.5', '15') });
		expect(prices(file)['host-one-1']!.periods).toEqual([sale('4', '20')]);
	});

	test('leave a malformed price for the schema to refuse', () => {
		const file = deployments((file) => {
			file.shared.pricing = { input_tokens: { per_1m_tokens: 'free' } };
			file.deployments['host-one-1-fast'].pricing = null;
		});
		expect(prices(file)).toEqual({
			'host-one-1': { pricing: { input_tokens: { per_1m_tokens: 'free' } } },
			'host-one-1-fast': { pricing: null },
			'host-one-1-flex': { pricing: { input_tokens: { per_1m_tokens: 'free' } } }
		});
	});
});
