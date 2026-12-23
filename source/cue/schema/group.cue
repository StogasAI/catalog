package catalog

#Group: close({
	// Left out by a group that gathers what several publishers made of one model.
	authorId?:  #Id
	name:       string & !=""
	parentIds?: [...#Id]
	notes?:     #Note
	periods?:   [#Period, ...#Period]
})
