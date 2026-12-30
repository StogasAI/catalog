import { canonicalJson } from './canonical-json.mjs';
import { withChanges } from './schedule.mjs';

const nodeKinds = ['authors', 'groups', 'models', 'providers', 'routes', 'deployments'];

// A period changes facts about a node, never its identity, its edges, when it retires or whether
// Stogas serves it, so every dated state has the same nodes, selectors and links as the base
// graph, and each record has one retirement date and one answer to whether Stogas serves it. A
// route's service, API and batch mark, and a deployment's upstream and hosting, are what the node is,
// and the options that a deployment requires decide whether Stogas's own account serves it. A
// service states its own periods, which are those of each of its routes.
const structuralFields = new Set([
	'aliases',
	'authorId',
	'baseModelIds',
	'batch',
	'companyId',
	'groupIds',
	'hosting',
	'interface',
	'modelId',
	'parentIds',
	'periods',
	'postQuantumTls',
	'providerId',
	'refusalsRemoved',
	'requiredAccountOptions',
	'retirementDate',
	'routeIds',
	'service',
	'stogasByok',
	'stogasManaged',
	'succeeds',
	'upstream'
]);

/**
 * Splits source periods into the base graph, which has no periods, and one complete graph
 * for each instant at which a period starts or ends. A state lasts until the next one, and
 * shares with the state before it, or with the base graph, every node that the instant does not
 * change, so that later steps tell the changed ones by identity.
 * The index names each period and its node, which the states alone cannot say.
 */
export function periodStates(graph) {
	const base = {};
	const periods = [];
	// The nodes that each instant changes, each with all of its periods.
	const changes = new Map();
	for (const kind of nodeKinds) {
		base[kind] = {};
		for (const [id, node] of Object.entries(graph[kind] ?? {})) {
			const { periods: sourcePeriods = [], ...facts } = node;
			base[kind][id] = facts;
			const nodePeriods = validatePeriods(kind, id, facts, sourcePeriods);
			periods.push(...nodePeriods);
			const instants = nodePeriods.flatMap(({ start, end }) => [start, end]);
			for (const at of new Set(instants.filter(Number.isFinite))) {
				if (!changes.has(at)) changes.set(at, []);
				changes.get(at).push({ kind, id, nodePeriods });
			}
		}
	}
	let current = base;
	const states = [...changes.keys()]
		.sort((left, right) => left - right)
		.map((at) => {
			const changed = {};
			for (const { kind, id, nodePeriods } of changes.get(at))
				(changed[kind] ??= {})[id] = nodePeriods
					.filter(({ start, end }) => start <= at && at < end)
					.reduce(applyPeriod, base[kind][id]);
			current = withChanges(current, changed);
			return { start: timestamp(at), graph: current };
		});
	const index = periods
		.sort(
			(left, right) =>
				left.start - right.start ||
				nodeKinds.indexOf(left.kind) - nodeKinds.indexOf(right.kind) ||
				(left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
		)
		.map(({ kind, id, name, start, end }) => ({
			kind,
			id,
			name,
			start: timestamp(start),
			end: Number.isFinite(end) ? timestamp(end) : null
		}));
	return { base, states, periods: index };
}

function validatePeriods(kind, id, node, periods) {
	const checked = periods.map((period, index) => {
		const owner = `${kind}.${id}.periods[${index}]`;
		const start = instant(period.start, owner);
		const end = period.end === undefined ? Infinity : instant(period.end, owner);
		if (end <= start) throw new Error(`${owner} must end after it starts`);
		const { set } = period;
		const changes = statedFacts(set);
		if (changes.length === 0) throw new Error(`${owner} changes nothing`);
		for (const field of Object.keys(set)) {
			if (field === 'services')
				throw new Error(`${owner} cannot change services; state it in the service that it changes`);
			if (structuralFields.has(field)) {
				throw new Error(`${owner} cannot change ${field}; add or edit nodes instead`);
			}
		}
		// A period changes what a provider's account options do, never which ones it has.
		const optionNames = (options = []) => canonicalJson(options.map(({ id }) => id));
		if (
			kind === 'providers' &&
			set.accountOptions &&
			optionNames(set.accountOptions) !== optionNames(node.accountOptions)
		)
			throw new Error(`${owner} cannot change which account options the provider has or their IDs`);
		// Stogas serves no deployment whose price is unknown.
		if (kind === 'deployments' && set.pricing && [node.pricing, set.pricing].includes('unknown'))
			throw new Error(`${owner} cannot change whether the price is known`);
		for (const { path, value } of changes) {
			const current = path.reduce((from, key) => from?.[key], node);
			if (current !== undefined && canonicalJson(current) === canonicalJson(value)) {
				throw new Error(`${owner} sets ${path.join('.')} to the value it already has`);
			}
		}
		return { owner, changes, period: { kind, id, name: period.name, start, end, set } };
	});
	// Periods of a node can run at the same time when they change different facts, so each fact
	// has one value at every instant, whatever order the periods apply in. A price that two reasons
	// change at once is a period of its own, because only its provider says how the two combine.
	for (const [index, { owner, changes, period }] of checked.entries()) {
		for (const other of checked.slice(0, index)) {
			if (period.start >= other.period.end || other.period.start >= period.end) continue;
			for (const { path } of changes) {
				const shared = other.changes.find((change) => nested(path, change.path));
				if (shared !== undefined) {
					throw new Error(
						`${owner} changes ${path.join('.')} while ${other.owner} changes ${shared.path.join('.')}`
					);
				}
			}
		}
	}
	return checked.map(({ period }) => period);
}

/** Each fact that a period states, in the form that the node states it, with its path. */
function statedFacts(facts, path = []) {
	return Object.entries(facts).flatMap(([key, value]) =>
		isObject(value) ? statedFacts(value, [...path, key]) : [{ path: [...path, key], value }]
	);
}

/** Whether two paths name the same fact, or one fact holds the other. */
function nested(left, right) {
	const shared = Math.min(left.length, right.length);
	return left.slice(0, shared).every((key, index) => key === right[index]);
}

/** The node with the facts that the period states in place of its own. */
function applyPeriod(node, { set }) {
	return withFacts(node, set);
}

function withFacts(current, facts) {
	if (!isObject(current) || !isObject(facts)) return structuredClone(facts);
	return {
		...current,
		...Object.fromEntries(
			Object.entries(facts).map(([key, value]) => [key, withFacts(current[key], value)])
		)
	};
}

function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function instant(value, owner) {
	const at = Date.parse(value);
	if (Number.isNaN(at) || timestamp(at) !== value) {
		throw new Error(`${owner} has an invalid time ${value}`);
	}
	return at;
}

function timestamp(at) {
	return new Date(at).toISOString().replace('.000Z', 'Z');
}
