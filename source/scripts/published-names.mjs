// Finds the names that a catalog takes away from the release before it. Policies, credentials,
// saved filters and clients hold catalog names as text, so a published name keeps naming its record.
import { selectorKey } from './selectors.mjs';

const recordKinds = [
	['author', 'authors'],
	['provider', 'providers'],
	['route', 'routes'],
	['model', 'models'],
	['group', 'groups'],
	['deployment', 'deployments']
];

// The records that a record belongs to. A record that changes one is another record under the
// same name.
const parentFields = ['authorId', 'providerId', 'modelId'];

/**
 * Lists each name of the previous catalog that no longer finds the same record in the current one.
 * A record's names are its ID and aliases, which find it in any spelling that requests and policies
 * match (`selectorKey`), so an alias that only repeats another name can go. An ID also keeps its
 * spelling, because the logs of requests hold it.
 */
export function droppedNames(previous, current) {
	const dropped = [];
	const providers = new Map();
	for (const [kind, collection] of recordKinds) {
		const before = previous.summaries[collection];
		const owners = new Map();
		for (const [id, record] of Object.entries(current.summaries[collection])) {
			for (const name of [id, ...(record.aliases ?? [])]) owners.set(selectorKey(name), id);
		}
		for (const [id, record] of Object.entries(before)) {
			const owner = owners.get(selectorKey(id));
			if (kind === 'provider' && owner) providers.set(id, owner);
			if (!owner) {
				dropped.push({
					kind,
					name: id,
					problem: record.aliases
						? `no ${kind} has this name. Keep it as an alias of the ${kind} that replaces it, or keep the ${kind} with its retirement date.`
						: `no ${kind} has this ID. A ${kind} keeps its ID, and one that goes away stays with its retirement date.`
				});
			} else if (owner !== id && selectorKey(owner) === selectorKey(id)) {
				dropped.push({
					kind,
					name: id,
					problem: `this ${kind} is now ${owner}. An ID keeps its spelling, because the logs of requests hold it.`
				});
			} else if (owner !== id && Object.hasOwn(before, owner)) {
				dropped.push({
					kind,
					name: id,
					problem: `this ${kind} is now an alias of ${owner}, which was another ${kind}. A name keeps its own record.`
				});
			} else {
				const now = current.summaries[collection][owner];
				for (const field of parentFields) {
					if (record[field] !== undefined && record[field] !== now[field]) {
						dropped.push({
							kind,
							name: id,
							problem: `its ${field} changed from ${record[field]} to ${now[field]}, so the name no longer names the same ${kind}.`
						});
					}
				}
			}
			for (const alias of record.aliases ?? []) {
				const aliasOwner = owners.get(selectorKey(alias));
				if (!aliasOwner) {
					dropped.push({ kind, name: alias, problem: `no ${kind} has this alias of ${id}.` });
				} else if (owner && aliasOwner !== owner) {
					dropped.push({
						kind,
						name: alias,
						problem: `this alias of ${id} now names ${aliasOwner}, where ${id} is ${owner}.`
					});
				}
			}
		}
	}
	for (const [id, owner] of providers) {
		const options = new Set(
			(current.summaries.providers[owner].accountOptions ?? []).map((option) => option.id)
		);
		for (const option of previous.summaries.providers[id].accountOptions ?? []) {
			if (!options.has(option.id)) {
				dropped.push({
					kind: 'accountOption',
					name: `${id}/${option.id}`,
					problem: `provider ${owner} has no account option with this ID. An account option keeps its ID.`
				});
			}
		}
	}
	for (const [kind, collection] of [
		['company', 'companies'],
		['location', 'locations']
	]) {
		for (const id of Object.keys(previous[collection])) {
			if (!Object.hasOwn(current[collection], id)) {
				dropped.push({
					kind,
					name: id,
					problem: `no ${kind} has this ID. A ${kind} keeps its ID.`
				});
			}
		}
	}
	return dropped;
}

const reviewedKinds = new Set([
	...recordKinds.map(([kind]) => kind),
	'accountOption',
	'company',
	'location'
]);

/**
 * Applies the reviewed list of names that leave after a release. Returns the names that the list
 * does not cover and the entries that cover nothing, which must leave the list.
 */
export function reviewDroppedNames(dropped, reviewed, release) {
	for (const entry of reviewed) {
		const { kind, name, lastRelease, reason, ...rest } = entry;
		if (
			!reviewedKinds.has(kind) ||
			typeof name !== 'string' ||
			name === '' ||
			!Number.isInteger(lastRelease) ||
			lastRelease < 1 ||
			typeof reason !== 'string' ||
			reason.trim().length < 10 ||
			Object.keys(rest).length > 0
		) {
			throw new Error(
				`source/dropped-names.json: ${JSON.stringify(entry)} needs a kind, a name, the number of the last release that had the name, and a reason of at least ten characters, and nothing else.`
			);
		}
	}
	const covered = new Set();
	const refused = dropped.filter(({ kind, name }) => {
		const entry = reviewed.find(
			(candidate) =>
				candidate.kind === kind && candidate.name === name && candidate.lastRelease === release
		);
		if (entry) covered.add(entry);
		return !entry;
	});
	return { refused, unused: reviewed.filter((entry) => !covered.has(entry)) };
}
