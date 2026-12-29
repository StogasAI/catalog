export const modelGroupTypes: readonly ['family', 'generation', 'tier', 'uncensored'];
export type ModelGroup = {
	/** null for a group that gathers what several publishers made of one model. */
	authorId: string | null;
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
