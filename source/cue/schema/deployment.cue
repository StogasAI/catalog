package catalog

// upstream holds what the gateway sends to the provider or binds a target by: the model, a tier,
// geography or mode that a request field selects, and the identifiers of a customer's target.
// Who runs the model is the deployment's hosting, not an upstream field.
// serviceTier names a provider-neutral tier; the compiler records an omitted tier as standard.
// inferenceGeo is the region of an OpenAI data residency endpoint that both stores and runs
// requests there, the prefix of its host. completionWindow is the time within which OpenAI aims
// to finish a background request on the Responses API, which costs less than a request that it
// runs at once.
#OpenAIUpstream: close({
	model:             #UpstreamId
	reasoningMode?:    "pro"
	serviceTier?:      "flex" | "fast" | "ultrafast"
	inferenceGeo?:     "us" | "eu" | "au" | "jp" | "in" | "ae"
	completionWindow?: "2h" | "8h"
})

#AnthropicUpstream: close({
	model:         #UpstreamId
	serviceTier?:  "fast"
	inferenceGeo?: "global" | "us"
})

// Chutes selects an instance of its end-to-end encrypted route by the GPU count that the encrypted
// transport attests. The build requires the count on that route and refuses it on the others.
// fast is a chute of its own that runs a faster version of a model's weights.
#ChutesUpstream: close({
	model:        #UpstreamId
	chuteId:      #Uuid
	gpuCount?:    int & >=1 & <=8
	serviceTier?: "fast"
})

// A number, or a date that Azure writes with hyphens or, for Claude, as eight digits.
#AzureModelVersion: =~"^(?:[1-9][0-9]{0,2}|[0-9]{8}|[0-9]{4}-[0-9]{2}-[0-9]{2})$"

#AzureModelFormat: "Anthropic" | "DeepSeek" | "Fireworks" | "Meta" | "Mistral AI" | "MoonshotAI" | "OpenAI" | "OpenAI-OSS" | "xAI"

// The type of Azure deployment that a customer creates. Data Zone types keep processing and
// storage in their zone, a regional Standard type in the Azure geography that ends it, and the
// batch types serve only the batch routes. The us_gov zone is the regions of Azure Government, a
// separate cloud with its own accounts and hosts.
#AzureDeploymentType: "instant" | "global_standard" | "data_zone_standard_us" | "data_zone_standard_us_gov" | "data_zone_standard_eu" | "data_zone_standard_apac" | "regional_standard_au" | "global_batch" | "data_zone_batch_us"

#AzureUpstream: close({
	model:       #UpstreamId
	modelFormat: #AzureModelFormat
	// The one version of the model that a customer's Azure deployment runs: a number, which the
	// deployment ID names as v and the number, or a date, which stands for the model's checkpoint
	// and so adds nothing to the ID.
	modelVersion:   #AzureModelVersion
	deploymentType: #AzureDeploymentType
	reasoningMode?: "pro"
	serviceTier?:   "flex" | "fast"
})

// inferenceGeo is the geography of Bedrock's inference profile, the prefix of its ID, or
// Anthropic's inference geography on Claude Platform on AWS, which models before Claude 4.6 do
// not take. The build requires it for Bedrock and checks the geographies that Anthropic takes.
// us-gov is the profile of the AWS GovCloud (US) Regions, a separate AWS partition.
// regions lists the Regions of a Bedrock deployment that names no inference profile, so that each
// request stays in the Region that it goes to: each lies in the geography and charges the
// deployment's prices. A deployment in one Region alone names it in inferenceGeo too. Every
// deployment on a bedrock-mantle route lists them, because that endpoint has no profile. The build
// writes the Regions of a deployment that names one.
// ultrafast is a tier that Bedrock offers for some of OpenAI's models.
#AWSUpstream: close({
	model:         #UpstreamId
	inferenceGeo?: #InferenceGeography | #AWSRegion
	regions?:      [#AWSRegion, ...#AWSRegion]
	serviceTier?:  "ultrafast"
})

// An AWS Region, such as eu-west-2, us-gov-west-1 in GovCloud or eusc-de-east-1 in the European
// Sovereign Cloud.
#AWSRegion: =~"^([a-z]{2}(-gov)?|eusc-[a-z]{2})-[a-z]+-[1-9]$"

// Every inference geography: Bedrock's inference profiles name global, those that keep
// inference in one country or union, which include each geography that Anthropic and Google
// Cloud name, and us-gov. OpenAI's data residency regions add ae.
#InferenceGeography: "global" | "us" | "us-gov" | "eu" | "jp" | "au" | "in" | "ca" | "ae"

// inferenceGeo is Google's endpoint location on Agent Platform, global, the us or eu
// multi-region or a single region, where Google runs only some older Claude models, or Anthropic's
// inference geography where Anthropic runs Claude, which has no eu and which models before Claude
// 4.6 do not take. The build requires it for Agent Platform and checks the geographies that
// Anthropic takes. fast is Anthropic's Fast mode where Anthropic runs the model, or Priority PayGo
// for Gemini on generateContent, which also runs at flex, Flex PayGo.
#GoogleCloudUpstream: close({
	model:         #UpstreamId
	inferenceGeo?: "global" | "us" | "eu" | #GoogleRegion
	serviceTier?:  "flex" | "fast"
})

// The Gemini API takes Google's Flex and Priority tiers in one request field, and fast is Priority.
#GoogleAIStudioUpstream: close({
	model:        #UpstreamId
	serviceTier?: "flex" | "fast"
})

// The single regions where Google runs a model that the catalog lists.
#GoogleRegion: "us-east5" | "europe-west1" | "asia-southeast1"

#Upstream: close({
	model:             #UpstreamId
	chuteId?:          #Uuid
	gpuCount?:         int & >=1 & <=8
	serviceTier?:      "flex" | "fast" | "ultrafast"
	inferenceGeo?:     #InferenceGeography | #GoogleRegion | #AWSRegion
	completionWindow?: "2h" | "8h"
	regions?:          [#AWSRegion, ...#AWSRegion]
	reasoningMode?:    "pro"
	modelFormat?:      #AzureModelFormat
	modelVersion?:     #AzureModelVersion
	deploymentType?:   #AzureDeploymentType
})

#Deployment: close({
	modelId:  #Id
	routeIds: [#Id, ...#Id]
	// Who runs the model, when it is not the company that the deployment's routes name or, where
	// they name none, the provider's company: the company whose service the provider resells, or
	// unknown when it forwards requests to a company that it does not name. The deployment ID
	// names any hosting other than the provider's company.
	hosting?: #CompanyRef
	upstream: #Upstream
	// The provider serves this deployment only to accounts that it has approved: account options of
	// its provider, each an invitation or an application that the provider can refuse, such as the
	// programs that each open a model to the accounts they verify. A customer's credential routes
	// here only when it holds one of them.
	requiredAccountOptions?: [#Id, ...#Id]
	// Azure lists the deployment's model as a preview, whose terms decide its data handling.
	preview?: true
	// Omitted when the provider does not state it; the compiler writes unknown.
	weightPrecision?: #WeightPrecision
	// The date that the provider names for the deployment's shutdown or
	// retirement, as it names it. Readers keep routing to the deployment until
	// that date has ended everywhere on Earth, at 12:00 UTC on the next day, so
	// it never retires before its provider stops it; omitted when no date is
	// announced.
	retirementDate?: #Date
	// Stogas does not serve this deployment with a customer's own credential or with its own
	// account, although its routes do. Its routes agree on both, so it serves on all of them in
	// the same ways.
	stogasByok?:    false
	stogasManaged?: false
	// Where the provider's offer differs from what the deployment inherits from its model and its
	// routes, it states the fact below, for all of its routes, and the build refuses one that changes
	// nothing. Limits, modalities, document formats, capabilities, sampling, efforts and hosted tools
	// only narrow, and the provider's own values replace the model's. What the model is, such as its
	// release date, and what a route's API is, such as its interfaces, have no field here: a
	// different checkpoint is another model, and a different API is another route.
	contextWindowTokens?: int & >0
	maxInputTokens?:      int & >0
	maxOutputTokens?:     int & >0
	inputModalities?:     [#Modality, ...#Modality]
	outputModalities?:    [#Modality, ...#Modality]
	// The document formats of its routes that the provider reads for this deployment's model,
	// where it reads fewer, and empty lists where it reads none: Bedrock leaves every document
	// out of the prompt of a model that runs in the Region of each request.
	documentFormats?: close({
		mediaTypes: [...#MediaType]
		extensions: [...#Extension]
	})
	capabilities?: #UnsupportedCapabilities
	// Whether the deployment always reasons, never reasons or lets the request choose, where
	// its provider differs from the model's author. No provider gives reasoning to a model that
	// has none.
	reasoning?:          #Reasoning
	reasoningEfforts?:   [...#ReasoningEffort]
	reasoningMaxTokens?: null | #ReasoningMaxTokens
	// What this provider's deployment does without a reasoning control, or null when it is
	// not stated, where that differs from the model's.
	reasoningDefault?: null | #ReasoningDefault
	sampling?:         #UnsupportedSampling
	// The provider's own minimum for this deployment, or null when it states none.
	promptCacheMinimumTokens?: null | (int & >0)
	inputLimits?:              #InputLimits
	dataHandling?:             #DeploymentDataHandling
	// Hosted tools of its routes that the provider does not run for this deployment, as false, or whose
	// calls cost another price there, as in an Azure Data Zone. false alone where it runs none, so
	// that a tool which a route gains later does not reach the deployment.
	hostedTools?: false | close({[#HostedToolId]: false | close({pricing: #HostedToolPricing})})
	// Account options of its provider that do not reach this deployment although they cover
	// its routes.
	accountOptions?: close({[#Id]: false})
	// unknown where the provider publishes no price. Stogas serves no such deployment, nor one whose
	// prices are in another currency than US dollars, because it could not say what a request costs.
	pricing:  "unknown" | #DeploymentPricing
	periods?: [#Period, ...#Period]
})
