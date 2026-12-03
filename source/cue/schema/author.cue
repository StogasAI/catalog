package catalog

#Author: close({
	name: string & !=""
	aliases?: [...#Slug]
	// IDs that the record had in published catalogs, which keep naming it. Every published name
	// stays, so a renamed record lists its old ID here and a release refuses to drop one.
	formerIds?: [#Id, ...#Id]
	// The company that the author belongs to, which gives its headquarters, or unknown for an
	// author that names no company, such as a person who publishes weights under a pseudonym.
	companyId: #CompanyRef
	notes?: #Note
	periods?: [#Period, ...#Period]
})
