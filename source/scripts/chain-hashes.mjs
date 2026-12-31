import { CATALOG_CHAINS_SCHEMA, stogasServes } from './catalog-files.mjs';
import { canonicalJsonValue } from './canonical-json.mjs';
import { catalogStates, resolvedCatalogChains } from './resolved-chains.mjs';

/**
 * The file of chain hashes of a catalog: for each deployment that Stogas serves, the hash of its
 * chain on each route, and for each date on which some change, the hashes of their deployments from
 * then on.
 */
export function chainHashes(catalog) {
	let base;
	const current = {};
	const schedule = [];
	for (const { start, graph, deploymentIds } of catalogStates(catalog)) {
		const changed = Object.fromEntries(
			Object.entries(hashes(graph, deploymentIds)).filter(
				([id, routes]) => canonicalJsonValue(routes) !== canonicalJsonValue(current[id] ?? {})
			)
		);
		Object.assign(current, changed);
		if (start === null) base = changed;
		else if (Object.keys(changed).length) schedule.push({ start, graph: changed });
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
