import { describe, expect, test } from 'bun:test';
import { catalogAt } from '../source/scripts/schedule.mjs';
import { catalog } from './generated-catalog';
import {
	assertProviderOnboardingContract,
	type ProviderDeploymentContract,
	type ProviderRouteContract
} from './provider-onboarding';

const capabilities = {
	// An explicit context cache is a resource that a request names.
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
	toolChoiceNone: false,
	toolResultImages: true,
	toolResultDocuments: true
};
const batchCapabilities = { ...capabilities, streaming: false };
// A project without billing: Google improves its products with the content, and its terms name
// neither a place nor an end for it.
const freeTier = {
	certifications: [],
	endToEndEncrypted: false,
	isolatedPromptCache: true,
	processingLocation: 'world',
	retentionDays: null,
	storageLocation: 'unknown',
	tee: false,
	teeVerified: false,
	trainingUse: true,
	zeroDataRetention: false
};
// Google logs the prompts and responses of a project with billing for 55 days to find abuse. A batch
// job stays until the customer deletes it.
const paidTier = { retentionDays: 55, storageLocation: 'world', trainingUse: false };
const paidBatch = { ...paidTier, retentionDays: null };
const inputLimits = {
	urlBytes: 15000000,
	images: { count: 3600 },
	documents: { bytes: 50000000, pages: 1000 },
	audio: { seconds: 34200 },
	video: { count: 10, seconds: 10800 }
};
const route = {
	documentFormats: {
		extensions: [
			'.css',
			'.csv',
			'.doc',
			'.docx',
			'.dotx',
			'.html',
			'.js',
			'.json',
			'.odp',
			'.ods',
			'.odt',
			'.pdf',
			'.ppt',
			'.pptx',
			'.rtf',
			'.txt',
			'.xls',
			'.xlsx',
			'.xml'
		],
		mediaTypes: [
			'application/json',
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
			'text/css',
			'text/csv',
			'text/html',
			'text/javascript',
			'text/plain',
			'text/rtf',
			'text/xml'
		]
	},
	inputModalities: ['text', 'image', 'audio', 'video'],
	interface: 'generate_content',
	hostedTools: {
		web_search: { pricing: { google_search_calls: { per_1k_calls: '14' } }, dataHandling: {} },
		web_fetch: { dataHandling: { sharedWith: ['unknown'] } },
		file_search: { dataHandling: {} },
		code_interpreter: { dataHandling: {} },
		google_maps: { dataHandling: {}, pricing: { google_maps_calls: { per_1k_calls: '14' } } }
	}
} satisfies Partial<ProviderRouteContract>;

// The prices of each tier, in US dollars for a million input, cached input and output tokens, and
// cache writes where they cost money. A pair holds the price of a prompt of up to 200,000 tokens and
// that of a longer one.
type Price = string | readonly [upTo200k: string, above: string];
type Prices = readonly [input: Price, cached: Price, output: Price, cacheWrite?: Price];
const rates = (price: Price) =>
	typeof price === 'string'
		? { per_1m_tokens: price }
		: { per_1m_tokens: price[0], per_1m_tokens_context_gt_200k: price[1] };
const ignoredSampling = ['temperature', 'topP', 'topK'];
const models: (Partial<
	Pick<
		ProviderDeploymentContract,
		| 'contextWindowTokens'
		| 'promptCacheMinimumTokens'
		| 'withoutHostedTools'
		| 'withoutInputModalities'
		| 'withoutSampling'
	>
> & {
	model: string;
	efforts: string[];
	standard: Prices;
	flex?: Prices;
	priority?: Prices;
	batch: Prices;
	/** Google prices grounding with Search and Maps at Standard and Priority only. */
	groundsAtTwoTiers?: true;
})[] = [
	{
		model: 'gemini-4-carbon',
		efforts: ['low', 'medium', 'high'],
		standard: ['4', '0.2', '20', '5'],
		flex: ['2', '0.1', '10', '2.5'],
		priority: ['7.2', '0.36', '36', '9'],
		batch: ['2', '0.1', '10'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'seed']
	},
	{
		model: 'gemini-4-neon',
		efforts: ['low', 'medium', 'high', 'xhigh'],
		standard: ['3', '0.15', '15', '3.75'],
		flex: ['1.5', '0.075', '7.5', '1.875'],
		priority: ['5.4', '0.27', '27', '6.75'],
		batch: ['1.5', '0.075', '7.5'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'seed']
	},
	{
		model: 'gemini-4-hydrogen',
		efforts: ['low', 'medium', 'high', 'xhigh'],
		standard: ['1.5', '0.075', '7.5', '1.875'],
		flex: ['0.75', '0.0375', '3.75', '0.9375'],
		priority: ['2.7', '0.135', '13.5', '3.375'],
		batch: ['0.75', '0.0375', '3.75'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'seed']
	},
	{
		model: 'gemini-helium',
		efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
		standard: ['1.5', '0.075', '7.5', '1.875'],
		flex: ['0.75', '0.0375', '3.75', '0.9375'],
		priority: ['2.7', '0.135', '13.5', '3.375'],
		batch: ['0.75', '0.0375', '3.75'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'seed']
	},
	{
		model: 'gemini-3.8-flash',
		efforts: ['low', 'medium', 'high'],
		standard: ['1.5', '0.15', '7.5'],
		flex: ['0.75', '0.075', '3.75'],
		priority: ['2.7', '0.27', '13.5'],
		batch: ['0.75', '0.075', '3.75'],
		groundsAtTwoTiers: true,
		// Agent Platform caches from 6,144 tokens.
		promptCacheMinimumTokens: 4096,
		withoutSampling: ignoredSampling
	},
	{
		model: 'gemini-3.6-flash',
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['1.5', '0.15', '7.5'],
		flex: ['0.75', '0.075', '3.75'],
		priority: ['2.7', '0.27', '13.5'],
		batch: ['0.75', '0.075', '3.75'],
		withoutSampling: [...ignoredSampling, 'seed']
	},
	{
		model: 'gemini-3.5-flash-lite',
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['0.3', '0.03', '2.5'],
		flex: ['0.15', '0.02', '1.25'],
		priority: ['0.54', '0.05', '4.5'],
		batch: ['0.15', '0.015', '1.25'],
		withoutSampling: ignoredSampling
	},
	{
		model: 'gemini-3.1-flash-lite',
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['0.25', '0.025', '1.5'],
		flex: ['0.125', '0.0125', '0.75'],
		priority: ['0.45', '0.045', '2.7'],
		batch: ['0.125', '0.0125', '0.75'],
		// Audio costs twice the text price.
		withoutInputModalities: ['audio', 'video'],
		withoutSampling: ['topK']
	},
	// Google sells the version for custom tools at the prices of the model.
	...['gemini-3.1-pro-preview', 'gemini-3.1-pro-preview-customtools'].map((model) => ({
		model,
		efforts: ['low', 'medium', 'high'],
		standard: [
			['2', '4'],
			['0.2', '0.4'],
			['12', '18']
		] as const,
		flex: [
			['1', '2'],
			['0.2', '0.4'],
			['6', '9']
		] as const,
		priority: [
			['3.6', '7.2'],
			['0.36', '0.72'],
			['21.6', '32.4']
		] as const,
		batch: [
			['1', '2'],
			['0.2', '0.4'],
			['6', '9']
		] as const,
		// Agent Platform caches from 6,144 tokens.
		promptCacheMinimumTokens: 4096,
		withoutSampling: ['topK']
	})),
	{
		model: 'gemini-3-flash-preview',
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['0.5', '0.05', '3'],
		flex: ['0.25', '0.05', '1.5'],
		priority: ['0.9', '0.09', '5.4'],
		batch: ['0.25', '0.05', '1.5'],
		// Agent Platform caches from 6,144 tokens.
		promptCacheMinimumTokens: 4096,
		// Audio costs twice the text price.
		withoutInputModalities: ['audio', 'video'],
		withoutSampling: ['topK']
	},
	{
		// Google states no price for grounding with Maps.
		model: 'gemini-robotics-er-2-preview',
		contextWindowTokens: 131072,
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['2', '0.2', '10'],
		batch: ['1', '0.1', '5'],
		withoutHostedTools: ['google_maps'],
		withoutSampling: ['topK']
	}
];

// The Free Tier leaves them out, so every request to them has the data terms of the Paid Tier.
const paidOnly = [
	'gemini-3.1-pro-preview',
	'gemini-3.1-pro-preview-customtools',
	'gemini-4-carbon',
	'gemini-4-neon'
];
const deployments = models.flatMap(
	({ model, efforts, standard, flex, priority, batch, groundsAtTwoTiers, ...facts }) =>
		(
			[
				['', 'standard', standard],
				['-flex', 'flex', flex],
				['-fast', 'fast', priority],
				['-batch', 'standard', batch]
			] as const
		).flatMap(([suffix, serviceTier, prices]): ProviderDeploymentContract[] => {
			if (!prices) return [];
			const [input, cached, output, cacheWrite] = prices;
			return [
				{
					contextWindowTokens: 1048576,
					...facts,
					authorId: 'google',
					capabilities: suffix === '-batch' ? batchCapabilities : capabilities,
					...(paidOnly.includes(model) && {
						dataHandling: { ...freeTier, ...(suffix === '-batch' ? paidBatch : paidTier) }
					}),
					hosting: 'google',
					id: `google-ai-studio-${model}${suffix}`,
					inputModalities: ['text', 'image', 'audio', 'video'],
					maxOutputTokens: 65536,
					modelId: model,
					modelReasoning: 'required',
					modelReasoningEfforts: efforts,
					outputModalities: ['text'],
					pricing: {
						input_tokens: rates(input),
						cached_input_tokens: rates(cached),
						...(cacheWrite && { cache_write_input_tokens: rates(cacheWrite) }),
						output_tokens: rates(output)
					},
					retirementDate: null,
					routeIds: [
						suffix === '-batch'
							? 'google-ai-studio-batch-generate-content'
							: 'google-ai-studio-generate-content'
					],
					upstream: { model, serviceTier },
					...(groundsAtTwoTiers &&
						(suffix === '-flex' || suffix === '-batch') && {
							withoutHostedTools: ['web_search', 'google_maps']
						})
				}
			];
		})
);

describe('Google AI Studio onboarding', () => {
	test('serves the Gemini API with a customer’s key', () => {
		// Google bills cache writes from January 12, 2027, Pacific time.
		const dated = { graph: catalogAt(catalog, Date.parse('2027-01-12T08:00:00Z')) };
		assertProviderOnboardingContract(dated, {
			provider: {
				accountOptions: [
					{
						dataHandling: paidTier,
						grants: [],
						group: null,
						id: 'paid-tier',
						name: 'Paid Tier',
						routes: ['google-ai-studio-generate-content']
					},
					{
						dataHandling: { storageLocation: 'world', trainingUse: false },
						grants: [],
						group: null,
						id: 'paid-tier',
						name: 'Paid Tier',
						routes: ['google-ai-studio-batch-generate-content']
					},
					{
						dataHandling: { retentionDays: null, storageLocation: 'unknown', trainingUse: true },
						grants: [],
						group: null,
						id: 'contributor-tier',
						name: 'Contributor Tier',
						routes: ['google-ai-studio-batch-generate-content', 'google-ai-studio-generate-content']
					}
				],
				aliases: [],
				capabilities,
				companyId: 'google',
				dataHandling: freeTier,
				headquarteredCountry: 'US',
				id: 'google-ai-studio',
				name: 'Google AI Studio',
				sampling: ['temperature', 'topP', 'topK', 'seed'],
				stogasByok: true,
				stogasManaged: false,
				websiteUrl: 'https://aistudio.google.com'
			},
			routes: [
				{
					...route,
					id: 'google-ai-studio-generate-content',
					inputLimits: { requestBytes: 100000000, ...inputLimits },
					postQuantumTls: true,
					supportsCancellation: true
				},
				{
					...route,
					id: 'google-ai-studio-batch-generate-content',
					batch: true,
					capabilities: batchCapabilities,
					inputLimits
				}
			],
			deployments
		});
	});

	// Google's Contributor Tier covers the two models that the Free Tier leaves out, and no other.
	test('reaches each deployment with the one option that changes its data terms', () => {
		for (const { id, modelId } of deployments) {
			expect([id, catalog.graph.deployments[id]!.accountOptions]).toEqual([
				id,
				[paidOnly.includes(modelId) ? 'contributor-tier' : 'paid-tier']
			]);
		}
	});
});
