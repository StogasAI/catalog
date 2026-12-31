import { createHash } from 'node:crypto';
import { canonicalJson, canonicalJsonValue } from './canonical-json.mjs';
import {
	CATALOG_KINDS,
	CATALOG_PART_LIMIT,
	CATALOG_PART_SCHEMA,
	CATALOG_SCHEMA,
	PART_KINDS,
	SHARED_FACTS,
	STOGAS_MODES,
	recordSummary,
	withSharedFacts
} from './catalog-files.mjs';
import { chainHashes } from './chain-hashes.mjs';
import { ancestorGroupIds } from './model-groups.mjs';

// Records go to parts by how Stogas serves them, those that it does not serve last, so each part
// holds records that it serves in the same ways. Among these, the records without a retirement date
// go by kind, owner and ID, and then those with one by date, kind, owner and ID, so that a part's
// records retire together and a release with later retirements adds parts after the others. A part
// ends before a record whose kind and ID hash below the record's share of PART_BYTES, so the records
// of a part take PART_BYTES on average whatever the size of each, without the facts that they share,
// and where a part ends depends only on the record there: adding, changing or removing a record
// changes its part, and the part beside it only when the record starts or stops ending one. A part
// also ends where the dated records start, and before its file would pass the limit of a part.
export const PART_BYTES = 128 * 1024;
// What stands for the position of a fact where the size of a record counts before its part is known:
// no part has room for more values of one fact.
const ANY_POSITION = 9999;
const KIND_RANKS = new Map(Object.keys(PART_KINDS).map((kind, rank) => [kind, rank]));
/** The kinds that the root summarizes by ID. It lists the deployments beside their parts. */
const SUMMARIZED_KINDS = CATALOG_KINDS.filter((kind) => kind !== 'deployments');

/**
 * A provider with what the build derives for each account option from the deployments that the
 * option reaches: its retirement date, the last date of those deployments once all of them have
 * one, and `stogasByok: false` when Stogas serves none of them with a customer's credential.
 * Readers stop offering such an option to credentials, while policies and request records keep its
 * ID. An option without a date, or that reaches a deployment which Stogas serves, leaves the
 * member out.
 */
function withOptionFacts(provider, dates, unserved) {
	if (!provider.accountOptions?.some(({ id }) => dates[id] || unserved.has(id))) return provider;
	return {
		...provider,
		accountOptions: provider.accountOptions.map((option) => ({
			...option,
			...(dates[option.id] && { retirementDate: dates[option.id] }),
			...(unserved.has(option.id) && { stogasByok: false })
		}))
	};
}

/**
 * The record that owns another for ordering: a model's author, and a route's or a deployment's
 * provider, so that a provider's records sit together.
 */
function owner(graph, kind, record) {
	if (kind === 'models') return record.authorId;
	if (kind === 'routes') return record.providerId;
	return graph.routes[Object.keys(record.routes)[0]]?.providerId ?? '';
}

/**
 * Splits a catalog into its root, its parts and its file of chain hashes. The `json` of each is the
 * exact file, which the root names by SHA-512 and size, a part with the latest retirement date of
 * its records too.
 */
export function partitionCatalog(catalog) {
	const { graph, schedule } = catalog;
	const dates = retirementDates(graph);
	const dateOf = (kind, id) => dates[kind][id];
	const serving = stogasServing(graph);
	const servingOf = (kind, id) => serving[kind][id];
	const unservedOptions = optionsWithoutByok(graph);
	// Each distinct value of a shared fact, once for the whole catalog, by its canonical JSON. Most
	// values repeat one with its members in the same order, which their plain JSON finds sooner.
	const distinct = new Map();
	const written = new Map();
	const factOf = (field, value) => {
		const plain = `${field} ${JSON.stringify(value)}`;
		let fact = written.get(plain);
		if (!fact) {
			const key = `${field} ${canonicalJsonValue(value)}`;
			fact = distinct.get(key) ?? { value, size: jsonBytes(value) + 1 };
			distinct.set(key, fact);
			written.set(plain, fact);
		}
		return fact;
	};
	// The dated versions of each record that has some, by its kind and ID.
	const changed = new Map();
	for (const { start, graph: records } of schedule)
		for (const [kind, nodes] of Object.entries(records))
			for (const [id, record] of Object.entries(nodes)) {
				const key = `${kind}/${id}`;
				if (!changed.has(key)) changed.set(key, []);
				changed.get(key).push({ start, record });
			}
	const records = Object.keys(PART_KINDS).flatMap((kind) =>
		Object.entries(graph[kind]).map(([id, record]) => {
			// The record's versions with the entry of `distinct` in place of each shared fact.
			const facts = new Set();
			const shared = (version) =>
				kind === 'deployments'
					? withSharedFacts(version, (field, value) => {
							const fact = factOf(field, value);
							facts.add(fact);
							return fact;
						})
					: version;
			const versions = [{ start: null, record }, ...(changed.get(`${kind}/${id}`) ?? [])].map(
				({ start, record: version }) => ({ start, record: shared(version) })
			);
			const sized = (version) =>
				kind === 'deployments' ? withSharedFacts(version, () => ANY_POSITION) : version;
			return {
				kind,
				id,
				date: dateOf(kind, id),
				// How Stogas serves the record: 0 in both ways, up to 3 in none.
				modes: STOGAS_MODES.reduce((rank, mode) => rank * 2 + !servingOf(kind, id)[mode], 0),
				owner: owner(graph, kind, record),
				versions,
				facts,
				// What the record adds to its part's file without the facts: its member, and its member of
				// each schedule entry that changes it with that entry's frame, which is at least the file's
				// share because records that change at the same start share one entry.
				weight: versions.reduce(
					(sum, { start, record: version }) =>
						sum + (start === null ? 0 : entryBytes(start, kind)) + memberBytes(id, sized(version)),
					0
				)
			};
		})
	);
	records.sort(
		(left, right) =>
			left.modes - right.modes ||
			Number(left.date !== null) - Number(right.date !== null) ||
			compare(left.date ?? '', right.date ?? '') ||
			KIND_RANKS.get(left.kind) - KIND_RANKS.get(right.kind) ||
			compare(left.owner, right.owner) ||
			compare(left.id, right.id)
	);
	const assignment = cut(records);
	const contents = Array.from({ length: records.length ? assignment.at(-1) + 1 : 0 }, () => ({
		facts: Object.fromEntries(SHARED_FACTS.map((field) => [field, []])),
		positions: new Map(),
		graph: {},
		schedule: new Map(),
		through: null,
		serving: null
	}));
	const partOf = Object.fromEntries(Object.keys(PART_KINDS).map((kind) => [kind, new Map()]));
	records.forEach(({ kind, id, date, versions }, index) => {
		const content = contents[assignment[index]];
		const position = (field, fact) => {
			if (!content.positions.has(fact))
				content.positions.set(fact, content.facts[field].push(fact.value) - 1);
			return content.positions.get(fact);
		};
		for (const { start, record } of versions) {
			if (start !== null && !content.schedule.has(start))
				content.schedule.set(start, { start, graph: {} });
			const held = start === null ? content.graph : content.schedule.get(start).graph;
			(held[kind] ??= {})[id] = kind === 'deployments' ? withSharedFacts(record, position) : record;
		}
		if (date !== null && (content.through === null || date > content.through))
			content.through = date;
		content.serving ??= servingOf(kind, id);
		partOf[kind].set(id, assignment[index]);
	});
	const parts = contents.map(({ facts, graph: held, schedule: entries }) =>
		file({
			schema: CATALOG_PART_SCHEMA,
			facts,
			graph: held,
			schedule: schedule.flatMap(({ start }) => entries.get(start) ?? [])
		})
	);
	for (const { size } of parts)
		if (size > CATALOG_PART_LIMIT)
			throw new Error(`A catalog part is ${size} bytes; the limit is ${CATALOG_PART_LIMIT}.`);
	const chains = file(chainHashes(catalog));
	const summarize = (kind, id, record) =>
		recordSummary(
			kind,
			kind === 'providers'
				? withOptionFacts(record, dates.options[id] ?? {}, unservedOptions.get(id) ?? new Set())
				: record,
			{
				part: partOf[kind]?.get(id),
				retirementDate: dateOf(kind, id),
				serving: servingOf(kind, id)
			}
		);
	const summaries = Object.fromEntries(
		SUMMARIZED_KINDS.map((kind) => [
			kind,
			Object.fromEntries(
				Object.entries(graph[kind]).map(([id, record]) => [id, summarize(kind, id, record)])
			)
		])
	);
	// The summaries in effect as the schedule goes on.
	const current = Object.fromEntries(
		SUMMARIZED_KINDS.map((kind) => [kind, { ...summaries[kind] }])
	);
	const root = {
		schema: CATALOG_SCHEMA,
		locations: catalog.locations,
		companies: catalog.companies,
		summaries,
		parts: parts.map(({ sha512, size }, index) => ({
			sha512,
			size,
			through: contents[index].through,
			...contents[index].serving,
			deployments: listDeployments(contents[index].graph.deployments, dates.deployments)
		})),
		chains: { sha512: chains.sha512, size: chains.size },
		periods: catalog.periods,
		// Every start stays, because parts can change where the root does not.
		schedule: schedule.map(({ start, graph: changed }) => {
			const differing = {};
			for (const kind of SUMMARIZED_KINDS)
				for (const [id, record] of Object.entries(changed[kind] ?? {})) {
					const summary = summarize(kind, id, record);
					if (canonicalJson(summary) !== canonicalJson(current[kind][id]))
						(differing[kind] ??= {})[id] = current[kind][id] = summary;
				}
			return { start, summaries: differing };
		})
	};
	return { root, parts, chains };
}

/**
 * The deployments of a part as the root lists them beside it: those with the same routes and
 * retirement date together, by model. A dated change never changes any of these (periods.mjs), so
 * the list holds at every date.
 */
function listDeployments(deployments = {}, dates) {
	const lists = new Map();
	for (const [id, { modelId, routes }] of Object.entries(deployments)) {
		const routeIds = Object.keys(routes).sort();
		const retirementDate = dates[id];
		const key = `${retirementDate} ${routeIds.join(' ')}`;
		if (!lists.has(key))
			lists.set(key, { routeIds, ...(retirementDate && { retirementDate }), models: {} });
		(lists.get(key).models[modelId] ??= []).push(id);
	}
	return [...lists.values()];
}

/** The earlier of two dates, either of which can be null. */
export function earliest(left, right) {
	return left === null || (right !== null && right < left) ? right : left;
}

/**
 * Each record's retirement date, by kind and ID, or null. A record retires with the last of the
 * records it exists for, once all of them have dates: a model or a route with its deployments, a
 * provider with its routes, an author with its models, and a group with the models in it and in
 * its child groups. A record without such records is listed on purpose, so it has no date of that
 * kind. A deployment retires on its own date, and a route on its own date if that comes first; the
 * build has applied the dates that a provider names for a route or for itself to the route and to
 * each deployment that it ends. Periods change neither dates nor edges, so every state has the
 * base graph's dates.
 */
export function retirementDates(graph) {
	const latest = (dates = []) =>
		dates.length && dates.every((date) => date !== null)
			? dates.reduce((later, date) => (date > later ? date : later))
			: null;
	// Each record's date from the dates of the records it exists for, listed by its ID.
	const dated = (kind, pairs) => {
		const members = new Map();
		for (const [id, date] of pairs) {
			if (!members.has(id)) members.set(id, []);
			members.get(id).push(date);
		}
		return Object.fromEntries(Object.keys(graph[kind]).map((id) => [id, latest(members.get(id))]));
	};
	const deployments = Object.fromEntries(
		Object.entries(graph.deployments).map(([id, { retirementDate }]) => [id, retirementDate])
	);
	const models = dated(
		'models',
		Object.entries(graph.deployments).map(([id, { modelId }]) => [modelId, deployments[id]])
	);
	const routes = dated(
		'routes',
		Object.entries(graph.deployments).flatMap(([id, deployment]) =>
			Object.keys(deployment.routes).map((routeId) => [routeId, deployments[id]])
		)
	);
	for (const [id, route] of Object.entries(graph.routes))
		routes[id] = earliest(route.retirementDate ?? null, routes[id]);
	const providers = dated(
		'providers',
		Object.entries(graph.routes).map(([id, { providerId }]) => [providerId, routes[id]])
	);
	const authors = dated(
		'authors',
		Object.entries(graph.models).map(([id, { authorId }]) => [authorId, models[id]])
	);
	const groups = dated(
		'groups',
		Object.entries(graph.models).flatMap(([id, model]) =>
			ancestorGroupIds(graph.groups, model.groupIds).map((groupId) => [groupId, models[id]])
		)
	);
	// An account option exists for each deployment that it reaches, until the deployment retires. IDs
	// hold no slash, so a key names one option.
	const reach = new Map();
	for (const [id, deployment] of Object.entries(graph.deployments))
		for (const key of reachingOptions(graph, deployment)) {
			if (!reach.has(key)) reach.set(key, []);
			reach.get(key).push(deployments[id]);
		}
	const options = Object.fromEntries(
		Object.entries(graph.providers).map(([providerId, provider]) => [
			providerId,
			Object.fromEntries(
				(provider.accountOptions ?? []).map(({ id }) => [
					id,
					latest(reach.get(`${providerId}/${id}`))
				])
			)
		])
	);
	return { authors, groups, models, providers, routes, deployments, options };
}

/**
 * How Stogas serves each record, by kind and ID: whether with a customer's own credential, and
 * whether with its own account. A route and a deployment say so themselves, since the build has
 * given each route its provider's answers and each deployment its routes'. Any other record is
 * served in a way once one of the records it exists for is, as it retires with them: a model or a
 * route with its deployments, a provider with its routes, an author with its models, and a group
 * with the models in it and in its child groups. Periods cannot change the answers.
 */
function stogasServing(graph) {
	const byMode = Object.fromEntries(STOGAS_MODES.map((mode) => [mode, servedRecords(graph, mode)]));
	return Object.fromEntries(
		Object.entries(byMode.stogasByok).map(([kind, ids]) => [
			kind,
			Object.fromEntries(
				Object.keys(ids).map((id) => [
					id,
					Object.fromEntries(STOGAS_MODES.map((mode) => [mode, byMode[mode][kind][id]]))
				])
			)
		])
	);
}

/** The account options that reach a deployment, each as `provider/option`. */
function reachingOptions(graph, { accountOptions = [], routes }) {
	const [routeId] = Object.keys(routes);
	return accountOptions.map((optionId) => `${graph.routes[routeId].providerId}/${optionId}`);
}

/**
 * Each provider's account options that reach no deployment which Stogas serves with a customer's
 * credential, the only kind of credential that holds an option.
 */
function optionsWithoutByok(graph) {
	const served = new Set(
		Object.values(graph.deployments).flatMap((deployment) =>
			deployment.stogasByok ? reachingOptions(graph, deployment) : []
		)
	);
	return new Map(
		Object.entries(graph.providers).map(([providerId, provider]) => [
			providerId,
			new Set(
				(provider.accountOptions ?? [])
					.map(({ id }) => id)
					.filter((id) => !served.has(`${providerId}/${id}`))
			)
		])
	);
}

/** Whether Stogas serves each record in one way, by kind and ID. */
function servedRecords(graph, mode) {
	// Each record is served when one of the records it exists for is, or when it has none.
	const derived = (kind, pairs) => {
		const answers = new Map();
		for (const [id, served] of pairs) {
			if (!answers.has(id)) answers.set(id, []);
			answers.get(id).push(served);
		}
		return Object.fromEntries(
			Object.keys(graph[kind]).map((id) => {
				const listed = answers.get(id) ?? [];
				return [id, !listed.length || listed.includes(true)];
			})
		);
	};
	const deployments = Object.fromEntries(
		Object.entries(graph.deployments).map(([id, deployment]) => [id, deployment[mode]])
	);
	const models = derived(
		'models',
		Object.entries(graph.deployments).map(([id, { modelId }]) => [modelId, deployments[id]])
	);
	const routes = derived(
		'routes',
		Object.entries(graph.deployments).flatMap(([id, deployment]) =>
			Object.keys(deployment.routes).map((routeId) => [routeId, deployments[id]])
		)
	);
	for (const [id, route] of Object.entries(graph.routes)) routes[id] = route[mode] && routes[id];
	const providers = derived(
		'providers',
		Object.entries(graph.routes).map(([id, { providerId }]) => [providerId, routes[id]])
	);
	const authors = derived(
		'authors',
		Object.entries(graph.models).map(([id, { authorId }]) => [authorId, models[id]])
	);
	const groups = derived(
		'groups',
		Object.entries(graph.models).flatMap(([id, model]) =>
			ancestorGroupIds(graph.groups, model.groupIds).map((groupId) => [groupId, models[id]])
		)
	);
	return { authors, groups, models, providers, routes, deployments };
}

/** The part of each record, in order. */
function cut(records) {
	const frame = byteLength(
		canonicalJson({
			schema: CATALOG_PART_SCHEMA,
			facts: Object.fromEntries(SHARED_FACTS.map((field) => [field, []])),
			graph: {},
			schedule: []
		})
	);
	const parts = [];
	let part = 0;
	let size = 0;
	let kinds = new Set();
	let facts = new Set();
	let last;
	for (const record of records) {
		const { kind, id, date, modes, weight } = record;
		// The first record of a kind in a part adds the kind's member too, and the first with a fact
		// the fact.
		const grows = () =>
			weight +
			(kinds.has(kind) ? 0 : jsonBytes(kind) + 3) +
			[...record.facts].reduce((sum, fact) => (facts.has(fact) ? sum : sum + fact.size), 0);
		if (
			size > 0 &&
			(isBoundary(kind, id, weight) ||
				frame + size + grows() > CATALOG_PART_LIMIT ||
				modes !== last.modes ||
				(date !== null && last.date === null))
		) {
			part += 1;
			size = 0;
			kinds = new Set();
			facts = new Set();
		}
		parts.push(part);
		size += grows();
		kinds.add(kind);
		for (const fact of record.facts) facts.add(fact);
		last = record;
	}
	return parts;
}

function file(value) {
	const json = canonicalJson(value);
	const sha512 = createHash('sha512').update(json).digest('hex');
	return { json, sha512, size: byteLength(json) };
}

// A member with its colon and the comma that can follow it.
function memberBytes(id, record) {
	return jsonBytes(id) + 1 + jsonBytes(record) + 1;
}

function entryBytes(start, kind) {
	return jsonBytes({ start, graph: { [kind]: {} } }) + 2;
}

/** The bytes of a value in a file, which are as many whatever the order of its members. */
function jsonBytes(value) {
	return byteLength(JSON.stringify(value));
}

function isBoundary(kind, id, weight) {
	const hash = createHash('sha512').update(`${kind}\0${id}`).digest().readUInt32BE(0);
	return hash < (Math.min(weight, PART_BYTES) / PART_BYTES) * 2 ** 32;
}

function compare(left, right) {
	return left < right ? -1 : left > right ? 1 : 0;
}

function byteLength(value) {
	return Buffer.byteLength(value);
}
