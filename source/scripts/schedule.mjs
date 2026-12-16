/**
 * The graph in effect at an instant. Each schedule entry lists every node that changes at its
 * start, as it is from then on, so the state at an instant is the base graph with the changes of
 * each entry that has started, in order.
 */
export function catalogAt(catalog, at = Date.now()) {
	const time = typeof at === 'number' ? at : at.valueOf();
	const started = catalog.schedule.filter(({ start }) => Date.parse(start) <= time);
	return withChanges(catalog.graph, ...started.map(({ graph }) => graph));
}

/** Nodes by kind with changes to them in place, the last one of each node. */
export function withChanges(graph, ...changes) {
	return Object.fromEntries(
		Object.entries(graph).map(([kind, nodes]) => {
			const changed = changes.map((change) => change[kind]).filter(Boolean);
			return [kind, changed.length ? Object.assign({}, nodes, ...changed) : nodes];
		})
	);
}
