import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleCatalog, openCatalogRoot, partsInEffect, stogasServes } from './catalog-files.mjs';
import { CATALOG_PARTS_DIRECTORY, CATALOG_ROOT } from './release-format.mjs';

const generated = fileURLToPath(new URL('../../generated', import.meta.url));

/**
 * A build's root and the catalog that it makes with every part, or with `at`, with only the parts
 * that hold a record that has not retired then. Parts of records that Stogas does not serve join
 * only with `unserved`.
 */
export function readGeneratedCatalog({ directory = generated, at, unserved = false } = {}) {
	const root = readRoot(directory);
	const wanted = new Set(
		at === undefined
			? [...root.parts.keys()].filter((index) => unserved || stogasServes(root.parts[index]))
			: partsInEffect(root, at, { unserved })
	);
	return {
		root,
		catalog: assembleCatalog(
			root,
			root.parts.map(({ sha512 }, index) =>
				wanted.has(index) ? read(directory, CATALOG_PARTS_DIRECTORY, `${sha512}.json`) : null
			)
		)
	};
}

/** A build's file of chain hashes. */
export function readGeneratedChains({ directory = generated } = {}) {
	const { chains } = readRoot(directory);
	return read(directory, CATALOG_PARTS_DIRECTORY, `${chains.sha512}.json`);
}

function readRoot(directory) {
	const file = readFileSync(join(directory, CATALOG_ROOT));
	return openCatalogRoot(JSON.parse(file.toString('utf8')), file.length);
}

function read(...path) {
	return JSON.parse(readFileSync(join(...path), 'utf8'));
}
