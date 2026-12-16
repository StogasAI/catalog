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

/** The deployments whose chains hold a record that a schedule entry changes. */
export function deploymentsWithChanges(graph: Graph, changed: Partial<Graph>): string[];

/** Chains of the base graph and of every dated state, each once. */
export function everyStateCatalogChains(catalog: Catalog): Generator<Chain>;
