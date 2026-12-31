import type { CatalogSummaries } from './catalog-files.mjs';

type RecordKind = 'authors' | 'groups' | 'models' | 'providers' | 'routes' | 'deployments';
type Facts = Record<string, unknown>;

export function validateNodeId(id: string, owner: string): void;

/** The kind of the records in the file at a path below source/data/, and the IDs in the path. */
export function sourceFile(path: string): {
	kind: RecordKind | 'companies' | 'locations';
	ids: string[];
};

/** The path below source/data/ of the file that holds a record, from what the root says of it. */
export function recordPath(summaries: CatalogSummaries, kind: RecordKind, id: string): string;

/** The path below source/data/ of the file that holds a model's deployments at a provider. */
export function deploymentsPath(providerId: string, modelId: string): string;

/** The source graph that the files state, given the facts of each by its path below source/data/. */
export function sourceGraph(files: ReadonlyMap<string, unknown>): {
	source: {
		companies: Record<string, Facts>;
		locations: Record<string, Facts>;
		graph: Record<RecordKind, Record<string, Facts>>;
	};
	/** The provider whose directory holds each deployment. */
	deploymentProviders: Map<string, string>;
};
