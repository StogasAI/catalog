export type DroppedName = { kind: string; name: string; problem: string };
export type ReviewedName = { kind: string; name: string; lastRelease: number; reason: string };

/**
 * Lists each name of the previous catalog root that the current root no longer gives to the same
 * record.
 */
export function droppedNames(previous: unknown, current: unknown): DroppedName[];

/** Applies the reviewed list of names that leave after a release. */
export function reviewDroppedNames(
	dropped: DroppedName[],
	reviewed: ReviewedName[],
	release: number
): { refused: DroppedName[]; unused: ReviewedName[] };
