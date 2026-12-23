import { describe, test } from 'bun:test';
import { catalog } from './generated-catalog';
import {
	anthropicHosted,
	claudeCapabilities,
	claudeCodeExecutionOffer,
	claudeMCPOffer,
	claudeModels,
	claudeWebFetchVersions,
	claudeWebSearchVersions,
	requiresRetention,
	tokenPrices,
	type ClaudeModelId
} from './cloud-claude';
import {
	assertProviderOnboardingContract,
	type DataHandlingContract,
	type ProviderDeploymentContract,
	type ProviderRouteContract
} from './provider-onboarding';

const capabilities = {
	explicitPromptCaching: true,
	functionCalling: true,
	implicitPromptCaching: false,
	parallelFunctionCalling: true,
	customTools: false,
	streaming: true,
	structuredOutputs: true,
	systemMessages: true,
	toolChoice: true,
	toolChoiceNone: true,
	toolResultImages: true,
	toolResultDocuments: true
};
// In Bedrock's default data retention mode, AWS may keep data for safety and abuse prevention for
// a period that it does not state.
// AWS names the GovCloud Regions only in its FedRAMP and DoD authorizations of Bedrock, and its
// table of Bedrock models says which of them cover each model there. The models that Bedrock runs
// in the Region of each request elsewhere have all of them.
const govCloudCertifications = [
	'fedramp-moderate',
	'fedramp-high',
	'dod-il2',
	'dod-il4',
	'dod-il5'
];
// The table leaves every Claude model out of the DoD Impact Level 4 and 5 authorizations and does
// not name Claude Opus 5.6 and Sonnet 5.6.
const claudeGovCloudCertifications = (model: ClaudeModelId) =>
	/^claude-(?:opus|sonnet)-5-6$/.test(model) ? [] : ['fedramp-moderate', 'fedramp-high', 'dod-il2'];
// Anthropic runs Claude Platform on AWS under its own audits.
const anthropicCertifications = ['soc2-type2', 'iso-27001', 'iso-42001'];
const providerHandling: DataHandlingContract = {
	// The audits in whose scope AWS names Amazon Bedrock.
	certifications: [
		'soc2-type2',
		'iso-27001',
		'iso-27017',
		'iso-27018',
		'iso-27701',
		'iso-42001',
		'pci-dss',
		'csa-star-level-2',
		'hipaa-eligible'
	],
	endToEndEncrypted: false,
	isolatedPromptCache: true,
	processingLocation: 'world',
	retentionDays: null,
	storageLocation: 'unknown',
	tee: false,
	teeVerified: false,
	trainingUse: false,
	zeroDataRetention: false
};

// Each model's Bedrock profile ID after its geography prefix, and its AWS prices: the global
// profile's first, then the US profile's, which cost 10 percent more.
const bedrock: Record<
	string,
	{ model: ClaudeModelId; profile: string; global: Prices; us: Prices }
> = {};
type Prices = Record<string, Record<string, string>>;
function offer(model: ClaudeModelId, profile: string, global: Prices, us: Prices) {
	bedrock[model] = { model, profile, global, us };
}
for (const model of ['claude-fable-5-2', 'claude-mythos-5-2'] as const)
	offer(
		model,
		`anthropic.${model}`,
		tokenPrices('8', '0.2', '10', '16', '40'),
		tokenPrices('8.8', '0.22', '11', '17.6', '44')
	);
offer(
	'claude-fable-5-1',
	'anthropic.claude-fable-5-1',
	tokenPrices('10', '0.25', '12.5', '20', '50'),
	tokenPrices('11', '0.275', '13.75', '22', '55')
);
offer(
	'claude-fable-5',
	'anthropic.claude-fable-5',
	tokenPrices('10', '1', '12.5', '20', '50'),
	tokenPrices('11', '1.1', '13.75', '22', '55')
);
offer(
	'claude-mythos-5-1',
	'anthropic.claude-mythos-5-1',
	tokenPrices('10', '0.25', '12.5', '20', '50'),
	tokenPrices('11', '0.275', '13.75', '22', '55')
);
for (const model of ['claude-opus-5-6', 'claude-opus-5-5'] as const)
	offer(
		model,
		`anthropic.${model}`,
		tokenPrices('4', '0.2', '5', '8', '20'),
		tokenPrices('4.4', '0.22', '5.5', '8.8', '22')
	);
for (const model of ['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7'] as const)
	offer(
		model,
		`anthropic.${model}`,
		tokenPrices('5', '0.5', '6.25', '10', '25'),
		tokenPrices('5.5', '0.55', '6.875', '11', '27.5')
	);
for (const model of ['claude-sonnet-5-6', 'claude-sonnet-5-5'] as const)
	offer(
		model,
		`anthropic.${model}`,
		tokenPrices('2', '0.1', '2.5', '4', '10'),
		tokenPrices('2.2', '0.11', '2.75', '4.4', '11')
	);
// Its model card marks the Messages API unsupported, but the Messages API serves it.
offer(
	'claude-sonnet-4-6',
	'anthropic.claude-sonnet-4-6',
	tokenPrices('3', '0.3', '3.75', '6', '15'),
	tokenPrices('3.3', '0.33', '4.125', '6.6', '16.5')
);
offer(
	'claude-sonnet-5',
	'anthropic.claude-sonnet-5',
	tokenPrices('2', '0.2', '2.5', '4', '10'),
	tokenPrices('2.2', '0.22', '2.75', '4.4', '11')
);
offer(
	'claude-haiku-5-5',
	'anthropic.claude-haiku-5-5',
	tokenPrices('0.1', '0.01', '0.125', '0.2', '0.5', ['0.5', '0.05', '0.625', '1', '2.5']),
	tokenPrices('0.11', '0.011', '0.1375', '0.22', '0.55', ['0.55', '0.055', '0.6875', '1.1', '2.75'])
);
// Haiku 4.5 keeps its dated, versioned ID on Bedrock.
offer(
	'claude-haiku-4-5',
	'anthropic.claude-haiku-4-5-20251001-v1:0',
	tokenPrices('1', '0.1', '1.25', '2', '5'),
	tokenPrices('1.1', '0.11', '1.375', '2.2', '5.5')
);

// The other geographies of each model's profiles, which cost what the US profile does, and the
// place where each keeps inference.
const GEOGRAPHY_PLACES = { eu: 'eu', jp: 'JP', au: 'AU', in: 'IN', ca: 'CA' } as const;
const geographies: Partial<Record<ClaudeModelId, (keyof typeof GEOGRAPHY_PLACES)[]>> = {
	'claude-haiku-4-5': ['eu', 'jp', 'au', 'in'],
	'claude-haiku-5-5': ['eu', 'jp', 'au', 'ca', 'in'],
	'claude-opus-4-7': ['eu', 'jp', 'au'],
	'claude-opus-4-8': ['eu', 'jp', 'au'],
	'claude-opus-5': ['eu', 'au', 'in'],
	'claude-opus-5-5': ['eu', 'jp', 'au'],
	'claude-sonnet-4-6': ['eu', 'jp', 'au'],
	'claude-sonnet-5': ['eu', 'au', 'in'],
	'claude-sonnet-5-5': ['eu', 'au', 'ca'],
	'claude-sonnet-5-6': ['in']
};

// The Regions that run a model by its own ID, without a profile, and keep the request there. Each
// costs what the US profile does.
const ownRegions: Partial<Record<ClaudeModelId, string[]>> = {
	'claude-haiku-5-5': ['eu-west-2'],
	'claude-opus-5': ['ap-northeast-2'],
	'claude-opus-5-5': ['ap-northeast-2', 'eu-west-2'],
	'claude-sonnet-4-6': ['eu-west-2'],
	'claude-sonnet-5': ['ap-northeast-2', 'ap-southeast-1', 'eu-west-2'],
	'claude-sonnet-5-5': ['eu-west-2']
};
const inOneRegion = (region: string, model: string) => ({
	inferenceGeo: region,
	model,
	regions: [region]
});

// The Regions that run a model by its own ID only at Bedrock's second endpoint, bedrock-mantle,
// which has no profile. Each costs what the US profile does, and the GovCloud one what the profile
// of the GovCloud Regions does.
const mantleRegions: Partial<Record<ClaudeModelId, string[]>> = {
	'claude-fable-5': ['us-east-1'],
	'claude-fable-5-1': ['us-gov-west-1'],
	'claude-haiku-4-5': [
		'ap-northeast-1',
		'eu-north-1',
		'eu-west-1',
		'us-east-1',
		'us-east-2',
		'us-west-2'
	],
	'claude-haiku-5-5': ['us-gov-west-1'],
	'claude-mythos-5': ['us-east-1'],
	'claude-opus-4-7': ['ap-northeast-1', 'eu-north-1', 'eu-west-1', 'us-east-1'],
	'claude-opus-4-8': ['ap-northeast-1', 'eu-north-1', 'eu-west-1', 'us-east-1', 'us-gov-west-1'],
	'claude-opus-5': ['eu-north-1', 'eu-west-1', 'us-east-1', 'us-gov-west-1'],
	'claude-opus-5-5': ['us-east-1', 'us-gov-west-1'],
	'claude-sonnet-5': ['eu-north-1', 'eu-west-1', 'us-east-1', 'us-gov-west-1'],
	'claude-sonnet-5-5': ['us-gov-west-1']
};

// The models of the AWS GovCloud (US) profile, which costs 20 percent more than the global one.
// Stogas serves none of them, because the GovCloud Regions take only their own partition's accounts.
const govCloud: ClaudeModelId[] = [
	'claude-fable-5-1',
	'claude-fable-5-2',
	'claude-haiku-5-5',
	'claude-mythos-5-2',
	'claude-opus-4-8',
	'claude-opus-5',
	'claude-opus-5-5',
	'claude-opus-5-6',
	'claude-sonnet-5',
	'claude-sonnet-5-5',
	'claude-sonnet-5-6'
];
// AWS offers Claude Opus 5.6 in GovCloud only with zero data retention, to accounts it approved.
const govCloudAccess = (model: ClaudeModelId) =>
	model === 'claude-opus-5-6' ? { requiredAccountOptions: ['bedrock-zero-data-retention'] } : {};
const fifthMore = (prices: Prices): Prices =>
	Object.fromEntries(
		Object.entries(prices).map(([meter, rates]) => [
			meter,
			Object.fromEntries(
				Object.entries(rates).map(([rate, usd]) => [
					rate,
					String(Number((Number(usd) * 1.2).toFixed(6)))
				])
			)
		])
	);

// Bedrock keeps nothing of a request to a model whose allowed modes include none, which every
// Claude model does but Fable, Mythos and Opus 5.6.
const kept = { retentionDays: 0, storageLocation: 'none', zeroDataRetention: true } as const;
// Fable and Opus 5.6 need the aws_review data retention mode, and Mythos needs it or
// provider_data_share. Under both, AWS keeps prompts and completions inside AWS for up to 30 days.
const review = (storageLocation: string) => ({
	retentionDays: 30,
	storageLocation,
	zeroDataRetention: false
});

function deployment(
	id: string,
	model: ClaudeModelId,
	upstream: Record<string, string | string[]>,
	dataHandling: Partial<DataHandlingContract>,
	pricing: Prices
): ProviderDeploymentContract {
	return {
		...claudeModels[model],
		capabilities: claudeCapabilities(model, capabilities),
		dataHandling: { ...providerHandling, ...kept, ...dataHandling },
		id,
		modelId: model,
		pricing,
		retirementDate: null,
		routeIds: ['aws-bedrock-messages'],
		hosting: 'amazon',
		upstream: { ...upstream, serviceTier: 'standard' }
	};
}

// Bedrock serves Mythos only to accounts that Anthropic's Cyber Verification Program approved.
const mythosAccess = (model: ClaudeModelId) =>
	model.startsWith('claude-mythos')
		? { requiredAccountOptions: ['cyber-verification-program'] }
		: {};
// Bedrock caches Claude Opus 4.7 prompts from 4,096 tokens, where Anthropic's API caches them from
// 2,048.
const cacheMinimum = (model: ClaudeModelId) =>
	model === 'claude-opus-4-7' ? { promptCacheMinimumTokens: 4096 } : {};

const deployments: ProviderDeploymentContract[] = Object.values(bedrock).flatMap(
	({ model, profile, global, us }) => {
		const reviewed = requiresRetention(model);
		const gated = mythosAccess(model);
		const cached = cacheMinimum(model);
		return [
			{
				...deployment(
					`aws-${model}`,
					model,
					{ inferenceGeo: 'global', model: `global.${profile}` },
					reviewed ? review('world') : {},
					global
				),
				...gated,
				...cached
			},
			{
				...deployment(
					`aws-${model}-us`,
					model,
					{ inferenceGeo: 'us', model: `us.${profile}` },
					{
						processingLocation: 'US',
						...(reviewed ? review('US') : {})
					},
					us
				),
				...gated,
				...cached
			},
			...(geographies[model] ?? []).map((geo) => ({
				...deployment(
					`aws-${model}-${geo}`,
					model,
					{ inferenceGeo: geo, model: `${geo}.${profile}` },
					{ processingLocation: GEOGRAPHY_PLACES[geo] },
					us
				),
				...cached
			})),
			...(ownRegions[model] ?? []).map((region) =>
				deployment(
					`aws-${model}-${region}`,
					model,
					inOneRegion(region, profile),
					{ processingLocation: `aws-${region}` },
					us
				)
			),
			...(govCloud.includes(model)
				? [
						{
							...deployment(
								`aws-${model}-us-gov`,
								model,
								{ inferenceGeo: 'us-gov', model: `us-gov.${profile}` },
								{
									certifications: claudeGovCloudCertifications(model),
									processingLocation: 'US',
									...(reviewed ? review('US') : {})
								},
								fifthMore(global)
							),
							...gated,
							...govCloudAccess(model),
							stogasByok: false as const
						}
					]
				: [])
		];
	}
);
for (const [model, regions] of Object.entries(mantleRegions) as [ClaudeModelId, string[]][])
	for (const region of regions) {
		const government = region.startsWith('us-gov-');
		// Claude Mythos 5 runs at the second endpoint alone, at the prices of Claude Fable 5.
		const { global, us } = bedrock[model] ?? bedrock['claude-fable-5']!;
		deployments.push({
			...deployment(
				`aws-${model}-${region}`,
				model,
				inOneRegion(region, `anthropic.${model}`),
				{
					processingLocation: `aws-${region}`,
					...(requiresRetention(model) ? review('US') : {}),
					...(government ? { certifications: claudeGovCloudCertifications(model) } : {})
				},
				government ? fifthMore(global) : us
			),
			...mythosAccess(model),
			...cacheMinimum(model),
			...(government ? { stogasByok: false as const } : {}),
			routeIds: ['aws-bedrock-mantle-messages']
		});
	}
// Bedrock's batch inference, through the same profiles and Regions, for the models that AWS prices
// it for: input and output tokens only, at half of each one's price, since batch jobs cache no
// prompts. The customer's S3 buckets hold the requests and results, so where and for how long is
// unknown.
const batch: Partial<Record<ClaudeModelId, string[]>> = {
	'claude-haiku-4-5': ['au', 'eu', 'in', 'jp', 'us'],
	'claude-opus-5': ['ap-northeast-2', 'au', 'eu', 'in', 'us', 'us-gov'],
	'claude-opus-5-6': ['us', 'us-gov'],
	'claude-sonnet-4-6': ['au', 'eu', 'eu-west-2', 'jp', 'us'],
	'claude-sonnet-5-6': ['in', 'us', 'us-gov']
};
const half = (prices: Prices) =>
	Object.fromEntries(
		['input_tokens', 'output_tokens'].map((meter) => [
			meter,
			{ per_mill_tokens: String(Number(prices[meter]!.per_mill_tokens) / 2) }
		])
	);
for (const [model, geos] of Object.entries(batch) as [ClaudeModelId, string[]][]) {
	const { profile, global, us } = bedrock[model]!;
	for (const geo of ['global', ...geos]) {
		const alone = ownRegions[model]?.includes(geo);
		const place = alone
			? `aws-${geo}`
			: geo.startsWith('us')
				? 'US'
				: GEOGRAPHY_PLACES[geo as keyof typeof GEOGRAPHY_PLACES];
		deployments.push({
			...deployment(
				`aws-${model}-batch${geo === 'global' ? '' : `-${geo}`}`,
				model,
				alone ? inOneRegion(geo, profile) : { inferenceGeo: geo, model: `${geo}.${profile}` },
				{
					...(geo === 'us-gov' ? { certifications: claudeGovCloudCertifications(model) } : {}),
					...(place ? { processingLocation: place } : {}),
					retentionDays: null,
					storageLocation: 'unknown',
					zeroDataRetention: false
				},
				half(geo === 'global' ? global : geo === 'us-gov' ? fifthMore(global) : us)
			),
			...(geo === 'us-gov' ? govCloudAccess(model) : {}),
			capabilities: {
				...claudeCapabilities(model, capabilities),
				explicitPromptCaching: false,
				streaming: false
			},
			routeIds: ['aws-bedrock-batch-messages']
		});
	}
}
// Claude Platform on AWS is Anthropic's own API, so each of its deployments serves what Anthropic's
// does. It offers every model of the Claude API but Mythos, without Fast mode.
const platformModels = (Object.keys(claudeModels) as ClaudeModelId[]).filter(
	(model) => !model.startsWith('claude-mythos')
);

// Only Claude Platform on AWS runs web search, web fetch and the MCP connector, on both of its
// routes.
const platformHostedTools: ProviderRouteContract['hostedTools'] = [
	{
		dataHandling: { processingLocation: 'unknown' },
		pricing: { anthropic_web_search_calls: { per_1k_calls: '10' } },
		tool: 'web_search',
		versions: claudeWebSearchVersions
	},
	{
		dataHandling: {
			processingLocation: 'unknown',
			retentionDays: null,
			storageLocation: 'unknown',
			zeroDataRetention: false,
			// Website publishers receive the URLs that the tool fetches.
			sharedWith: ['unknown']
		},
		tool: 'web_fetch',
		versions: claudeWebFetchVersions
	},
	// Claude Platform on AWS runs the connector's first version alone.
	{ ...claudeMCPOffer, versions: claudeMCPOffer.versions.slice(0, 1) },
	claudeCodeExecutionOffer
];
// Anthropic's business associate agreement covers neither web fetch nor code execution, so on a
// messages route that it covers each keeps the route's certifications but hipaa-eligible.
const platformHostedToolsUnderAgreement: ProviderRouteContract['hostedTools'] =
	platformHostedTools.map((offer) =>
		offer.tool === 'web_fetch' || offer.tool === 'code_interpreter'
			? {
					...offer,
					dataHandling: { ...offer.dataHandling, certifications: anthropicCertifications }
				}
			: offer
	);
const formats = {
	extensions: ['.csv', '.md', '.pdf', '.txt'],
	mediaTypes: ['application/pdf', 'text/plain']
};

// Bedrock serves the models of other authors on its Chat Completions API. AWS states no isolation of
// their prompt caches between accounts.
const chatHandling = { ...kept, isolatedPromptCache: false } as const;
const chatCapabilities = {
	...capabilities,
	implicitPromptCaching: true,
	// Kimi answered ten questions under tool_choice none in text, short of the thirty that show a
	// model held to none, and the models of the Region of each request call the tool or write the
	// call into their text.
	toolChoiceNone: false,
	// Bedrock reads an image in a tool message and refuses a file there.
	toolResultDocuments: false
};
// Kimi K3 and K3.1 Pro: what Moonshot AI states for each model, and each one's Bedrock profile ID
// after its geography prefix, with its AWS prices: the global profile's, then those of the US and
// India profiles, which cost 10 percent more.
const kimi = {
	authorId: 'moonshot-ai',
	contextWindowTokens: 1048576,
	inputModalities: ['text', 'image', 'video'],
	maxOutputTokens: 1048576,
	modelReasoning: 'required',
	modelReasoningEfforts: ['low', 'high', 'max'],
	outputModalities: ['text']
} as const;
const kimiPrices = (input: string, cacheRead: string, cacheWrite: string, output: string) => ({
	cache_write_input_tokens: { per_mill_tokens: cacheWrite },
	cached_input_tokens: { per_mill_tokens: cacheRead },
	input_tokens: { per_mill_tokens: input },
	output_tokens: { per_mill_tokens: output }
});
for (const [model, profile, global, geographic] of [
	[
		'kimi-k3',
		'moonshotai.kimi-k3',
		kimiPrices('3', '0.3', '3.75', '15'),
		kimiPrices('3.3', '0.33', '4.125', '16.5')
	],
	[
		'kimi-k3.1-pro',
		'moonshotai.kimi-k3.1',
		kimiPrices('4', '0.2', '5', '20'),
		kimiPrices('4.4', '0.22', '5.5', '22')
	]
] as const) {
	for (const [geo, place] of [['global'], ['us', 'US'], ['in', 'IN']] as const) {
		deployments.push({
			...kimi,
			capabilities: chatCapabilities,
			dataHandling: {
				...providerHandling,
				...chatHandling,
				...(place ? { processingLocation: place } : {})
			},
			hosting: 'amazon',
			id: `aws-${model}${geo === 'global' ? '' : `-${geo}`}`,
			modelId: model,
			pricing: geo === 'global' ? global : geographic,
			promptCacheMinimumTokens: 256,
			// Bedrock answers without reasoning at reasoning_effort none, and the model reasons at max
			// without an effort.
			reasoning: 'optional',
			reasoningDefault: 'max',
			retirementDate: model === 'kimi-k3' ? '2027-01-30' : null,
			routeIds: ['aws-bedrock-chat-completions'],
			upstream: { inferenceGeo: geo, model: `${geo}.${profile}`, serviceTier: 'standard' },
			// Bedrock refuses top_p other than 0.95 and penalties other than 0 for Kimi, and takes seed
			// and logit_bias without applying them.
			withoutSampling: ['topP', 'frequencyPenalty', 'presencePenalty', 'seed', 'logitBias']
		});
	}
}
// Models that AWS lists for the same API through its global and US profiles, and that no request
// of ours has reached, so Stogas serves none: each record states what its model card and the AWS
// price list state, and no document format.
const unconfirmedCapabilities = { ...chatCapabilities, toolResultImages: false };
// Bedrock returns the reasoning of Grok and Gemma only on its Responses API, where AWS states no
// price for a cache write.
const responsesCapabilities = { ...unconfirmedCapabilities, explicitPromptCaching: false };
const cacheReadPrices = (input: string, cacheRead: string, output: string) => ({
	cached_input_tokens: { per_mill_tokens: cacheRead },
	input_tokens: { per_mill_tokens: input },
	output_tokens: { per_mill_tokens: output }
});
for (const { profile, global, us, ...facts } of [
	{
		authorId: 'amazon',
		capabilities: unconfirmedCapabilities,
		contextWindowTokens: 1048576,
		global: kimiPrices('1', '0.03', '1.25', '3'),
		inputModalities: ['text'],
		maxOutputTokens: 131072,
		modelId: 'ergo',
		modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
		profile: 'amazon.ergo-1.0',
		us: kimiPrices('1.1', '0.033', '1.375', '3.3'),
		// Bedrock takes temperature only at 1 and top_p only at 0.99.
		withoutSampling: ['temperature', 'topP']
	},
	{
		authorId: 'z-ai',
		capabilities: unconfirmedCapabilities,
		contextWindowTokens: 1048576,
		global: kimiPrices('1.68', '0.312', '2.1', '5.28'),
		inputModalities: ['text'],
		maxOutputTokens: 131072,
		modelId: 'glm-5.3',
		modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
		profile: 'zai.glm-5.3',
		promptCacheMinimumTokens: 1024,
		// AWS limits GLM 5.3 to eligible customers, and the model reasons at max without an effort.
		reasoningDefault: 'max',
		requiredAccountOptions: ['glm-5.3-access'],
		retirementDate: '2027-01-30',
		us: kimiPrices('1.848', '0.3432', '2.31', '5.808')
	},
	{
		authorId: 'z-ai',
		capabilities: unconfirmedCapabilities,
		contextWindowTokens: 1048576,
		global: kimiPrices('1.4', '0.26', '1.75', '4.4'),
		inputModalities: ['text', 'image', 'video'],
		maxOutputTokens: 131072,
		modelId: 'glm-5.4',
		modelReasoningEfforts: ['low', 'high', 'max'],
		profile: 'zai.glm-5.4',
		promptCacheMinimumTokens: 1024,
		// AWS limits GLM 5.4 to eligible customers too, and Z.ai runs it at max without an effort.
		reasoningDefault: 'max',
		requiredAccountOptions: ['glm-5.4-access'],
		us: kimiPrices('1.54', '0.286', '1.925', '4.84')
	},
	{
		authorId: 'spacex',
		// AWS lists no structured outputs for Grok 4.6 on this endpoint, where the model reasons at
		// low without an effort.
		capabilities: { ...responsesCapabilities, structuredOutputs: false },
		contextWindowTokens: 500000,
		global: cacheReadPrices('2', '0.5', '6'),
		inputModalities: ['text', 'image'],
		maxOutputTokens: 128000,
		modelId: 'grok-4.6',
		modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
		profile: 'xai.grok-4.6',
		reasoningDefault: 'low',
		routeIds: ['aws-bedrock-responses'],
		us: cacheReadPrices('2.2', '0.55', '6.6')
	},
	{
		authorId: 'spacex',
		capabilities: responsesCapabilities,
		contextWindowTokens: 500000,
		global: cacheReadPrices('2', '0.5', '6'),
		inputModalities: ['text', 'image'],
		maxOutputTokens: 500000,
		modelId: 'grok-4.7',
		modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
		profile: 'xai.grok-4.7',
		routeIds: ['aws-bedrock-responses'],
		us: cacheReadPrices('2.2', '0.55', '6.6')
	}
] as const) {
	for (const geo of ['global', 'us'] as const) {
		deployments.push({
			retirementDate: null,
			routeIds: ['aws-bedrock-chat-completions'],
			...facts,
			dataHandling: {
				...providerHandling,
				...chatHandling,
				...(geo === 'us' ? { processingLocation: 'US' } : {})
			},
			documentFormats: { extensions: [], mediaTypes: [] },
			hosting: 'amazon',
			id: `aws-${facts.modelId}${geo === 'global' ? '' : '-us'}`,
			modelReasoning: 'required',
			outputModalities: ['text'],
			pricing: geo === 'global' ? global : us,
			upstream: { inferenceGeo: geo, model: `${geo}.${profile}`, serviceTier: 'standard' }
		});
	}
}
// Models that Bedrock runs only in the Region of each request, by their own IDs, at the same prices
// in each US Region where it runs them and mostly at a price of its own in each other Region.
// Bedrock caches none of their prompts, leaves every document out of them and refuses an image in a
// tool message.
const usRegions = ['us-east-1', 'us-east-2', 'us-west-2'];
const euRegions = ['eu-central-1', 'eu-north-1', 'eu-west-1'];
const govCloudInRegion = new Set([
	'gpt-oss-120b',
	'gpt-oss-20b',
	'nemotron-3-nano-30b',
	'nemotron-3-super'
]);
const inRegionCapabilities = {
	...chatCapabilities,
	explicitPromptCaching: false,
	implicitPromptCaching: false,
	toolResultImages: false
};
const tokens = (input: string, output: string) => ({
	input_tokens: { per_mill_tokens: input },
	output_tokens: { per_mill_tokens: output }
});
// A model with a reasoning switch reasons only at high, which the gateway sends to turn reasoning
// on, and answers without reasoning when a request sets no effort.
const switched = { modelReasoning: 'optional', reasoningDefault: 'none' } as const;
for (const expected of [
	{
		authorId: 'openai',
		// Bedrock applies neither tool_choice nor a response_format schema for gpt-oss-120b, which
		// calls one tool in a turn.
		capabilities: {
			...inRegionCapabilities,
			parallelFunctionCalling: false,
			structuredOutputs: false,
			toolChoice: false
		},
		contextWindowTokens: 131072,
		elsewhere: [
			['ap-northeast-1', '0.18', '0.73'],
			['ap-south-1', '0.18', '0.71'],
			['ap-southeast-2', '0.1545', '0.618'],
			['eu-central-1', '0.2', '0.79'],
			['eu-north-1', '0.15', '0.6'],
			['eu-west-1', '0.18', '0.7'],
			['eu-west-2', '0.23', '0.93'],
			['sa-east-1', '0.18', '0.73']
		],
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-120b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		pricing: tokens('0.15', '0.6'),
		upstream: 'openai.gpt-oss-120b-1:0',
		withoutSampling: ['logitBias']
	},
	{
		...switched,
		authorId: 'deepseek',
		contextWindowTokens: 131072,
		elsewhere: [
			['ap-northeast-1', '0.74', '2.22'],
			['ap-south-1', '0.74', '2.22'],
			['ap-southeast-2', '0.64', '1.91'],
			['eu-north-1', '0.74', '2.22'],
			['eu-west-2', '0.961', '2.8675'],
			['sa-east-1', '0.74', '2.22']
		],
		maxOutputTokens: 131072,
		modelId: 'deepseek-v3.2',
		pricing: tokens('0.62', '1.85'),
		upstream: 'deepseek.v3.2'
	},
	{
		...switched,
		authorId: 'alibaba',
		// Bedrock serves the model's native window.
		contextWindowTokens: 32768,
		elsewhere: [
			['ap-northeast-1', '0.18', '0.73'],
			['ap-south-1', '0.18', '0.71'],
			['ap-southeast-2', '0.1545', '0.618'],
			['eu-central-1', '0.2', '0.79'],
			['eu-north-1', '0.15', '0.6'],
			['eu-west-1', '0.18', '0.7'],
			['eu-west-2', '0.23', '0.93'],
			['sa-east-1', '0.18', '0.73']
		],
		maxOutputTokens: 32768,
		modelContextWindowTokens: 131072,
		modelId: 'qwen3-32b',
		pricing: tokens('0.15', '0.6'),
		upstream: 'qwen.qwen3-32b-v1:0',
		withoutSampling: ['logitBias']
	},
	{
		...switched,
		authorId: 'nvidia',
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-northeast-1', '0.18', '0.78'],
			['ap-south-1', '0.18', '0.78'],
			['ap-southeast-2', '0.15', '0.67'],
			['eu', '0.18', '0.78'],
			['eu-west-2', '0.23', '1.01'],
			['sa-east-1', '0.18', '0.78']
		],
		maxOutputTokens: 262144,
		modelContextWindowTokens: 1048576,
		modelId: 'nemotron-3-super',
		pricing: tokens('0.15', '0.65'),
		upstream: 'nvidia.nemotron-super-3-120b'
	},
	{
		authorId: 'mistral-ai',
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-northeast-1', '0.61', '1.82'],
			['ap-south-1', '0.59', '1.76'],
			['ap-southeast-2', '0.515', '1.545'],
			['sa-east-1', '0.61', '1.82']
		],
		inputModalities: ['text', 'image'],
		mantle: [
			['eu-north-1', '0.6', '1.8'],
			['eu-west-2', '0.775', '2.325']
		],
		maxOutputTokens: 262144,
		modelId: 'mistral-large-2512',
		pricing: tokens('0.5', '1.5'),
		upstream: 'mistral.mistral-large-3-675b-instruct',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'openai',
		capabilities: { ...inRegionCapabilities, parallelFunctionCalling: false, toolChoice: false },
		contextWindowTokens: 131072,
		elsewhere: [
			['ap-northeast-1', '0.08', '0.36'],
			['ap-south-1', '0.08', '0.35'],
			['ap-southeast-2', '0.0721', '0.309'],
			['eu-central-1', '0.09', '0.4'],
			['eu-north-1', '0.07', '0.3'],
			['eu-west-1', '0.08', '0.35'],
			['eu-west-2', '0.11', '0.47'],
			['sa-east-1', '0.08', '0.36']
		],
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-20b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		pricing: tokens('0.07', '0.3'),
		upstream: 'openai.gpt-oss-20b-1:0',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'openai',
		capabilities: { ...inRegionCapabilities, parallelFunctionCalling: false, toolChoice: false },
		contextWindowTokens: 131072,
		elsewhere: [
			['ap-northeast-1', '0.18', '0.73'],
			['ap-south-1', '0.18', '0.71'],
			['ap-southeast-2', '0.1545', '0.618'],
			['eu-west-1', '0.18', '0.7'],
			['eu-west-2', '0.23', '0.93'],
			['sa-east-1', '0.18', '0.73']
		],
		mantle: [['eu-central-1 eu-north-1', '0.18', '0.72']],
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-safeguard-120b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		pricing: tokens('0.15', '0.6'),
		upstream: 'openai.gpt-oss-safeguard-120b',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'openai',
		capabilities: { ...inRegionCapabilities, parallelFunctionCalling: false, toolChoice: false },
		contextWindowTokens: 131072,
		elsewhere: [
			['ap-northeast-1', '0.08', '0.24'],
			['ap-south-1', '0.08', '0.24'],
			['ap-southeast-2', '0.0721', '0.206'],
			['eu-west-1', '0.08', '0.23'],
			['eu-west-2', '0.11', '0.31'],
			['sa-east-1', '0.08', '0.24']
		],
		mantle: [['eu-central-1 eu-north-1', '0.084', '0.24']],
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-safeguard-20b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		pricing: tokens('0.07', '0.2'),
		upstream: 'openai.gpt-oss-safeguard-20b',
		withoutSampling: ['logitBias']
	},
	{
		...switched,
		authorId: 'moonshot-ai',
		contextWindowTokens: 262144,
		inputModalities: ['text', 'image', 'video'],
		maxOutputTokens: 262144,
		modelId: 'kimi-k2.5',
		retirementDate: '2027-04-25',
		pricing: tokens('0.6', '3'),
		upstream: 'moonshotai.kimi-k2.5',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'minimax',
		contextWindowTokens: 196608,
		elsewhere: [
			['ap-northeast-1', '0.36', '1.44'],
			['ap-south-1', '0.36', '1.44'],
			['ap-southeast-2', '0.31', '1.24'],
			['eu', '0.36', '1.44'],
			['eu-west-2', '0.47', '1.86'],
			['sa-east-1', '0.36', '1.44']
		],
		maxOutputTokens: 196608,
		modelId: 'minimax-m2.5',
		modelReasoning: 'required',
		pricing: tokens('0.3', '1.2'),
		upstream: 'minimax.minimax-m2.5',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'mistral-ai',
		// Bedrock serves half of the model's window.
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 131072,
		modelContextWindowTokens: 262144,
		modelId: 'ministral-14b-2512',
		retirementDate: '2027-04-25',
		pricing: tokens('0.2', '0.2'),
		upstream: 'mistral.ministral-3-14b-instruct',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'mistral-ai',
		// Bedrock serves half of the model's window.
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 131072,
		modelContextWindowTokens: 262144,
		modelId: 'ministral-8b-2512',
		retirementDate: '2027-04-25',
		pricing: tokens('0.15', '0.15'),
		upstream: 'mistral.ministral-3-8b-instruct',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'mistral-ai',
		// Bedrock serves half of the model's window.
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 131072,
		modelContextWindowTokens: 262144,
		modelId: 'ministral-3b-2512',
		retirementDate: '2027-04-25',
		pricing: tokens('0.1', '0.1'),
		upstream: 'mistral.ministral-3-3b-instruct',
		withoutSampling: ['logitBias']
	},
	{
		...switched,
		authorId: 'nvidia',
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-northeast-1', '0.07', '0.29'],
			['ap-south-1', '0.07', '0.28'],
			['ap-southeast-2', '0.0618', '0.2472'],
			['eu-west-1', '0.07', '0.28'],
			['eu-west-2', '0.09', '0.37'],
			['sa-east-1', '0.07', '0.29']
		],
		mantle: [['eu-central-1 eu-north-1', '0.072', '0.288']],
		maxOutputTokens: 262144,
		modelContextWindowTokens: 1048576,
		modelId: 'nemotron-3-nano-30b',
		pricing: tokens('0.06', '0.24'),
		upstream: 'nvidia.nemotron-nano-3-30b',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-northeast-1', '0.27', '1.06'],
			['ap-south-1', '0.26', '1.04'],
			['ap-southeast-2', '0.2266', '0.9064'],
			['eu-central-1', '0.29', '1.16'],
			['eu-north-1', '0.22', '0.88'],
			['eu-west-2', '0.34', '1.37']
		],
		mantle: [
			['eu-west-1', '0.264', '1.056'],
			['sa-east-1', '0.264', '1.056'],
			['us-east-1', '0.22', '0.88']
		],
		mantleModel: 'qwen.qwen3-235b-a22b-2507',
		maxOutputTokens: 262144,
		modelId: 'qwen3-235b-a22b-instruct-2507',
		pricing: tokens('0.22', '0.88'),
		regions: ['us-east-2', 'us-west-2'],
		upstream: 'qwen.qwen3-235b-a22b-2507-v1:0',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-southeast-2', '0.52', '1.24'],
			['eu-west-2', '0.78', '1.86']
		],
		mantle: [
			['ap-northeast-1', '0.6', '1.44'],
			['ap-south-1', '0.6', '1.44'],
			['eu-central-1 eu-north-1 eu-west-1', '0.6', '1.44'],
			['sa-east-1', '0.6', '1.44'],
			['us-east-2', '0.5', '1.2'],
			['us-west-2', '0.5', '1.2']
		],
		maxOutputTokens: 262144,
		modelId: 'qwen3-coder-next',
		pricing: tokens('0.5', '1.2'),
		regions: ['us-east-1'],
		upstream: 'qwen.qwen3-coder-next',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-northeast-1', '0.18', '1.45'],
			['ap-south-1', '0.18', '1.41'],
			['ap-southeast-2', '0.1545', '1.236'],
			['eu-west-1', '0.18', '1.41'],
			['eu-west-2', '0.23', '1.86'],
			['sa-east-1', '0.18', '1.45']
		],
		mantle: [['eu-central-1 eu-north-1', '0.168', '1.44']],
		mantleModel: 'qwen.qwen3-next-80b-a3b-instruct',
		maxOutputTokens: 262144,
		modelId: 'qwen3-next-80b-a3b-instruct',
		pricing: tokens('0.15', '1.2'),
		upstream: 'qwen.qwen3-next-80b-a3b',
		withoutSampling: ['logitBias']
	},
	{
		authorId: 'alibaba',
		capabilities: { ...inRegionCapabilities, structuredOutputs: false },
		contextWindowTokens: 262144,
		elsewhere: [
			['ap-northeast-1', '0.64', '3.22'],
			['ap-south-1', '0.62', '3.13'],
			['ap-southeast-2', '0.5459', '2.7398'],
			['eu-west-1', '0.62', '3.12'],
			['eu-west-2', '0.82', '4.12'],
			['sa-east-1', '0.64', '3.22']
		],
		inputModalities: ['text', 'image', 'video'],
		mantle: [['eu-central-1 eu-north-1', '0.636', '3.192']],
		mantleModel: 'qwen.qwen3-vl-235b-a22b-instruct',
		maxOutputTokens: 262144,
		modelId: 'qwen3-vl-235b-a22b-instruct',
		pricing: tokens('0.53', '2.66'),
		upstream: 'qwen.qwen3-vl-235b-a22b',
		withoutSampling: ['logitBias']
	},
	{
		...switched,
		authorId: 'z-ai',
		contextWindowTokens: 202752,
		maxOutputTokens: 131072,
		modelId: 'glm-5',
		retirementDate: '2027-04-25',
		pricing: tokens('1', '3.2'),
		upstream: 'zai.glm-5',
		withoutSampling: ['logitBias']
	}
] as const) {
	const {
		elsewhere,
		mantle,
		mantleModel = expected.upstream,
		regions,
		upstream,
		...facts
	} = {
		elsewhere: [] as readonly (readonly [string, string, string])[],
		mantle: [] as readonly (readonly [string, string, string])[],
		mantleModel: undefined,
		regions: usRegions as readonly string[],
		...expected
	};
	// A deployment names the geography of its Regions, or the one Region where it runs.
	const inRegion = (
		place: string,
		regions: readonly string[],
		pricing: ReturnType<typeof tokens>
	) => ({
		capabilities: inRegionCapabilities,
		dataHandling: {
			...providerHandling,
			...chatHandling,
			processingLocation: { eu: 'eu', us: 'US' }[place] ?? `aws-${place}`
		},
		documentFormats: { extensions: [], mediaTypes: [] },
		hosting: 'amazon',
		id: `aws-${expected.modelId}-${place}`,
		inputModalities: ['text'],
		outputModalities: ['text'],
		retirementDate: null,
		routeIds: ['aws-bedrock-chat-completions'],
		...facts,
		pricing,
		upstream: { inferenceGeo: place, model: upstream, regions, serviceTier: 'standard' }
	});
	const record = inRegion(regions.length > 1 ? 'us' : regions[0]!, regions, expected.pricing);
	deployments.push(
		record,
		...elsewhere.map(([place, input, output]) =>
			inRegion(place, place === 'eu' ? euRegions : [place], tokens(input, output))
		)
	);
	// The Regions that run the model only at the second endpoint, some of them by another ID, whose
	// model card names no structured outputs.
	for (const [regions, input, output] of mantle) {
		const list = regions.split(' ');
		const place = list.length > 1 ? regions.slice(0, 2) : regions;
		const served = inRegion(place, list, tokens(input, output));
		deployments.push({
			...served,
			capabilities: { ...served.capabilities, structuredOutputs: false },
			routeIds: ['aws-bedrock-mantle-chat-completions'],
			upstream: { ...served.upstream, model: mantleModel }
		});
	}
	// GovCloud's profile of the model, at 20 percent over the US price, which Stogas does not serve.
	if (govCloudInRegion.has(expected.modelId))
		deployments.push({
			...record,
			dataHandling: { ...record.dataHandling, certifications: govCloudCertifications },
			id: `aws-${expected.modelId}-us-gov`,
			pricing: fifthMore(expected.pricing),
			stogasByok: false,
			upstream: { inferenceGeo: 'us-gov', model: `us-gov.${upstream}`, serviceTier: 'standard' }
		});
}
// The models that Bedrock's second endpoint serves on the Responses API. Gemma 4 runs nowhere else
// in Bedrock, calls one tool in a turn and answers without reasoning when a request sets no effort.
// Its cards name no structured outputs and no price for the implicit caching that they list.
const gemma = {
	authorId: 'google',
	capabilities: {
		...responsesCapabilities,
		implicitPromptCaching: false,
		parallelFunctionCalling: false,
		structuredOutputs: false
	},
	inputModalities: ['text', 'image', 'video'],
	modelReasoning: 'optional',
	reasoningDefault: 'none',
	requestBytes: 3500000
} as const;
const grok = {
	authorId: 'spacex',
	capabilities: responsesCapabilities,
	contextWindowTokens: 500000,
	inputModalities: ['text', 'image'],
	maxOutputTokens: 128000,
	modelId: 'grok-4.6',
	modelReasoning: 'required',
	modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
	reasoningDefault: 'low'
} as const;
for (const { model, places, ...facts } of [
	{
		...gemma,
		contextWindowTokens: 262144,
		maxOutputTokens: 65536,
		model: 'google.gemma-4-31b',
		modelId: 'gemma-4-31b',
		places: [
			['us', tokens('0.14', '0.4')],
			['eu-central-1', tokens('0.168', '0.48')],
			['us-gov-west-1', tokens('0.168', '0.48')]
		]
	},
	{
		...gemma,
		contextWindowTokens: 262144,
		maxOutputTokens: 65536,
		model: 'google.gemma-4-26b-a4b',
		modelId: 'gemma-4-26b-a4b',
		places: [
			['us', tokens('0.13', '0.4')],
			['eu-central-1', tokens('0.156', '0.48')],
			['us-gov-west-1', tokens('0.156', '0.48')]
		]
	},
	{
		...gemma,
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image', 'audio', 'video'],
		maxOutputTokens: 131072,
		model: 'google.gemma-4-e2b',
		modelId: 'gemma-4-e2b',
		notes:
			'Without a reasoning effort, Gemma 4 E2B on Amazon Bedrock can write its reasoning into the answer.',
		places: [
			['us', tokens('0.04', '0.08')],
			['eu-central-1', tokens('0.048', '0.096')],
			['us-gov-west-1', tokens('0.048', '0.096')]
		]
	},
	{
		...grok,
		model: 'xai.grok-4.6',
		places: [
			['us-west-2', cacheReadPrices('2.2', '0.55', '6.6')],
			['us-gov-east-1', cacheReadPrices('2.64', '0.66', '7.92')]
		]
	}
] as const)
	for (const [place, pricing] of places) {
		const government = place.startsWith('us-gov-');
		deployments.push({
			...facts,
			dataHandling: {
				...providerHandling,
				...chatHandling,
				processingLocation: place === 'us' ? 'US' : `aws-${place}`,
				// AWS's table of Bedrock models leaves Gemma 4 out of the DoD Impact Level 4 and 5
				// authorizations.
				...(government && {
					certifications: govCloudCertifications.slice(0, facts.authorId === 'google' ? 3 : 5)
				})
			},
			hosting: 'amazon',
			id: `aws-${facts.modelId}-${place}`,
			outputModalities: ['text'],
			pricing,
			retirementDate: null,
			routeIds: ['aws-bedrock-mantle-responses'],
			...(government && { stogasByok: false as const }),
			upstream: {
				inferenceGeo: place,
				model,
				regions: place === 'us' ? usRegions : [place],
				serviceTier: 'standard'
			}
		});
	}

const bedrockMessages: ProviderRouteContract = {
	documentFormats: formats,
	inputLimits: {
		requestBytes: 20000000,
		images: { bytes: 3750000, count: 600, pixels: 8000 },
		documents: { pages: 600 }
	},
	dataHandling: kept,
	id: 'aws-bedrock-messages',
	inputModalities: ['text', 'image'],
	interface: 'messages',
	acceptedInterfaces: ['chat_completions', 'responses', 'messages']
};
const bedrockResponses: ProviderRouteContract = {
	capabilities: responsesCapabilities,
	dataHandling: chatHandling,
	documentFormats: { extensions: [], mediaTypes: [] },
	id: 'aws-bedrock-responses',
	inputModalities: ['text', 'image'],
	interface: 'responses',
	acceptedInterfaces: ['chat_completions', 'responses'],
	sampling: ['temperature', 'topP']
};

describe('AWS onboarding contract', () => {
	test('pins every route and deployment', () => {
		assertProviderOnboardingContract(catalog, {
			provider: {
				accountOptions: [
					{
						dataHandling: { retentionDays: 0 },
						grants: [],
						group: 'data-retention',
						id: 'zero-data-retention',
						name: 'Anthropic legacy zero data retention',
						routes: ['aws-claude-platform-messages']
					},
					{
						dataHandling: { retentionDays: 0 },
						grants: [],
						group: 'data-retention',
						id: 'claude-opus-5-6-zero-data-retention',
						name: 'Anthropic legacy zero data retention with Claude Opus 5.6',
						routes: ['aws-claude-platform-messages']
					},
					// The exemption ends HIPAA eligibility, so the option lists Anthropic's certifications
					// without it.
					{
						dataHandling: { retentionDays: 0, certifications: anthropicCertifications },
						grants: [],
						group: 'data-retention',
						id: 'data-retention-exemption',
						name: 'Anthropic legacy zero data retention with data retention exemption',
						routes: ['aws-claude-platform-messages']
					},
					{
						dataHandling: { ...kept, certifications: anthropicCertifications },
						grants: [],
						group: 'data-retention',
						id: 'enterprise-frontier-safeguards',
						name: 'Anthropic Enterprise Frontier Safeguards',
						routes: ['aws-claude-platform-messages']
					},
					{
						dataHandling: {},
						grants: ['hipaa'],
						group: null,
						id: 'anthropic-business-associate-agreement',
						name: 'Anthropic business associate agreement',
						routes: ['aws-claude-platform-messages']
					},
					// Under the mode none, Bedrock keeps nothing of any model and refuses a model that
					// requires retention to an account without AWS's approval. The mode is one of
					// bedrock-runtime: bedrock-mantle keeps a setting of its own.
					{
						dataHandling: kept,
						grants: [],
						group: null,
						id: 'bedrock-zero-data-retention',
						name: 'Bedrock data retention mode none',
						routes: ['aws-bedrock-messages']
					},
					// It opens Claude Opus 5.6 in GovCloud for batch jobs too, whose files stay in the
					// customer's buckets whatever the mode.
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'bedrock-zero-data-retention',
						name: 'Bedrock data retention mode none',
						routes: ['aws-bedrock-batch-messages']
					},
					{
						dataHandling: {},
						grants: ['hipaa'],
						group: null,
						id: 'business-associate-agreement',
						name: 'Business associate agreement',
						routes: [
							'aws-bedrock-batch-messages',
							'aws-bedrock-chat-completions',
							'aws-bedrock-mantle-chat-completions',
							'aws-bedrock-mantle-messages',
							'aws-bedrock-mantle-responses',
							'aws-bedrock-messages',
							'aws-bedrock-responses'
						]
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'cyber-verification-program',
						name: 'Anthropic Cyber Verification Program',
						routes: ['aws-bedrock-mantle-messages', 'aws-bedrock-messages']
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'glm-5.3-access',
						name: 'GLM 5.3 access',
						retirementDate: '2027-01-30',
						routes: ['aws-bedrock-chat-completions']
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'glm-5.4-access',
						name: 'GLM 5.4 access',
						routes: ['aws-bedrock-chat-completions']
					}
				],
				aliases: [],
				capabilities,
				sampling: ['temperature', 'topP', 'topK'],
				stogasByok: true,
				stogasManaged: false,
				dataHandling: providerHandling,
				companyId: 'amazon',
				headquarteredCountry: 'US',
				id: 'aws',
				name: 'AWS',
				websiteUrl: 'https://aws.amazon.com'
			},
			routes: [
				bedrockMessages,
				{ ...bedrockMessages, id: 'aws-bedrock-mantle-messages', postQuantumTls: true },
				{
					capabilities: {
						...inRegionCapabilities,
						structuredOutputs: false
					},
					dataHandling: chatHandling,
					documentFormats: { extensions: [], mediaTypes: [] },
					id: 'aws-bedrock-mantle-chat-completions',
					inputModalities: ['text', 'image'],
					interface: 'chat_completions',
					acceptedInterfaces: ['chat_completions', 'responses'],
					postQuantumTls: true,
					sampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty', 'seed']
				},
				bedrockResponses,
				{ ...bedrockResponses, id: 'aws-bedrock-mantle-responses', postQuantumTls: true },
				{
					capabilities: chatCapabilities,
					dataHandling: chatHandling,
					documentFormats: {
						extensions: ['.csv', '.docx', '.html', '.md', '.pdf', '.pptx', '.txt', '.xlsx'],
						mediaTypes: [
							'application/pdf',
							'application/vnd.openxmlformats-officedocument.presentationml.presentation',
							'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
							'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
							'text/csv',
							'text/html',
							'text/markdown',
							'text/plain'
						]
					},
					id: 'aws-bedrock-chat-completions',
					inputModalities: ['text', 'image'],
					interface: 'chat_completions',
					acceptedInterfaces: ['chat_completions', 'responses'],
					sampling: [
						'temperature',
						'topP',
						'topK',
						'frequencyPenalty',
						'presencePenalty',
						'seed',
						'logitBias'
					]
				},
				{
					capabilities: { explicitPromptCaching: false, streaming: false },
					documentFormats: formats,
					id: 'aws-bedrock-batch-messages',
					inputModalities: ['text', 'image'],
					interface: 'messages',
					acceptedInterfaces: ['chat_completions', 'responses', 'messages'],
					batch: true
				},
				{
					// Anthropic deletes inputs and outputs within 30 days.
					dataHandling: {
						certifications: [...anthropicCertifications, 'hipaa-eligible'],
						retentionDays: 30
					},
					documentFormats: formats,
					hostedTools: platformHostedToolsUnderAgreement,
					inputLimits: {
						requestBytes: 32000000,
						images: { count: 600, pixels: 8000 },
						documents: { pages: 600 }
					},
					id: 'aws-claude-platform-messages',
					postQuantumTls: true,
					inputModalities: ['text', 'image'],
					interface: 'messages',
					acceptedInterfaces: ['chat_completions', 'responses', 'messages']
				},
				{
					capabilities: { streaming: false },
					// Message Batches results stay available for 29 days.
					dataHandling: { certifications: anthropicCertifications, retentionDays: 29 },
					documentFormats: formats,
					hostedTools: platformHostedTools,
					id: 'aws-claude-platform-message-batches',
					inputModalities: ['text', 'image'],
					interface: 'messages',
					acceptedInterfaces: ['chat_completions', 'responses', 'messages'],
					batch: true
				}
			],
			deployments,
			anthropicHosted: anthropicHosted('aws', platformModels)
		});
	});
});
