package catalog

// What the models of a group have in common, which says how far a request for the group follows its
// author: a family takes every model of one brand, such as Claude, a generation those of one version
// number, such as Claude 5 or GPT-6.1, and a tier one class of the family by size, price or purpose,
// such as Claude Opus or GPT Codex, through every generation or, inside one, of that generation
// alone, as Claude Opus 5 does. The build makes the groups of a fourth type, uncensored, itself.
#GroupType: "family" | "generation" | "tier"

#Group: close({
	authorId:   #Id
	name:       string & !=""
	type:       #GroupType
	parentIds?: [...#Id]
	notes?:     #Note
	periods?:   [#Period, ...#Period]
})
