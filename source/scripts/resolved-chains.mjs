import { createHash } from 'node:crypto';
import { catalogChain } from './chain.mjs';
import { canonicalJsonValue } from './canonical-json.mjs';

// No release number enters the hash: unchanged paths keep their identity.
export function* resolvedCatalogChains(graph, deploymentIds = Object.keys(graph.deployments)) {
	for (const deploymentId of [...deploymentIds].sort()) {
		for (const routeId of Object.keys(graph.deployments[deploymentId].routes).sort()) {
			const json = canonicalJsonValue(catalogChain(graph, deploymentId, routeId));
			yield {
				deploymentId,
				routeId,
				hash: `sha512:${createHash('sha512').update(json).digest('hex')}`,
				json
			};
		}
	}
}

/**
 * The states of a catalog, the base graph and then the one from each date on, each with the
 * deployments whose chains hold a record that changes then, which are all of them in the base. The
 * next state changes the graph in place, so each date costs only what it changes.
 */
export function* catalogStates(catalog) {
	const graph = Object.fromEntries(
		Object.entries(catalog.graph).map(([kind, nodes]) => [kind, { ...nodes }])
	);
	yield { start: null, graph, deploymentIds: Object.keys(graph.deployments) };
	if (!catalog.schedule.length) return;
	const holders = chainsOfRecords(graph);
	for (const { start, graph: changed } of catalog.schedule) {
		const deploymentIds = new Set();
		for (const [kind, nodes] of Object.entries(changed)) {
			Object.assign(graph[kind], nodes);
			for (const id of Object.keys(nodes))
				for (const deploymentId of holders.get(`${kind}/${id}`) ?? [])
					deploymentIds.add(deploymentId);
		}
		yield { start, graph, deploymentIds: [...deploymentIds] };
	}
}

/**
 * The deployments whose chains hold each record, by its kind and ID. A date changes no link, so the
 * base graph's hold in every state.
 */
function chainsOfRecords(graph) {
	const holders = new Map();
	for (const [deploymentId, { modelId, routes }] of Object.entries(graph.deployments)) {
		const records = new Set([
			`deployments/${deploymentId}`,
			`models/${modelId}`,
			`authors/${graph.models[modelId].authorId}`,
			...Object.keys(routes).flatMap((routeId) => [
				`routes/${routeId}`,
				`providers/${graph.routes[routeId].providerId}`
			])
		]);
		for (const record of records) {
			const held = holders.get(record);
			if (held) held.push(deploymentId);
			else holders.set(record, [deploymentId]);
		}
	}
	return holders;
}

// A request logs the chain in effect when it ran, so request history needs the chains of
// the base graph and of every dated state. Each chain is yielded once.
export function* everyStateCatalogChains(catalog) {
	const seen = new Set();
	for (const { graph, deploymentIds } of catalogStates(catalog))
		for (const chain of resolvedCatalogChains(graph, deploymentIds)) {
			if (seen.has(chain.hash)) continue;
			seen.add(chain.hash);
			yield chain;
		}
}
