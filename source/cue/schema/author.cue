package catalog

#Author: close({
	name: string & !=""
	// Where the author presents itself or its models: its site, or its account where it publishes
	// weights.
	websiteUrl: #WebsiteUrl
	aliases?:   [...#Slug]
	// The company that the author belongs to, which gives its headquarters, or unknown for an
	// author that names no company, such as a person who publishes weights under a pseudonym.
	companyId: #CompanyRef
	notes?:    #Note
	periods?:  [#Period, ...#Period]
})
