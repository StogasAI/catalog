import catalogRoot from '../../generated/catalog.json';
import {
	openCatalogRoot,
	partRecords,
	type CatalogPart
} from '../../source/scripts/catalog-files.mjs';

// The parts that the root names, each read once the editor shows one of its deployments.
const partFiles = import.meta.glob<CatalogPart>('../../generated/catalog.parts/*.json', {
	import: 'default'
});
const root = openCatalogRoot(
	catalogRoot,
	new TextEncoder().encode(JSON.stringify(catalogRoot)).length
);

/** What the build's root says of every record, current and retired alike. */
export const { summaries } = root;

/** A deployment as the build compiled it, with what it serves on one of its routes or on all. */
export async function compiledDeployment(id: string, routeId?: string) {
	const { part } = summaries.deployments[id];
	const read = partFiles[`../../generated/catalog.parts/${root.parts[part].sha512}.json`];
	const deployment = partRecords(root, part, await read()).graph.deployments![id] as {
		routes: Record<string, object>;
	};
	return routeId
		? { ...deployment, routes: { [routeId]: deployment.routes[routeId] } }
		: deployment;
}
