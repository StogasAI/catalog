// Takes the periods that are over out of the source: one that has ended goes, and one that has
// started and has no end becomes what its record states.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { format, resolveConfig } from 'prettier';
import { isMap, isSeq, parseDocument, visit } from 'yaml';
import { buildCatalog } from './build.mjs';
import { catalogAt } from './schedule.mjs';
import { sourceGraph } from './source-files.mjs';

const dataRoot = fileURLToPath(new URL('../data', import.meta.url));

/**
 * The source files, by path below source/data/, that change when the periods that are over at an
 * instant leave them, and a line on each of those periods. Throws unless the catalog stays as it is
 * from that instant on, so every chain keeps its hash.
 */
export async function trimPeriods(files, at) {
	const documents = new Map([...files].map(([path, text]) => [path, parseDocument(text)]));
	for (const [path, { errors }] of documents)
		if (errors.length) throw new Error(`${path}: ${errors[0].message}`);
	// What the catalog states at the instant, and what changes at each later one.
	const states = () => {
		const facts = new Map([...documents].map(([path, document]) => [path, document.toJS()]));
		const catalog = buildCatalog(sourceGraph(facts).source);
		const later = catalog.schedule.filter(({ start }) => Date.parse(start) > at);
		return [catalogAt(catalog, at), later];
	};
	const before = states();
	const trimmed = new Map();
	const over = [];
	for (const [path, document] of documents) {
		const lines = trimDocument(document, at);
		if (lines.length) trimmed.set(path, document);
		over.push(...lines.map((line) => `${path}: ${line}`));
	}
	if (over.length === 0) return { files: trimmed, over };
	const refuse = (reason) => {
		throw new Error(`No file changed. Without the periods below, ${reason}\n${over.join('\n')}`);
	};
	let after;
	try {
		after = states();
	} catch (error) {
		refuse(`the source does not build: ${error.message}`);
	}
	if (!same(after, before)) refuse('the catalog would state other facts.');
	const options = { ...(await resolveConfig(dataRoot)), parser: 'yaml' };
	for (const [path, document] of trimmed)
		trimmed.set(path, await format(document.toString({ lineWidth: 0 }), options));
	return { files: trimmed, over };
}

/** Takes the periods that are over out of each record of a file, and says which they were. */
function trimDocument(document, at) {
	const over = [];
	visit(document, {
		Map(_, record) {
			const periods = record.get('periods');
			if (!isSeq(periods)) return;
			periods.items = periods.items.filter((period) => {
				const { name, start, end } = period.toJSON();
				if (Date.parse(end ?? start) > at) return true;
				if (end === undefined) stateFacts(record, period.get('set'));
				over.push(`"${name}" ${end ? `ended ${end}` : `started ${start} and has no end`}`);
				return false;
			});
			if (periods.items.length === 0) record.delete('periods');
		}
	});
	return over;
}

/** States the facts of a period in its record, in place of the record's own. */
function stateFacts(record, facts) {
	for (const fact of facts.items) {
		const name = fact.key.value;
		const stated = record.get(name);
		if (isMap(stated) && isMap(fact.value)) stateFacts(stated, fact.value);
		else if (record.has(name)) record.set(name, fact.value);
		else {
			// A list of prices names what goes in before what comes out.
			const output = record.items.findIndex(({ key }) => key.value === 'output_tokens');
			const index = name.endsWith('input_tokens') && output >= 0 ? output : record.items.length;
			record.items.splice(index, 0, fact);
		}
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const paths = readdirSync(dataRoot, { recursive: true }).filter((path) => path.endsWith('.yaml'));
	const source = paths.sort().map((path) => [path, readFileSync(join(dataRoot, path), 'utf8')]);
	try {
		const { files, over } = await trimPeriods(new Map(source), Date.now());
		for (const [path, text] of files) writeFileSync(join(dataRoot, path), text);
		console.log(over.length ? `Trimmed these periods:\n${over.join('\n')}` : 'No period is over.');
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
