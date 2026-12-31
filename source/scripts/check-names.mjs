// Refuses a catalog that takes a name away from the release before it: a rename that does not keep
// the earlier ID as an alias, an alias that moves to another record, or a record that leaves
// without a retirement date. `source/dropped-names.json` lists the names that leave on purpose.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openCatalogRoot } from './catalog-files.mjs';
import { droppedNames, reviewDroppedNames } from './published-names.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (...args) =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

try {
	const { values } = parseArgs({ options: { help: { type: 'boolean' } } });
	if (values.help) {
		console.log(
			'Usage: bun run check:names\nCompares the names in generated/catalog.json with the release before this commit.\nExit codes: 0 = every name is kept; 1 = a name is dropped or a reviewed entry is unused; 2 = no earlier release to compare with.'
		);
	} else {
		// The release before this commit. A release build checks out its own tag, which names the
		// catalog under test.
		// A release tag is catalog-v and a number. Any other tag, such as a preview's, names no release.
		const tag = git(
			'tag',
			'--list',
			'catalog-v*',
			'--merged',
			'HEAD',
			'--no-contains',
			'HEAD',
			'--sort=-version:refname'
		)
			.split('\n')
			.find((name) => /^catalog-v[1-9][0-9]*$/u.test(name));
		if (!tag) {
			throw new Error('This checkout has no earlier catalog-v* tag. Fetch the tags and run again.');
		}
		const release = Number(tag.slice('catalog-v'.length));
		const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
		const readRoot = (text) => {
			const root = JSON.parse(text);
			// Release 78 and those before it summarize each deployment by ID.
			return root.summaries.deployments ? root : openCatalogRoot(root, Buffer.byteLength(text));
		};
		const { refused, unused } = reviewDroppedNames(
			droppedNames(
				readRoot(git('show', `${tag}:generated/catalog.json`)),
				readRoot(await read('../../generated/catalog.json'))
			),
			JSON.parse(await read('../dropped-names.json')),
			release
		);
		for (const { kind, name, problem } of refused) console.log(`${kind} ${name}: ${problem}`);
		for (const { kind, name, lastRelease } of unused) {
			console.log(
				`source/dropped-names.json: remove ${kind} ${name} (release ${lastRelease}); release ${release} does not have it, or this catalog keeps it.`
			);
		}
		if (refused.length + unused.length === 0) {
			console.log(`Every name of catalog release ${release} is kept.`);
		}
		process.exitCode = refused.length + unused.length > 0 ? 1 : 0;
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 2;
}
