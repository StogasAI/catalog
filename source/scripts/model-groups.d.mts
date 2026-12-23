export type ModelGroup = {
	/** null for a group that gathers what several publishers made of one model. */
	authorId: string | null;
	name: string;
	parentIds: string[];
};

export function orderModelGroups(groups: Record<string, ModelGroup>): Map<string, number>;
export function ancestorGroupIds(
	groups: Record<string, ModelGroup>,
	directIds: readonly string[]
): string[];
