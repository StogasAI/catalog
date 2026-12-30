package catalog

// A group is a name that its author gives to several models, so that a request for the name can go
// to any of them. What models share without such a name is a fact of each model, which a policy
// tests, such as weights whose refusals were removed.

// What the name of a group stands for, which says how far a request for the group follows its author:
// a family takes every model of one brand, such as Claude, a generation those of one version number,
// such as Claude 5 or GPT-6.1, a line the versions that follow each other under one name, such as
// Claude Opus or GPT Codex, and checkpoints the releases of one model, such as DeepSeek V4.1 Flash. A
// model of a version and a line names both, because no group stands for what two others share.
#GroupType: "family" | "generation" | "line" | "checkpoints"

#Group: close({
	authorId:   #Id
	name:       string & !=""
	type:       #GroupType
	parentIds?: [...#Id]
	periods?:   [#Period, ...#Period]
})
