export const modelGroupTypes: readonly ['family', 'generation', 'line'];
export type ModelGroup = {
	authorId: string;
	name: string;
	parentIds: string[];
	/** What the models of the group have in common. */
	type: (typeof modelGroupTypes)[number];
};

export function orderModelGroups(groups: Record<string, ModelGroup>): Map<string, number>;
export function ancestorGroupIds(
	groups: Record<string, ModelGroup>,
	directIds: readonly string[]
): string[];
