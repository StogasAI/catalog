import { describe, test } from 'bun:test';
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
	streaming: true,
	structuredOutputs: true,
	systemMessages: true,
	toolChoice: true,
	toolChoiceNone: false,
	toolResultImages: true,
	toolResultDocuments: true
};
const batchCapabilities = { ...capabilities, streaming: false };
const providerHandling = {
	certifications: [],
	endToEndEncrypted: false,
	isolatedPromptCache: true,
	processingLocation: 'world',
	// Google logs the paid tier's prompts and responses for this long to find abuse.
	retentionDays: 55,
	storageLocation: 'world',
	tee: false,
	teeVerified: false,
	trainingUse: false,
	zeroDataRetention: false
};
const inputLimits = {
	urlBytes: 15000000,
	images: { count: 3600 },
	documents: { bytes: 50000000, pages: 1000 },
	audio: { seconds: 34200 },
	video: { count: 10, seconds: 10800 }
};
const route = {
	acceptedInterfaces: ['chat_completions', 'responses'],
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
	hostedTools: [
		{
			tool: 'web_search',
			pricing: { google_search_calls: { per_1k_calls: '14' } },
			dataHandling: {}
		},
		{ tool: 'web_fetch', dataHandling: { sharedWith: ['unknown'] } },
		{ tool: 'code_interpreter', dataHandling: {} },
		{ tool: 'google_maps', dataHandling: {} }
	]
} satisfies Partial<ProviderRouteContract>;

// The prices of each tier, in US dollars for a million input, cached input and output tokens, as
// Google lists them once its introductory prices have ended.
type Prices = readonly [input: string, cached: string, output: string];
const ignoredSampling = ['temperature', 'topP', 'topK'];
const models: (Pick<
	ProviderDeploymentContract,
	'promptCacheMinimumTokens' | 'withoutInputModalities' | 'withoutSampling'
> & {
	model: string;
	efforts: string[];
	standard: Prices;
	flex: Prices;
	priority: Prices;
	batch: Prices;
	/** Google prices grounding with Search and Maps at Standard and Priority only. */
	groundsAtTwoTiers?: true;
})[] = [
	{
		model: 'gemini-4-carbon',
		efforts: ['low', 'medium', 'high'],
		standard: ['4', '0.2', '20'],
		flex: ['2', '0.1', '10'],
		priority: ['7.2', '0.36', '36'],
		batch: ['2', '0.1', '10'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty', 'seed']
	},
	{
		model: 'gemini-4-neon',
		efforts: ['low', 'medium', 'high', 'xhigh'],
		standard: ['3', '0.15', '15'],
		flex: ['1.5', '0.075', '7.5'],
		priority: ['5.4', '0.27', '27'],
		batch: ['1.5', '0.075', '7.5'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty', 'seed']
	},
	{
		model: 'gemini-4-hydrogen',
		efforts: ['low', 'medium', 'high', 'xhigh'],
		standard: ['1.5', '0.075', '7.5'],
		flex: ['0.75', '0.0375', '3.75'],
		priority: ['2.7', '0.135', '13.5'],
		batch: ['0.75', '0.0375', '3.75'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty', 'seed']
	},
	{
		model: 'gemini-helium',
		efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
		standard: ['1.5', '0.075', '7.5'],
		flex: ['0.75', '0.0375', '3.75'],
		priority: ['2.7', '0.135', '13.5'],
		batch: ['0.75', '0.0375', '3.75'],
		groundsAtTwoTiers: true,
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty', 'seed']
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
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty']
	},
	{
		model: 'gemini-3.6-flash',
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['1.5', '0.15', '7.5'],
		flex: ['0.75', '0.075', '3.75'],
		priority: ['2.7', '0.27', '13.5'],
		batch: ['0.75', '0.075', '3.75'],
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty', 'seed']
	},
	{
		model: 'gemini-3.5-flash-lite',
		efforts: ['minimal', 'low', 'medium', 'high'],
		standard: ['0.3', '0.03', '2.5'],
		flex: ['0.15', '0.02', '1.25'],
		priority: ['0.54', '0.05', '4.5'],
		batch: ['0.15', '0.015', '1.25'],
		withoutSampling: [...ignoredSampling, 'frequencyPenalty', 'presencePenalty']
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
	}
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
		).map(([suffix, serviceTier, [input, cached, output]]): ProviderDeploymentContract => ({
			...facts,
			authorId: 'google',
			capabilities: suffix === '-batch' ? batchCapabilities : capabilities,
			contextWindowTokens: 1048576,
			hosting: 'google',
			id: `google-ai-studio-${model}${suffix}`,
			inputModalities: ['text', 'image', 'audio', 'video'],
			maxOutputTokens: 65536,
			modelId: model,
			modelReasoning: 'required',
			modelReasoningEfforts: efforts,
			outputModalities: ['text'],
			pricing: {
				input_tokens: { per_mill_tokens: input },
				cached_input_tokens: { per_mill_tokens: cached },
				output_tokens: { per_mill_tokens: output }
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
		}))
);

describe('Google AI Studio onboarding', () => {
	test('lists the paid tier of the Gemini API, which Stogas serves in neither way', () => {
		assertProviderOnboardingContract(catalog, {
			provider: {
				aliases: [],
				capabilities,
				companyId: 'google',
				dataHandling: providerHandling,
				headquarteredCountry: 'US',
				id: 'google-ai-studio',
				name: 'Google AI Studio',
				sampling: ['temperature', 'topP', 'topK', 'frequencyPenalty', 'presencePenalty', 'seed'],
				stogasByok: false,
				stogasManaged: false,
				websiteUrl: 'https://aistudio.google.com'
			},
			routes: [
				{
					...route,
					id: 'google-ai-studio-generate-content',
					inputLimits: { requestBytes: 100000000, ...inputLimits }
				},
				{
					...route,
					id: 'google-ai-studio-batch-generate-content',
					batch: true,
					capabilities: batchCapabilities,
					// A job stays until the customer deletes it.
					dataHandling: { retentionDays: null },
					inputLimits
				}
			],
			deployments
		});
	});
});
