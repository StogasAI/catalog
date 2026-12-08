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

/**
 * Lists each name of the previous catalog that the current catalog no longer gives to the same
 * record. A record's names are its ID and aliases, read as a request's model field reads them.
 */
export function droppedNames(previous, current) {
	const dropped = [];
	const providers = new Map();
	for (const [kind, collection] of recordKinds) {
		const owners = new Map();
		for (const [id, record] of Object.entries(current.summaries[collection])) {
			for (const name of [id, ...(record.aliases ?? [])]) owners.set(selectorKey(name), id);
		}
		for (const [id, record] of Object.entries(previous.summaries[collection])) {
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

/**
 * Applies the reviewed list of names that leave after a release. Returns the names that the list
 * does not cover and the entries that cover nothing, which must leave the list.
 */
export function reviewDroppedNames(dropped, reviewed, release) {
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
