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
	toolSearch: true,
	programmaticToolCalling: false,
	asyncTools: false,
	videoRead: false,
	streaming: true,
	structuredOutputs: true,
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
// not name Claude Haiku 4.5.
const claudeGovCloudCertifications = (model: ClaudeModelId) =>
	model === 'claude-haiku-4-5' ? [] : ['fedramp-moderate', 'fedramp-high', 'dod-il2'];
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
	'claude-fable-5-2': ['eu'],
	'claude-haiku-4-5': ['eu', 'jp', 'au', 'in'],
	'claude-haiku-5-5': ['eu', 'jp', 'au', 'ca', 'in'],
	'claude-mythos-5-2': ['eu'],
	'claude-opus-4-7': ['eu', 'jp', 'au'],
	'claude-opus-4-8': ['eu', 'jp', 'au'],
	'claude-opus-5': ['eu', 'au', 'in'],
	'claude-opus-5-5': ['eu', 'jp', 'au'],
	'claude-sonnet-4-6': ['eu', 'jp', 'au'],
	'claude-sonnet-5': ['eu', 'au', 'in'],
	'claude-sonnet-5-5': ['eu', 'jp', 'au', 'ca'],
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
// AWS runs Claude Haiku 4.5 in GovCloud and states no price for it there.
const unpricedClaude = new Set([
	'aws-claude-haiku-4-5-us-gov',
	'aws-claude-haiku-4-5-us-gov-west-1'
]);
const inOneRegion = (region: string, model: string) => ({
	inferenceGeo: region,
	model,
	regions: [region]
});

// The Regions whose calls each inference profile keeps in its geography, by the source and
// destination Regions on each model's card. Every commercial Region can call the global profile.
// https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html
const profileRegions: Partial<Record<string, string[]>> = {
	au: ['ap-southeast-2', 'ap-southeast-4'],
	ca: ['ca-central-1', 'ca-west-1'],
	eu: ['eu-central-1', 'eu-north-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-3'],
	in: ['ap-south-1', 'ap-south-2'],
	jp: ['ap-northeast-1', 'ap-northeast-3'],
	us: ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2'],
	'us-gov': ['us-gov-east-1', 'us-gov-west-1']
};
const throughProfile = (geo: string, model: string) => ({
	inferenceGeo: geo,
	model: `${geo}.${model}`,
	...(profileRegions[geo] && { regions: profileRegions[geo] })
});

// The Regions that run a model by its own ID only at Bedrock's second endpoint, bedrock-mantle,
// which has no profile. Each costs what the US profile does, and the GovCloud one what the profile
// of the GovCloud Regions does.
const mantleRegions: Partial<Record<ClaudeModelId, string[]>> = {
	'claude-fable-5': ['us-east-1'],
	'claude-fable-5-1': ['us-gov-west-1'],
	'claude-haiku-4-5': [
		'ap-northeast-1',
		'ap-southeast-4',
		'eu-north-1',
		'eu-west-1',
		'us-east-1',
		'us-east-2',
		'us-gov-west-1',
		'us-west-2'
	],
	'claude-haiku-5-5': ['us-gov-west-1'],
	'claude-mythos-5': ['us-east-1'],
	'claude-opus-4-7': ['ap-northeast-1', 'ap-southeast-4', 'eu-north-1', 'eu-west-1', 'us-east-1'],
	'claude-opus-4-8': [
		'ap-northeast-1',
		'ap-southeast-4',
		'eu-north-1',
		'eu-west-1',
		'us-east-1',
		'us-gov-west-1'
	],
	'claude-opus-5': ['ap-southeast-4', 'eu-north-1', 'eu-west-1', 'us-east-1', 'us-gov-west-1'],
	'claude-opus-5-5': ['ap-southeast-4', 'us-east-1', 'us-gov-west-1'],
	'claude-sonnet-5': ['ap-southeast-4', 'eu-north-1', 'eu-west-1', 'us-east-1', 'us-gov-west-1'],
	'claude-sonnet-5-5': ['us-gov-west-1']
};

// The models of the AWS GovCloud (US) profile, which costs 20 percent more than the global one.
// Stogas serves none of them, because the GovCloud Regions take only their own partition's accounts.
const govCloud: ClaudeModelId[] = [
	'claude-fable-5-1',
	'claude-fable-5-2',
	'claude-haiku-4-5',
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
		// Anthropic's page leaves GovCloud out of async tools at bedrock-runtime, whose profile there is
		// us-gov.
		capabilities: claudeCapabilities(model, {
			...capabilities,
			asyncTools: upstream.inferenceGeo !== 'us-gov'
		}),
		dataHandling: { ...providerHandling, ...kept, ...dataHandling },
		id,
		modelId: model,
		pricing: unpricedClaude.has(id) ? null : pricing,
		retirementDate: null,
		routeIds: ['aws-bedrock-runtime-messages'],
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
					throughProfile('global', profile),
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
					throughProfile('us', profile),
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
					throughProfile(geo, profile),
					{
						processingLocation: GEOGRAPHY_PLACES[geo],
						...(reviewed ? review(GEOGRAPHY_PLACES[geo]) : {})
					},
					us
				),
				...gated,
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
								throughProfile('us-gov', profile),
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
			{ per_1m_tokens: String(Number(prices[meter]!.per_1m_tokens) / 2) }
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
				alone ? inOneRegion(geo, profile) : throughProfile(geo, profile),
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
	toolSearch: false,
	implicitPromptCaching: true,
	// Kimi answered ten questions under tool_choice none in text, short of the thirty that show a
	// model held to none, and the models of the Region of each request call the tool or write the
	// call into their text.
	toolChoiceNone: false,
	// Bedrock reads an image in a tool message and refuses a file there.
	toolResultDocuments: false
};
// AWS closes a model to new customers when it announces the model's end.
const legacy = { requiredAccountOptions: ['legacy-model-access'] };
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
	cache_write_input_tokens: { per_1m_tokens: cacheWrite },
	cached_input_tokens: { per_1m_tokens: cacheRead },
	input_tokens: { per_1m_tokens: input },
	output_tokens: { per_1m_tokens: output }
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
			retirementDate: null,
			...(model === 'kimi-k3' && { ...legacy, retirementDate: '2027-01-30' }),
			routeIds: ['aws-bedrock-runtime-chat-completions'],
			upstream: { ...throughProfile(geo, profile), serviceTier: 'standard' },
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
	cached_input_tokens: { per_1m_tokens: cacheRead },
	input_tokens: { per_1m_tokens: input },
	output_tokens: { per_1m_tokens: output }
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
		routeIds: ['aws-bedrock-runtime-responses'],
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
		routeIds: ['aws-bedrock-runtime-responses'],
		us: cacheReadPrices('2.2', '0.55', '6.6')
	}
] as const) {
	for (const geo of ['global', 'us'] as const) {
		deployments.push({
			retirementDate: null,
			routeIds: ['aws-bedrock-runtime-chat-completions'],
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
			upstream: { ...throughProfile(geo, profile), serviceTier: 'standard' }
		});
	}
}
// Models that Bedrock runs only in the Region of each request, by their own IDs, at the same prices
// in each US Region where it runs them and mostly at a price of its own in each other Region.
// Bedrock caches none of their prompts, leaves every document out of them and refuses an image in a
// tool message.
const usRegions = ['us-east-1', 'us-east-2', 'us-west-2'];
const govCloudInRegion = new Set([
	'gpt-oss-120b',
	'gpt-oss-20b',
	'nemotron-3-nano-30b',
	'nemotron-3-super',
	'nemotron-nano-12b-v2-vl',
	'nemotron-nano-9b-v2'
]);
const inRegionCapabilities = {
	...chatCapabilities,
	explicitPromptCaching: false,
	implicitPromptCaching: false,
	toolResultImages: false
};
const tokens = (input: string, output: string) => ({
	input_tokens: { per_1m_tokens: input },
	output_tokens: { per_1m_tokens: output }
});
/**
 * The offers that a table states, one on each line: the prices of input and output, then the
 * Regions that charge them. A deployment names the one Region where it runs, or the geography of
 * several.
 */
const offersOf = (table: string) =>
	table
		.trim()
		.split('\n')
		.map((line) => {
			const [input, output, ...regions] = line.trim().split(' ');
			return {
				place: regions.length > 1 ? regions[0]!.slice(0, 2) : regions[0]!,
				pricing: tokens(input!, output!),
				regions
			};
		});
/**
 * The Regions where only the second endpoint runs a model and for which AWS states no price: Seoul,
 * Singapore, Melbourne and Canada, but for the models that some of them lack.
 */
const unpricedRegions = (modelId: string) =>
	['ap-northeast-2', 'ap-southeast-1', 'ap-southeast-4', 'ca-central-1'].slice(
		0,
		modelId === 'mistral-large-2512'
			? 2
			: [
						'deepseek-v3.1',
						'deepseek-v3.2',
						'glm-4.7',
						'glm-5',
						'kimi-k2-thinking',
						'kimi-k2.5',
						'qwen3-coder-480b-a35b-instruct'
				  ].includes(modelId)
				? 3
				: 4
	);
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
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-120b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		mantleModel: 'openai.gpt-oss-120b',
		upstream: 'openai.gpt-oss-120b-1:0',
		withoutSampling: ['logitBias'],
		runtime: `
			0.15 0.6 us-east-1 us-east-2 us-west-2
			0.18 0.73 ap-northeast-1
			0.18 0.71 ap-south-1
			0.1545 0.618 ap-southeast-2
			0.16 0.62 ap-southeast-3
			0.2 0.79 eu-central-1
			0.15 0.6 eu-north-1
			0.2 0.79 eu-south-1
			0.18 0.7 eu-west-1
			0.23 0.93 eu-west-2
			0.18 0.73 sa-east-1`
	},
	{
		...switched,
		authorId: 'deepseek',
		contextWindowTokens: 131072,
		maxOutputTokens: 131072,
		modelId: 'deepseek-v3.2',
		upstream: 'deepseek.v3.2',
		runtime: `
			0.62 1.85 us-east-1 us-east-2 us-west-2
			0.74 2.22 ap-northeast-1
			0.74 2.22 ap-south-1
			0.64 1.91 ap-southeast-2
			0.74 2.22 ap-southeast-3
			0.74 2.22 eu-north-1
			0.961 2.8675 eu-west-2
			0.74 2.22 sa-east-1`
	},
	{
		...switched,
		authorId: 'alibaba',
		// Bedrock serves the model's native window.
		contextWindowTokens: 32768,
		maxOutputTokens: 32768,
		modelContextWindowTokens: 131072,
		modelId: 'qwen3-32b',
		mantleModel: 'qwen.qwen3-32b',
		upstream: 'qwen.qwen3-32b-v1:0',
		withoutSampling: ['logitBias'],
		runtime: `
			0.15 0.6 us-east-1 us-east-2 us-west-2
			0.18 0.73 ap-northeast-1
			0.18 0.71 ap-south-1
			0.1545 0.618 ap-southeast-2
			0.16 0.62 ap-southeast-3
			0.2 0.79 eu-central-1
			0.15 0.6 eu-north-1
			0.2 0.79 eu-south-1
			0.18 0.7 eu-west-1
			0.23 0.93 eu-west-2
			0.18 0.73 sa-east-1`
	},
	{
		...switched,
		authorId: 'nvidia',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelContextWindowTokens: 1048576,
		modelId: 'nemotron-3-super',
		upstream: 'nvidia.nemotron-super-3-120b',
		runtime: `
			0.15 0.65 us-east-1 us-east-2 us-west-2
			0.18 0.78 ap-northeast-1
			0.18 0.78 ap-south-1
			0.15 0.67 ap-southeast-2
			0.18 0.78 ap-southeast-3
			0.18 0.78 eu-central-1 eu-north-1 eu-south-1 eu-west-1
			0.23 1.01 eu-west-2
			0.18 0.78 sa-east-1`
	},
	{
		authorId: 'mistral-ai',
		contextWindowTokens: 262144,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 262144,
		modelId: 'mistral-large-2512',
		upstream: 'mistral.mistral-large-3-675b-instruct',
		withoutSampling: ['logitBias'],
		runtime: `
			0.5 1.5 us-east-1 us-east-2 us-west-2
			0.61 1.82 ap-northeast-1
			0.59 1.76 ap-south-1
			0.515 1.545 ap-southeast-2
			0.61 1.82 sa-east-1`,
		mantle: `
			0.6 1.8 eu-north-1
			0.775 2.325 eu-west-2`
	},
	{
		authorId: 'openai',
		capabilities: { ...inRegionCapabilities, parallelFunctionCalling: false, toolChoice: false },
		contextWindowTokens: 131072,
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-20b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		mantleModel: 'openai.gpt-oss-20b',
		upstream: 'openai.gpt-oss-20b-1:0',
		withoutSampling: ['logitBias'],
		runtime: `
			0.07 0.3 us-east-1 us-east-2 us-west-2
			0.08 0.36 ap-northeast-1
			0.08 0.35 ap-south-1
			0.0721 0.309 ap-southeast-2
			0.07 0.31 ap-southeast-3
			0.09 0.4 eu-central-1
			0.07 0.3 eu-north-1
			0.09 0.4 eu-south-1
			0.08 0.35 eu-west-1
			0.11 0.47 eu-west-2
			0.08 0.36 sa-east-1`
	},
	{
		authorId: 'openai',
		capabilities: { ...inRegionCapabilities, parallelFunctionCalling: false, toolChoice: false },
		contextWindowTokens: 131072,
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-safeguard-120b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		upstream: 'openai.gpt-oss-safeguard-120b',
		withoutSampling: ['logitBias'],
		runtime: `
			0.15 0.6 us-east-1 us-east-2 us-west-2
			0.18 0.73 ap-northeast-1
			0.18 0.71 ap-south-1
			0.1545 0.618 ap-southeast-2
			0.18 0.7 eu-south-1
			0.18 0.7 eu-west-1
			0.23 0.93 eu-west-2
			0.18 0.73 sa-east-1`,
		mantle: `
			0.18 0.72 ap-southeast-3
			0.18 0.72 eu-central-1 eu-north-1`
	},
	{
		authorId: 'openai',
		capabilities: { ...inRegionCapabilities, parallelFunctionCalling: false, toolChoice: false },
		contextWindowTokens: 131072,
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-safeguard-20b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		upstream: 'openai.gpt-oss-safeguard-20b',
		withoutSampling: ['logitBias'],
		runtime: `
			0.07 0.2 us-east-1 us-east-2 us-west-2
			0.08 0.24 ap-northeast-1
			0.08 0.24 ap-south-1
			0.0721 0.206 ap-southeast-2
			0.08 0.23 eu-south-1
			0.08 0.23 eu-west-1
			0.11 0.31 eu-west-2
			0.08 0.24 sa-east-1`,
		mantle: `
			0.084 0.24 ap-southeast-3
			0.084 0.24 eu-central-1 eu-north-1`
	},
	{
		...switched,
		authorId: 'moonshot-ai',
		contextWindowTokens: 262144,
		inputModalities: ['text', 'image', 'video'],
		maxOutputTokens: 262144,
		modelId: 'kimi-k2.5',
		retirementDate: '2027-04-25',
		upstream: 'moonshotai.kimi-k2.5',
		withoutSampling: ['logitBias'],
		runtime: `
			0.6 3 us-east-1 us-east-2 us-west-2
			0.72 3.6 ap-northeast-1
			0.72 3.6 ap-south-1
			0.62 3.09 ap-southeast-2
			0.72 3.6 ap-southeast-3
			0.72 3.6 eu-north-1
			0.93 4.65 eu-west-2
			0.72 3.6 sa-east-1`
	},
	{
		authorId: 'minimax',
		contextWindowTokens: 196608,
		maxOutputTokens: 196608,
		modelId: 'minimax-m2.5',
		modelReasoning: 'required',
		upstream: 'minimax.minimax-m2.5',
		withoutSampling: ['logitBias'],
		runtime: `
			0.3 1.2 us-east-1 us-east-2 us-west-2
			0.36 1.44 ap-northeast-1
			0.36 1.44 ap-south-1
			0.31 1.24 ap-southeast-2
			0.36 1.44 ap-southeast-3
			0.36 1.44 eu-central-1 eu-north-1 eu-south-1 eu-west-1
			0.47 1.86 eu-west-2
			0.36 1.44 sa-east-1`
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
		upstream: 'mistral.ministral-3-14b-instruct',
		withoutSampling: ['logitBias'],
		runtime: `
			0.2 0.2 us-east-1 us-east-2 us-west-2
			0.24 0.24 ap-northeast-1
			0.24 0.24 ap-south-1
			0.206 0.206 ap-southeast-2
			0.23 0.23 eu-south-1 eu-west-1
			0.31 0.31 eu-west-2
			0.24 0.24 sa-east-1`,
		mantle: `
			0.24 0.24 ap-southeast-3
			0.24 0.24 eu-central-1
			0.24 0.24 eu-north-1`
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
		upstream: 'mistral.ministral-3-8b-instruct',
		withoutSampling: ['logitBias'],
		runtime: `
			0.15 0.15 us-east-1 us-east-2 us-west-2
			0.18 0.18 ap-northeast-1
			0.18 0.18 ap-south-1
			0.1545 0.1545 ap-southeast-2
			0.18 0.18 eu-south-1 eu-west-1
			0.23 0.23 eu-west-2
			0.18 0.18 sa-east-1`,
		mantle: `
			0.18 0.18 ap-southeast-3
			0.18 0.18 eu-central-1
			0.18 0.18 eu-north-1`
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
		upstream: 'mistral.ministral-3-3b-instruct',
		withoutSampling: ['logitBias'],
		runtime: `
			0.1 0.1 us-east-1 us-east-2 us-west-2
			0.12 0.12 ap-northeast-1
			0.12 0.12 ap-south-1
			0.103 0.103 ap-southeast-2
			0.12 0.12 eu-south-1 eu-west-1
			0.16 0.16 eu-west-2
			0.12 0.12 sa-east-1`,
		mantle: `
			0.12 0.12 ap-southeast-3
			0.12 0.12 eu-central-1
			0.12 0.12 eu-north-1`
	},
	{
		...switched,
		authorId: 'nvidia',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelContextWindowTokens: 1048576,
		modelId: 'nemotron-3-nano-30b',
		upstream: 'nvidia.nemotron-nano-3-30b',
		withoutSampling: ['logitBias'],
		runtime: `
			0.06 0.24 us-east-1 us-east-2 us-west-2
			0.07 0.29 ap-northeast-1
			0.07 0.28 ap-south-1
			0.0618 0.2472 ap-southeast-2
			0.07 0.28 eu-south-1
			0.07 0.28 eu-west-1
			0.09 0.37 eu-west-2
			0.07 0.29 sa-east-1`,
		mantle: `
			0.072 0.288 ap-southeast-3
			0.072 0.288 eu-central-1 eu-north-1`
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		mantleModel: 'qwen.qwen3-235b-a22b-2507',
		maxOutputTokens: 262144,
		modelId: 'qwen3-235b-a22b-instruct-2507',
		upstream: 'qwen.qwen3-235b-a22b-2507-v1:0',
		withoutSampling: ['logitBias'],
		runtime: `
			0.22 0.88 us-east-2 us-west-2
			0.27 1.06 ap-northeast-1
			0.26 1.04 ap-south-1
			0.2266 0.9064 ap-southeast-2
			0.23 0.91 ap-southeast-3
			0.29 1.16 eu-central-1
			0.22 0.88 eu-north-1
			0.29 1.16 eu-south-1
			0.34 1.37 eu-west-2`,
		mantle: `
			0.22 0.88 us-east-1
			0.264 1.056 eu-west-1
			0.264 1.056 sa-east-1`
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelId: 'qwen3-coder-next',
		upstream: 'qwen.qwen3-coder-next',
		withoutSampling: ['logitBias'],
		runtime: `
			0.5 1.2 us-east-1
			0.52 1.24 ap-southeast-2
			0.78 1.86 eu-west-2`,
		mantle: `
			0.5 1.2 us-east-2
			0.5 1.2 us-west-2
			0.6 1.44 ap-northeast-1
			0.6 1.44 ap-south-1
			0.6 1.44 ap-southeast-3
			0.6 1.44 eu-central-1 eu-north-1 eu-south-1 eu-west-1
			0.6 1.44 sa-east-1`
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		mantleModel: 'qwen.qwen3-next-80b-a3b-instruct',
		maxOutputTokens: 262144,
		modelId: 'qwen3-next-80b-a3b-instruct',
		upstream: 'qwen.qwen3-next-80b-a3b',
		withoutSampling: ['logitBias'],
		runtime: `
			0.15 1.2 us-east-1 us-east-2 us-west-2
			0.18 1.45 ap-northeast-1
			0.18 1.41 ap-south-1
			0.1545 1.236 ap-southeast-2
			0.18 1.41 eu-west-1
			0.23 1.86 eu-west-2
			0.18 1.45 sa-east-1`,
		mantle: `
			0.168 1.44 ap-southeast-3
			0.168 1.44 eu-central-1 eu-north-1 eu-south-1`
	},
	{
		authorId: 'alibaba',
		capabilities: { ...inRegionCapabilities, structuredOutputs: false },
		contextWindowTokens: 262144,
		inputModalities: ['text', 'image', 'video'],
		mantleModel: 'qwen.qwen3-vl-235b-a22b-instruct',
		maxOutputTokens: 262144,
		modelId: 'qwen3-vl-235b-a22b-instruct',
		upstream: 'qwen.qwen3-vl-235b-a22b',
		withoutSampling: ['logitBias'],
		runtime: `
			0.53 2.66 us-east-1 us-east-2 us-west-2
			0.64 3.22 ap-northeast-1
			0.62 3.13 ap-south-1
			0.5459 2.7398 ap-southeast-2
			0.62 3.12 eu-south-1
			0.62 3.12 eu-west-1
			0.82 4.12 eu-west-2
			0.64 3.22 sa-east-1`,
		mantle: `
			0.636 3.192 ap-southeast-3
			0.636 3.192 eu-central-1 eu-north-1`
	},
	{
		...switched,
		authorId: 'z-ai',
		contextWindowTokens: 202752,
		maxOutputTokens: 131072,
		modelId: 'glm-5',
		retirementDate: '2027-04-25',
		upstream: 'zai.glm-5',
		withoutSampling: ['logitBias'],
		runtime: `
			1 3.2 us-east-1 us-east-2 us-west-2
			1.2 3.84 ap-northeast-1
			1.2 3.84 ap-south-1
			1.03 3.3 ap-southeast-2
			1.2 3.84 ap-southeast-3
			1.2 3.84 eu-north-1
			1.55 4.96 eu-west-2
			1.2 3.84 sa-east-1`
	},
	{
		...switched,
		authorId: 'deepseek',
		contextWindowTokens: 131072,
		maxOutputTokens: 131072,
		modelId: 'deepseek-v3.1',
		retirementDate: '2027-03-30',
		upstream: 'deepseek.v3-v1:0',
		withoutSampling: ['logitBias'],
		mantleModel: 'deepseek.v3.1',
		runtime: `
			0.58 1.68 us-east-2 us-west-2
			0.701666 2.032411 ap-northeast-1
			0.682424 1.976678 ap-south-1
			0.5974 1.7304 ap-southeast-2
			0.6 1.74 ap-southeast-3
			0.58 1.68 eu-north-1
			0.899985 2.606853 eu-west-2`,
		mantle: `
			0.58 1.68 us-east-1
			0.696 2.016 sa-east-1`
	},
	{
		authorId: 'mistral-ai',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelId: 'devstral-2512',
		retirementDate: '2027-03-30',
		upstream: 'mistral.devstral-2-123b',
		withoutSampling: ['logitBias'],
		runtime: `
			0.4 2 us-east-1 us-east-2 us-west-2
			0.48 2.4 ap-northeast-1
			0.48 2.4 ap-south-1
			0.41 2.06 ap-southeast-2
			0.48 2.4 ap-southeast-3
			0.48 2.4 eu-central-1 eu-north-1 eu-south-1 eu-west-1
			0.62 3.1 eu-west-2
			0.48 2.4 sa-east-1`
	},
	{
		authorId: 'google',
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 131072,
		modelId: 'gemma-3-12b',
		retirementDate: '2027-03-30',
		upstream: 'google.gemma-3-12b-it',
		withoutSampling: ['logitBias'],
		runtime: `
			0.09 0.29 us-east-1 us-east-2 us-west-2
			0.11 0.35 ap-northeast-1
			0.11 0.34 ap-south-1
			0.0927 0.2987 ap-southeast-2
			0.11 0.34 eu-south-1 eu-west-1
			0.14 0.45 eu-west-2
			0.11 0.35 sa-east-1`,
		mantle: `
			0.108 0.348 ap-southeast-3
			0.108 0.348 eu-central-1
			0.108 0.348 eu-north-1`
	},
	{
		authorId: 'google',
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 131072,
		modelId: 'gemma-3-27b',
		retirementDate: '2027-03-30',
		upstream: 'google.gemma-3-27b-it',
		withoutSampling: ['logitBias'],
		runtime: `
			0.23 0.38 us-east-1 us-east-2 us-west-2
			0.28 0.46 ap-northeast-1
			0.27 0.45 ap-south-1
			0.2369 0.3914 ap-southeast-2
			0.27 0.45 eu-south-1 eu-west-1
			0.36 0.59 eu-west-2
			0.28 0.46 sa-east-1`,
		mantle: `
			0.276 0.456 ap-southeast-3
			0.276 0.456 eu-central-1
			0.276 0.456 eu-north-1`
	},
	{
		authorId: 'google',
		capabilities: { ...inRegionCapabilities, structuredOutputs: false },
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 131072,
		modelId: 'gemma-3-4b',
		retirementDate: '2027-03-30',
		upstream: 'google.gemma-3-4b-it',
		withoutSampling: ['logitBias'],
		runtime: `
			0.04 0.08 us-east-1 us-east-2 us-west-2
			0.05 0.1 ap-northeast-1
			0.05 0.09 ap-south-1
			0.0412 0.0824 ap-southeast-2
			0.05 0.09 eu-south-1 eu-west-1
			0.06 0.12 eu-west-2
			0.05 0.1 sa-east-1`,
		mantle: `
			0.048 0.096 ap-southeast-3
			0.048 0.096 eu-central-1
			0.048 0.096 eu-north-1`
	},
	{
		...switched,
		authorId: 'z-ai',
		contextWindowTokens: 202752,
		maxOutputTokens: 131072,
		modelId: 'glm-4.7',
		retirementDate: '2027-03-30',
		upstream: 'zai.glm-4.7',
		withoutSampling: ['logitBias'],
		runtime: `
			0.6 2.2 us-east-1 us-east-2 us-west-2
			0.72 2.64 ap-northeast-1
			0.72 2.64 ap-south-1
			0.62 2.27 ap-southeast-2
			0.72 2.64 ap-southeast-3
			0.72 2.64 eu-north-1
			0.93 3.41 eu-west-2
			0.72 2.64 sa-east-1`
	},
	{
		...switched,
		authorId: 'z-ai',
		contextWindowTokens: 202752,
		maxOutputTokens: 131072,
		modelId: 'glm-4.7-flash',
		retirementDate: '2027-03-30',
		upstream: 'zai.glm-4.7-flash',
		withoutSampling: ['logitBias'],
		runtime: `
			0.07 0.4 us-east-1 us-east-2 us-west-2
			0.08 0.48 ap-northeast-1
			0.08 0.48 ap-south-1
			0.07 0.41 ap-southeast-2
			0.08 0.48 ap-southeast-3
			0.08 0.48 eu-central-1 eu-north-1 eu-south-1 eu-west-1
			0.11 0.62 eu-west-2
			0.08 0.48 sa-east-1`
	},
	{
		authorId: 'moonshot-ai',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelId: 'kimi-k2-thinking',
		modelReasoning: 'required',
		retirementDate: '2027-03-30',
		upstream: 'moonshot.kimi-k2-thinking',
		withoutSampling: ['logitBias'],
		mantleModel: 'moonshotai.kimi-k2-thinking',
		runtime: `
			0.6 2.5 us-east-1 us-east-2 us-west-2
			0.73 3.03 ap-northeast-1
			0.71 2.94 ap-south-1
			0.618 2.575 ap-southeast-2
			0.73 3.03 sa-east-1`,
		mantle: `
			0.72 3 ap-southeast-3
			0.72 3 eu-north-1
			0.93 3.875 eu-west-2`
	},
	{
		authorId: 'minimax',
		contextWindowTokens: 196608,
		maxOutputTokens: 196608,
		modelId: 'minimax-m2',
		modelReasoning: 'required',
		retirementDate: '2027-03-30',
		upstream: 'minimax.minimax-m2',
		withoutSampling: ['logitBias'],
		runtime: `
			0.3 1.2 us-east-1 us-east-2 us-west-2
			0.36 1.45 ap-northeast-1
			0.35 1.41 ap-south-1
			0.309 1.236 ap-southeast-2
			0.35 1.41 eu-south-1 eu-west-1
			0.47 1.86 eu-west-2
			0.36 1.45 sa-east-1`,
		mantle: `
			0.36 1.44 ap-southeast-3
			0.36 1.44 eu-central-1
			0.36 1.44 eu-north-1`
	},
	{
		authorId: 'minimax',
		contextWindowTokens: 196608,
		maxOutputTokens: 196608,
		modelId: 'minimax-m2.1',
		modelReasoning: 'required',
		retirementDate: '2027-03-30',
		upstream: 'minimax.minimax-m2.1',
		withoutSampling: ['logitBias'],
		runtime: `
			0.3 1.2 us-east-1 us-east-2 us-west-2
			0.36 1.44 ap-northeast-1
			0.36 1.44 ap-south-1
			0.31 1.24 ap-southeast-2
			0.36 1.44 ap-southeast-3
			0.36 1.44 eu-central-1 eu-north-1 eu-south-1 eu-west-1
			0.47 1.86 eu-west-2
			0.36 1.44 sa-east-1`
	},
	{
		...switched,
		authorId: 'nvidia',
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image', 'video'],
		maxOutputTokens: 131072,
		modelId: 'nemotron-nano-12b-v2-vl',
		retirementDate: '2027-03-30',
		upstream: 'nvidia.nemotron-nano-12b-v2',
		withoutSampling: ['logitBias'],
		runtime: `
			0.2 0.6 us-east-1 us-east-2 us-west-2
			0.24 0.73 ap-northeast-1
			0.24 0.71 ap-south-1
			0.206 0.618 ap-southeast-2
			0.23 0.7 eu-south-1 eu-west-1
			0.31 0.93 eu-west-2
			0.24 0.73 sa-east-1`,
		mantle: `
			0.24 0.72 ap-southeast-3
			0.24 0.72 eu-central-1
			0.24 0.72 eu-north-1`
	},
	{
		...switched,
		authorId: 'nvidia',
		contextWindowTokens: 131072,
		maxOutputTokens: 131072,
		modelId: 'nemotron-nano-9b-v2',
		retirementDate: '2027-03-30',
		upstream: 'nvidia.nemotron-nano-9b-v2',
		withoutSampling: ['logitBias'],
		runtime: `
			0.06 0.23 us-east-1 us-east-2 us-west-2
			0.07 0.28 ap-northeast-1
			0.07 0.27 ap-south-1
			0.0618 0.2369 ap-southeast-2
			0.07 0.27 eu-south-1 eu-west-1
			0.09 0.36 eu-west-2
			0.07 0.28 sa-east-1`,
		mantle: `
			0.072 0.276 ap-southeast-3
			0.072 0.276 eu-central-1
			0.072 0.276 eu-north-1`
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelId: 'qwen3-coder-30b-a3b-instruct',
		retirementDate: '2027-03-30',
		mantleModel: 'qwen.qwen3-coder-30b-a3b-instruct',
		upstream: 'qwen.qwen3-coder-30b-a3b-v1:0',
		withoutSampling: ['logitBias'],
		runtime: `
			0.15 0.6 us-east-1 us-east-2 us-west-2
			0.18 0.73 ap-northeast-1
			0.18 0.71 ap-south-1
			0.1545 0.618 ap-southeast-2
			0.16 0.62 ap-southeast-3
			0.2 0.79 eu-central-1 eu-south-1
			0.15 0.6 eu-north-1
			0.18 0.7 eu-west-1
			0.23 0.93 eu-west-2
			0.18 0.73 sa-east-1`
	},
	{
		authorId: 'alibaba',
		contextWindowTokens: 262144,
		maxOutputTokens: 262144,
		modelId: 'qwen3-coder-480b-a35b-instruct',
		retirementDate: '2027-03-30',
		upstream: 'qwen.qwen3-coder-480b-a35b-v1:0',
		withoutSampling: ['logitBias'],
		mantleModel: 'qwen.qwen3-coder-480b-a35b-instruct',
		runtime: `
			0.45 1.8 us-east-2 us-west-2
			0.54 2.18 ap-northeast-1
			0.53 2.12 ap-south-1
			0.47 1.87 ap-southeast-3
			0.45 1.8 eu-north-1
			0.7 2.79 eu-west-2`,
		mantle: `
			0.45 1.8 us-east-1
			0.54 2.16 sa-east-1`
	}
] as const) {
	const {
		mantle,
		mantleModel = expected.upstream,
		runtime,
		upstream,
		...facts
	} = {
		mantle: undefined,
		mantleModel: undefined,
		...expected
	};
	const inRegion = ({
		place,
		pricing,
		regions
	}: Omit<ReturnType<typeof offersOf>[number], 'pricing'> & {
		pricing: ReturnType<typeof tokens> | null;
	}) => ({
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
		routeIds: ['aws-bedrock-runtime-chat-completions'],
		...('retirementDate' in facts && legacy),
		...facts,
		pricing,
		upstream: { inferenceGeo: place, model: upstream, regions, serviceTier: 'standard' }
	});
	const served = offersOf(runtime).map(inRegion);
	deployments.push(...served);
	// Without a price in a Region, Stogas does not serve the model there.
	const unpriced = (region: string) => ({
		...inRegion({ place: region, pricing: null, regions: [region] }),
		stogasByok: false as const
	});
	if (expected.modelId === 'qwen3-coder-480b-a35b-instruct')
		deployments.push(unpriced('ap-southeast-2'));
	// The Regions that run the model only at the second endpoint, some of them by another ID, whose
	// model card names no structured outputs.
	for (const record of [
		...(mantle ? offersOf(mantle) : []).map(inRegion),
		...unpricedRegions(expected.modelId).map(unpriced)
	])
		deployments.push({
			...record,
			capabilities: { ...record.capabilities, structuredOutputs: false },
			routeIds: ['aws-bedrock-mantle-chat-completions'],
			upstream: { ...record.upstream, model: mantleModel }
		});
	// GovCloud's profile of the model, at 20 percent over the US price, which Stogas does not serve.
	if (govCloudInRegion.has(expected.modelId)) {
		const [us] = served;
		deployments.push({
			...us!,
			dataHandling: { ...us!.dataHandling, certifications: govCloudCertifications },
			id: `aws-${expected.modelId}-us-gov`,
			pricing: fifthMore(us!.pricing!),
			stogasByok: false,
			upstream: { ...throughProfile('us-gov', upstream), serviceTier: 'standard' }
		});
	}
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
	inputModalities: ['text', 'image'],
	modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
	reasoningDefault: 'low'
} as const;
// The AWS European Sovereign Cloud prices Bedrock in euros, under audits of its own.
const sovereignRegion = 'eusc-de-east-1';
const sovereignCertifications = ['iso-27001', 'iso-27017', 'iso-27018', 'iso-27701'];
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
			['us-gov-west-1', tokens('0.168', '0.48')],
			[sovereignRegion, tokens('0.1657656', '0.473616')]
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
			['us-gov-west-1', tokens('0.156', '0.48')],
			[sovereignRegion, tokens('0.1539252', '0.473616')]
		]
	},
	{
		...gemma,
		contextWindowTokens: 131072,
		inputModalities: ['text', 'image', 'audio', 'video'],
		maxOutputTokens: 131072,
		model: 'google.gemma-4-e2b',
		modelId: 'gemma-4-e2b',
		places: [
			['us', tokens('0.04', '0.08')],
			['eu-central-1', tokens('0.048', '0.096')],
			['us-gov-west-1', tokens('0.048', '0.096')],
			[sovereignRegion, tokens('0.0473616', '0.0947232')]
		]
	},
	{
		...grok,
		contextWindowTokens: 1000000,
		maxOutputTokens: 1000000,
		model: 'xai.grok-4.3',
		modelId: 'grok-4.3',
		modelReasoning: 'optional',
		// Its card names no xhigh.
		reasoningEfforts: ['low', 'medium', 'high'],
		places: [
			['us', cacheReadPrices('1.25', '0.2', '2.5')],
			['us-gov-west-1', cacheReadPrices('1.5', '0.24', '3')]
		]
	},
	{
		...grok,
		contextWindowTokens: 500000,
		maxOutputTokens: 128000,
		model: 'xai.grok-4.6',
		modelId: 'grok-4.6',
		modelReasoning: 'required',
		places: [
			['us-west-2', cacheReadPrices('2.2', '0.55', '6.6')],
			['us-gov-east-1', cacheReadPrices('2.64', '0.66', '7.92')]
		]
	}
] as const)
	for (const [place, pricing] of places) {
		const government = place.startsWith('us-gov-');
		const sovereign = place === sovereignRegion;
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
				}),
				...(sovereign && { certifications: sovereignCertifications })
			},
			hosting: 'amazon',
			id: `aws-${facts.modelId}-${place}`,
			outputModalities: ['text'],
			...(sovereign ? { pricing: null, localPricing: { currency: 'EUR', pricing } } : { pricing }),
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

// OpenAI's GPT models, on the Responses API of both endpoints: at the first one through inference
// profiles, and at the second in single Regions.
const gptCapabilities = {
	...capabilities,
	customTools: true,
	toolSearch: true,
	implicitPromptCaching: true,
	toolResultDocuments: false
};
type GPT = {
	modelId: string;
	/** The model's own ID at Bedrock. */
	upstream: string;
	/** The prices of input, cached input and output, which are OpenAI's own. */
	prices: [input: string, cached: string, output: string];
	/** The geographies of its profiles, and the Regions of the second endpoint. */
	profiles: string[];
	regions: string[];
	/** AWS states no price for its global profile. */
	globalUnpriced?: true;
	reasoning?: 'required';
	/** Where the model runs at the Ultrafast tier too. */
	ultrafast?: string[];
	/** The model needs the aws_review data retention mode, under which AWS keeps every request. */
	reviewed?: true;
	facts?: Partial<ProviderDeploymentContract>;
};
const wholeWindow = { contextWindowTokens: 1050000, maxInputTokens: 922000 };
const shortWindow = { contextWindowTokens: 400000, maxInputTokens: 272000 };
// AWS approves an account for OpenAI's Daybreak models, which are a preview outside the scope of
// its audits. GovCloud's authorizations name GPT-5.6 Cyber.
const daybreak = (...requiredAccountOptions: string[]) => ({
	dataHandling: { ...providerHandling, certifications: [] },
	requiredAccountOptions
});
const gpt: GPT[] = [
	{
		modelId: 'gpt-5.4-2026-03-05',
		upstream: 'openai.gpt-5.4',
		prices: ['2.5', '0.25', '15'],
		profiles: ['global', 'us', 'us-gov'],
		globalUnpriced: true,
		regions: ['us-east-1', 'us-east-2', 'us-gov-west-1', 'us-west-2'],
		facts: { modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] }
	},
	{
		modelId: 'gpt-5.5-2026-04-23',
		upstream: 'openai.gpt-5.5',
		prices: ['5', '0.5', '30'],
		profiles: ['global', 'us'],
		globalUnpriced: true,
		regions: ['us-east-1', 'us-east-2'],
		facts: { modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] }
	},
	{
		modelId: 'gpt-5.6-luna',
		upstream: 'openai.gpt-5.6-luna',
		prices: ['0.2', '0.02', '1.2'],
		profiles: ['global', 'in', 'us', 'us-gov'],
		regions: ['us-east-1', 'us-east-2', 'us-gov-east-1', 'us-gov-west-1', 'us-west-2']
	},
	{
		modelId: 'gpt-5.6-sol',
		upstream: 'openai.gpt-5.6-sol',
		prices: ['5', '0.5', '30'],
		profiles: ['global', 'us'],
		regions: ['us-east-1', 'us-east-2']
	},
	{
		modelId: 'gpt-5.6-terra',
		upstream: 'openai.gpt-5.6-terra',
		prices: ['2', '0.2', '12'],
		profiles: ['global', 'in', 'us', 'us-gov'],
		regions: ['us-east-1', 'us-east-2', 'us-gov-east-1', 'us-gov-west-1', 'us-west-2']
	},
	{
		modelId: 'gpt-6-astra',
		upstream: 'openai.gpt-6-astra',
		prices: ['10', '1', '50'],
		profiles: ['global', 'us'],
		regions: ['us-east-1', 'us-west-2'],
		reasoning: 'required',
		ultrafast: ['global', 'us', 'us-east-1']
	},
	{
		modelId: 'gpt-6-luna',
		upstream: 'openai.gpt-6-luna',
		prices: ['0.1', '0.01', '0.5'],
		profiles: ['global', 'us'],
		regions: ['us-east-1']
	},
	{
		modelId: 'gpt-6-sol',
		upstream: 'openai.gpt-6-sol',
		prices: ['2', '0.2', '10'],
		profiles: ['global', 'us'],
		regions: ['us-east-1']
	},
	{
		modelId: 'gpt-6.1-sol',
		upstream: 'openai.gpt-6.1-sol',
		prices: ['2', '0.1', '10'],
		profiles: ['global', 'us'],
		regions: ['us-east-1'],
		reasoning: 'required',
		ultrafast: ['global', 'us', 'us-east-1']
	},
	{
		modelId: 'gpt-6.1-terra',
		upstream: 'openai.gpt-6.1-terra',
		prices: ['1', '0.05', '5'],
		profiles: ['global', 'us'],
		regions: ['us-east-1']
	},
	{
		modelId: 'gpt-6.2-astra',
		upstream: 'openai.gpt-6.2-astra',
		prices: ['8', '0.4', '40'],
		profiles: ['global', 'us'],
		regions: ['us-east-1'],
		reasoning: 'required',
		ultrafast: ['global', 'us', 'us-east-1']
	},
	{
		modelId: 'gpt-6.2-sol',
		upstream: 'openai.gpt-6.2-sol',
		prices: ['2', '0.1', '10'],
		profiles: ['global', 'us'],
		regions: ['us-east-1'],
		reasoning: 'required'
	},
	{
		modelId: 'gpt-6.3-astra',
		upstream: 'openai.gpt-6.3-astra',
		prices: ['8', '0.4', '40'],
		profiles: ['global', 'us'],
		regions: ['us-east-1'],
		reasoning: 'required',
		// Bedrock takes no audio for the model, which reads it on OpenAI's own API.
		facts: { inputModalities: ['text', 'image', 'audio'] }
	},
	{
		modelId: 'gpt-5.6-cyber',
		upstream: 'openai.gpt-5.6-cyber',
		prices: ['12.5', '1.25', '75'],
		profiles: ['global', 'us', 'us-gov'],
		regions: ['us-east-2', 'us-gov-east-1'],
		facts: { ...daybreak('daybreak-red'), ...shortWindow }
	},
	{
		modelId: 'gpt-6-cyber',
		upstream: 'openai.gpt-6-cyber',
		prices: ['20', '2', '100'],
		profiles: ['global', 'us'],
		regions: ['us-east-1'],
		reviewed: true,
		// Its card names no images, which the model reads on OpenAI's own API.
		facts: {
			...daybreak('daybreak-red'),
			capabilities: { ...gptCapabilities, toolResultImages: false },
			withoutInputModalities: ['image']
		}
	},
	{
		modelId: 'gpt-6.2-cyber',
		upstream: 'openai.gpt-6.2-cyber',
		prices: ['40', '2', '200'],
		profiles: ['global', 'us'],
		regions: ['us-east-1'],
		reasoning: 'required',
		reviewed: true,
		facts: {
			...daybreak('gpt-6.2-cyber-access'),
			capabilities: { ...gptCapabilities, toolResultImages: false },
			inputModalities: ['text']
		}
	},
	...(
		[
			['5.6-sol', ['5', '0.5', '30'], 'us-east-2'],
			['6-luna', ['0.1', '0.01', '0.5'], 'us-east-1'],
			['6-sol', ['2', '0.2', '10'], 'us-east-1']
		] as const
	).map(([name, prices, region]): GPT => ({
		modelId: `gpt-daybreak-blue-${name}`,
		upstream: `openai.gpt-daybreak-blue-${name}`,
		prices: [...prices],
		profiles: ['global', 'us'],
		regions: [region],
		facts: daybreak('daybreak-blue', 'daybreak-red')
	}))
];
/**
 * What AWS charges for a GPT model at a place: OpenAI's price through the global profile, 10
 * percent more in one geography or Region, and 35 percent more in GovCloud. A cache write costs
 * 1.25 times the input, a prompt over 272,000 tokens twice the input and 1.5 times the output, and
 * Ultrafast six times as much as Standard.
 */
function gptPrices(
	prices: GPT['prices'],
	place: string,
	{ cacheWrites, longPrompts, scale }: { cacheWrites: boolean; longPrompts: boolean; scale: number }
) {
	const factor = scale * (place === 'global' ? 1 : place.startsWith('us-gov') ? 1.35 : 1.1);
	const [input, cached, output] = prices.map(Number) as [number, number, number];
	const rate = (usd: number) => String(Number((usd * factor).toFixed(6)));
	const meter = (usd: number, long = 2) => ({
		per_1m_tokens: rate(usd),
		...(longPrompts && { per_1m_tokens_context_gt_272k: rate(usd * long) })
	});
	return {
		input_tokens: meter(input),
		cached_input_tokens: meter(cached),
		...(cacheWrites && { cache_write_input_tokens: meter(input * 1.25) }),
		output_tokens: meter(output, 1.5)
	};
}
for (const { modelId, upstream, prices, profiles, regions, ultrafast = [], ...rest } of gpt)
	for (const [place, serviceTier] of [
		...[...profiles, ...regions].map((place) => [place, 'standard'] as const),
		...ultrafast.map((place) => [place, 'ultrafast'] as const)
	]) {
		const profile = profiles.includes(place);
		const government = place.startsWith('us-gov');
		const geography = place.split('-')[0]!;
		// AWS states no price for a prompt over 272,000 tokens to GPT-5.4 in GovCloud. It writes no
		// price for the cache of the two models before GPT-5.6, which cache by themselves alone.
		const early = /^gpt-5\.[45]-/.test(modelId);
		const shortened = government && early;
		const facts = rest.facts ?? {};
		const window = {
			...wholeWindow,
			...(shortened && {
				...shortWindow,
				modelContextWindowTokens: wholeWindow.contextWindowTokens
			}),
			...facts
		};
		deployments.push({
			authorId: 'openai',
			capabilities: { ...gptCapabilities, explicitPromptCaching: !early },
			hosting: 'amazon',
			inputModalities: ['text', 'image'],
			maxOutputTokens: 128000,
			modelReasoning: rest.reasoning ?? 'optional',
			modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
			outputModalities: ['text'],
			retirementDate: null,
			...window,
			dataHandling: {
				...(facts.dataHandling ?? providerHandling),
				...(government && { certifications: govCloudCertifications }),
				isolatedPromptCache: false,
				processingLocation: !profile
					? `aws-${place}`
					: ({ global: 'world', in: 'IN' }[place] ?? 'US'),
				retentionDays: rest.reviewed ? 30 : 0,
				// AWS keeps what its classifiers flag where it runs the request.
				storageLocation: { global: 'world', in: 'IN' }[geography] ?? 'US'
			},
			id: ['aws', modelId, serviceTier === 'standard' ? '' : serviceTier, place]
				.filter((part) => part && part !== 'global')
				.join('-'),
			modelId,
			pricing:
				rest.globalUnpriced && place === 'global'
					? null
					: gptPrices(prices, place, {
							cacheWrites: !early,
							longPrompts: window.maxInputTokens > 272000,
							scale: serviceTier === 'standard' ? 1 : 6
						}),
			routeIds: [
				profile ? 'aws-bedrock-runtime-openai-responses' : 'aws-bedrock-mantle-openai-responses'
			],
			...(government && { stogasByok: false as const }),
			upstream: {
				...(profile ? throughProfile(place, upstream) : inOneRegion(place, upstream)),
				serviceTier
			}
		});
	}

const bedrockMessages: ProviderRouteContract = {
	capabilities: { asyncTools: true },
	documentFormats: formats,
	inputLimits: {
		requestBytes: 20000000,
		images: { bytes: 3750000, count: 600, pixels: 8000 },
		documents: { pages: 600 }
	},
	dataHandling: kept,
	id: 'aws-bedrock-runtime-messages',
	inputModalities: ['text', 'image'],
	interface: 'messages',
	acceptedInterfaces: ['chat_completions', 'responses', 'messages']
};
const bedrockResponses: ProviderRouteContract = {
	capabilities: responsesCapabilities,
	dataHandling: chatHandling,
	documentFormats: { extensions: [], mediaTypes: [] },
	id: 'aws-bedrock-runtime-responses',
	inputModalities: ['text', 'image'],
	interface: 'responses',
	acceptedInterfaces: ['chat_completions', 'responses'],
	sampling: ['temperature', 'topP']
};
// Bedrock keeps nothing of a request to OpenAI's models but what its classifiers flag.
const bedrockOpenAIResponses: ProviderRouteContract = {
	capabilities: gptCapabilities,
	dataHandling: { isolatedPromptCache: false, retentionDays: 0 },
	documentFormats: { extensions: ['.pdf'], mediaTypes: ['application/pdf'] },
	id: 'aws-bedrock-runtime-openai-responses',
	inputModalities: ['text', 'image'],
	interface: 'responses',
	acceptedInterfaces: ['chat_completions', 'responses'],
	sampling: ['temperature', 'topP', 'frequencyPenalty', 'presencePenalty']
};
// OpenAI decides whether an account may use its models for security work.
const openaiApprovals = [
	['daybreak-blue', 'Daybreak Blue'],
	['daybreak-red', 'Daybreak Red'],
	['gpt-6.2-cyber-access', 'GPT-6.2 Cyber access']
] as const;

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
						routes: ['aws-bedrock-runtime-messages']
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
							'aws-bedrock-mantle-chat-completions',
							'aws-bedrock-mantle-messages',
							'aws-bedrock-mantle-openai-responses',
							'aws-bedrock-mantle-responses',
							'aws-bedrock-runtime-chat-completions',
							'aws-bedrock-runtime-messages',
							'aws-bedrock-runtime-openai-responses',
							'aws-bedrock-runtime-responses'
						]
					},
					{
						dataHandling: kept,
						grants: [],
						group: null,
						id: 'openai-zero-data-retention',
						name: 'OpenAI zero data retention',
						routes: ['aws-bedrock-mantle-openai-responses', 'aws-bedrock-runtime-openai-responses']
					},
					...openaiApprovals.map(([id, name]) => ({
						dataHandling: {},
						grants: [],
						group: null,
						id,
						name,
						routes: ['aws-bedrock-mantle-openai-responses', 'aws-bedrock-runtime-openai-responses']
					})),
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'cyber-verification-program',
						name: 'Anthropic Cyber Verification Program',
						routes: ['aws-bedrock-mantle-messages', 'aws-bedrock-runtime-messages']
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'glm-5.3-access',
						name: 'GLM 5.3 access',
						retirementDate: '2027-01-30',
						routes: ['aws-bedrock-runtime-chat-completions']
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'glm-5.4-access',
						name: 'GLM 5.4 access',
						routes: ['aws-bedrock-runtime-chat-completions']
					},
					// It ends with the last model whose end AWS has announced.
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'legacy-model-access',
						name: 'Legacy model access',
						retirementDate: '2027-04-25',
						routes: ['aws-bedrock-mantle-chat-completions', 'aws-bedrock-runtime-chat-completions']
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
				bedrockOpenAIResponses,
				{
					...bedrockOpenAIResponses,
					id: 'aws-bedrock-mantle-openai-responses',
					postQuantumTls: true
				},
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
					id: 'aws-bedrock-runtime-chat-completions',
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
					capabilities: { programmaticToolCalling: true, asyncTools: true },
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
					capabilities: { programmaticToolCalling: true, streaming: false },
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
