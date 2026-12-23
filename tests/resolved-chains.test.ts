import { expect, test } from 'bun:test';
import { catalog } from './generated-catalog';
import { stogasServes } from '../source/scripts/catalog-files.mjs';
import { chainHashes } from '../source/scripts/chain-hashes.mjs';
import { readGeneratedChains } from '../source/scripts/generated-catalog.mjs';
import {
	everyStateCatalogChains,
	resolvedCatalogChains
} from '../source/scripts/resolved-chains.mjs';
import { catalogAt } from '../source/scripts/schedule.mjs';

function chains(graph = catalog.graph) {
	return [...resolvedCatalogChains(graph)];
}

/** The notes that a record of this kind states itself, or undefined when it states none. */
function own(record: { notes?: { kind: string }[] }, kind: string) {
	const notes = record.notes?.filter((note) => note.kind === kind);
	return notes?.length ? notes : undefined;
}

test('compiled chain hashes identify individual executable paths and resolved facts', () => {
	const resolved = chains();
	expect(resolved).toHaveLength(
		Object.values(catalog.graph.deployments).reduce(
			(sum, deployment) => sum + Object.keys(deployment.routes).length,
			0
		)
	);
	expect(new Set(resolved.map((entry) => entry.hash)).size).toBe(resolved.length);
	for (const entry of resolved) {
		const facts = catalog.graph.deployments[entry.deploymentId].routes[entry.routeId];
		const chain = JSON.parse(entry.json);
		// A chain holds what the deployment serves on its own route and nothing of other routes.
		expect(chain.deployment.data).toMatchObject(facts);
		expect(chain.deployment.data.routes).toBeUndefined();
		expect(chain.route.id).toBe(entry.routeId);
		expect(chain.model.data.groupIds).toBeUndefined();
		expect(chain.model.data.reasoningEffortsByInterface).toBeUndefined();
		expect(chain.model.data.successorIds).toBeUndefined();
		// The provider holds only the account options that reach the record.
		expect(chain.provider.data.accountOptions.map((option: { id: string }) => option.id)).toEqual(
			facts.accountOptions
		);
		// Each fact appears once: what the deployment states, the model and the route leave out. A
		// route's own retirement date is a fact of the route, apart from the deployment's, and each
		// node keeps only the notes that it states.
		for (const node of [chain.model, chain.route])
			for (const key of Object.keys(node.data))
				if (key !== 'notes' && (node !== chain.route || key !== 'retirementDate'))
					expect(Object.hasOwn(chain.deployment.data, key)).toBe(false);
		expect(chain.model.data.notes).toEqual(own(catalog.graph.models[chain.model.id], 'model'));
		expect(chain.route.data.retirementDate).toBe(
			catalog.graph.routes[entry.routeId].retirementDate
		);
		expect(chain.route.data.notes).toEqual(own(catalog.graph.routes[entry.routeId], 'route'));
		expect(chain.deployment.data.notes).toEqual(
			own(catalog.graph.deployments[entry.deploymentId], 'deployment')
		);
		// What the deployment doesn't state, the model and the route keep, apart from the notes above.
		const {
			groupIds: _groups,
			notes: _modelNotes,
			reasoningEffortsByInterface: _efforts,
			successorIds: _successors,
			...model
		} = catalog.graph.models[chain.model.id];
		const { notes: _routeNotes, ...route } = catalog.graph.routes[entry.routeId];
		for (const [key, value] of Object.entries(model))
			if (!Object.hasOwn(chain.deployment.data, key)) expect(chain.model.data[key]).toEqual(value);
		for (const [key, value] of Object.entries(route))
			if (!Object.hasOwn(chain.deployment.data, key)) expect(chain.route.data[key]).toEqual(value);
	}
});

test('a chain shows each fact once, as the path runs it', () => {
	const chain = JSON.parse(
		chains().find(
			(entry) =>
				entry.deploymentId === 'anthropic-claude-fable-5' && entry.routeId === 'anthropic-messages'
		)!.json
	);
	expect(Object.keys(chain.route.data).sort()).toEqual([
		'acceptedInterfaces',
		'batch',
		'endpoint',
		'interface',
		'postQuantumTls',
		'providerId',
		'retirementDate',
		'supportsCancellation'
	]);
	expect(chain.model.data).not.toHaveProperty('maxOutputTokens');
	expect(chain.model.data).toMatchObject({ authorId: 'anthropic', name: 'Claude Fable 5' });
	// The deployment's prices hold on the route, which prices the tools that it runs.
	expect(chain.deployment.data.pricing).toMatchObject({ input_tokens: { per_mill_tokens: '10' } });
	expect(chain.deployment.data.hostedTools.web_search.pricing).toEqual({
		anthropic_web_search_calls: { per_1k_calls: '10' }
	});
});

test("a chain keeps its route's retirement date beside its deployment's", () => {
	const graph = structuredClone(catalog.graph);
	const entry = chains(graph).find(
		(candidate) => Object.keys(graph.deployments[candidate.deploymentId].routes).length > 1
	)!;
	graph.deployments[entry.deploymentId].retirementDate = '2099-01-02';
	graph.routes[entry.routeId].retirementDate = '2099-01-01';
	const chain = JSON.parse(
		chains(graph).find(
			(candidate) =>
				candidate.deploymentId === entry.deploymentId && candidate.routeId === entry.routeId
		)!.json
	);
	expect(chain.deployment.data.retirementDate).toBe('2099-01-02');
	expect(chain.route.data.retirementDate).toBe('2099-01-01');
});

test('the gateway gets the hash of every chain that Stogas serves, in every dated state', () => {
	const file = readGeneratedChains();
	const history = new Set([...everyStateCatalogChains(catalog)].map((entry) => entry.hash));
	const servedIds = Object.entries(catalog.graph.deployments)
		.filter(([, deployment]) => stogasServes(deployment as never))
		.map(([id]) => id);
	expect(Object.keys(file.graph)).toEqual(servedIds);
	// Every chain before the first date and from each date on, resolved once.
	const states = new Map(
		[-Infinity, ...catalog.schedule.map(({ start }) => Date.parse(start))].map((at) => [
			at,
			chains(catalogAt(catalog, at))
		])
	);
	// A date that changes only what Stogas does not serve changes no chain of the file.
	const served = new Set(servedIds);
	const hashes = [...states.values()].map((state) =>
		state.filter(({ deploymentId }) => served.has(deploymentId)).map(({ hash }) => hash)
	);
	const changing = catalog.schedule.filter(
		(_, index) => !Bun.deepEquals(hashes[index], hashes[index + 1])
	);
	expect(file.schedule.map(({ start }) => start)).toEqual(changing.map(({ start }) => start));
	const base = new Set(chains().map((entry) => entry.hash));
	const named = new Map(Object.entries(file.graph));
	let dated = 0;
	for (const [at, changed] of [
		[-Infinity, {}],
		...file.schedule.map(({ start, graph }) => [Date.parse(start), graph] as const)
	] as [number, typeof file.graph][]) {
		// An entry names a deployment only when one of its hashes changes then.
		for (const [id, routes] of Object.entries(changed)) {
			expect(routes).not.toEqual(named.get(id)!);
			named.set(id, routes);
			dated += Object.values(routes).filter((hash) => !base.has(hash)).length;
		}
		const resolved = states.get(at)!.filter(({ deploymentId }) => named.has(deploymentId));
		expect(resolved).toHaveLength(
			[...named.values()].reduce((sum, routes) => sum + Object.keys(routes).length, 0)
		);
		for (const { deploymentId, routeId, hash } of resolved) {
			expect(named.get(deploymentId)![routeId]).toBe(hash);
			expect(history.has(hash)).toBe(true);
		}
	}
	expect(dated).toBeGreaterThan(0);
});

test('a date enters the chain file only with a chain that Stogas serves', () => {
	const deployments = Object.entries(catalog.graph.deployments);
	for (const serves of [true, false]) {
		const [id, deployment] = deployments.find(
			([, deployment]) => stogasServes(deployment as never) === serves
		)!;
		const start = '2099-01-01T00:00:00Z';
		const graph = { deployments: { [id]: { ...deployment, maxOutputTokens: 1 } } };
		const { schedule } = chainHashes({ ...catalog, schedule: [{ start, graph }] });
		expect(schedule.map((entry) => [entry.start, Object.keys(entry.graph)])).toEqual(
			serves ? [[start, [id]]] : []
		);
	}
});

test('node order does not change chain identities', () => {
	const graph = structuredClone(catalog.graph);
	graph.models = Object.fromEntries(Object.entries(graph.models).reverse());
	graph.deployments = Object.fromEntries(Object.entries(graph.deployments).reverse());
	expect(chains(graph)).toEqual(chains());
});

test('changes affect only paths containing the changed node and preserve old content', () => {
	const original = chains();
	const graph = structuredClone(catalog.graph);
	const routeId = 'openai-responses';
	graph.routes[routeId].endpoint = 'https://example.com/v1/responses';
	const updated = chains(graph);
	for (let index = 0; index < original.length; index++) {
		if (original[index].routeId === routeId) {
			expect(updated[index].hash).not.toBe(original[index].hash);
		} else {
			expect(updated[index]).toEqual(original[index]);
		}
	}
	expect(chains()).toEqual(original);
});

test('missing path facts fail instead of producing incomplete historical records', () => {
	const graph = structuredClone(catalog.graph);
	delete (graph.routes as Record<string, unknown>)['openai-responses'];
	expect(() => chains(graph)).toThrow('missing node openai-responses');
});
