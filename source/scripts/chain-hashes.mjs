import { CATALOG_CHAINS_SCHEMA, stogasServes } from './catalog-files.mjs';
import { canonicalJsonValue } from './canonical-json.mjs';
import { deploymentsWithChanges, resolvedCatalogChains } from './resolved-chains.mjs';
import { withChanges } from './schedule.mjs';

/**
 * The file of chain hashes of a catalog: for each deployment that Stogas serves, the hash of its
 * chain on each route, and for each date on which some change, the hashes of their deployments from
 * then on.
 */
export function chainHashes(catalog) {
	const base = hashes(catalog.graph, Object.keys(catalog.graph.deployments));
	const current = { ...base };
	const schedule = [];
	let { graph } = catalog;
	for (const entry of catalog.schedule) {
		graph = withChanges(graph, entry.graph);
		const changed = Object.fromEntries(
			Object.entries(hashes(graph, deploymentsWithChanges(graph, entry.graph))).filter(
				([id, routes]) => canonicalJsonValue(routes) !== canonicalJsonValue(current[id])
			)
		);
		if (Object.keys(changed).length) schedule.push({ start: entry.start, graph: changed });
		Object.assign(current, changed);
	}
	return { schema: CATALOG_CHAINS_SCHEMA, graph: base, schedule };
}

/** The hash of each chain of those of the deployments that Stogas serves, by deployment and route. */
function hashes(graph, deploymentIds) {
	const served = deploymentIds.filter((id) => stogasServes(graph.deployments[id]));
	const byDeployment = {};
	for (const { deploymentId, routeId, hash } of resolvedCatalogChains(graph, served))
		(byDeployment[deploymentId] ??= {})[routeId] = hash;
	return byDeployment;
}
