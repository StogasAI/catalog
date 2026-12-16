import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleCatalog, partsInEffect, stogasServes } from './catalog-files.mjs';
import { CATALOG_PARTS_DIRECTORY, CATALOG_ROOT } from './release-format.mjs';

const generated = fileURLToPath(new URL('../../generated', import.meta.url));

/**
 * A build's root and the catalog that it makes with every part, or with `at`, with only the parts
 * that hold a record that has not retired then. Parts of records that Stogas does not serve join
 * only with `unserved`.
 */
export function readGeneratedCatalog({ directory = generated, at, unserved = false } = {}) {
	const root = read(directory, CATALOG_ROOT);
	const wanted = new Set(
		at === undefined
			? [...root.parts.keys()].filter((index) => unserved || stogasServes(root.parts[index]))
			: partsInEffect(root, at, { unserved })
	);
	return {
		root,
		catalog: assembleCatalog(
			root,
			root.parts.map(({ sha256 }, index) =>
				wanted.has(index) ? read(directory, CATALOG_PARTS_DIRECTORY, `${sha256}.json`) : null
			)
		)
	};
}

/** A build's file of chain hashes. */
export function readGeneratedChains({ directory = generated } = {}) {
	const { chains } = read(directory, CATALOG_ROOT);
	return read(directory, CATALOG_PARTS_DIRECTORY, `${chains.sha256}.json`);
}

function read(...path) {
	return JSON.parse(readFileSync(join(...path), 'utf8'));
}
