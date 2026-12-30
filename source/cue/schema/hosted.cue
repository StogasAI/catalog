package catalog

// web_search_cached is OpenAI's web search with external_web_access false, which
// reads only pages that the provider already holds.
// enterprise_web_search, google_maps and vertex_ai_search are Google's Web
// Grounding for Enterprise, Grounding with Google Maps and grounding with a
// data store of Agent Search, which only Gemini runs.
#HostedToolId: "web_search" | "web_search_cached" | "web_fetch" | "mcp" | "file_search" | "code_interpreter" | "shell" | "image_generation" | "enterprise_web_search" | "google_maps" | "vertex_ai_search"

// Where the tool's own processing sends request content, and what it keeps.
// The gateway joins these facts with the deployment's for each request that
// lists the tool, so a field can only make the deployment's value worse: a
// location joins to the smallest place that holds both, a retention to the
// longer one, unknown retention wins, training use turns unknown and then
// true, the other flags can only turn false, sharedWith adds the companies
// that the tool sends content to, and certifications keeps only the audits and
// agreements that cover the tool, an empty list when none does. An omitted
// field leaves the deployment's value.
#HostedToolDataHandling: close({
	processingLocation?: #ProcessingLocation
	storageLocation?:    #ProcessingLocation
	retentionDays?:      null | (int & >=0)
	trainingUse?:        null | true
	zeroDataRetention?:  false
	endToEndEncrypted?:  false
	tee?:                false
	teeVerified?:        false
	sharedWith?:         [#CompanyRef, ...#CompanyRef]
	certifications?:     [...#Certification]
})

#HostedTool: close({
	tool: #HostedToolId
	// The versions that the route runs, oldest first, of a tool that a request names by version:
	// Claude's web search, web fetch and code execution (code_interpreter) on the Messages interface,
	// where the first is the basic version that an unversioned name gets, and Claude's MCP
	// connector, whose version the anthropic-beta header names. A request that names another
	// version goes to another deployment.
	versions?: [#ClaudeToolVersion, ...#ClaudeToolVersion]
	pricing?:  #HostedToolPricing
	// The types of Azure deployment that do not run the tool, as false, or whose calls cost another
	// price.
	deploymentTypes?: close({[#AzureDeploymentType]: false | close({pricing: #HostedToolPricing})})
	// Omitted when the tool's processing changes none of the deployment's facts, and always for
	// mcp: the request names the server, so the build states every fact of it as unknown and
	// no certification as covering it.
	dataHandling?: #HostedToolDataHandling
	// The provider bills the account for more than pricing and the tokens of the reply, such as the
	// time of a container or the storage of files, and no reply says how much.
	unreportedCharges?: true
})

#ClaudeToolVersion: =~"^((web_(search|fetch)|code_execution)_[0-9]{8}|mcp-client-[0-9]{4}-[0-9]{2}-[0-9]{2})$"
