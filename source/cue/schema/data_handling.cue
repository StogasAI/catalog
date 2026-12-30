package catalog

// How a request on a route is handled, for a deployment that states nothing else. The route's
// service states what holds for each of its routes, and the route the rest, so that every route has
// a home for each of these facts and none is stated twice. Compiled records state them on each
// deployment alone, because its region, its hosting and its model can change each of them.
#RouteDataHandling: close({
	processingLocation: #ProcessingLocation
	storageLocation:    #StorageLocation
	// Maximum retention of stored prompts and responses; null means unknown.
	// Temporary in-memory prompt caching is excluded.
	retentionDays: null | (int & >=0)
	// Whether the provider trains on prompts and responses; null means unknown.
	trainingUse: null | bool
	// The guarantees below are stated only when they hold; omitted, each is false.
	// No persistent retention of prompts or responses for this offering.
	// Temporary in-memory prompt caching is compatible with ZDR.
	zeroDataRetention?: true
	// Requests and responses are encrypted between the gateway and the TEE that runs the model.
	endToEndEncrypted?: true
	// tee means provider inference processes request content inside a TEE.
	tee?: true
	// teeVerified is true only when Stogas verifies the approved measured
	// workload for the concrete request target, independent of provider claims.
	teeVerified?: true
	// isolatedPromptCache means the provider keeps each account's prompt cache apart, so that no
	// other account can learn from cached token counts or response times what one account sent.
	isolatedPromptCache?: true
	// The companies, other than the provider's company and the hosting, that receive requests and
	// responses: one that passes them on to the hosting, or one that the hosting shares them with,
	// such as the model's developer for abuse monitoring. A company that only supplies
	// infrastructure to one of those two under its contract is not listed. Omitted when the provider
	// documents none.
	sharedWith?: [#CompanyRef, ...#CompanyRef]
	// The audits and authorizations that cover the service, each from a page of the company that
	// runs it which names the service. Omitted when no such page exists.
	certifications?: [#Certification, ...#Certification]
	// What the business associate agreement behind hipaa-eligible leaves out of the parts of a
	// request that have no record of their own. A hosted tool says so in its certifications.
	hipaaExcludes?: [#RequestFeature, ...#RequestFeature]
})

// A part of a request that a company names apart from the rest of its API: calls that run on while
// the model answers (async_tools), Claude's browser use tool (browser_toolset), compaction and
// context editing (context_management), what a request reads of the prompt cache (diagnostics), a
// file that the company already holds (files), the titles of thinking (thinking_titles), and a search
// through the request's own tools (tool_search).
#RequestFeature: "async_tools" | "browser_toolset" | "context_management" | "diagnostics" | "files" | "thinking_titles" | "tool_search"

// An independent audit or a government authorization of the service that processes requests, or
// the company's offer to sign a HIPAA business associate agreement for it. A record lists one only
// where the company names the service in the audit's scope, because an audit covers a service and
// not everything that a company sells. A self-assessment, such as CSA STAR Level 1, is no entry.
// Whether a customer has signed an agreement is not a fact of the catalog.
#Certification:
	"soc2-type2" |
		"iso-27001" |
		"iso-27017" |
		"iso-27018" |
		"iso-27701" |
		"iso-42001" |
		"pci-dss" |
		"csa-star-level-2" |
		"hipaa-eligible" |
		"fedramp-moderate" |
		"fedramp-high" |
		"dod-il2" |
		"dod-il4" |
		"dod-il5"

// A certification that holds for one account only, which an account option grants where the
// record lists the entry with the suffix -eligible. No record lists one.
#GrantedCertification: "hipaa"

// A deployment states only what differs from its routes, as its region or its hosting can. A list
// replaces the route's whole list, such as the certifications of another company that runs the model.
#DeploymentDataHandling: close({
	processingLocation?:  #ProcessingLocation
	storageLocation?:     #StorageLocation
	retentionDays?:       null | (int & >=0)
	trainingUse?:         null | bool
	zeroDataRetention?:   bool
	tee?:                 bool
	teeVerified?:         bool
	isolatedPromptCache?: bool
	sharedWith?:          [...#CompanyRef]
	certifications?:      [...#Certification]
})
