package catalog

// File types the provider reads natively from a document part. Image and audio
// parts follow inputModalities. A route that reads none omits documentFormats.
#MediaType: string & =~"^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$"
#Extension: string & =~"^\\.[a-z0-9][a-z0-9._+-]*$"
#DocumentFormats: close({
	mediaTypes: [#MediaType, ...#MediaType]
	extensions: [...#Extension]
})

#RouteCapabilities: close({
	streaming:               bool
	functionCalling:         bool
	parallelFunctionCalling: bool
	// The model takes OpenAI's custom tools itself and keeps a call's input to the tool's grammar.
	// Every other route gets the tool as a function, which nothing holds to the grammar.
	customTools: bool
	// The model takes tools that a request defers and a tool search that loads them. The provider runs
	// the search, except for OpenAI's models at Amazon Bedrock and Google Cloud, where the client does.
	toolSearch: bool
	// The model writes programs that call the request's tools, and the provider runs them: with
	// OpenAI's programmatic_tool_calling, or in Claude's code execution.
	programmaticToolCalling: bool
	// The model goes on before a call has its output, which a later request brings: for a tool that
	// OpenAI's async marks, or with Claude's wait tool and the status of a result.
	asyncTools: bool
	// The model reads a video in parts with OpenAI's video_read tool, which OpenAI or the client runs.
	// Few models can, so each one that can states it.
	videoRead:             bool
	implicitPromptCaching: bool
	explicitPromptCaching: bool
	structuredOutputs:     bool
	// The model calls the tool that tool_choice requires or names.
	toolChoice: bool
	// The model calls no tool and writes no call into its text under tool_choice none, also after
	// an earlier call.
	toolChoiceNone: bool
	// A tool result takes the images that a user message takes. Chat Completions at OpenAI and
	// Azure answers 200 for an image there that the model never sees.
	toolResultImages: bool
	// A tool result takes the documents, audio and videos that a user message takes. Chat
	// Completions at OpenAI and Azure refuses a file there, and so does Bedrock's for models other
	// than Claude.
	toolResultDocuments: bool
})

// A model or deployment can only take away what its routes offer.
#UnsupportedCapabilities: close({
	streaming?:               false
	functionCalling?:         false
	parallelFunctionCalling?: false
	customTools?:             false
	toolSearch?:              false
	programmaticToolCalling?: false
	asyncTools?:              false
	implicitPromptCaching?:   false
	explicitPromptCaching?:   false
	structuredOutputs?:       false
	toolChoice?:              false
	toolChoiceNone?:          false
	toolResultImages?:        false
	toolResultDocuments?:     false
})

#Route: close({
	providerId: #Id
	// The provider's service that the API belongs to. The build gives the route the facts of the
	// service: who runs it, and the data handling that all of its routes have.
	service: #Id
	// The URL that every account calls for the route. A route whose URL names an account's
	// region, project or resource, or the model, states none. An OpenAI deployment with
	// upstream.inferenceGeo calls the same path on its data residency host, the endpoint's host
	// behind the geography, such as eu.api.openai.com. The gateway calls the hosts in its own code
	// and never reads it.
	endpoint?: string & =~"^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(/[A-Za-z0-9._~-]+)+$"
	// The provider's API at the endpoint. A deployment's routes each have a different one.
	interface: #ProviderInterface
	// The client APIs whose requests the gateway takes on the route. It converts a request on
	// another API than the route's to the provider's API, and the reply back. A request goes to
	// the route of its own API where the deployment has one.
	acceptedInterfaces: [#Interface, ...#Interface]
	// The route is a provider's batch API, which runs a file of requests within
	// a window at its batch prices. Its deployments serve no other route and
	// name no service tier. The gateway has no batch API, so Stogas serves no
	// batch route.
	batch?: true
	// The route's streams report the usage so far before they end, and the provider bills a
	// stream that the client stops for no more than its last report. The gateway then stops the
	// provider call when the client stops, and bills the usage that the stream reported.
	supportsCancellation?: true
	// The gateway reaches the route's API only over TLS 1.3 with a post-quantum hybrid key
	// exchange, and refuses a connection that would use a classical one. The gateway takes the
	// rule from here for each request. Omitted while any host of the route lacks a hybrid, in any
	// region: the gateway then accepts P-384 there as well. A route that Stogas does not serve
	// states none, because the gateway makes no connection to it.
	postQuantumTls?: true

	// Content the route carries to the provider. A deployment accepts the
	// modalities that both its model and the route accept.
	inputModalities:  [#Modality, ...#Modality]
	documentFormats?: #DocumentFormats
	inputLimits?:     #InputLimits
	// What the route's API offers and which sampling parameters it takes. Every route states both
	// in full, because they describe an API and one provider's APIs differ: a batch API cannot
	// stream, and Responses takes no seed.
	capabilities: #RouteCapabilities
	sampling:     #Sampling
	// The hosting of the route's service, which the route's own file never states.
	hosting?:     #CompanyRef
	dataHandling: #RouteDataHandling
	// Tools that run at the provider, or at a service that it calls, when a
	// request lists them. Every deployment of the route offers them unless it
	// takes one away, and requests that list a tool route only to deployments
	// that offer it.
	hostedTools?: [#HostedTool, ...#HostedTool]
	// The date that the provider names for shutting this route down, such as an
	// API that it retires. Its deployments stop serving through it then, and a
	// deployment that no other route serves retires.
	retirementDate?: #Date
	// Stogas does not serve this route, or its deployments, with a customer's own credential or
	// with its own account, although its provider does.
	stogasByok?:    false
	stogasManaged?: false
	note?:          #Note
	periods?:       [#Period, ...#Period]
})
