/** The nodes that change at `start`, each as it is from then on. */
export type ScheduleEntry<G> = {
	start: string;
	graph: { [K in keyof G]?: G[K] };
};

type Graph<G> = { [K in keyof G]?: Record<string, unknown> };

/** `at` is a Date or milliseconds since the epoch; it defaults to now. */
export function catalogAt<G extends Graph<G>>(
	catalog: { graph: G; schedule: readonly ScheduleEntry<G>[] },
	at?: Date | number
): G;

/** Nodes by kind with changes to them in place, the last one of each node. */
export function withChanges<G extends Graph<G>>(
	graph: G,
	...changes: readonly { [K in keyof G]?: G[K] }[]
): G;
