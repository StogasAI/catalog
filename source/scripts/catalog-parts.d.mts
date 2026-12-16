import type {
	CatalogFile,
	CatalogKind,
	CatalogRoot,
	Companies,
	Serving
} from './catalog-files.mjs';
import type { Locations } from './locations.mjs';

/** What the records of a part take on average, in bytes, without the facts that they share. */
export const PART_BYTES: number;

type Graph = Partial<Record<CatalogKind, Record<string, object>>>;

/** A file that the build writes, and the SHA-256 and size that name it. */
type BuiltFile = CatalogFile & { json: string };

/**
 * Splits a catalog into its root, its parts and its file of chain hashes. The `json` of each is the
 * exact file, which the root names by SHA-256 and size, a part with the latest retirement date of
 * its records too.
 */
export function partitionCatalog(catalog: {
	locations: Locations;
	companies: Companies;
	graph: Graph;
	schedule: { start: string; graph: Graph }[];
	periods: object[];
}): { root: CatalogRoot; parts: BuiltFile[]; chains: BuiltFile };

/** Each record's retirement date, by kind and ID, or null. */
export function retirementDates(graph: Graph): Record<CatalogKind, Record<string, string | null>>;

/** How Stogas serves each record, by kind and ID. */
export function stogasServing(graph: Graph): Record<CatalogKind, Record<string, Serving>>;
