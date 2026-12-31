import { describe, expect, test } from 'bun:test';
import { catalogRoot } from './generated-catalog';
import {
	buildFlow,
	completeGraphSelection,
	decorateFlow,
	extendGraphSelection,
	filterFlow,
	GRAPH_PAGE_SIZE,
	graphPaths,
	lineageForSelection,
	pageGraph,
	parseNodeKey,
	pathChain
} from '../editor/src/catalog';
import { readBoundedResponseText } from '../editor/src/http';
import type { CatalogGraph, NodeType } from '../editor/src/types';

const graph = catalogRoot.summaries as unknown as CatalogGraph;
const paths = graphPaths(graph);
const chains = paths.map((path) => pathChain(graph, path));
const allTypes: Record<NodeType, boolean> = {
	author: true,
	group: true,
	model: true,
	deployment: true,
	route: true,
	provider: true
};

const noRecords = {
	authors: {},
	groups: {},
	models: {},
	providers: {},
	routes: {},
	deployments: {}
};
/** A graph of the given records, each with what the root always says beside what a test needs. */
const graphOf = (records: Partial<Record<keyof CatalogGraph, Record<string, object>>>) =>
	({ ...noRecords, ...records }) as unknown as CatalogGraph;
const edgesOf = (flow: ReturnType<typeof buildFlow>) =>
	flow.edges.map((edge) => `${edge.source}->${edge.target}`).sort();

describe('catalog editor graph', () => {
	test('links a model without a group to its author', () => {
		const model = { authorId: 'one', name: 'Model' };
		const fixture = graphOf({
			authors: { one: { name: 'One' }, two: { name: 'Two' } },
			groups: {
				brand: { authorId: 'one', name: 'Brand', parentIds: [], type: 'family' },
				version: { authorId: 'one', name: 'Version', parentIds: [], type: 'generation' }
			},
			models: {
				grouped: { ...model, groupIds: ['brand', 'version'] },
				plain: { ...model, authorId: 'two', groupIds: [] }
			}
		});
		const flow = buildFlow(fixture);
		expect(edgesOf(flow)).toEqual([
			'author:one->group:brand',
			'author:one->group:version',
			'author:two->model:plain',
			'group:brand->model:grouped',
			'group:version->model:grouped'
		]);
		// Every path uses edges of the flow, and together they use them all.
		expect(
			new Set(graphPaths(fixture).flatMap((path) => pathChain(fixture, path).edgeIds))
		).toEqual(new Set(flow.edges.map((edge) => edge.id)));
		const lineage = (key: string) => lineageForSelection(fixture, key, {}).map((node) => node.id);
		expect(lineage('group:brand')).toEqual(['one', 'brand']);
		expect(lineage('model:plain')).toEqual(['two', 'plain']);
		expect(lineage('model:grouped')).toEqual(['one', 'brand', 'version', 'grouped']);
	});

	const served = {
		providers: { provider: { name: 'Provider' } },
		routes: { route: { providerId: 'provider' } }
	};

	test('keeps a nested group diamond as real edges and one execution choice', () => {
		const group = (name: string, parentIds: string[], type: string) => ({
			authorId: 'author',
			name,
			parentIds,
			type
		});
		const fixture = graphOf({
			...served,
			authors: { author: { name: 'Author' } },
			groups: {
				root: group('Root', [], 'family'),
				left: group('Left', ['root'], 'generation'),
				right: group('Right', ['root'], 'line'),
				leaf: group('Leaf', ['left', 'right'], 'checkpoints')
			},
			models: { model: { authorId: 'author', name: 'Model', groupIds: ['leaf'] } },
			deployments: { deployment: { modelId: 'model', routeIds: ['route'] } }
		});
		const flow = buildFlow(fixture);
		expect(edgesOf(flow)).toEqual(
			[
				'author:author->group:root',
				'group:root->group:left',
				'group:root->group:right',
				'group:left->group:leaf',
				'group:right->group:leaf',
				'group:leaf->model:model',
				'model:model->deployment:deployment',
				'route:route->deployment:deployment',
				'provider:provider->route:route'
			].sort()
		);
		const positions = new Map(flow.nodes.map((node) => [node.id, node.position]));
		expect(positions.get('group:left')!.x).toBe(positions.get('group:right')!.x);
		expect(positions.get('group:left')!.y).not.toBe(positions.get('group:right')!.y);
		expect(positions.get('group:leaf')!.x).toBeGreaterThan(positions.get('group:left')!.x);
		const [path, ...others] = graphPaths(fixture);
		expect(path).toEqual({ type: 'deployment', id: 'deployment', routeId: 'route' });
		expect(others).toEqual([]);
		expect(new Set(pathChain(fixture, path!).edgeIds)).toEqual(
			new Set(flow.edges.map((edge) => edge.id))
		);
		expect(lineageForSelection(fixture, 'model:model', {}).map((node) => node.id)).toEqual([
			'author',
			'root',
			'left',
			'right',
			'leaf',
			'model'
		]);
	});

	test('marks each record that has retired by the date that the root gives it', () => {
		const fixture = graphOf({
			...served,
			authors: { author: { name: 'Author' } },
			models: {
				model: {
					authorId: 'author',
					name: 'Model',
					groupIds: [],
					retirementDate: '2027-01-01'
				}
			},
			deployments: {
				deployment: { modelId: 'model', routeIds: ['route'], retirementDate: '2027-01-01' }
			}
		});
		const marked = (at: string) =>
			buildFlow(fixture, Date.parse(at))
				.nodes.filter((node) => node.data.subtitle === 'Retired')
				.map((node) => node.id)
				.sort();
		// A record serves until its date has ended everywhere on Earth.
		expect(marked('2027-01-02T11:59:59Z')).toEqual([]);
		expect(marked('2027-01-02T12:00:00Z')).toEqual(['deployment:deployment', 'model:model']);
	});

	test('rejects incomplete graph node keys', () => {
		expect(parseNodeKey('model:')).toBeNull();
		expect(parseNodeKey('unknown:model')).toBeNull();
		expect(parseNodeKey('model:gpt:variant')).toEqual({ type: 'model', id: 'gpt:variant' });
	});

	test('cancels oversized editor API responses', async () => {
		let cancelled = false;
		const response = new Response(
			new ReadableStream<Uint8Array>({
				cancel() {
					cancelled = true;
				}
			}),
			{ headers: { 'content-length': '9' } }
		);
		await expect(readBoundedResponseText(response, 8)).rejects.toThrow('exceeds');
		expect(cancelled).toBe(true);
	});

	test('keeps every route node visible when routes serve the same deployments', () => {
		const flow = buildFlow(graph);
		const chat = flow.nodes.find((node) => node.id === 'route:azure-chat-completions');
		const responses = flow.nodes.find((node) => node.id === 'route:azure-responses');

		expect(chat).toBeDefined();
		expect(responses).toBeDefined();
		expect(Math.abs((chat?.position.y ?? 0) - (responses?.position.y ?? 0))).toBeGreaterThanOrEqual(
			92
		);
		const routeYs = flow.nodes
			.filter((node) => node.data.type === 'route')
			.map((node) => node.position.y);
		expect(new Set(routeYs).size).toBe(routeYs.length);
	});

	test('places every node in a lane without overlap, including informational models', () => {
		const flow = buildFlow(graph);
		for (const type of ['author', 'model', 'deployment', 'route', 'provider']) {
			const nodes = flow.nodes.filter((node) => node.data.type === type);
			expect(new Set(nodes.map((node) => node.position.y)).size, type).toBe(nodes.length);
		}
		for (const modelId of ['gemma-4-26b-a4b', 'nemotron-3-super', 'nemotron-3-ultra']) {
			expect(flow.nodes.find((node) => node.id === `model:${modelId}`)?.position.y).toBeDefined();
		}
	});

	test('finds one path for every deployment on each of its routes', () => {
		const references = Object.values(graph.deployments).flatMap(({ routeIds }) => routeIds);
		const served = chains.filter((_, index) => paths[index]!.type === 'deployment');
		expect(served).toHaveLength(references.length);
		for (const chain of served)
			expect(chain.nodeKeys.filter((key) => !key.startsWith('group:'))).toHaveLength(5);
		for (const chain of chains) {
			expect(new Set(chain.nodeKeys).size).toBe(chain.nodeKeys.length);
			for (const edge of chain.edgeIds)
				for (const key of edge.split('>')) expect(chain.nodeKeys).toContain(key);
		}
	});

	test('bounds graph pages without losing nodes, paths, or unused resources', () => {
		const fixture = graphOf({
			...graph,
			providers: { ...graph.providers, unused: { name: 'Unused provider' } },
			routes: { ...graph.routes, unused: { providerId: 'unused' } },
			authors: { ...graph.authors, unused: { name: 'Unused author' } }
		});
		const all = graphPaths(fixture);
		const page = (page: number) => pageGraph(fixture, all, { page, query: '' });
		const { pageCount, total } = page(0);
		expect(total).toBe(all.length);
		const nodes = new Set<string>();
		const edges = new Set<string>();
		for (let index = 0; index < pageCount; index++) {
			const { chains, flow } = page(index);
			expect(chains.length).toBeLessThanOrEqual(GRAPH_PAGE_SIZE);
			const pageNodes = new Set(flow.nodes.map((node) => node.id));
			for (const id of pageNodes) nodes.add(id);
			for (const edge of flow.edges) {
				expect(pageNodes.has(edge.source)).toBe(true);
				expect(pageNodes.has(edge.target)).toBe(true);
				edges.add(edge.id);
			}
			expect(new Set(chains.flatMap(({ edgeIds }) => edgeIds))).toEqual(
				new Set(flow.edges.map((edge) => edge.id))
			);
		}
		const complete = buildFlow(fixture);
		expect(nodes).toEqual(new Set(complete.nodes.map((node) => node.id)));
		expect(edges).toEqual(new Set(complete.edges.map((edge) => edge.id)));
	});

	test('searches all graph pages, preserves context, and clamps empty or narrowed results', () => {
		const result = pageGraph(graph, paths, { page: 999, query: ' DEEPSEEK-AI ' });
		expect(result.total).toBeGreaterThan(0);
		expect(result.page).toBe(result.pageCount - 1);
		expect(result.flow.nodes.some((node) => node.data.type === 'deployment')).toBe(true);
		expect(result.flow.nodes.some((node) => node.data.type === 'provider')).toBe(true);
		const missing = pageGraph(graph, paths, { page: 999, query: 'missing-catalog-entry' });
		expect(missing).toEqual({
			flow: { nodes: [], edges: [] },
			chains: [],
			total: 0,
			page: 0,
			pageCount: 1
		});
		const incompatible = pageGraph(graph, paths, {
			page: 0,
			query: '',
			selectedKeys: ['provider:chutes', 'model:gpt-5.6-sol']
		});
		expect(incompatible.total).toBe(0);
		const none = { author: false, group: false, model: false, deployment: false, route: false };
		const hidden = pageGraph(graph, paths, {
			page: 0,
			query: 'deepseek-ai',
			visibleTypes: { ...none, provider: false }
		});
		expect(hidden.total).toBe(0);
	});

	test('finds a path by the text of any visible record on it, as a search of every record does', () => {
		const texts = (type: NodeType, id: string) => {
			const { name, aliases = [] } = graph[`${type}s`][id] as {
				name?: string;
				aliases?: string[];
			};
			return [type, id, name, ...aliases].join(' ').toLowerCase();
		};
		const models = { ...allTypes, author: false, group: false, deployment: false };
		for (const [query, visibleTypes, finds] of [
			['claude', allTypes, true],
			['sol', models, true],
			['azure', { ...allTypes, provider: false, deployment: false }, true],
			['gpt-5', { ...allTypes, group: false }, true],
			['bedrock', allTypes, true],
			// Only routes have the word in their names.
			['bedrock', { ...allTypes, route: false }, false]
		] as const) {
			const found = chains.filter(({ nodeKeys }) =>
				nodeKeys.some((key) => {
					const { type, id } = parseNodeKey(key)!;
					return visibleTypes[type] && texts(type, id).includes(query);
				})
			);
			expect(found.length > 0, query).toBe(finds);
			const { chains: shown, total } = pageGraph(graph, paths, { page: 0, query, visibleTypes });
			expect(total, query).toBe(found.length);
			expect(shown, query).toEqual(found.slice(0, GRAPH_PAGE_SIZE));
		}
	});

	test('extends and completes only compatible graph selections', () => {
		const flow = buildFlow(graph);
		const model = 'model:gpt-5.6-sol';
		const deployment = 'deployment:openai-gpt-5.6-sol';
		const route = 'route:openai-responses';
		const selected = [model];
		const extend = (keys: string[], key: string) =>
			extendGraphSelection(graph, paths, flow, keys, key);

		expect(extend([], model)).toEqual([model]);
		expect(extend(selected, model)).toBe(selected);
		expect(extend([model], 'model:missing')).toBeNull();
		expect(extend([model], 'provider:chutes')).toBeNull();
		expect(extend([model], route)).toEqual([model, deployment, route]);
		const above = [
			'author:openai',
			'group:gpt',
			'group:gpt-5',
			'group:gpt-sol',
			'group:gpt-5.6',
			model
		];
		const complete = (keys: string[]) => completeGraphSelection(graph, paths, keys);
		expect(complete([])).toEqual([]);
		expect(complete([deployment, route])).toEqual([...above, deployment, route, 'provider:openai']);
		expect(complete([model])).toEqual(above);
		expect(complete(['model:missing'])).toEqual(['model:missing']);
	});

	test('decorates and filters compatible graph state without dangling edges', () => {
		const flow = buildFlow(graph);
		const undecorated = decorateFlow(flow, chains, '');
		expect(undecorated.edges.every((edge) => !edge.hidden)).toBe(true);

		const selected = ['deployment:chutes-glm-5.2'];
		const decorated = decorateFlow(flow, chains, selected[0], '', selected);
		expect(decorated.nodes.find((node) => node.id === selected[0])?.class).toContain(
			'catalog-node-current'
		);
		expect(decorated.edges.some((edge) => edge.hidden)).toBe(true);
		const others = chains.filter((chain) => !chain.nodeKeys.includes(selected[0]!));
		const otherEdgeId = others[0]?.edgeIds[0];
		expect(otherEdgeId).toBeDefined();
		const forced = decorateFlow(flow, chains, selected[0], otherEdgeId, selected);
		expect(forced.edges.find((edge) => edge.id === otherEdgeId)).toMatchObject({
			hidden: false
		});
		expect(forced.edges.find((edge) => edge.id === otherEdgeId)?.class).toContain(
			'catalog-edge-current'
		);
		// A page that no path of the selection reaches shows its own edges.
		const elsewhere = pageGraph(graph, paths, {
			page: 0,
			query: '',
			selectedKeys: ['provider:openai']
		});
		const unreached = decorateFlow(elsewhere.flow, elsewhere.chains, selected[0], '', selected);
		expect(unreached.edges.length).toBeGreaterThan(0);
		expect(unreached.edges.every((edge) => !edge.hidden)).toBe(true);

		const activeEdge = flow.edges[0]!;
		const active = decorateFlow(flow, chains, '', '', [activeEdge.source, activeEdge.target]);
		expect(active.edges.find((edge) => edge.id === activeEdge.id)?.class).toContain(
			'catalog-edge-active'
		);

		const unfiltered = filterFlow(flow, allTypes);
		expect(unfiltered.nodes).toHaveLength(flow.nodes.length);
		expect(unfiltered.edges).toHaveLength(flow.edges.length);
		const filtered = filterFlow(decorated, { ...allTypes, provider: false });
		expect(filtered.nodes.some((node) => node.data.type === 'provider')).toBe(false);
		expect(filtered.edges.length).toBeGreaterThan(0);
		const nodeIds = new Set(filtered.nodes.map((node) => node.id));
		for (const edge of filtered.edges) {
			expect(edge.hidden).toBe(false);
			expect(nodeIds.has(edge.source)).toBe(true);
			expect(nodeIds.has(edge.target)).toBe(true);
		}
	});

	test('returns direct lineage only for existing catalog nodes', () => {
		expect(
			lineageForSelection(graph, 'deployment:chutes-glm-5.2', {
				deploymentId: 'chutes-glm-5.2',
				routeId: 'chutes-chat-completions-tee'
			})
		).toEqual([
			{ type: 'author', id: 'z-ai' },
			{ type: 'group', id: 'glm' },
			{ type: 'group', id: 'glm-5' },
			{ type: 'model', id: 'glm-5.2' },
			{ type: 'deployment', id: 'chutes-glm-5.2' },
			{ type: 'route', id: 'chutes-chat-completions-tee' },
			{ type: 'provider', id: 'chutes' }
		]);
		expect(lineageForSelection(graph, 'route:openai-responses', {})).toEqual([
			{ type: 'route', id: 'openai-responses' },
			{ type: 'provider', id: 'openai' }
		]);
		expect(lineageForSelection(graph, 'model:gpt-5.6-sol', {})).toEqual([
			{ type: 'author', id: 'openai' },
			{ type: 'group', id: 'gpt' },
			{ type: 'group', id: 'gpt-5' },
			{ type: 'group', id: 'gpt-sol' },
			{ type: 'group', id: 'gpt-5.6' },
			{ type: 'model', id: 'gpt-5.6-sol' }
		]);
		expect(lineageForSelection(graph, 'author:openai', {})).toEqual([
			{ type: 'author', id: 'openai' }
		]);
		expect(lineageForSelection(graph, 'provider:chutes', {})).toEqual([
			{ type: 'provider', id: 'chutes' }
		]);
		expect(lineageForSelection(graph, 'invalid', {})).toEqual([]);
		expect(lineageForSelection(graph, 'model:missing', {})).toEqual([]);
		expect(lineageForSelection(graph, 'provider:missing', {})).toEqual([]);
	});

	test('rejects lineage for a route that is not attached to the deployment', () => {
		for (const deploymentId of ['chutes-glm-5.2', 'openai-gpt-5.6-sol']) {
			expect(
				lineageForSelection(graph, `deployment:${deploymentId}`, {
					deploymentId,
					routeId: 'azure-responses'
				})
			).toEqual([]);
		}
		expect(lineageForSelection(graph, 'deployment:missing', { deploymentId: 'missing' })).toEqual(
			[]
		);
		const deployment = { ...graph.deployments['chutes-glm-5.2'], routeIds: [] };
		const isolated = graphOf({ ...graph, deployments: { 'chutes-glm-5.2': deployment } });
		expect(
			lineageForSelection(isolated, 'deployment:chutes-glm-5.2', {
				deploymentId: 'chutes-glm-5.2'
			})
		).toEqual([]);
	});
});
