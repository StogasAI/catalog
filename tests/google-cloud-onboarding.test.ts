import { describe, test } from 'bun:test';
import { catalogAt } from '../source/scripts/schedule.mjs';
import {
	anthropicCertifications,
	anthropicHosted,
	claudeCapabilities,
	claudeCodeExecutionOffer,
	claudeMCPOffer,
	claudeModels,
	claudeWebFetchVersions,
	claudeWebSearchVersions,
	requiresRetention,
	tokenPrices,
	underAgreement,
	type ClaudeModelId
} from './cloud-claude';
import { catalog } from './generated-catalog';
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
// Google states no retention for open models, and the routes of Claude and Gemini state theirs.
const providerHandling: DataHandlingContract = {
	// The audits in whose scope Google Cloud names generative AI on Agent Platform, which still
	// apply to a partner model that it runs as a managed API.
	certifications: [
		'soc2-type2',
		'iso-27001',
		'iso-27017',
		'iso-27018',
		'iso-27701',
		'iso-42001',
		'pci-dss',
		'csa-star-level-2'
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
type Prices = Record<string, Record<string, string>>;

// Where Google processes the requests of each single region that runs older models: in its US and
// EU multi-regions, and in the Singapore region itself.
const singleRegions = {
	'us-east5': 'US',
	'europe-west1': 'eu',
	'asia-southeast1': 'google-cloud-asia-southeast1'
} as const;

// Agent Platform's prices for each model: the global endpoint's first, then the us and eu
// multi-regions', which cost 10 percent more. Older models have no multi-region endpoint and run in
// single regions instead, at the same premium. Fast mode runs at the global endpoint and the
// multi-regions.
const agentPlatform: {
	model: ClaudeModelId;
	global: Prices;
	regional?: Prices;
	regions?: (keyof typeof singleRegions)[];
	fast?: { global: Prices; regional: Prices };
}[] = [
	{
		model: 'claude-fable-5-2',
		global: tokenPrices('8', '0.2', '10', '16', '40'),
		regional: tokenPrices('8.8', '0.22', '11', '17.6', '44'),
		fast: {
			global: tokenPrices('16', '0.4', '20', '32', '80'),
			regional: tokenPrices('17.6', '0.44', '22', '35.2', '88')
		}
	},
	{
		model: 'claude-fable-5-1',
		global: tokenPrices('10', '0.25', '12.5', '20', '50'),
		regional: tokenPrices('11', '0.275', '13.75', '22', '55')
	},
	{
		model: 'claude-fable-5',
		global: tokenPrices('10', '1', '12.5', '20', '50'),
		regional: tokenPrices('11', '1.1', '13.75', '22', '55')
	},
	{
		model: 'claude-opus-5-6',
		global: tokenPrices('4', '0.2', '5', '8', '20'),
		regional: tokenPrices('4.4', '0.22', '5.5', '8.8', '22'),
		fast: {
			global: tokenPrices('8', '0.4', '10', '16', '40'),
			regional: tokenPrices('8.8', '0.44', '11', '17.6', '44')
		}
	},
	{
		model: 'claude-opus-5-5',
		global: tokenPrices('4', '0.2', '5', '8', '20'),
		regional: tokenPrices('4.4', '0.22', '5.5', '8.8', '22')
	},
	...(['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7'] as const).map((model) => ({
		model,
		global: tokenPrices('5', '0.5', '6.25', '10', '25'),
		regional: tokenPrices('5.5', '0.55', '6.875', '11', '27.5')
	})),
	...(['claude-sonnet-5-6', 'claude-sonnet-5-5'] as const).map((model) => ({
		model,
		global: tokenPrices('2', '0.1', '2.5', '4', '10'),
		regional: tokenPrices('2.2', '0.11', '2.75', '4.4', '11')
	})),
	{
		model: 'claude-sonnet-5',
		global: tokenPrices('2', '0.2', '2.5', '4', '10'),
		regional: tokenPrices('2.2', '0.22', '2.75', '4.4', '11')
	},
	{
		model: 'claude-haiku-5-5',
		global: tokenPrices('0.1', '0.01', '0.125', '0.2', '0.5', ['0.5', '0.05', '0.625', '1', '2.5']),
		regional: tokenPrices('0.11', '0.011', '0.1375', '0.22', '0.55', [
			'0.55',
			'0.055',
			'0.6875',
			'1.1',
			'2.75'
		])
	},
	{
		model: 'claude-opus-4-6',
		global: tokenPrices('5', '0.5', '6.25', '10', '25'),
		regional: tokenPrices('5.5', '0.55', '6.875', '11', '27.5'),
		regions: ['us-east5', 'europe-west1', 'asia-southeast1']
	},
	{
		model: 'claude-sonnet-4-6',
		global: tokenPrices('3', '0.3', '3.75', '6', '15'),
		regional: tokenPrices('3.3', '0.33', '4.125', '6.6', '16.5'),
		regions: ['us-east5', 'europe-west1', 'asia-southeast1']
	},
	{
		model: 'claude-haiku-4-5',
		global: tokenPrices('1', '0.1', '1.25', '2', '5'),
		regional: tokenPrices('1.1', '0.11', '1.375', '2.2', '5.5'),
		regions: ['us-east5', 'europe-west1']
	}
];

// Google keeps no prompt or response of Claude for abuse monitoring, except of Fable and Opus 5.6,
// whose content it keeps for up to 30 days and shares with Anthropic. Neither says where Anthropic's
// copy lies.
const kept = { retentionDays: 0, storageLocation: 'none', zeroDataRetention: true } as const;
const monitored = {
	retentionDays: 30,
	storageLocation: 'unknown',
	zeroDataRetention: false
} as const;

// Google's model page names the day that it retires the model.
const retirementDates: Partial<Record<ClaudeModelId, string>> = {
	'claude-haiku-4-5': '2027-02-28'
};

function deployment(
	id: string,
	model: ClaudeModelId,
	upstream: Record<string, string>,
	dataHandling: Partial<DataHandlingContract>,
	pricing: Prices,
	serviceTier = 'standard'
): ProviderDeploymentContract {
	return {
		...claudeModels[model],
		capabilities: claudeCapabilities(model, { ...capabilities, asyncTools: true }),
		dataHandling: {
			...providerHandling,
			...(requiresRetention(model) ? monitored : kept),
			...dataHandling
		},
		id,
		modelId: model,
		pricing,
		retirementDate: retirementDates[model] ?? null,
		routeIds: ['google-cloud-agent-platform-messages'],
		hosting: 'google',
		...(requiresRetention(model) ? { sharedWith: ['anthropic'] } : {}),
		upstream: { ...upstream, model, serviceTier }
	};
}

const deployments: ProviderDeploymentContract[] = agentPlatform.flatMap(
	({ model, global, regional, regions, fast }) => [
		deployment(`google-cloud-${model}`, model, { inferenceGeo: 'global' }, {}, global),
		...(regions ?? []).map((region) =>
			deployment(
				`google-cloud-${model}-${region}`,
				model,
				{ inferenceGeo: region },
				{ processingLocation: singleRegions[region] },
				regional!
			)
		),
		...(regional && !regions
			? [
					deployment(
						`google-cloud-${model}-eu`,
						model,
						{ inferenceGeo: 'eu' },
						{ processingLocation: 'eu' },
						regional
					),
					deployment(
						`google-cloud-${model}-us`,
						model,
						{ inferenceGeo: 'us' },
						{ processingLocation: 'US' },
						regional
					)
				]
			: []),
		...(fast
			? [
					deployment(
						`google-cloud-${model}-fast`,
						model,
						{ inferenceGeo: 'global' },
						{},
						fast.global,
						'fast'
					),
					deployment(
						`google-cloud-${model}-fast-eu`,
						model,
						{ inferenceGeo: 'eu' },
						{ processingLocation: 'eu' },
						fast.regional,
						'fast'
					),
					deployment(
						`google-cloud-${model}-fast-us`,
						model,
						{ inferenceGeo: 'us' },
						{ processingLocation: 'US' },
						fast.regional,
						'fast'
					)
				]
			: [])
	]
);
// Gemini on Agent Platform: what Google states for each model, and its prices at the global
// endpoint, then at the us and eu multi-regions, which cost 10 percent more.
const geminiCapabilities = {
	explicitPromptCaching: false,
	functionCalling: true,
	implicitPromptCaching: true,
	parallelFunctionCalling: true,
	customTools: false,
	toolSearch: false,
	programmaticToolCalling: false,
	asyncTools: false,
	videoRead: false,
	streaming: true,
	structuredOutputs: true,
	toolChoice: true,
	// Every Gemini model calls a function at mode NONE after an earlier call.
	toolChoiceNone: false,
	toolResultImages: true,
	toolResultDocuments: true
};
const geminiPrices = (input: string, cacheRead: string, output: string, cacheWrite?: string) => ({
	cached_input_tokens: { per_1m_tokens: cacheRead },
	...(cacheWrite && { cache_write_input_tokens: { per_1m_tokens: cacheWrite } }),
	input_tokens: { per_1m_tokens: input },
	output_tokens: { per_1m_tokens: output }
});
// Gemini 3.1 Pro costs more for each token of a request with a prompt above 200,000 tokens.
const geminiProPrices = (upTo200k: Prices, above: Prices): Prices =>
	Object.fromEntries(
		Object.entries(upTo200k).map(([meter, rates]) => [
			meter,
			{ ...rates, per_1m_tokens_context_gt_200k: above[meter]!.per_1m_tokens! }
		])
	);
const geminiPro = geminiProPrices(geminiPrices('2', '0.2', '12'), geminiPrices('4', '0.4', '18'));
// Google ignores custom sampling on Gemini 4 and states nothing about its penalties or seed.
const gemini4Sampling = [
	'temperature',
	'topP',
	'topK',
	'frequencyPenalty',
	'presencePenalty',
	'seed'
];
const pdfAndText = { extensions: ['.pdf', '.txt'], mediaTypes: ['application/pdf', 'text/plain'] };
// Each model runs at Priority PayGo at every endpoint, and each Flash model at Flex PayGo at the
// global endpoint.
const gemini: {
	model: string;
	efforts: string[];
	global: Prices;
	/** Omitted for a preview, which Google sells at the global endpoint alone. */
	regional?: Prices;
	priority?: { global: Prices; regional?: Prices };
	flex?: Prices;
	requiredAccountOptions?: string[];
	withoutSampling: string[];
	withoutInputModalities?: string[];
	// A Google Frontier Model, whose prompts and responses Google keeps for up to 30 days.
	frontier?: true;
	// The multi-regions that run the model, where Google names fewer than both.
	multiRegions?: ('eu' | 'us')[];
	retirementDate?: string;
	withoutHostedTools?: string[];
	// Its page lists Office and OpenDocument files beside PDF and text.
	readsOffice?: true;
}[] = [
	{
		model: 'gemini-4-carbon',
		frontier: true,
		efforts: ['low', 'medium', 'high'],
		readsOffice: true,
		global: geminiPrices('4', '0.2', '20'),
		regional: geminiPrices('4.4', '0.22', '22'),
		priority: {
			global: geminiPrices('7.2', '0.36', '36'),
			regional: geminiPrices('7.92', '0.396', '39.6')
		},
		requiredAccountOptions: ['verified-enterprise-access'],
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-4-argon',
		efforts: ['low', 'medium', 'high'],
		global: geminiPrices('4', '0.2', '20'),
		regional: geminiPrices('4.4', '0.22', '22'),
		priority: {
			global: geminiPrices('7.2', '0.36', '36'),
			regional: geminiPrices('7.92', '0.396', '39.6')
		},
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-4-hydrogen',
		efforts: ['low', 'medium', 'high', 'xhigh'],
		readsOffice: true,
		global: geminiPrices('1.5', '0.075', '7.5', '1.875'),
		regional: geminiPrices('1.65', '0.082', '8.25', '2.0625'),
		priority: {
			global: geminiPrices('2.7', '0.135', '13.5', '3.375'),
			regional: geminiPrices('2.97', '0.148', '14.85', '3.7125')
		},
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-helium',
		frontier: true,
		efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
		readsOffice: true,
		global: geminiPrices('1.5', '0.075', '7.5', '1.875'),
		regional: geminiPrices('1.65', '0.082', '8.25', '2.0625'),
		priority: {
			global: geminiPrices('2.7', '0.135', '13.5', '3.375'),
			regional: geminiPrices('2.97', '0.148', '14.85', '3.7125')
		},
		requiredAccountOptions: ['verified-enterprise-access'],
		multiRegions: ['us'],
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-4-neon',
		frontier: true,
		efforts: ['low', 'medium', 'high', 'xhigh'],
		readsOffice: true,
		global: geminiPrices('3', '0.15', '15', '3.75'),
		regional: geminiPrices('3.3', '0.165', '16.5', '4.125'),
		priority: {
			global: geminiPrices('5.4', '0.27', '27', '6.75'),
			regional: geminiPrices('5.94', '0.297', '29.7', '7.425')
		},
		requiredAccountOptions: ['verified-enterprise-access'],
		withoutSampling: gemini4Sampling
	},
	// Three versions of Gemini Flash at the same prices, of which the earlier two end together.
	...[
		{
			model: 'gemini-3.6-flash',
			efforts: ['minimal', 'low', 'medium', 'high'],
			retirementDate: '2027-01-28',
			withoutSampling: gemini4Sampling
		},
		{
			model: 'gemini-3.7-flash',
			efforts: ['low', 'medium', 'high'],
			retirementDate: '2027-01-28',
			withoutSampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty']
		},
		{
			model: 'gemini-3.8-flash',
			efforts: ['low', 'medium', 'high'],
			withoutSampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty']
		}
	].map((facts) => ({
		...facts,
		global: geminiPrices('1.5', '0.15', '7.5'),
		regional: geminiPrices('1.65', '0.165', '8.25'),
		priority: {
			global: geminiPrices('2.7', '0.27', '13.5'),
			regional: geminiPrices('2.97', '0.297', '14.85')
		},
		flex: geminiPrices('0.75', '0.075', '3.75')
	})),
	{
		model: 'gemini-3.5-flash',
		efforts: ['minimal', 'low', 'medium', 'high'],
		global: geminiPrices('1.5', '0.15', '9'),
		regional: geminiPrices('1.65', '0.165', '9.9'),
		priority: {
			global: geminiPrices('2.7', '0.27', '16.2'),
			regional: geminiPrices('2.97', '0.297', '17.82')
		},
		flex: geminiPrices('0.75', '0.075', '4.5'),
		withoutSampling: ['topK']
	},
	{
		model: 'gemini-3.5-flash-lite',
		efforts: ['minimal', 'low', 'medium', 'high'],
		global: geminiPrices('0.3', '0.03', '2.5'),
		regional: geminiPrices('0.33', '0.033', '2.75'),
		priority: {
			global: geminiPrices('0.54', '0.054', '4.5'),
			regional: geminiPrices('0.594', '0.059', '4.95')
		},
		flex: geminiPrices('0.15', '0.015', '1.25'),
		withoutSampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty']
	},
	{
		model: 'gemini-3.1-flash-lite',
		efforts: ['minimal', 'low', 'medium', 'high'],
		global: geminiPrices('0.25', '0.025', '1.5'),
		regional: geminiPrices('0.275', '0.027', '1.65'),
		priority: {
			global: geminiPrices('0.45', '0.045', '2.7'),
			regional: geminiPrices('0.495', '0.049', '2.97')
		},
		flex: geminiPrices('0.125', '0.012', '0.75'),
		withoutSampling: ['topK'],
		// Google charges twice the text price for audio, which the catalog cannot price, and video
		// arrives only in a URL, which can hold audio.
		withoutInputModalities: ['audio', 'video']
	},
	{
		model: 'gemini-3.1-pro-preview',
		efforts: ['low', 'medium', 'high'],
		global: geminiPro,
		priority: {
			global: geminiProPrices(
				geminiPrices('3.6', '0.36', '21.6'),
				geminiPrices('7.2', '0.72', '32.4')
			)
		},
		flex: geminiProPrices(geminiPrices('1', '0.1', '6'), geminiPrices('2', '0.2', '9')),
		withoutSampling: ['topK']
	},
	{
		model: 'gemini-3.1-pro-preview-customtools',
		efforts: ['low', 'medium', 'high'],
		global: geminiPro,
		withoutSampling: ['topK']
	},
	{
		model: 'gemini-3-flash-preview',
		efforts: ['minimal', 'low', 'medium', 'high'],
		global: geminiPrices('0.5', '0.05', '3'),
		priority: { global: geminiPrices('0.9', '0.09', '5.4') },
		flex: geminiPrices('0.25', '0.025', '1.5'),
		withoutSampling: ['topK'],
		// Audio costs twice the text price here too.
		withoutInputModalities: ['audio', 'video']
	},
	// Google's cyber models: each has an allowlist of its own, and Google's terms forbid
	// integrating one into any third-party service, so Stogas serves none.
	{
		model: 'gemini-4-carbon-cyber-permissive',
		frontier: true,
		efforts: ['low', 'medium', 'high'],
		readsOffice: true,
		global: geminiPrices('4', '0.2', '20'),
		regional: geminiPrices('4.4', '0.22', '22'),
		priority: {
			global: geminiPrices('7.2', '0.36', '36'),
			regional: geminiPrices('7.92', '0.396', '39.6')
		},
		multiRegions: ['us'],
		requiredAccountOptions: ['gemini-4-carbon-cyber-access'],
		stogasByok: false,
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-4-argon-cyber-permissive',
		frontier: true,
		efforts: ['low', 'medium', 'high'],
		global: geminiPrices('4', '0.2', '20'),
		regional: geminiPrices('4.4', '0.22', '22'),
		priority: {
			global: geminiPrices('7.2', '0.36', '36'),
			regional: geminiPrices('7.92', '0.396', '39.6')
		},
		requiredAccountOptions: ['gemini-4-argon-cyber-access'],
		stogasByok: false,
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-4-neon-cyber-permissive',
		frontier: true,
		efforts: ['low', 'medium', 'high', 'xhigh'],
		readsOffice: true,
		global: geminiPrices('3', '0.15', '15', '3.75'),
		regional: geminiPrices('3.3', '0.165', '16.5', '4.125'),
		priority: {
			global: geminiPrices('5.4', '0.27', '27', '6.75'),
			regional: geminiPrices('5.94', '0.297', '29.7', '7.425')
		},
		requiredAccountOptions: ['gemini-4-neon-cyber-access'],
		stogasByok: false,
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-helium-cyber-permissive',
		frontier: true,
		efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
		readsOffice: true,
		global: geminiPrices('1.5', '0.075', '7.5', '1.875'),
		regional: geminiPrices('1.65', '0.082', '8.25', '2.0625'),
		priority: {
			global: geminiPrices('2.7', '0.135', '13.5', '3.375'),
			regional: geminiPrices('2.97', '0.148', '14.85', '3.7125')
		},
		multiRegions: ['us'],
		requiredAccountOptions: ['gemini-helium-cyber-access'],
		stogasByok: false,
		withoutSampling: gemini4Sampling
	},
	{
		model: 'gemini-3.8-flash-cyber',
		efforts: ['low', 'medium', 'high'],
		global: geminiPrices('1.5', '0.15', '7.5'),
		regional: geminiPrices('1.65', '0.165', '8.25'),
		priority: {
			global: geminiPrices('2.7', '0.27', '13.5'),
			regional: geminiPrices('2.97', '0.297', '14.85')
		},
		flex: geminiPrices('0.75', '0.075', '3.75'),
		multiRegions: ['us'],
		requiredAccountOptions: ['gemini-3.8-flash-cyber-access'],
		stogasByok: false,
		// Google runs neither URL context, Grounding with Google Maps nor grounding with a data store
		// for the model.
		withoutHostedTools: ['web_fetch', 'google_maps', 'vertex_ai_search'],
		withoutSampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty']
	}
];
for (const {
	model,
	efforts,
	global,
	regional,
	priority,
	flex,
	frontier,
	readsOffice,
	multiRegions = ['eu', 'us'],
	retirementDate = null,
	...facts
} of gemini) {
	const tiers = [
		['standard', global, regional],
		...(priority ? [['fast', priority.global, priority.regional] as const] : []),
		...(flex ? [['flex', flex, undefined] as const] : [])
	] as const;
	for (const [tier, globalPrices, regionalPrices] of tiers) {
		for (const [geo, place] of [['global'], ['eu', 'eu'], ['us', 'US']] as const) {
			const pricing = geo === 'global' ? globalPrices : regionalPrices;
			if (!pricing || (geo !== 'global' && !multiRegions.includes(geo))) continue;
			deployments.push({
				...facts,
				...(readsOffice ? {} : { documentFormats: pdfAndText }),
				authorId: 'google',
				capabilities: geminiCapabilities,
				contextWindowTokens: 1048576,
				// Flex is a preview, to which no data processing terms apply.
				dataHandling: {
					...providerHandling,
					retentionDays: frontier ? 30 : 90,
					...(place ? { processingLocation: place } : {}),
					...(tier === 'flex' ? { retentionDays: null, certifications: [] } : {})
				},
				hosting: 'google',
				id: [`google-cloud-${model}`, tier !== 'standard' && tier, geo !== 'global' && geo]
					.filter(Boolean)
					.join('-'),
				inputModalities: ['text', 'image', 'audio', 'video'],
				maxOutputTokens: 65536,
				modelId: model,
				modelReasoning: 'required',
				modelReasoningEfforts: efforts,
				outputModalities: ['text'],
				pricing,
				retirementDate,
				routeIds: ['google-cloud-agent-platform-generate-content'],
				upstream: { inferenceGeo: geo, model, serviceTier: tier }
			});
		}
	}
}
// The model for robots, a preview that Google sells at the global endpoint and at Standard alone,
// without Web Grounding for Enterprise.
deployments.push({
	authorId: 'google',
	capabilities: geminiCapabilities,
	contextWindowTokens: 131072,
	dataHandling: { ...providerHandling, retentionDays: 90 },
	documentFormats: pdfAndText,
	hosting: 'google',
	id: 'google-cloud-gemini-robotics-er-2-preview',
	inputModalities: ['text', 'image', 'audio', 'video'],
	maxOutputTokens: 65536,
	modelId: 'gemini-robotics-er-2-preview',
	modelReasoning: 'required',
	modelReasoningEfforts: ['minimal', 'low', 'medium', 'high'],
	outputModalities: ['text'],
	pricing: geminiPrices('2', '0.2', '10'),
	retirementDate: null,
	routeIds: ['google-cloud-agent-platform-generate-content'],
	upstream: {
		inferenceGeo: 'global',
		model: 'gemini-robotics-er-2-preview',
		serviceTier: 'standard'
	},
	withoutHostedTools: ['enterprise_web_search'],
	withoutSampling: ['topK']
});
// Open and partner models that Google runs as managed APIs in OpenAI's Chat Completions format, at
// the global endpoint only.
const chatCompletionsCapabilities = {
	explicitPromptCaching: false,
	functionCalling: true,
	implicitPromptCaching: true,
	parallelFunctionCalling: true,
	customTools: false,
	toolSearch: false,
	programmaticToolCalling: false,
	asyncTools: false,
	videoRead: false,
	streaming: true,
	structuredOutputs: true,
	toolChoice: true,
	toolChoiceNone: true,
	toolResultImages: true,
	toolResultDocuments: false
};
// Each open model called the tool under tool_choice none.
const openModelCapabilities = { ...chatCompletionsCapabilities, toolChoiceNone: false };
// Google applies no penalty to DeepSeek V4.1 Flash, and none on every request to gpt-oss-120b.
const penalties = ['frequencyPenalty', 'presencePenalty', 'repetitionPenalty'];
const openModels: Omit<
	ProviderDeploymentContract,
	'hosting' | 'outputModalities' | 'retirementDate' | 'routeIds' | 'upstream'
>[] = [
	{
		authorId: 'openai',
		// Google prices no cached token of gpt-oss-120b and refuses a required tool choice for it, and
		// the model reads text alone, calls one tool in a turn and sometimes answers outside a schema.
		capabilities: {
			...openModelCapabilities,
			implicitPromptCaching: false,
			parallelFunctionCalling: false,
			structuredOutputs: false,
			toolChoice: false,
			toolResultImages: false
		},
		contextWindowTokens: 131072,
		id: 'google-cloud-gpt-oss-120b',
		inputModalities: ['text'],
		maxOutputTokens: 131072,
		modelId: 'gpt-oss-120b',
		modelReasoning: 'required',
		modelReasoningEfforts: ['low', 'medium', 'high'],
		pricing: {
			input_tokens: { per_1m_tokens: '0.09' },
			output_tokens: { per_1m_tokens: '0.36' }
		},
		withoutSampling: penalties
	},
	{
		authorId: 'google',
		capabilities: openModelCapabilities,
		contextWindowTokens: 262144,
		id: 'google-cloud-gemma-4-26b-a4b',
		inputModalities: ['text', 'image', 'video'],
		// Chutes serves more output than Google's server.
		maxOutputTokens: 32768,
		modelId: 'gemma-4-26b-a4b',
		modelMaxOutputTokens: 65536,
		modelReasoning: 'optional',
		pricing: geminiPrices('0.15', '0.015', '0.6'),
		promptCacheMinimumTokens: 1,
		reasoningDefault: 'none'
	},
	{
		authorId: 'deepseek',
		capabilities: openModelCapabilities,
		contextWindowTokens: 1048576,
		id: 'google-cloud-deepseek-v4.1-flash-0910',
		inputModalities: ['text', 'image'],
		// Google's server takes more output than DeepSeek's own API.
		maxOutputTokens: 1048576,
		modelId: 'deepseek-v4.1-flash-0910',
		modelMaxOutputTokens: 384000,
		modelReasoning: 'optional',
		modelReasoningEfforts: ['low', 'high', 'max'],
		pricing: geminiPrices('0.3', '0.03', '1.2'),
		promptCacheMinimumTokens: 256,
		reasoningDefault: 'none',
		withoutSampling: penalties
	},
	{
		authorId: 'deepseek',
		capabilities: openModelCapabilities,
		contextWindowTokens: 1048576,
		id: 'google-cloud-deepseek-v4.1-flash-1017',
		inputModalities: ['text', 'image'],
		// Google's server takes more output than DeepSeek's own API.
		maxOutputTokens: 1048576,
		modelId: 'deepseek-v4.1-flash-1017',
		modelMaxOutputTokens: 393216,
		modelReasoning: 'optional',
		modelReasoningEfforts: ['low', 'high', 'max'],
		pricing: geminiPrices('0.3', '0.006', '1.2'),
		promptCacheMinimumTokens: 256,
		reasoningDefault: 'none',
		reasoningEfforts: ['high', 'max'],
		withoutSampling: penalties
	},
	{
		authorId: 'z-ai',
		// GLM-5.2 reads text alone and ignores a required or named tool choice in some answers.
		capabilities: { ...openModelCapabilities, toolChoice: false, toolResultImages: false },
		contextWindowTokens: 1048576,
		id: 'google-cloud-glm-5.2',
		inputModalities: ['text'],
		maxOutputTokens: 1048576,
		modelId: 'glm-5.2',
		modelReasoning: 'optional',
		modelReasoningEfforts: ['high', 'max'],
		pricing: geminiPrices('1.4', '0.14', '4.4'),
		promptCacheMinimumTokens: 64,
		reasoningDefault: 'max'
	}
];
const openModelUpstreams: Record<string, string> = {
	'gpt-oss-120b': 'openai/gpt-oss-120b-maas',
	'gemma-4-26b-a4b': 'google/gemma-4-26b-a4b-it-maas',
	'deepseek-v4.1-flash-0910': 'deepseek-ai/deepseek-v4.1-flash-maas',
	'deepseek-v4.1-flash-1017': 'deepseek-ai/deepseek-v4.1-flash-1017-maas',
	'glm-5.2': 'zai-org/glm-5.2-maas'
};
for (const facts of openModels) {
	deployments.push({
		...facts,
		hosting: 'google',
		outputModalities: ['text'],
		retirementDate: null,
		routeIds: ['google-cloud-agent-platform-chat-completions'],
		upstream: {
			inferenceGeo: 'global',
			model: openModelUpstreams[facts.modelId]!,
			serviceTier: 'standard'
		}
	});
}
// SpaceXSI's Grok models, which Google runs as partner models on the same route. Both hold to
// tool_choice none, take no top_k or repetition_penalty, and charge every token of a request with
// more than 200,000 input tokens at the higher rates.
for (const modelId of ['grok-4.20-reasoning', 'grok-4.20-non-reasoning']) {
	deployments.push({
		authorId: 'spacex',
		capabilities: chatCompletionsCapabilities,
		contextWindowTokens: 1000000,
		hosting: 'google',
		id: `google-cloud-${modelId}`,
		inputModalities: ['text', 'image'],
		maxOutputTokens: 1000000,
		modelId,
		modelReasoning: modelId === 'grok-4.20-reasoning' ? 'required' : 'unsupported',
		outputModalities: ['text'],
		pricing: {
			cached_input_tokens: { per_1m_tokens_context_gt_200k: '0.4', per_1m_tokens: '0.2' },
			input_tokens: { per_1m_tokens_context_gt_200k: '2.5', per_1m_tokens: '1.25' },
			output_tokens: { per_1m_tokens_context_gt_200k: '5', per_1m_tokens: '2.5' }
		},
		retirementDate: null,
		routeIds: ['google-cloud-agent-platform-chat-completions'],
		upstream: { inferenceGeo: 'global', model: `xai/${modelId}`, serviceTier: 'standard' },
		withoutSampling: ['topK', 'repetitionPenalty']
	});
}
// Grok 4.3, a preview whose window of 200,000 tokens ends where the higher rates would begin. It
// answers in text under tool_choice required when the question needs no tool.
deployments.push({
	authorId: 'spacex',
	capabilities: { ...chatCompletionsCapabilities, toolChoice: false },
	contextWindowTokens: 200000,
	hosting: 'google',
	id: 'google-cloud-grok-4.3',
	inputModalities: ['text', 'image'],
	maxOutputTokens: 200000,
	modelContextWindowTokens: 1000000,
	modelId: 'grok-4.3',
	modelMaxOutputTokens: 1000000,
	modelReasoning: 'optional',
	modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
	outputModalities: ['text'],
	pricing: {
		cached_input_tokens: { per_1m_tokens: '0.2' },
		input_tokens: { per_1m_tokens: '1.25' },
		output_tokens: { per_1m_tokens: '2.5' }
	},
	reasoningDefault: 'low',
	retirementDate: null,
	routeIds: ['google-cloud-agent-platform-chat-completions'],
	upstream: { inferenceGeo: 'global', model: 'xai/grok-4.3', serviceTier: 'standard' },
	withoutSampling: ['topK', 'repetitionPenalty']
});
// Grok 4.6 and 4.7, at the global endpoint and the United States multi-region endpoint. Google
// takes no xhigh effort for them, and Grok 4.6 calls the tool under tool_choice none.
for (const [version, maxOutputTokens] of [
	['4.6', 128000],
	['4.7', 500000]
] as const)
	for (const [suffix, inferenceGeo] of [
		['', 'global'],
		['-us', 'us']
	] as const)
		deployments.push({
			authorId: 'spacex',
			capabilities: { ...chatCompletionsCapabilities, toolChoiceNone: version === '4.7' },
			contextWindowTokens: 500000,
			...(inferenceGeo === 'us' && { dataHandling: { processingLocation: 'US' } }),
			hosting: 'google',
			id: `google-cloud-grok-${version}${suffix}`,
			inputModalities: ['text', 'image'],
			maxOutputTokens,
			modelId: `grok-${version}`,
			modelReasoning: 'required',
			modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
			outputModalities: ['text'],
			pricing: {
				cached_input_tokens: { per_1m_tokens_context_gt_200k: '1', per_1m_tokens: '0.5' },
				input_tokens: { per_1m_tokens_context_gt_200k: '4', per_1m_tokens: '2' },
				output_tokens: { per_1m_tokens_context_gt_200k: '12', per_1m_tokens: '6' }
			},
			reasoningEfforts: ['low', 'medium', 'high'],
			retirementDate: null,
			routeIds: ['google-cloud-agent-platform-chat-completions'],
			upstream: { inferenceGeo, model: `xai/grok-${version}`, serviceTier: 'standard' },
			withoutSampling: ['topK', 'repetitionPenalty']
		});
// Meta's Muse models, which Google runs as managed APIs on Meta's Responses API at the global
// endpoint only.
const museCapabilities = {
	explicitPromptCaching: false,
	functionCalling: true,
	implicitPromptCaching: true,
	parallelFunctionCalling: true,
	customTools: false,
	toolSearch: false,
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
// Muse Ember and Muse Wonder call the tool, or write the call into their text, under tool_choice
// none, and Google refuses max for the two other models.
const museEfforts = ['minimal', 'low', 'medium', 'high', 'xhigh'];
const muse: Pick<
	ProviderDeploymentContract,
	'capabilities' | 'id' | 'maxOutputTokens' | 'modelId' | 'modelReasoningEfforts' | 'pricing'
>[] = [
	{
		capabilities: { ...museCapabilities, toolChoiceNone: false },
		id: 'google-cloud-muse-ember-1.0',
		maxOutputTokens: 1048576,
		modelId: 'muse-ember-1.0',
		modelReasoningEfforts: [...museEfforts, 'max'],
		pricing: {
			cached_input_tokens: { per_1m_tokens_context_gt_200k: '0.012', per_1m_tokens: '0.004' },
			input_tokens: { per_1m_tokens_context_gt_200k: '0.3', per_1m_tokens: '0.1' },
			output_tokens: { per_1m_tokens_context_gt_200k: '1.5', per_1m_tokens: '0.5' }
		}
	},
	{
		capabilities: { ...museCapabilities, toolChoiceNone: false },
		id: 'google-cloud-muse-ember-1.1',
		maxOutputTokens: 1048576,
		modelId: 'muse-ember-1.1',
		modelReasoningEfforts: [...museEfforts, 'max'],
		pricing: geminiPrices('0.07', '0.002', '0.35')
	},
	{
		capabilities: museCapabilities,
		id: 'google-cloud-muse-spark-1.3',
		maxOutputTokens: 1048576,
		modelId: 'muse-spark-1.3',
		modelReasoningEfforts: museEfforts,
		pricing: geminiPrices('1.25', '0.15', '4.25')
	},
	{
		capabilities: { ...museCapabilities, toolChoiceNone: false },
		id: 'google-cloud-muse-wonder-1.0',
		maxOutputTokens: 1048576,
		modelId: 'muse-wonder-1.0',
		modelReasoningEfforts: museEfforts,
		pricing: geminiPrices('4', '0.2', '20')
	}
];
for (const facts of muse) {
	deployments.push({
		...facts,
		authorId: 'meta',
		contextWindowTokens: 1048576,
		hosting: 'google',
		inputModalities: ['text', 'image', 'audio', 'video'],
		modelReasoning: 'required',
		outputModalities: ['text'],
		retirementDate: null,
		routeIds: ['google-cloud-agent-platform-meta-responses'],
		upstream: { inferenceGeo: 'global', model: facts.modelId, serviceTier: 'standard' }
	});
}
// OpenAI's GPT models, which Google runs on OpenAI's Responses API at the global endpoint and the
// United States multi-region endpoint, for the projects that OpenAI approved. Google charges
// OpenAI's own prices at the global endpoint and 10 percent more at the multi-region one.
const gptCapabilities = {
	// Google refused the marks in live requests of another gateway, although its page lists them.
	explicitPromptCaching: false,
	functionCalling: true,
	implicitPromptCaching: true,
	parallelFunctionCalling: true,
	customTools: true,
	toolSearch: true,
	programmaticToolCalling: false,
	asyncTools: false,
	videoRead: false,
	streaming: true,
	structuredOutputs: true,
	toolChoice: true,
	toolChoiceNone: true,
	toolResultImages: true,
	toolResultDocuments: false
};
const gptPrices = (
	[input, cacheRead, cacheWrite, output]: [string, string, string, string],
	[longInput, longCacheRead, longCacheWrite, longOutput]: [string, string, string, string]
) => ({
	cache_write_input_tokens: {
		per_1m_tokens_context_gt_272k: longCacheWrite,
		per_1m_tokens: cacheWrite
	},
	cached_input_tokens: { per_1m_tokens_context_gt_272k: longCacheRead, per_1m_tokens: cacheRead },
	input_tokens: { per_1m_tokens_context_gt_272k: longInput, per_1m_tokens: input },
	output_tokens: { per_1m_tokens_context_gt_272k: longOutput, per_1m_tokens: output }
});
const astraPrices = {
	global: gptPrices(['8', '0.4', '10', '40'], ['16', '0.8', '20', '60']),
	us: gptPrices(['8.8', '0.44', '11', '44'], ['17.6', '0.88', '22', '66'])
};
const gpt: {
	modelId: string;
	inputModalities?: string[];
	prices: { global: Prices; us: Prices };
	reasoning: 'optional' | 'required';
	/** Google sells the model for tests and evaluation alone. */
	stogasByok?: false;
}[] = [
	{
		// Google takes no audio for the model, which reads it on OpenAI's own API.
		inputModalities: ['text', 'image', 'audio'],
		modelId: 'gpt-6.3-astra',
		prices: astraPrices,
		reasoning: 'required'
	},
	{ modelId: 'gpt-6.2-astra', prices: astraPrices, reasoning: 'required' },
	{
		modelId: 'gpt-6.2-sol',
		prices: {
			global: gptPrices(['2', '0.1', '2.5', '10'], ['4', '0.2', '5', '15']),
			us: gptPrices(['2.2', '0.11', '2.75', '11'], ['4.4', '0.22', '5.5', '16.5'])
		},
		reasoning: 'required'
	},
	{
		modelId: 'gpt-6.1-terra',
		prices: {
			global: gptPrices(['1', '0.05', '1.25', '5'], ['2', '0.1', '2.5', '7.5']),
			us: gptPrices(['1.1', '0.055', '1.375', '5.5'], ['2.2', '0.11', '2.75', '8.25'])
		},
		reasoning: 'optional'
	},
	{
		modelId: 'gpt-6-luna',
		prices: {
			global: gptPrices(['0.1', '0.01', '0.125', '0.5'], ['0.2', '0.02', '0.25', '0.75']),
			us: gptPrices(['0.11', '0.011', '0.1375', '0.55'], ['0.22', '0.022', '0.275', '0.825'])
		},
		reasoning: 'optional'
	},
	{
		modelId: 'gpt-6-astra',
		prices: {
			global: gptPrices(['10', '1', '12.5', '50'], ['20', '2', '25', '75']),
			us: gptPrices(['11', '1.1', '13.75', '55'], ['22', '2.2', '27.5', '82.5'])
		},
		reasoning: 'required',
		stogasByok: false
	},
	{
		modelId: 'gpt-6.1-sol',
		prices: {
			global: gptPrices(['2', '0.1', '2.5', '10'], ['4', '0.2', '5', '15']),
			us: gptPrices(['2.2', '0.11', '2.75', '11'], ['4.4', '0.22', '5.5', '16.5'])
		},
		reasoning: 'required',
		stogasByok: false
	}
];
for (const { modelId, inputModalities, prices, reasoning, ...facts } of gpt)
	for (const [suffix, inferenceGeo] of [
		['', 'global'],
		['-us', 'us']
	] as const)
		deployments.push({
			...facts,
			authorId: 'openai',
			capabilities: gptCapabilities,
			contextWindowTokens: 1050000,
			...(inferenceGeo === 'us' && { dataHandling: { processingLocation: 'US' } }),
			hosting: 'google',
			id: `google-cloud-${modelId}${suffix}`,
			inputModalities: inputModalities ?? ['text', 'image'],
			maxInputTokens: 922000,
			maxOutputTokens: 128000,
			modelId,
			modelReasoning: reasoning,
			modelReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
			outputModalities: ['text'],
			pricing: prices[inferenceGeo],
			requiredAccountOptions: ['openai-model-access'],
			retirementDate: null,
			routeIds: ['google-cloud-agent-platform-openai-responses'],
			upstream: { inferenceGeo, model: modelId, serviceTier: 'standard' }
		});
// Claude on Google Cloud (Anthropic managed) is Anthropic's own API, so each of its deployments
// serves what Anthropic's does, and it offers every model of the Claude API.
const platformModels = Object.keys(claudeModels) as ClaudeModelId[];

// Gemini's own tools: Grounding with Google Search, URL context, code execution, Web Grounding for
// Enterprise and Grounding with Google Maps.
const geminiHostedTools: ProviderRouteContract['hostedTools'] = {
	web_search: {
		dataHandling: {
			processingLocation: 'unknown',
			retentionDays: 3,
			storageLocation: 'unknown',
			zeroDataRetention: false
		},
		pricing: { google_search_calls: { per_1k_calls: '14' } }
	},
	web_fetch: {
		dataHandling: {
			processingLocation: 'unknown',
			retentionDays: null,
			storageLocation: 'unknown',
			zeroDataRetention: false,
			sharedWith: ['unknown']
		}
	},
	code_interpreter: { dataHandling: { retentionDays: null, zeroDataRetention: false } },
	enterprise_web_search: {
		dataHandling: { processingLocation: 'unknown' },
		pricing: { google_enterprise_web_search_calls: { per_1k_calls: '14' } }
	},
	google_maps: {
		dataHandling: {
			processingLocation: 'unknown',
			retentionDays: 30,
			storageLocation: 'unknown',
			zeroDataRetention: false
		},
		pricing: { google_maps_calls: { per_1k_calls: '14' } }
	},
	vertex_ai_search: {
		dataHandling: { processingLocation: 'unknown' },
		pricing: { google_vertex_ai_search_calls: { per_1k_calls: '2.5' } },
		// The index of the data store is billed too, by its size.
		unreportedCharges: true
	}
};

// Google runs web search for Claude through Brave, outside its own commitments.
const googleClaudeHostedTools: ProviderRouteContract['hostedTools'] = {
	web_search: {
		dataHandling: {
			certifications: [],
			processingLocation: 'unknown',
			retentionDays: null,
			sharedWith: ['brave'],
			storageLocation: 'unknown',
			trainingUse: null,
			zeroDataRetention: false
		},
		pricing: { anthropic_web_search_calls: { per_1k_calls: '10' } },
		versions: ['web_search_20250305']
	}
};

// Only Anthropic's own offering runs web fetch and the MCP connector.
const anthropicHostedTools = {
	web_search: {
		dataHandling: { processingLocation: 'unknown' },
		pricing: { anthropic_web_search_calls: { per_1k_calls: '10' } },
		versions: claudeWebSearchVersions
	},
	web_fetch: {
		dataHandling: {
			processingLocation: 'unknown',
			retentionDays: null,
			storageLocation: 'unknown',
			zeroDataRetention: false,
			// Website publishers receive the URLs that the tool fetches.
			sharedWith: ['unknown']
		},
		versions: claudeWebFetchVersions
	},
	mcp: claudeMCPOffer,
	code_interpreter: claudeCodeExecutionOffer
};
const formats = {
	extensions: ['.csv', '.md', '.pdf', '.txt'],
	mediaTypes: ['application/pdf', 'text/plain']
};

describe('Google Cloud onboarding contract', () => {
	test('pins every route and deployment', () => {
		// Google bills the cache writes of Gemini 4 from January 12, 2027, Pacific time.
		const dated = { graph: catalogAt(catalog, Date.parse('2027-01-12T08:00:00Z')) };
		assertProviderOnboardingContract(dated, {
			provider: {
				accountOptions: [
					{
						dataHandling: { retentionDays: 0 },
						grants: [],
						group: 'data-retention',
						id: 'zero-data-retention',
						name: 'Anthropic legacy zero data retention',
						routes: ['google-cloud-anthropic-managed-messages']
					},
					{
						dataHandling: { retentionDays: 0 },
						grants: [],
						group: 'data-retention',
						id: 'claude-opus-5-6-zero-data-retention',
						name: 'Anthropic legacy zero data retention with Claude Opus 5.6',
						routes: ['google-cloud-anthropic-managed-messages']
					},
					// The exemption ends HIPAA eligibility, so the option lists Anthropic's certifications
					// without it.
					{
						dataHandling: { retentionDays: 0, certifications: anthropicCertifications },
						grants: [],
						group: 'data-retention',
						id: 'data-retention-exemption',
						name: 'Anthropic legacy zero data retention with data retention exemption',
						routes: ['google-cloud-anthropic-managed-messages']
					},
					{
						dataHandling: { ...kept, certifications: anthropicCertifications },
						grants: [],
						group: 'data-retention',
						id: 'enterprise-frontier-safeguards',
						name: 'Anthropic Enterprise Frontier Safeguards',
						routes: ['google-cloud-anthropic-managed-messages']
					},
					{
						dataHandling: {},
						grants: ['hipaa'],
						group: null,
						id: 'anthropic-business-associate-agreement',
						name: 'Anthropic business associate agreement',
						routes: ['google-cloud-anthropic-managed-messages']
					},
					{
						dataHandling: { ...kept, sharedWith: [] },
						grants: [],
						group: null,
						id: 'agent-platform-legacy-zero-data-retention',
						name: 'Claude legacy zero data retention on Agent Platform',
						routes: ['google-cloud-agent-platform-messages']
					},
					// The program keeps the content that this ends, so a project holds one of the two.
					{
						dataHandling: { ...kept, sharedWith: [] },
						grants: [],
						group: 'agent-platform-advanced-ai',
						id: 'agent-platform-claude-opus-5-6-zero-data-retention',
						name: 'Claude Opus 5.6 zero data retention on Agent Platform',
						routes: ['google-cloud-agent-platform-messages']
					},
					// Google shares the content of the program with Anthropic and offers it under its terms
					// for previews, which leave out its audits. Anthropic's own platform has no such terms.
					{
						dataHandling: { ...monitored, sharedWith: ['anthropic'], certifications: [] },
						grants: [],
						group: 'agent-platform-advanced-ai',
						id: 'cyber-verification-program',
						name: 'Anthropic Cyber Verification Program',
						routes: ['google-cloud-agent-platform-messages']
					},
					{
						dataHandling: {},
						grants: [],
						group: 'agent-platform-advanced-ai',
						id: 'cyber-verification-program',
						name: 'Anthropic Cyber Verification Program',
						routes: [
							'google-cloud-anthropic-managed-message-batches',
							'google-cloud-anthropic-managed-messages'
						]
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'verified-enterprise-access',
						name: 'Verified enterprise access',
						routes: ['google-cloud-agent-platform-generate-content']
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'gemini-3.8-flash-cyber-access',
						name: 'Gemini 3.8 Flash Cyber access',
						routes: ['google-cloud-agent-platform-generate-content'],
						stogasByok: false
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'gemini-4-argon-cyber-access',
						name: 'Gemini 4 Argon cyber access',
						routes: ['google-cloud-agent-platform-generate-content'],
						stogasByok: false
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'gemini-4-carbon-cyber-access',
						name: 'Gemini 4 Carbon cyber access',
						routes: ['google-cloud-agent-platform-generate-content'],
						stogasByok: false
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'gemini-4-neon-cyber-access',
						name: 'Gemini 4 Neon cyber access',
						routes: ['google-cloud-agent-platform-generate-content'],
						stogasByok: false
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'gemini-helium-cyber-access',
						name: 'Gemini Helium cyber access',
						routes: ['google-cloud-agent-platform-generate-content'],
						stogasByok: false
					},
					{
						dataHandling: {},
						grants: [],
						group: null,
						id: 'openai-model-access',
						name: 'OpenAI model access',
						routes: ['google-cloud-agent-platform-openai-responses']
					},
					{
						dataHandling: { retentionDays: 0, storageLocation: 'none', zeroDataRetention: true },
						grants: [],
						group: null,
						id: 'openai-zero-data-retention',
						name: 'OpenAI zero data retention',
						routes: ['google-cloud-agent-platform-openai-responses']
					},
					{
						dataHandling: { retentionDays: 0, storageLocation: 'none', zeroDataRetention: true },
						grants: [],
						group: null,
						id: 'google-zero-data-retention',
						name: 'Google zero data retention',
						routes: ['google-cloud-agent-platform-generate-content']
					}
				],
				aliases: ['gcp'],
				capabilities,
				sampling: ['temperature', 'topP', 'topK'],
				stogasByok: true,
				stogasManaged: false,
				dataHandling: providerHandling,
				companyId: 'google',
				headquarteredCountry: 'US',
				id: 'google-cloud',
				name: 'Google Cloud',
				websiteUrl: 'https://cloud.google.com'
			},
			routes: [
				{
					capabilities: { asyncTools: true },
					documentFormats: formats,
					inputLimits: {
						requestBytes: 30000000,
						images: { bytes: 7500000, count: 600, pixels: 8000 },
						documents: { pages: 600 }
					},
					dataHandling: kept,
					hostedTools: googleClaudeHostedTools,
					id: 'google-cloud-agent-platform-messages',
					postQuantumTls: true,
					inputModalities: ['text', 'image'],
					interface: 'messages'
				},
				{
					capabilities: { programmaticToolCalling: true, asyncTools: true },
					// Anthropic stores data in the US and deletes inputs and outputs within 30 days.
					dataHandling: {
						certifications: [...anthropicCertifications, 'hipaa-eligible'],
						retentionDays: 30,
						storageLocation: 'US'
					},
					documentFormats: formats,
					hostedTools: underAgreement(anthropicHostedTools),
					inputLimits: {
						requestBytes: 32000000,
						images: { count: 600, pixels: 8000 },
						documents: { pages: 600 }
					},
					id: 'google-cloud-anthropic-managed-messages',
					postQuantumTls: true,
					inputModalities: ['text', 'image'],
					interface: 'messages'
				},
				{
					capabilities: { programmaticToolCalling: true, streaming: false },
					// Message Batches results stay available for 29 days.
					dataHandling: {
						certifications: anthropicCertifications,
						retentionDays: 29,
						storageLocation: 'US'
					},
					documentFormats: formats,
					hostedTools: anthropicHostedTools,
					id: 'google-cloud-anthropic-managed-message-batches',
					inputModalities: ['text', 'image'],
					interface: 'messages',
					batch: true
				},
				{
					capabilities: geminiCapabilities,
					// Google keeps the prompts of models other than its Frontier Models for up to 90 days.
					dataHandling: { retentionDays: 90 },
					documentFormats: {
						extensions: [
							'.doc',
							'.docx',
							'.dotx',
							'.odp',
							'.ods',
							'.odt',
							'.pdf',
							'.ppt',
							'.pptx',
							'.txt',
							'.xls',
							'.xlsx'
						],
						mediaTypes: [
							'application/msword',
							'application/pdf',
							'application/vnd.ms-excel',
							'application/vnd.ms-powerpoint',
							'application/vnd.oasis.opendocument.presentation',
							'application/vnd.oasis.opendocument.spreadsheet',
							'application/vnd.oasis.opendocument.text',
							'application/vnd.openxmlformats-officedocument.presentationml.presentation',
							'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
							'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
							'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
							'text/plain'
						]
					},
					hostedTools: geminiHostedTools,
					inputLimits: {
						requestBytes: 524288000,
						urlBytes: 15728640,
						images: { count: 3000, bytes: 256000000 },
						documents: { count: 3000, bytes: 256000000 },
						audio: { count: 1000, bytes: 256000000, seconds: 30240 },
						video: { count: 10, bytes: 256000000, seconds: 2700 }
					},
					id: 'google-cloud-agent-platform-generate-content',
					postQuantumTls: true,
					inputModalities: ['text', 'image', 'audio', 'video'],
					interface: 'generate_content',
					sampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty', 'seed']
				},
				{
					capabilities: museCapabilities,
					// Neither Google nor Meta says anything about keeping prompt caches apart.
					dataHandling: { isolatedPromptCache: false },
					documentFormats: { extensions: ['.pdf'], mediaTypes: ['application/pdf'] },
					id: 'google-cloud-agent-platform-meta-responses',
					postQuantumTls: true,
					inputModalities: ['text', 'image'],
					interface: 'responses',
					sampling: ['temperature', 'topP']
				},
				{
					capabilities: gptCapabilities,
					// Google logs prompts and responses for up to 30 days in the United States, and
					// neither company says anything about keeping prompt caches apart.
					dataHandling: { isolatedPromptCache: false, retentionDays: 30, storageLocation: 'US' },
					documentFormats: { extensions: ['.pdf'], mediaTypes: ['application/pdf'] },
					id: 'google-cloud-agent-platform-openai-responses',
					postQuantumTls: true,
					inputModalities: ['text', 'image'],
					interface: 'responses',
					sampling: ['temperature', 'topP', 'frequencyPenalty', 'presencePenalty']
				},
				{
					capabilities: chatCompletionsCapabilities,
					// Google says nothing about keeping the prompt caches of open models apart.
					dataHandling: { isolatedPromptCache: false },
					documentFormats: { extensions: [], mediaTypes: [] },
					id: 'google-cloud-agent-platform-chat-completions',
					postQuantumTls: true,
					inputModalities: ['text', 'image'],
					interface: 'chat_completions',
					sampling: [
						'temperature',
						'topP',
						'topK',
						'frequencyPenalty',
						'presencePenalty',
						'repetitionPenalty',
						'logitBias'
					]
				}
			],
			deployments,
			// The models that Anthropic's Fast mode page names for this platform.
			anthropicHosted: anthropicHosted('google-cloud', platformModels, [
				'claude-fable-5-2',
				'claude-mythos-5-2',
				'claude-opus-5-5',
				'claude-opus-5-6'
			]),
			anthropicFastOnCloudAlone: [
				'google-cloud-claude-opus-5-6-anthropic-hosted-fast',
				'google-cloud-claude-opus-5-6-anthropic-hosted-fast-us'
			],
			// Claude Models on Google Cloud (Anthropic managed) stores data in the US.
			anthropicHostedDataHandling: { storageLocation: 'US' }
		});
	});
});
