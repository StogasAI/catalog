package catalog

#Group: close({
	authorId: #Id
	// IDs that the record had in published catalogs, which keep naming it. Every published name
	// stays, so a renamed record lists its old ID here and a release refuses to drop one.
	formerIds?: [#Id, ...#Id]
	name: string & !=""
	parentIds?: [...#Id]
	notes?: #Note
	periods?: [#Period, ...#Period]
})
