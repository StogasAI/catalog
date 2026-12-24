import { createHash } from 'node:crypto';
import { catalogChain } from './chain.mjs';
import { canonicalJsonValue } from './canonical-json.mjs';
import { withChanges } from './schedule.mjs';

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

/** The deployments whose chains hold a record that a schedule entry changes. */
export function deploymentsWithChanges(graph, changed) {
	const changes = (kind, id) => Object.hasOwn(changed[kind] ?? {}, id);
	return Object.entries(graph.deployments).flatMap(([id, { modelId, routes }]) =>
		changes('deployments', id) ||
		changes('models', modelId) ||
		changes('authors', graph.models[modelId].authorId) ||
		Object.keys(routes).some(
			(routeId) =>
				changes('routes', routeId) || changes('providers', graph.routes[routeId].providerId)
		)
			? [id]
			: []
	);
}

// A request logs the chain in effect when it ran, so request history needs the chains of
// the base graph and of every dated state. Each chain is yielded once.
export function* everyStateCatalogChains(catalog) {
	const seen = new Set();
	const unseen = function* (graph, deploymentIds) {
		for (const entry of resolvedCatalogChains(graph, deploymentIds)) {
			if (seen.has(entry.hash)) continue;
			seen.add(entry.hash);
			yield entry;
		}
	};
	let { graph } = catalog;
	yield* unseen(graph);
	for (const entry of catalog.schedule) {
		graph = withChanges(graph, entry.graph);
		yield* unseen(graph, deploymentsWithChanges(graph, entry.graph));
	}
}
