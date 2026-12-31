import type { Edge, Node } from '@xyflow/svelte';
import { isRetired } from '../../source/scripts/catalog-files.mjs';
import {
	ancestorGroupIds,
	orderModelGroups,
	type ModelGroup
} from '../../source/scripts/model-groups.mjs';
import type {
	CatalogFlow,
	CatalogGraph,
	GraphChain,
	GraphNodeData,
	GraphPath,
	GraphRecord,
	NodeType
} from './types';

const nodeTypes: NodeType[] = ['author', 'group', 'model', 'deployment', 'route', 'provider'];

export function nodeKey(type: NodeType, id: string) {
	return `${type}:${id}`;
}

export function parseNodeKey(key: string): GraphRecord | null {
	const [type, ...rest] = key.split(':');
	const id = rest.join(':');
	if (!id || !isNodeType(type)) return null;
	return { type, id };
}

function isNodeType(value: string): value is NodeType {
	return nodeTypes.some((type) => type === value);
}

/** The nodes and edges of the records in a graph, with those marked that have retired at `at`. */
export function buildFlow(graph: CatalogGraph, at = Date.now()): CatalogFlow {
	const positions = groupedLayoutPositions(graph);
	const handles: Record<NodeType, GraphNodeData['handles']> = {
		author: { rightOut: true },
		group: { leftIn: true, rightOut: true },
		model: { leftIn: true, rightOut: true },
		deployment: { leftIn: true, rightIn: true },
		route: { leftOut: true, rightIn: true },
		provider: { leftOut: true }
	};
	const nodes = nodeTypes.flatMap((type) =>
		Object.keys(graph[`${type}s`]).map((id) =>
			makeNode(type, id, positionFor(positions, type, id), handles[type], {
				// The IDs of authors, deployments and routes say more than a name.
				label: ['group', 'model', 'provider'].includes(type) ? recordName(graph, type, id) : id,
				subtitle: isRetired(recordSummary(graph, type, id).retirementDate, at)
					? 'Retired'
					: undefined
			})
		)
	);
	const edges = nodeTypes.flatMap((type) =>
		Object.keys(graph[`${type}s`]).flatMap((id) =>
			recordLinks(graph, type, id).map(([from, role]) => {
				const right = from.type === 'route' || from.type === 'provider';
				return edge(
					from,
					{ type, id },
					role,
					right ? ['left-out', 'right-in'] : ['right-out', 'left-in']
				);
			})
		)
	);
	return { nodes, edges };
}

/** What the root says of every kind of record. */
const recordSummary = (graph: CatalogGraph, type: NodeType, id: string) =>
	graph[`${type}s`][id] as { name?: string; aliases?: string[]; retirementDate?: string };

const recordName = (graph: CatalogGraph, type: NodeType, id: string) =>
	recordSummary(graph, type, id).name ?? id;

/** The records that a record's edges come from, each with what the edge says. */
function recordLinks(graph: CatalogGraph, type: NodeType, id: string): [GraphRecord, string][] {
	switch (type) {
		case 'group':
			return above(graph.groups[id], graph.groups[id].parentIds, 'groups');
		case 'model':
			return above(graph.models[id], graph.models[id].groupIds, 'owns');
		case 'deployment': {
			const { modelId, routeIds } = graph.deployments[id];
			return [
				[{ type: 'model', id: modelId }, 'implements'],
				...routeIds.map((route): [GraphRecord, string] => [{ type: 'route', id: route }, 'serves'])
			];
		}
		case 'route':
			return [[{ type: 'provider', id: graph.routes[id].providerId }, 'provides']];
		default:
			return [];
	}
}

/** A group hangs from its parents and a model from its groups, or else each from its author. */
function above(
	{ authorId }: Pick<ModelGroup, 'authorId'>,
	groupIds: readonly string[],
	owned: string
): [GraphRecord, string][] {
	return groupIds.length
		? groupIds.map((id) => [{ type: 'group', id }, 'contains'])
		: [[{ type: 'author', id: authorId }, owned]];
}

function groupedLayoutPositions(graph: CatalogGraph) {
	const positions = new Map<string, { x: number; y: number }>();
	const groupDepths = orderModelGroups(graph.groups);
	let groupColumns = 0;
	for (const depth of groupDepths.values()) groupColumns = Math.max(groupColumns, depth);
	const deploymentsByModel = new Map<string, string[]>();
	for (const [deploymentId, deployment] of Object.entries(graph.deployments)) {
		const deployments = deploymentsByModel.get(deployment.modelId) ?? [];
		deployments.push(deploymentId);
		deploymentsByModel.set(deployment.modelId, deployments);
	}
	let cursor = 180;
	for (const modelId of Object.keys(graph.models).sort((left, right) =>
		graph.models[left].name.localeCompare(graph.models[right].name)
	)) {
		const deploymentIds = deploymentsByModel.get(modelId)?.sort() ?? [];
		const span = Math.max(0, deploymentIds.length - 1) * 92;
		positions.set(nodeKey('model', modelId), lanePosition('model', cursor + span / 2));
		deploymentIds.forEach((deploymentId, index) => {
			positions.set(
				nodeKey('deployment', deploymentId),
				lanePosition('deployment', cursor + index * 92)
			);
		});
		cursor += span + 150;
	}
	const average = (values: number[]) =>
		values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 180;
	const y = (type: NodeType, id: string) => positions.get(nodeKey(type, id))?.y ?? 180;
	const modelGroups = new Map(
		Object.entries(graph.models).map(([id, model]) => [
			id,
			new Set(ancestorGroupIds(graph.groups, model.groupIds))
		])
	);
	for (let depth = 1; depth <= groupColumns; depth++) {
		placeNonOverlappingLane(
			positions,
			'group',
			[...groupDepths]
				.filter(([, value]) => value === depth)
				.map(([id]) => ({
					id,
					y: average(
						[...modelGroups]
							.filter(([, groups]) => groups.has(id))
							.map(([modelId]) => y('model', modelId))
					)
				}))
		);
	}

	placeNonOverlappingLane(
		positions,
		'author',
		Object.keys(graph.authors).map((id) => ({
			id,
			y: average(
				Object.entries(graph.models)
					.filter(([, model]) => model.authorId === id)
					.map(([modelId]) => y('model', modelId))
			)
		}))
	);
	placeNonOverlappingLane(
		positions,
		'route',
		Object.keys(graph.routes).map((id) => ({
			id,
			y: average(
				Object.entries(graph.deployments)
					.filter(([, deployment]) => deployment.routeIds.includes(id))
					.map(([deploymentId]) => y('deployment', deploymentId))
			)
		}))
	);
	placeNonOverlappingLane(
		positions,
		'provider',
		Object.keys(graph.providers).map((id) => ({
			id,
			y: average(
				Object.entries(graph.routes)
					.filter(([, route]) => route.providerId === id)
					.map(([routeId]) => y('route', routeId))
			)
		}))
	);
	for (const [key, position] of positions) {
		const node = parseNodeKey(key)!;
		const column =
			node.type === 'author'
				? 0
				: node.type === 'group'
					? groupDepths.get(node.id)!
					: nodeTypes.indexOf(node.type) - 1 + groupColumns;
		position.x = 80 + column * 280;
	}
	return positions;
}

function placeNonOverlappingLane(
	positions: Map<string, { x: number; y: number }>,
	type: NodeType,
	desired: Array<{ id: string; y: number }>
) {
	const spacing = 92;
	const ordered = desired.sort(
		(left, right) => left.y - right.y || left.id.localeCompare(right.id)
	);
	if (!ordered.length) return;
	const placed: number[] = [];
	for (const item of ordered) {
		placed.push(Math.max(item.y, (placed.at(-1) ?? item.y - spacing) + spacing));
	}
	const desiredCenter = ordered.reduce((sum, item) => sum + item.y, 0) / ordered.length;
	const placedCenter = placed.reduce((sum, value) => sum + value, 0) / placed.length;
	const shift = Math.max(desiredCenter - placedCenter, 80 - placed[0]);
	ordered.forEach((item, index) => {
		positions.set(nodeKey(type, item.id), lanePosition(type, placed[index] + shift));
	});
}

function positionFor(positions: Map<string, { x: number; y: number }>, type: NodeType, id: string) {
	return positions.get(nodeKey(type, id)) ?? lanePosition(type, 180);
}

function lanePosition(type: NodeType, y: number) {
	return { x: 80 + nodeTypes.indexOf(type) * 280, y };
}

function makeNode(
	type: NodeType,
	id: string,
	position: { x: number; y: number },
	handles: GraphNodeData['handles'] = {},
	details: Partial<Pick<GraphNodeData, 'label' | 'subtitle'>> = {}
) {
	return {
		id: nodeKey(type, id),
		type: 'catalog',
		data: { id, type, handles, label: details.label || id, subtitle: details.subtitle },
		position,
		class: `catalog-node catalog-node-${type}`,
		ariaRole: 'button' as const
	};
}

function edge(
	source: GraphRecord,
	target: GraphRecord,
	role: string,
	[sourceHandle, targetHandle]: [string, string]
): Edge {
	return {
		id: edgeId(source, target),
		source: nodeKey(source.type, source.id),
		target: nodeKey(target.type, target.id),
		sourceHandle,
		targetHandle,
		type: 'smoothstep',
		class: `catalog-edge catalog-edge-${role}`,
		markerEnd: { type: 'arrowclosed', width: 14, height: 14 }
	};
}

/**
 * The records that a record's paths share: those above a model or a group from their author on, and
 * a route with its provider.
 */
function lineage(graph: CatalogGraph, type: NodeType, id: string): GraphRecord[] {
	const groups = (ids: readonly string[]) =>
		ancestorGroupIds(graph.groups, ids).map((group): GraphRecord => ({ type: 'group', id: group }));
	switch (type) {
		case 'model': {
			const { authorId, groupIds } = graph.models[id];
			return [{ type: 'author', id: authorId }, ...groups(groupIds), { type, id }];
		}
		case 'group':
			return [{ type: 'author', id: graph.groups[id].authorId }, ...groups([id])];
		case 'route':
			return [
				{ type, id },
				{ type: 'provider', id: graph.routes[id].providerId }
			];
		default:
			return [{ type, id }];
	}
}

/** The records of a path in order, from the author to the provider. */
function pathRecords(graph: CatalogGraph, { type, id, routeId }: GraphPath) {
	return routeId === undefined
		? lineage(graph, type, id)
		: [
				...lineage(graph, 'model', graph.deployments[id].modelId),
				{ type, id },
				...lineage(graph, 'route', routeId)
			];
}

const pathKeys = (graph: CatalogGraph, path: GraphPath) =>
	pathRecords(graph, path).map(({ type, id }) => nodeKey(type, id));

/** The nodes of a path and the edges between them. */
export function pathChain(graph: CatalogGraph, path: GraphPath): GraphChain {
	const nodeKeys = pathKeys(graph, path);
	const passed = new Set(nodeKeys);
	return {
		nodeKeys,
		edgeIds: pathRecords(graph, path).flatMap((record) =>
			recordLinks(graph, record.type, record.id)
				.filter(([from]) => passed.has(nodeKey(from.type, from.id)))
				.map(([from]) => edgeId(from, record))
		)
	};
}

/**
 * Every path of the graph: each deployment on each of its routes, then each other record that none
 * of these passes, so that a model without a deployment and an unused route stay reachable.
 */
export function graphPaths(graph: CatalogGraph): GraphPath[] {
	const paths: GraphPath[] = [];
	const passed = new Set<string>();
	const pass = (type: NodeType, id: string) => {
		if (!passed.has(nodeKey(type, id)))
			for (const record of lineage(graph, type, id)) passed.add(nodeKey(record.type, record.id));
	};
	for (const [id, { modelId, routeIds }] of Object.entries(graph.deployments))
		for (const routeId of routeIds) {
			paths.push({ type: 'deployment', id, routeId });
			pass('model', modelId);
			pass('route', routeId);
		}
	for (const type of ['model', 'group', 'route', 'author', 'provider'] as const)
		for (const id of Object.keys(graph[`${type}s`])) {
			if (passed.has(nodeKey(type, id))) continue;
			paths.push({ type, id });
			pass(type, id);
		}
	return paths;
}

/** The text by which a search finds a record: its kind, ID, name and aliases. */
export function recordText(graph: CatalogGraph, type: NodeType, id: string) {
	const { name, aliases = [] } = recordSummary(graph, type, id);
	return [type, id, name, ...aliases].join(' ').toLowerCase();
}

/**
 * Whether a path passes every selected record, and a record of a visible kind whose text holds the
 * query. The paths of a model share what the records above it say, and those of a route what it and
 * its provider say, so each of them is searched once.
 */
function pathFilter(
	graph: CatalogGraph,
	selectedKeys: readonly string[],
	query = '',
	visibleTypes?: Partial<Record<NodeType, boolean>>
) {
	const needle = query.trim().toLowerCase();
	const selected = new Set(selectedKeys);
	if (!needle && !selected.size && !visibleTypes) return () => true;
	const said = (records: readonly GraphRecord[]) => ({
		found: records.some(
			({ type, id }) =>
				(!visibleTypes || visibleTypes[type]) &&
				(!needle || recordText(graph, type, id).includes(needle))
		),
		selected: selected.size
			? records.filter(({ type, id }) => selected.has(nodeKey(type, id))).length
			: 0
	});
	const shared = new Map<string, ReturnType<typeof said>>();
	const lineageSaid = (type: NodeType, id: string) => {
		const key = nodeKey(type, id);
		let says = shared.get(key);
		if (!says) shared.set(key, (says = said(lineage(graph, type, id))));
		return says;
	};
	return ({ type, id, routeId }: GraphPath) => {
		const parts =
			routeId === undefined
				? [lineageSaid(type, id)]
				: [
						lineageSaid('model', graph.deployments[id].modelId),
						said([{ type, id }]),
						lineageSaid('route', routeId)
					];
		return (
			parts.some(({ found }) => found) &&
			parts.reduce((total, says) => total + says.selected, 0) === selected.size
		);
	};
}

export const GRAPH_PAGE_SIZE = 40;

/** One page of the paths that a view finds, as a flow. */
export function pageGraph(
	graph: CatalogGraph,
	paths: readonly GraphPath[],
	options: {
		page: number;
		query: string;
		visibleTypes?: Partial<Record<NodeType, boolean>>;
		selectedKeys?: string[];
	}
) {
	const found = paths.filter(
		pathFilter(graph, options.selectedKeys ?? [], options.query, options.visibleTypes)
	);
	const pageCount = Math.max(1, Math.ceil(found.length / GRAPH_PAGE_SIZE));
	const page = Math.min(Math.max(0, Math.trunc(options.page) || 0), pageCount - 1);
	const shown = found.slice(page * GRAPH_PAGE_SIZE, (page + 1) * GRAPH_PAGE_SIZE);
	const records: CatalogGraph = {
		authors: {},
		groups: {},
		models: {},
		deployments: {},
		routes: {},
		providers: {}
	};
	for (const path of shown)
		for (const { type, id } of pathRecords(graph, path))
			Object.assign(records[`${type}s`], { [id]: graph[`${type}s`][id] });
	// A deployment's paths on its other routes can stand on another page.
	for (const [id, deployment] of Object.entries(records.deployments))
		records.deployments[id] = {
			...deployment,
			routeIds: deployment.routeIds.filter((route) => Object.hasOwn(records.routes, route))
		};
	const chains = shown.map((path) => pathChain(graph, path));
	const flow = buildFlow(records);
	const edgeIds = new Set(chains.flatMap((chain) => chain.edgeIds));
	flow.edges = flow.edges.filter((item) => edgeIds.has(item.id));
	return { flow, chains, total: found.length, page, pageCount };
}

/**
 * The flow with the selection marked, which hides the edges that no selected path of `chains` uses.
 * A page that no selected path reaches shows every edge.
 */
export function decorateFlow(
	flow: CatalogFlow,
	chains: readonly GraphChain[],
	currentKey: string,
	currentEdgeId = '',
	selectedKeys: string[] = []
): CatalogFlow {
	const selected = new Set(selectedKeys.length ? selectedKeys : currentKey ? [currentKey] : []);
	const passing = chains.filter((chain) =>
		[...selected].every((key) => chain.nodeKeys.includes(key))
	);
	const visibleEdges = new Set(
		(passing.length ? passing : chains).flatMap((chain) => chain.edgeIds)
	);
	const related = new Set<string>();
	for (const item of flow.edges) {
		if (!visibleEdges.has(String(item.id))) continue;
		related.add(String(item.source));
		related.add(String(item.target));
	}
	return {
		nodes: flow.nodes.map((node) => ({
			...node,
			class: [
				node.class,
				related.has(node.id) ? 'catalog-node-related' : '',
				selected.has(node.id) ? 'catalog-node-active' : '',
				node.id === currentKey ? 'catalog-node-current' : ''
			]
				.filter(Boolean)
				.join(' ')
		})),
		edges: flow.edges.map((item) => ({
			...item,
			hidden: !visibleEdges.has(String(item.id)) && item.id !== currentEdgeId,
			class: [
				item.class,
				selected.has(String(item.source)) && selected.has(String(item.target))
					? 'catalog-edge-active'
					: '',
				item.id === currentEdgeId ? 'catalog-edge-current' : ''
			]
				.filter(Boolean)
				.join(' ')
		}))
	};
}

/**
 * A selection with one more node of the flow, and the nodes of a path between them, or null when no
 * path passes them all.
 */
export function extendGraphSelection(
	graph: CatalogGraph,
	paths: readonly GraphPath[],
	flow: CatalogFlow,
	selectedKeys: string[],
	nextKey: string
) {
	if (!selectedKeys.length) return [nextKey];
	if (selectedKeys.includes(nextKey)) return selectedKeys;
	if (!flow.nodes.some((node) => node.id === nextKey)) return null;
	const path = paths.find(pathFilter(graph, [...selectedKeys, nextKey]));
	if (!path) return null;
	const nodeKeys = pathKeys(graph, path);
	const nextIndex = nodeKeys.indexOf(nextKey);
	const distance = (index: number) => Math.abs(index - nextIndex);
	const nearest = selectedKeys
		.map((key) => nodeKeys.indexOf(key))
		.reduce((current, index) => (distance(index) < distance(current) ? index : current));
	const from = Math.min(nearest, nextIndex);
	const to = Math.max(nearest, nextIndex);
	return [...new Set([...selectedKeys, ...nodeKeys.slice(from, to + 1)])];
}

/** A selection with every node that all paths of it share, in the order of a path. */
export function completeGraphSelection(
	graph: CatalogGraph,
	paths: readonly GraphPath[],
	selectedKeys: string[]
) {
	if (!selectedKeys.length) return [];
	const [first, ...others] = paths.filter(pathFilter(graph, selectedKeys));
	if (!first) return selectedKeys;
	let shared = pathKeys(graph, first);
	for (const path of others) {
		if (shared.length === selectedKeys.length) break;
		const passed = new Set(pathKeys(graph, path));
		shared = shared.filter((key) => passed.has(key));
	}
	return shared;
}

/** The flow without the nodes of hidden kinds, and without edges that are hidden or lose a node. */
export function filterFlow(
	flow: CatalogFlow,
	visibleTypes: Record<NodeType, boolean>
): CatalogFlow {
	const nodes = flow.nodes.filter((node) => visibleTypes[node.data.type]);
	const ids = new Set(nodes.map((node) => node.id));
	return {
		nodes,
		edges: flow.edges.filter(
			(item) => !item.hidden && ids.has(String(item.source)) && ids.has(String(item.target))
		)
	};
}

/**
 * The records above a selected one and below it: the path of the deployment that the selection
 * names on its route or else its first one, or what the selected record's own paths share.
 */
export function lineageForSelection(
	graph: CatalogGraph,
	selectedKey: string,
	context: { routeId?: string; deploymentId?: string }
): GraphRecord[] {
	const selected = parseNodeKey(selectedKey);
	if (!selected) return [];
	const named = (type: NodeType) => (selected.type === type ? selected.id : undefined);
	const deploymentId = context.deploymentId || named('deployment');
	const routeId = context.routeId || named('route');
	if (deploymentId) {
		const routeIds = graph.deployments[deploymentId]?.routeIds ?? [];
		const route = routeId ?? routeIds[0];
		return routeIds.includes(route)
			? pathRecords(graph, { type: 'deployment', id: deploymentId, routeId: route })
			: [];
	}
	const { type, id }: GraphRecord = routeId ? { type: 'route', id: routeId } : selected;
	return Object.hasOwn(graph[`${type}s`], id) ? lineage(graph, type, id) : [];
}

function edgeId(source: GraphRecord, target: GraphRecord) {
	return `${nodeKey(source.type, source.id)}>${nodeKey(target.type, target.id)}`;
}
