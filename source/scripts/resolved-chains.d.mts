type Graph = Record<
	'authors' | 'models' | 'deployments' | 'routes' | 'providers',
	Record<string, unknown>
>;

type Catalog = {
	graph: Graph;
	schedule: { start: string; graph: Partial<Graph> }[];
};

type Chain = {
	deploymentId: string;
	routeId: string;
	hash: string;
	json: string;
};

/** The chains of a validated catalog graph, or of these of its deployments. */
export function resolvedCatalogChains(
	graph: Graph,
	deploymentIds?: readonly string[]
): Generator<Chain>;

/**
 * The states of a catalog, the base graph, whose start is null, and then the one from each date on,
 * each with the deployments whose chains hold a record that changes then, which are all of them in
 * the base. The next state changes the graph in place.
 */
export function catalogStates(
	catalog: Catalog
): Generator<{ start: string | null; graph: Graph; deploymentIds: string[] }>;

/** Chains of the base graph and of every dated state, each once. */
export function everyStateCatalogChains(catalog: Catalog): Generator<Chain>;
