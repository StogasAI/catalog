import type { CatalogFile, CatalogKind, CatalogRootFile, Companies } from './catalog-files.mjs';
import type { Locations } from './locations.mjs';

/** What the records of a part take on average, in bytes, without the facts that they share. */
export const PART_BYTES: number;

type Graph = Partial<Record<CatalogKind, Record<string, object>>>;

/** A file that the build writes, and the SHA-512 and size that name it. */
type BuiltFile = CatalogFile & { json: string };

/**
 * Splits a catalog into its root, its parts and its file of chain hashes. The `json` of each is the
 * exact file, which the root names by SHA-512 and size, a part with the latest retirement date of
 * its records too.
 */
export function partitionCatalog(catalog: {
	locations: Locations;
	companies: Companies;
	graph: Graph;
	schedule: { start: string; graph: Graph }[];
	periods: object[];
}): { root: CatalogRootFile; parts: BuiltFile[]; chains: BuiltFile };

/** Each record's retirement date, by kind and ID, or null. */
export function retirementDates(graph: Graph): Record<CatalogKind, Record<string, string | null>>;
