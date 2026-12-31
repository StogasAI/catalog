/**
 * A catalog is a root and the files that it names by SHA-512 and size; the gateway, the website and
 * every other reader read the same files. The root holds the locations, the places that data
 * handling names, and the companies that records name, and summarizes every record of every kind,
 * current or retired: what readers need to list, link, search and resolve selectors. Authors,
 * groups and providers are few and small, so their summaries are their whole records; a model,
 * route or deployment summary names the part that holds its record, with the record's scheduled
 * versions.
 *
 * Nearly every record is a deployment, and what a file repeats for each of them is most of the
 * file, so each file states once what its deployments share. The root lists the deployments beside
 * the part that holds them, those with the same routes and retirement date together, by model
 * (`deployments`). A part holds each distinct price list, data handling or document formats once,
 * in `facts`, and its deployments name it by its position there (SHARED_FACTS). A reader puts both
 * back as it opens a file (openCatalogRoot, partRecords), so nothing else meets a list or a
 * position.
 *
 * A summary gives the record's retirement date when it has one. The provider can name one for a
 * deployment, a route or itself; a provider's date ends each of its routes, and a deployment also
 * retires once its routes have all retired. Any record retires with the last of the records it
 * exists for, once all of them have dates: a model or a route with its deployments, a provider
 * with its routes, an author with its models, and a group with the models in it and in its child
 * groups. Parts hold the records without a date first and then those with one, by date, and the
 * root gives each part the latest date in it. A reader skips each part whose records have all
 * retired, so a record leaves what readers load as it retires, without a release.
 *
 * Records can change on dates that their providers announce. The root lists every such start in its
 * `schedule`, and an entry of any file's schedule holds what changes in that file at its start, as
 * it is from then on. So a file grows with its own changes, a new date rewrites only the files that
 * it changes, and a reader gets the state at an instant from the base graph and each entry that has
 * started, in order.
 *
 * The catalog also lists what Stogas does not serve, so that it shows the whole market. A part
 * holds only records that Stogas serves in the same ways, and the root says on the part which ways
 * those are, so the summary of such a record does not repeat it (servingOf). The gateway never reads
 * the parts of records that Stogas does not serve, so it never routes to them.
 *
 * The gateway logs the hash of the chain that served each request. Only the gateway reads the
 * hashes, they change with every record on their path, and hashes do not compress, so they sit in
 * a file of their own, which the root names beside the parts (chain-hashes.mjs).
 *
 * The root and its files share a schema version, and a change to one names a new version of all,
 * so a reader knows from the root alone whether it reads a catalog, and readers that find another
 * format keep the newest catalog whose root they read.
 */
export const CATALOG_SCHEMA = 'stogas.catalog.v1';
export const CATALOG_PART_SCHEMA = 'stogas.catalog.part.v1';
export const CATALOG_CHAINS_SCHEMA = 'stogas.catalog.chains.v1';

export const CATALOG_KINDS = Object.freeze([
	'authors',
	'groups',
	'models',
	'providers',
	'routes',
	'deployments'
]);
/** The kinds whose records the root holds whole. */
export const WHOLE_KINDS = Object.freeze(['authors', 'groups', 'providers']);
/** The kinds whose records parts hold, and the record fields that their summaries repeat. */
export const PART_KINDS = Object.freeze({
	models: Object.freeze(['aliases', 'authorId', 'groupIds', 'name', 'releaseDate', 'succeeds']),
	routes: Object.freeze(['interface', 'providerId']),
	deployments: Object.freeze(['modelId'])
});
/**
 * The facts of a deployment, and of its record on each route, that a part holds once for each
 * distinct value.
 */
export const SHARED_FACTS = Object.freeze([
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
]);

/**
 * The largest root, part and file of chain hashes, and the largest root with every file that it
 * names, in bytes. The build rejects larger ones, so readers can refuse them before they download
 * them, and a Cloudflare Worker, with its 128 MB of memory, can hold the largest root. The chain
 * hashes reach their limit first, at about 185,000 deployments, and a root at about 236,000.
 */
export const CATALOG_ROOT_LIMIT = 16 * 1024 * 1024;
export const CATALOG_PART_LIMIT = 1024 * 1024;
export const CATALOG_CHAINS_LIMIT = 32 * 1024 * 1024;
export const CATALOG_LIMIT = 256 * 1024 * 1024;

const DAY = 86_400_000;

/**
 * When a record that retires on `date` stops serving, in milliseconds: once the date has ended
 * everywhere on Earth, at 12:00 UTC on the next day. A provider that names a date may mean its
 * start or its end in any time zone, so readers never stop a record before the provider does.
 */
export function retiredFrom(date) {
	return Date.parse(`${date}T12:00:00Z`) + DAY;
}

/** Whether a record that retires on `date`, or never when null, has retired at `at`. */
export function isRetired(date, at = Date.now()) {
	return date !== null && date !== undefined && at.valueOf() >= retiredFrom(date);
}

/**
 * The ways that Stogas serves a record: with a customer's own credential, and with its own account,
 * which it bills the customer for. Every route, deployment, part, and whole record of the root
 * states both.
 */
export const STOGAS_MODES = Object.freeze(['stogasByok', 'stogasManaged']);

/** Whether Stogas serves a record or a part in either way. */
export function stogasServes(record) {
	return record.stogasByok || record.stogasManaged;
}

/** What says how Stogas serves a summary's record: its part, or the summary of a whole record. */
export function servingOf(root, summary) {
	return Object.hasOwn(summary, 'part') ? root.parts[summary.part] : summary;
}

/**
 * What the root keeps of a record: for one that a part holds, where it is, when it retires and what
 * readers list and link by, and for any other the whole record, with its retirement date and how
 * Stogas serves it.
 */
export function recordSummary(kind, record, { part, retirementDate, serving }) {
	const dated = retirementDate ? { retirementDate } : {};
	const fields = Object.hasOwn(PART_KINDS, kind) ? PART_KINDS[kind] : null;
	if (!fields)
		return {
			...record,
			...dated,
			...Object.fromEntries(STOGAS_MODES.map((mode) => [mode, serving[mode]]))
		};
	const summary = { part, ...dated };
	for (const field of fields) if (Object.hasOwn(record, field)) summary[field] = record[field];
	if (kind === 'deployments') summary.routeIds = Object.keys(record.routes).sort();
	return summary;
}

/** A deployment with each shared fact, its own and its routes', as `replace(field, value)` gives it. */
export function withSharedFacts(deployment, replace) {
	const replaced = (record) => {
		const result = { ...record };
		for (const field of SHARED_FACTS)
			if (Object.hasOwn(result, field)) result[field] = replace(field, result[field]);
		return result;
	};
	const result = replaced(deployment);
	result.routes = Object.fromEntries(
		Object.entries(deployment.routes).map(([id, route]) => [id, replaced(route)])
	);
	return result;
}

/** A whole record from its summary in the root. */
function wholeRecord(summary) {
	const {
		retirementDate: _retirementDate,
		stogasByok: _byok,
		stogasManaged: _managed,
		...record
	} = summary;
	return record;
}

/** Every file that a root names: its parts and its file of chain hashes. */
export function catalogFiles(root) {
	return [...root.parts, root.chains];
}

/**
 * The root that a file of `rootSize` bytes holds, with a summary of each deployment by its ID, as of
 * every other record. The deployments come in the order of their parts, and those of one model that
 * a part lists together share a summary. It throws unless every file that the root names has a valid
 * name, size and date and the root with every file stays within its limit, so a reader opens a root
 * before it downloads what it names.
 */
export function openCatalogRoot(root, rootSize) {
	if (
		root?.schema !== CATALOG_SCHEMA ||
		!Array.isArray(root.parts) ||
		!isObject(root.locations) ||
		!isObject(root.companies) ||
		!isObject(root.summaries)
	)
		throw new Error('The catalog root is invalid.');
	if (!(Number.isSafeInteger(rootSize) && rootSize > 0 && rootSize <= CATALOG_ROOT_LIMIT))
		throw new Error(`The catalog root is ${rootSize} bytes; the limit is ${CATALOG_ROOT_LIMIT}.`);
	const deployments = {};
	const parts = root.parts.map((listed, part) => {
		if (
			!hasKeys(listed, ['deployments', 'sha512', 'size', 'through', ...STOGAS_MODES]) ||
			STOGAS_MODES.some((mode) => typeof listed[mode] !== 'boolean') ||
			!(listed.through === null || isDate(listed.through)) ||
			!isFile(listed, CATALOG_PART_LIMIT)
		)
			throw new Error('The catalog names an invalid part.');
		const { deployments: lists, ...file } = listed;
		summarizeDeployments(lists, part, deployments);
		return file;
	});
	if (!hasKeys(root.chains, ['sha512', 'size']) || !isFile(root.chains, CATALOG_CHAINS_LIMIT))
		throw new Error('The catalog names an invalid file of chain hashes.');
	const opened = { ...root, parts, summaries: { ...root.summaries, deployments } };
	const files = catalogFiles(opened);
	if (new Set(files.map(({ sha512 }) => sha512)).size !== files.length)
		throw new Error('The catalog names a file twice.');
	const bytes = files.reduce((total, { size }) => total + size, rootSize);
	if (bytes > CATALOG_LIMIT)
		throw new Error(`The catalog with its files is ${bytes} bytes; the limit is ${CATALOG_LIMIT}.`);
	return opened;
}

/** Adds the summaries of the deployments that a root lists beside a part to those by ID. */
function summarizeDeployments(lists, part, deployments) {
	if (!Array.isArray(lists)) throw new Error('The catalog names an invalid part.');
	for (const { models, routeIds, retirementDate } of lists) {
		const shared = { part, ...(retirementDate && { retirementDate }), routeIds };
		for (const [modelId, ids] of Object.entries(models)) {
			const summary = { ...shared, modelId };
			for (const id of ids) {
				if (Object.hasOwn(deployments, id))
					throw new Error(`The catalog lists the deployment ${id} twice.`);
				deployments[id] = summary;
			}
		}
	}
}

/**
 * The positions of the parts that hold a record that has not retired at `at`, which is every part
 * whose records do not all retire by then. Without `unserved`, it leaves out the parts of the
 * records that Stogas does not serve, as the gateway does.
 */
export function partsInEffect(root, at = Date.now(), { unserved = false } = {}) {
	return root.parts.flatMap((part, index) =>
		isRetired(part.through, at) || !(stogasServes(part) || unserved) ? [] : [index]
	);
}

/** The positions of the parts that hold the records of the given kinds and IDs, once each. */
export function partsOfRecords(root, records) {
	const positions = new Set();
	for (const [kind, id] of records) {
		const summary = own(root.summaries[kind], id);
		if (summary && Number.isSafeInteger(summary.part)) positions.add(summary.part);
	}
	return [...positions].sort((left, right) => left - right);
}

/**
 * The catalog from a root and the parts that a reader read: `parts` has one entry for each part
 * that the root names, null for one not read. It keeps the root's locations and companies. The
 * graph holds every whole record and each record of the parts read, with its shared facts in place,
 * in the root's order, and each schedule entry keeps the root's summaries that change then, with
 * every such record that changes. Records that share a fact share one value, so no reader may
 * change a record. `summaries` is the root's, so a reader also knows the records that it did not
 * read, and `read` lists the parts read. Work grows with the parts read, not the root. Throws when
 * a part does not match the root.
 */
export function assembleCatalog(root, parts) {
	if (
		root?.schema !== CATALOG_SCHEMA ||
		!Array.isArray(root.parts) ||
		!isObject(root.locations) ||
		!isObject(root.companies) ||
		!isObject(root.summaries) ||
		!Array.isArray(root.schedule)
	)
		throw new Error('The catalog root is invalid.');
	if (!Array.isArray(parts) || parts.length !== root.parts.length)
		throw new Error('The catalog parts differ from the root.');
	const read = parts.flatMap((part, index) => (part === null || part === undefined ? [] : [index]));
	const records = read.map((index) => partRecords(root, index, parts[index]));
	return { ...catalogOfRecords(root, records), read };
}

/**
 * The records of the part that a root names at `index`, with their shared facts in place: `graph`
 * by kind and ID, and in `schedule` those that change at each start. A reader of a few records of
 * a large catalog keeps these of each part and drops the rest, so it never holds the whole catalog.
 * Throws when the part does not match the root.
 */
export function partRecords(root, index, part) {
	const records = openPart(part);
	if (checkedParts.get(records) === root) return records;
	const { changes, counts, starts, summaryAt } = rootChecks(root);
	const check = (position, kind, id, record) => {
		const summary = summaryAt(position, kind, id);
		if (summary?.part !== index || !Object.hasOwn(PART_KINDS, kind))
			throw new Error(`${kind} ${id} is not in this part.`);
		requireSummary(kind, id, record, summary);
		if (
			kind === 'deployments' &&
			STOGAS_MODES.some((mode) => record[mode] !== root.parts[index][mode])
		)
			throw new Error(`The part of deployment ${id} is served in other ways.`);
	};
	// A part holds every record whose summary names it. Each record that it holds is one of them, so
	// it holds them all when there are as many.
	let count = 0;
	for (const [kind, nodes] of Object.entries(records.graph))
		for (const [id, record] of Object.entries(nodes)) {
			check(-1, kind, id, record);
			count++;
		}
	if (count !== counts[index])
		for (const kind of Object.keys(PART_KINDS))
			for (const [id, summary] of Object.entries(root.summaries[kind] ?? {}))
				if (summary.part === index && !own(records.graph[kind], id))
					throw new Error(`The catalog parts omit ${kind} ${id}.`);
	const dated = new Map();
	for (const { start, graph } of records.schedule) {
		const position = starts.get(start);
		if (position === undefined) throw new Error(`Part schedule entry ${start} is not in the root.`);
		for (const [kind, nodes] of Object.entries(graph))
			for (const [id, record] of Object.entries(nodes)) check(position, kind, id, record);
		dated.set(position, graph);
	}
	// A summary in a schedule entry is of a record that changes then, so the part that holds the
	// record lists it there too.
	for (const { position, kind, id } of changes[index])
		if (!own(dated.get(position)?.[kind], id))
			throw new Error(`The catalog parts omit a change of ${kind} ${id}.`);
	checkedParts.set(records, root);
	return records;
}

/**
 * The catalog from a root and the records that a reader kept of its parts, each list as
 * `partRecords` gives it, with or without some of its records.
 */
export function catalogOfRecords(root, kept) {
	const dated = new Map(root.schedule.map(({ start }) => [start, []]));
	for (const { schedule } of kept)
		for (const { start, graph } of schedule) dated.get(start).push(graph);
	// The records of one kind: whole ones from the root, and others from the parts, in the root's
	// order, which is the order of their IDs.
	const nodes = (kind, summaries, graphs) =>
		WHOLE_KINDS.includes(kind)
			? Object.fromEntries(
					Object.entries(summaries[kind] ?? {}).map(([id, summary]) => [id, wholeRecord(summary)])
				)
			: Object.fromEntries(
					graphs
						.flatMap((graph) => Object.entries(graph[kind] ?? {}))
						.sort(([left], [right]) => (left < right ? -1 : 1))
				);
	return {
		schema: root.schema,
		locations: root.locations,
		companies: root.companies,
		parts: root.parts,
		read: [],
		periods: root.periods,
		summaries: root.summaries,
		graph: Object.fromEntries(
			CATALOG_KINDS.map((kind) => [
				kind,
				nodes(
					kind,
					root.summaries,
					kept.map(({ graph }) => graph)
				)
			])
		),
		schedule: root.schedule.map(({ start, summaries }) => ({
			start,
			summaries,
			graph: Object.fromEntries(
				CATALOG_KINDS.map((kind) => [kind, nodes(kind, summaries, dated.get(start))]).filter(
					([, changed]) => Object.keys(changed).length
				)
			)
		}))
	};
}

// The records of each part that a reader holds, with their shared facts in place, so a catalog
// assembled again from the same part has the same records, and the root that each matched last.
const openedParts = new WeakMap();
const checkedParts = new WeakMap();
function openPart(part) {
	let opened = openedParts.get(part);
	if (opened) return opened;
	if (
		part?.schema !== CATALOG_PART_SCHEMA ||
		!hasKeys(part.facts, SHARED_FACTS) ||
		!isObject(part.graph) ||
		!Array.isArray(part.schedule)
	)
		throw new Error('A catalog part is invalid.');
	const fact = (field, position) => {
		const values = part.facts[field];
		if (!Number.isSafeInteger(position) || !Object.hasOwn(values, position))
			throw new Error(`A catalog part holds no ${field} at ${JSON.stringify(position)}.`);
		return values[position];
	};
	const openGraph = ({ deployments, ...graph }) =>
		deployments
			? {
					...graph,
					deployments: Object.fromEntries(
						Object.entries(deployments).map(([id, record]) => [id, withSharedFacts(record, fact)])
					)
				}
			: graph;
	opened = {
		graph: openGraph(part.graph),
		schedule: part.schedule.map(({ start, graph }) => ({ start, graph: openGraph(graph) }))
	};
	openedParts.set(part, opened);
	return opened;
}

// What a root says of its parts, once for each root: how many records each holds and the summaries
// of those that a schedule entry changes, the position of each entry, and a record's summary once
// the entry at a position has started, or in the base graph before the first.
const rootsChecked = new WeakMap();
function rootChecks(root) {
	let checks = rootsChecked.get(root);
	if (checks) return checks;
	const counts = root.parts.map(() => 0);
	for (const kind of Object.keys(PART_KINDS))
		for (const [id, summary] of Object.entries(root.summaries[kind] ?? {})) {
			if (!Number.isSafeInteger(summary?.part) || counts[summary.part] === undefined)
				throw new Error(`${kind} ${id} names no part of the root.`);
			counts[summary.part]++;
		}
	const changes = root.parts.map(() => []);
	const dated = new Map();
	root.schedule.forEach(({ summaries }, position) => {
		for (const kind of Object.keys(PART_KINDS))
			for (const [id, summary] of Object.entries(summaries[kind] ?? {})) {
				changes[summary.part]?.push({ position, kind, id });
				const key = `${kind} ${id}`;
				if (!dated.has(key)) dated.set(key, []);
				dated.get(key).push({ position, summary });
			}
	});
	checks = {
		changes,
		counts,
		starts: new Map(root.schedule.map(({ start }, position) => [start, position])),
		summaryAt: (at, kind, id) =>
			dated.get(`${kind} ${id}`)?.findLast(({ position }) => position <= at)?.summary ??
			own(root.summaries[kind], id)
	};
	rootsChecked.set(root, checks);
	return checks;
}

/** Throws unless the summary repeats the record's fields, and a deployment's own date. */
function requireSummary(kind, id, record, summary) {
	const { retirementDate } = kind === 'deployments' ? record : summary;
	if (!same(recordSummary(kind, record, { part: summary.part, retirementDate }), summary))
		throw new Error(`${kind} ${id} differs from its summary.`);
}

/** Whether two JSON values are equal, in whatever order their keys stand. */
function same(left, right) {
	if (left === right) return true;
	if (Array.isArray(left))
		return (
			Array.isArray(right) &&
			left.length === right.length &&
			left.every((value, index) => same(value, right[index]))
		);
	return (
		isObject(left) &&
		hasKeys(right, Object.keys(left)) &&
		Object.keys(left).every((key) => same(left[key], right[key]))
	);
}

/** Whether a file has a SHA-512 in hex and a size of at most `limit` bytes. */
function isFile({ sha512, size }, limit) {
	return (
		typeof sha512 === 'string' &&
		/^[0-9a-f]{128}$/.test(sha512) &&
		Number.isSafeInteger(size) &&
		size > 0 &&
		size <= limit
	);
}

function isDate(value) {
	return (
		typeof value === 'string' &&
		/^\d{4}-\d{2}-\d{2}$/.test(value) &&
		new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
	);
}

function own(record, key) {
	return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function isObject(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasKeys(value, keys) {
	return (
		isObject(value) &&
		Object.keys(value).length === keys.length &&
		keys.every((key) => Object.hasOwn(value, key))
	);
}
