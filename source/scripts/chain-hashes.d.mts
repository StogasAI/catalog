import type { CatalogChains, CatalogKind } from './catalog-files.mjs';

type Graph = Partial<Record<CatalogKind, Record<string, object>>>;

/**
 * The file of chain hashes of a catalog: for each deployment that Stogas serves, the hash of its
 * chain on each route, and for each date on which some change, the hashes of their deployments from
 * then on.
 */
export function chainHashes(catalog: {
	graph: Graph;
	schedule: { start: string; graph: Graph }[];
}): CatalogChains;
