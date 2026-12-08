import type { Locations } from './locations.mjs';

export const CATALOG_SCHEMA: 'stogas.catalog.v1';
export const CATALOG_PART_SCHEMA: 'stogas.catalog.part.v1';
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
export const CATALOG_ROOT_LIMIT: number;
export const CATALOG_PART_LIMIT: number;
export const CATALOG_LIMIT: number;

export type CatalogKind = (typeof CATALOG_KINDS)[number];
export type WholeKind = (typeof WHOLE_KINDS)[number];
export type PartKind = 'models' | 'routes' | 'deployments';

type Nodes = Record<string, object>;

/**
 * When a record that retires on `date` stops serving, in milliseconds: once the date has ended
 * everywhere on Earth, at 12:00 UTC on the next day.
 */
export function retiredFrom(date: string): number;
/** Whether a record that retires on `date`, or never when null, has retired at `at`. */
export function isRetired(date: string | null | undefined, at?: Date | number): boolean;

/**
 * A part that the root names: the SHA-256 of its bytes in hex, its size, the latest retirement
 * date of its records, or null when one of them has none, and whether it holds records that
 * Stogas serves or records that it does not.
 */
export type CatalogPartFile = {
	sha256: string;
	size: number;
	through: string | null;
} & Serving;

/** A note of a compiled record, with the record that states it. */
export type CatalogNote = {
	kind: 'author' | 'group' | 'model' | 'provider' | 'route' | 'deployment';
	id: string;
	text: string;
};

/**
 * How Stogas serves a record: with a customer's own credential, and with its own account, which it
 * bills the customer for.
 */
export type Serving = { stogasByok: boolean; stogasManaged: boolean };
export const STOGAS_MODES: readonly (keyof Serving)[];
/** Whether Stogas serves a record, summary or part in either way. */
export function stogasServes(record: Serving): boolean;
type Summary = { part: number; retirementDate: string | null } & Serving;
export type ModelSummary = Summary & {
	aliases: string[];
	authorId: string;
	groupIds: string[];
	name: string;
	releaseDate: string;
	/** The listed model that this one follows in its line. */
	succeeds: string | null;
};
export type RouteSummary = Summary & {
	acceptedInterfaces: string[];
	interface: string;
	providerId: string;
};
export type DeploymentSummary = Summary & { modelId: string; routeIds: string[] };
/** An author, group or provider: its whole record, its retirement date, and how Stogas serves it. */
export type WholeSummary = Record<string, unknown> & {
	notes?: CatalogNote[];
	retirementDate: string | null;
} & Serving;

export type CatalogSummaries = {
	authors: Record<string, WholeSummary>;
	groups: Record<string, WholeSummary>;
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
 * The root: the locations, the companies, a summary of every record, the parts that hold the records of models,
 * routes and deployments, the dated periods, and for each scheduled state the summaries that
 * differ.
 */
export type CatalogRoot = {
	schema: typeof CATALOG_SCHEMA;
	locations: Locations;
	companies: Companies;
	summaries: CatalogSummaries;
	parts: CatalogPartFile[];
	periods: object[];
	schedule: { start: string; summaries: Partial<CatalogSummaries> }[];
};

export type CatalogPart = {
	schema: typeof CATALOG_PART_SCHEMA;
	graph: Partial<Record<PartKind, Nodes>>;
	schedule: { start: string; graph: Partial<Record<PartKind, Nodes>> }[];
};

/**
 * A catalog from a root and the parts that a reader read: every whole record and each record of
 * the parts read, with the root's summaries of every record and the positions of the parts read.
 * Each schedule entry keeps the root's summaries that differ then, and the records read that do.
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

/** What the root keeps of a record that a part holds, or of a whole record. */
export function recordSummary(
	kind: CatalogKind,
	record: object,
	part: number | undefined,
	retirementDate: string | null,
	modes: Serving
): object;

/**
 * Each part that a root of `rootSize` bytes names, after checking each name, size and date and the
 * size of the root with every part. Throws when one fails.
 */
export function checkedCatalogFiles(root: unknown, rootSize: number): CatalogPartFile[];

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
	root: CatalogRoot,
	parts: readonly (CatalogPart | null | undefined)[]
): Assembled;
