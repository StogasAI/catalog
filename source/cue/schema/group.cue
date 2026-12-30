package catalog

// A group is a name that its author gives to several models, so that a request for the name can go
// to any of them. What models share without such a name is a fact of each model, which a policy
// tests, such as weights whose refusals were removed.

// What the models of a group have in common, which says how far a request for the group follows its
// author: a family takes every model of one brand, such as Claude, a generation those of one version
// number, such as Claude 5 or GPT-6.1, and a line the versions that follow each other under one name,
// such as Claude Opus or GPT Codex, through every generation or, inside one, of that generation
// alone, as Claude Opus 5 does.
#GroupType: "family" | "generation" | "line"

#Group: close({
	authorId:   #Id
	name:       string & !=""
	type:       #GroupType
	parentIds?: [...#Id]
	periods?:   [#Period, ...#Period]
})
