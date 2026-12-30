import { canonicalJson } from './canonical-json.mjs';
import { isPriceMultiplier, multipliedPrices, priceFactor } from './price-lists.mjs';

/**
 * What each file under source/data/ holds. Its path names the record, or the author, provider and
 * model of its records, so the file states only facts.
 */
const sourcePaths = [
	['companies', /^companies\.yaml$/],
	['locations', /^locations\.yaml$/],
	['authors', /^authors\/([^/]+)\/author\.yaml$/],
	['groups', /^authors\/([^/]+)\/groups\.yaml$/],
	['models', /^authors\/([^/]+)\/models\/([^/]+)\.yaml$/],
	['providers', /^providers\/([^/]+)\/provider\.yaml$/],
	['routes', /^providers\/([^/]+)\/routes\/([^/]+)\.yaml$/],
	['deployments', /^providers\/([^/]+)\/deployments\/([^/]+)\.yaml$/]
];

const nodeIdPattern = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export function validateNodeId(id, owner) {
	// unknown is the value of a fact that no source states, so no node takes it as its ID.
	if (!nodeIdPattern.test(id) || id === 'unknown') {
		throw new Error(`${owner}: invalid node ID ${JSON.stringify(id)}`);
	}
}

/** The kind of the records in the file at a path below source/data/, and the IDs in the path. */
export function sourceFile(path) {
	for (const [kind, pattern] of sourcePaths) {
		const match = pattern.exec(path);
		if (!match) continue;
		const ids = match.slice(1);
		for (const id of ids) validateNodeId(id, path);
		return { kind, ids };
	}
	throw new Error(`${path}: the catalog has no source file at this path`);
}

/** The path below source/data/ of the file that holds a record of the compiled graph. */
export function recordPath(graph, kind, id) {
	const record = graph[kind][id];
	switch (kind) {
		case 'authors':
			return `authors/${id}/author.yaml`;
		case 'groups':
			return `authors/${record.authorId}/groups.yaml`;
		case 'models':
			return `authors/${record.authorId}/models/${id}.yaml`;
		case 'providers':
			return `providers/${id}/provider.yaml`;
		case 'routes':
			return `providers/${record.providerId}/routes/${id}.yaml`;
		case 'deployments': {
			const [routeId] = Object.keys(record.routes);
			return deploymentsPath(graph.routes[routeId].providerId, record.modelId);
		}
	}
}

/** The path below source/data/ of the file that holds a model's deployments at a provider. */
export function deploymentsPath(providerId, modelId) {
	return `providers/${providerId}/deployments/${modelId}.yaml`;
}

/**
 * The source graph that the files state, given the facts of each by its path below source/data/:
 * its records by kind and ID, each with the author, provider or model that its path names, and the
 * provider whose directory holds each deployment.
 */
export function sourceGraph(files) {
	const lists = { companies: {}, locations: {} };
	const graph = {
		authors: {},
		groups: {},
		models: {},
		providers: {},
		routes: {},
		deployments: {}
	};
	const paths = new Map();
	const deploymentProviders = new Map();
	const add = (path, kind, id, facts, ownedByPath) => {
		validateNodeId(id, path);
		const held = paths.get(`${kind} ${id}`);
		if (held)
			throw new Error(
				`${path}: ${held} has the ID ${id}. End the ID of the one that is new with its author's ID, because an ID never changes what it names`
			);
		paths.set(`${kind} ${id}`, path);
		if (!isObject(facts)) throw new Error(`${path}: ${id} states no facts`);
		for (const key of Object.keys(ownedByPath))
			if (Object.hasOwn(facts, key)) throw new Error(`${path}: the path states ${key} of ${id}`);
		graph[kind][id] = { ...ownedByPath, ...facts };
	};
	for (const [path, facts] of files) {
		const { kind, ids } = sourceFile(path);
		if (!statesFacts(facts)) throw new Error(`${path}: the file states no facts`);
		const [owner, id] = ids;
		switch (kind) {
			case 'companies':
			case 'locations':
				lists[kind] = facts;
				break;
			case 'authors':
			case 'providers':
				add(path, kind, owner, facts, {});
				break;
			case 'groups':
				for (const [groupId, group] of Object.entries(facts))
					add(path, kind, groupId, group, { authorId: owner });
				break;
			case 'models':
				add(path, kind, id, facts, { authorId: owner });
				break;
			case 'routes':
				add(path, kind, id, facts, { providerId: owner });
				break;
			case 'deployments':
				for (const [deploymentId, deployment] of fileDeployments(path, `${owner}-${id}`, facts)) {
					add(path, kind, deploymentId, deployment, { modelId: id });
					deploymentProviders.set(deploymentId, owner);
				}
		}
	}
	for (const [kind, records] of Object.entries(graph))
		graph[kind] = Object.fromEntries(
			Object.entries(records).sort(([left], [right]) => left.localeCompare(right))
		);
	for (const [id, { routeIds }] of Object.entries(graph.deployments))
		for (const routeId of Array.isArray(routeIds) ? routeIds : []) {
			const provider = graph.routes[routeId]?.providerId;
			if (provider !== undefined && provider !== deploymentProviders.get(id))
				throw new Error(
					`${id}: route ${routeId} belongs to ${provider}, not ${deploymentProviders.get(id)}`
				);
		}
	return { source: { ...lists, graph }, deploymentProviders };
}

/**
 * The deployments of a file, each with every fact that the file states for it. `shared` holds the
 * facts that all of them have, and each deployment adds its own, so that no fact ever replaces
 * another. Prices alone can differ: a deployment costs the shared prices, `priceMultiplier` times
 * them, or the `pricing` that it states itself, and a dated price in `shared.periods` belongs to the
 * shared prices, which are those of the standard deployment when it takes them. A price that the
 * provider does not publish is unknown, in place of the list. The same facts have one spelling, so
 * the build refuses every other.
 */
function fileDeployments(path, standardId, file) {
	const { shared = {}, deployments, ...rest } = file;
	if (Object.keys(rest).length)
		throw new Error(`${path}: ${Object.keys(rest)} is neither shared nor deployments`);
	if (Object.hasOwn(file, 'shared') && !statesFacts(shared))
		throw new Error(`${path}: shared states no facts`);
	if (!statesFacts(deployments)) throw new Error(`${path}: the file lists no deployments`);
	const entries = Object.entries(deployments);
	for (const [id, deployment] of entries)
		if (!isObject(deployment))
			throw new Error(`${path}: ${id} needs a map of its own facts, {} when it adds none`);
	if (entries.length === 1 && statesFacts(shared))
		throw new Error(
			`${path}: shared needs several deployments, so state its facts in ${entries[0][0]}`
		);
	for (const [owner, { periods }] of [['shared', shared], ...entries])
		if (
			periods !== undefined &&
			!(Array.isArray(periods) && periods.every((period) => isObject(period?.set)))
		)
			throw new Error(
				`${path}: ${owner} needs periods as a list, each with the facts that it sets`
			);
	validateCommonFacts(path, entries);
	validatePriceLists(path, shared, entries, standardId);
	const { pricing: list, periods: sharedPeriods = [], ...facts } = shared;
	return entries.map(([id, { priceMultiplier: factor = '1', pricing, periods = [], ...own }]) => {
		const price = (prices) => (factor === '1' ? prices : multipliedPrices(prices, factor));
		const allPeriods = [
			...sharedPeriods.flatMap(({ set, ...period }) => {
				const { pricing: dated, ...others } = set;
				const applied = {
					...others,
					...(dated !== undefined && pricing === undefined && { pricing: price(dated) })
				};
				return Object.keys(applied).length ? [{ ...period, set: applied }] : [];
			}),
			...periods
		];
		return [
			id,
			{
				...withShared(`${path}: ${id}`, facts, own),
				pricing: pricing === undefined ? price(list) : pricing,
				...(allPeriods.length && { periods: allPeriods })
			}
		];
	});
}

/** The shared facts with those that a deployment adds. */
function withShared(owner, shared, own, path = []) {
	const facts = { ...shared };
	for (const [key, value] of Object.entries(own)) {
		if (!Object.hasOwn(shared, key)) facts[key] = value;
		else if (isObject(shared[key]) && isObject(value))
			facts[key] = withShared(owner, shared[key], value, [...path, key]);
		else
			throw new Error(`${owner} states ${[...path, key].join('.')}, which shared already states`);
	}
	return facts;
}

/** Throws when every deployment of a file states the same fact, which belongs in shared. */
function validateCommonFacts(path, entries) {
	const [[, first], ...others] = entries;
	if (others.length === 0) return;
	const find = (value, elsewhere, key) => {
		if (elsewhere.some((other) => other === undefined)) return;
		if (elsewhere.every((other) => same(other, value)))
			throw new Error(`${path}: every deployment states ${key}, so state it once in shared`);
		if (isObject(value) && elsewhere.every(isObject))
			for (const [name, inner] of Object.entries(value))
				find(
					inner,
					elsewhere.map((other) => other[name]),
					`${key}.${name}`
				);
	};
	for (const [key, value] of Object.entries(first))
		if (key !== 'priceMultiplier' && key !== 'pricing' && key !== 'periods')
			find(
				value,
				others.map(([, other]) => other[key]),
				key
			);
	for (const period of first.periods ?? [])
		if (
			period.set.pricing === undefined &&
			others.every(([, { periods = [] }]) => periods.some((other) => same(other, period)))
		)
			throw new Error(
				`${path}: every deployment has the period ${period.name}, so state it once in shared`
			);
}

/**
 * Throws unless the prices of a file's deployments are stated once: the shared prices are those of
 * one deployment at least, several take them, and none states a list that is a multiple of them.
 */
function validatePriceLists(path, shared, entries, standardId) {
	const taking = entries.filter(([, { pricing }]) => pricing === undefined);
	if (entries.length > 1 && entries.every(([, { pricing }]) => pricing === 'unknown'))
		throw new Error(`${path}: every deployment states pricing, so state it once in shared`);
	for (const [id, { priceMultiplier, pricing }] of entries) {
		if (priceMultiplier === undefined) continue;
		if (pricing !== undefined)
			throw new Error(`${path}: ${id} states both pricing and priceMultiplier`);
		if (!isObject(shared.pricing))
			throw new Error(`${path}: ${id} states priceMultiplier, and shared states no prices`);
		if (!isPriceMultiplier(priceMultiplier))
			throw new Error(
				`${path}: ${id} needs a priceMultiplier above 0 other than 1, as a decimal string with at most four places`
			);
		if (id === standardId)
			throw new Error(
				`${path}: ${id} is the standard deployment, so state its pricing in shared and that of the others as multiples of it`
			);
	}
	if (shared.pricing === undefined) {
		if ((shared.periods ?? []).some(({ set }) => set.pricing !== undefined))
			throw new Error(`${path}: shared.periods dates pricing that shared does not state`);
		const priced = entries.filter(([, { pricing }]) => pricing !== undefined);
		for (const [index, [id, { pricing }]] of priced.entries())
			for (const [other, { pricing: list }] of priced.slice(0, index)) {
				const factor = priceFactor(pricing, list);
				if (factor)
					throw new Error(
						`${path}: ${id} costs ${factor} times what ${other} does, so state one of the lists once in shared`
					);
			}
		return;
	}
	if (taking.length < 2)
		throw new Error(`${path}: shared states pricing that fewer than two deployments cost`);
	const base = taking.find(([, { priceMultiplier }]) => priceMultiplier === undefined);
	if (!base)
		throw new Error(`${path}: no deployment costs the shared pricing itself, so share that of one`);
	const list = priceTree(shared);
	for (const [id, deployment] of entries) {
		if (deployment.pricing === undefined) continue;
		const own = priceTree(deployment, list);
		const factor = own && priceFactor(own, list);
		if (factor)
			throw new Error(
				`${path}: ${id} costs ${factor} times the shared pricing, so state ${factor === '1' ? 'none' : `priceMultiplier: '${factor}'`}`
			);
	}
	// A dated price that every deployment on the shared prices has at its own multiple is one of the
	// shared prices.
	for (const period of base[1].periods ?? []) {
		const dated = period.set.pricing;
		if (dated === undefined) continue;
		const sameEverywhere = taking.every(([, { priceMultiplier = '1', periods = [] }]) => {
			const other = periods.find((candidate) => periodKey(candidate) === periodKey(period));
			return other?.set.pricing && priceFactor(other.set.pricing, dated) === priceMultiplier;
		});
		if (sameEverywhere)
			throw new Error(
				`${path}: every deployment on the shared pricing has the period ${period.name}, so state it once in shared`
			);
	}
}

/**
 * A price list with its dated prices as one tree, or, for a deployment to compare with a list, the
 * same periods of its own, and null when it lacks one of them.
 */
function priceTree({ pricing, periods = [] }, list) {
	const dated = new Map(
		periods
			.filter(({ set }) => set.pricing !== undefined)
			.map((period) => [periodKey(period), period.set.pricing])
	);
	const keys = list ? Object.keys(list).filter((key) => key !== 'pricing') : [...dated.keys()];
	if (!keys.every((key) => dated.has(key))) return null;
	return { pricing, ...Object.fromEntries(keys.map((key) => [key, dated.get(key)])) };
}

function periodKey({ name, start, end }) {
	return JSON.stringify([name, start, end ?? null]);
}

function same(left, right) {
	return canonicalJson(left) === canonicalJson(right);
}

function statesFacts(value) {
	return isObject(value) && Object.keys(value).length > 0;
}

function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}
