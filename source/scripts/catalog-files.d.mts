import type { Locations } from './locations.mjs';
import type { ModelGroup } from './model-groups.mjs';

export const CATALOG_SCHEMA: 'stogas.catalog.v1';
export const CATALOG_PART_SCHEMA: 'stogas.catalog.part.v1';
export const CATALOG_CHAINS_SCHEMA: 'stogas.catalog.chains.v1';
export const CATALOG_KINDS: readonly [
	'authors',
	'groups',
	'models',
	'providers',
	'routes',
	'deployments'
];
/** The kinds whose records the root holds whole. */
export const WHOLE_KINDS: readonly ['authors', 'groups', 'providers'];
/** The kinds whose records parts hold, and the record fields that their summaries repeat. */
export const PART_KINDS: Readonly<Record<PartKind, readonly string[]>>;
/**
 * The facts of a deployment, and of its record on each route, that a part holds once for each
 * distinct value.
 */
export const SHARED_FACTS: readonly [
	'accountOptions',
	'capabilities',
	'dataHandling',
	'documentFormats',
	'hostedTools',
	'inputLimits',
	'inputModalities',
	'pricing',
	'reasoningEfforts',
	'sampling'
];
export const CATALOG_ROOT_LIMIT: number;
export const CATALOG_PART_LIMIT: number;
export const CATALOG_CHAINS_LIMIT: number;
export const CATALOG_LIMIT: number;

export type CatalogKind = (typeof CATALOG_KINDS)[number];
export type PartKind = 'models' | 'routes' | 'deployments';
export type SharedFact = (typeof SHARED_FACTS)[number];

type Nodes = Record<string, object>;

/**
 * When a record that retires on `date` stops serving, in milliseconds: once the date has ended
 * everywhere on Earth, at 12:00 UTC on the next day.
 */
export function retiredFrom(date: string): number;
/** Whether a record that retires on `date`, or never when null, has retired at `at`. */
export function isRetired(date: string | null | undefined, at?: Date | number): boolean;

/** A file that the root names: the SHA-512 of its bytes in hex, and its size. */
export type CatalogFile = { sha512: string; size: number };
/**
 * A part that the root names, with the latest retirement date of its records, or null when one of
 * them has none, and how Stogas serves every record in it.
 */
export type CatalogPartFile = CatalogFile & { through: string | null } & Serving;

/**
 * How Stogas serves a record: with a customer's own credential, and with its own account, which it
 * bills the customer for.
 */
export type Serving = { stogasByok: boolean; stogasManaged: boolean };
export const STOGAS_MODES: readonly (keyof Serving)[];
/** Whether Stogas serves a record or a part in either way. */
export function stogasServes(record: Serving): boolean;
/** What says how Stogas serves a summary's record: its part, or the summary of a whole record. */
export function servingOf(
	root: { parts: readonly CatalogPartFile[] },
	summary: { part: number } | Serving
): Serving;
type Summary = { part: number; retirementDate?: string };
export type ModelSummary = Summary & {
	aliases: string[];
	authorId: string;
	groupIds: string[];
	name: string;
	/** Null where no page of the author or a provider states it. */
	releaseDate: string | null;
	/** The listed model that this one follows in its line. */
	succeeds: string | null;
};
export type RouteSummary = Summary & {
	interface: string;
	providerId: string;
};
export type DeploymentSummary = Summary & { modelId: string; routeIds: string[] };
/**
 * An author, group or provider: its whole record, its retirement date when it has one, and how
 * Stogas serves it.
 */
export type WholeSummary = Record<string, unknown> & { retirementDate?: string } & Serving;

export type CatalogSummaries = {
	authors: Record<string, WholeSummary>;
	groups: Record<string, WholeSummary & ModelGroup>;
	models: Record<string, ModelSummary>;
	providers: Record<string, WholeSummary>;
	routes: Record<string, RouteSummary>;
	deployments: Record<string, DeploymentSummary>;
};

/** The companies that records name, by ID. */
export type Companies = Record<
	string,
	{ name: string; websiteUrl?: string; headquarteredCountry: string }
>;

/**
 * The root: the locations, the companies, a summary of every record, the parts that hold the
 * records of models, routes and deployments, the file of chain hashes, the dated periods, and for
 * each date on which a record changes, the summaries that change then, as they are from then on.
 * No date changes the summary of a deployment.
 */
export type CatalogRoot = {
	schema: typeof CATALOG_SCHEMA;
	locations: Locations;
	companies: Companies;
	summaries: CatalogSummaries;
	parts: CatalogPartFile[];
	chains: CatalogFile;
	periods: object[];
	schedule: { start: string; summaries: Partial<FileSummaries> }[];
};

/** The summaries that the root's file holds by ID: those of every kind but the deployments. */
export type FileSummaries = Omit<CatalogSummaries, 'deployments'>;
/** Deployments of one part that have the same routes and retirement date, by their model. */
export type DeploymentList = {
	routeIds: string[];
	retirementDate?: string;
	models: Record<string, string[]>;
};
/** The root as its file holds it, which lists the deployments of each part beside the part. */
export type CatalogRootFile = Omit<CatalogRoot, 'parts' | 'summaries'> & {
	summaries: FileSummaries;
	parts: (CatalogPartFile & { deployments: DeploymentList[] })[];
};

/**
 * A part: each distinct value of the facts that deployments share, and the records, whose
 * deployments name these values by position, with those that change on each date that changes one.
 */
export type CatalogPart = {
	schema: typeof CATALOG_PART_SCHEMA;
	facts: Record<SharedFact, unknown[]>;
	graph: Partial<Record<PartKind, Nodes>>;
	schedule: { start: string; graph: Partial<Record<PartKind, Nodes>> }[];
};

/**
 * The hash of each chain, by deployment and route, of the deployments that Stogas serves, and for
 * each date that changes one, the hashes of those deployments from then on.
 */
export type CatalogChains = {
	schema: typeof CATALOG_CHAINS_SCHEMA;
	graph: ChainHashes;
	schedule: { start: string; graph: ChainHashes }[];
};
type ChainHashes = Record<string, Record<string, string>>;

/**
 * A catalog from a root and the parts that a reader read: every whole record and each record of
 * the parts read, with its shared facts in place, the root's summaries of every record and the
 * positions of the parts read. Each schedule entry keeps the root's summaries that change then, and
 * the records read that do, each as it is from then on. Records that share a fact share one value,
 * so no reader may change a record.
 */
export type Catalog = {
	schema: typeof CATALOG_SCHEMA;
	locations: Locations;
	companies: Companies;
	parts: CatalogPartFile[];
	read: number[];
	periods: object[];
	summaries: CatalogSummaries;
	graph: Record<CatalogKind, Nodes>;
	schedule: {
		start: string;
		summaries: Partial<CatalogSummaries>;
		graph: Partial<Record<CatalogKind, Nodes>>;
	}[];
};

/**
 * What the root keeps of a record: for one that a part holds, its part, its retirement date when it
 * has one and the fields that readers list and link by, and for any other the whole record, with
 * how Stogas serves it.
 */
export function recordSummary(
	kind: CatalogKind,
	record: object,
	facts: { part?: number; retirementDate?: string | null; serving?: Serving }
): object;

/** A deployment with each shared fact, its own and its routes', as `replace(field, value)` gives it. */
export function withSharedFacts(
	deployment: object,
	replace: (field: SharedFact, value: unknown) => unknown
): object;

/** Every file that a root names: its parts and its file of chain hashes. */
export function catalogFiles(root: Pick<CatalogRoot, 'chains' | 'parts'>): CatalogFile[];

/**
 * The root that a file of `rootSize` bytes holds, with a summary of each deployment by its ID, as
 * of every other record. A reader opens it before it downloads the files that it names: it throws
 * unless each has a valid name, size and date and the root with every file stays within its limit.
 * `Root` names the caller's own type for the result.
 */
export function openCatalogRoot<Root = CatalogRoot>(root: unknown, rootSize: number): Root;

/**
 * The positions of the parts that hold a record that has not retired at `at`. Without
 * `unserved`, it leaves out the parts of the records that Stogas does not serve.
 */
export function partsInEffect(
	root: { parts: readonly CatalogPartFile[] },
	at?: Date | number,
	options?: { unserved?: boolean }
): number[];

/** The positions of the parts that hold the records of the given kinds and IDs, once each. */
export function partsOfRecords(
	root: { summaries: { [Kind in PartKind]?: Record<string, { part: number }> } },
	records: Iterable<readonly [PartKind, string]>
): number[];

/**
 * The catalog from a root and the parts that a reader read, null for each part not read. Work
 * grows with the parts read, not the root. Throws when a part does not match the root.
 * `Assembled` names the caller's own type for the result.
 */
export function assembleCatalog<Assembled = Catalog>(
	root: Omit<CatalogRoot, 'chains'>,
	parts: readonly (CatalogPart | null | undefined)[]
): Assembled;

/**
 * The records of a part by kind and ID, with their shared facts in place, and those that change at
 * each start.
 */
export type PartRecords<Graph = Partial<Record<PartKind, Nodes>>> = {
	graph: Graph;
	schedule: { start: string; graph: Graph }[];
};
/**
 * The records of the part that a root names at `index`. A reader of a few records of a large
 * catalog keeps these of each part and drops the rest, so it never holds the whole catalog. Throws
 * when the part does not match the root.
 */
export function partRecords<Graph = Partial<Record<PartKind, Nodes>>>(
	root: Omit<CatalogRoot, 'chains'>,
	index: number,
	part: CatalogPart
): PartRecords<Graph>;
/**
 * The catalog from a root and the records that a reader kept of its parts, each list as
 * `partRecords` gives it, with or without some of its records. Its `read` is empty.
 */
export function catalogOfRecords<Assembled = Catalog, Graph = Partial<Record<PartKind, Nodes>>>(
	root: Omit<CatalogRoot, 'chains'>,
	kept: readonly PartRecords<Graph>[]
): Assembled;
