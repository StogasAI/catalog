import type {
	HostedToolContract,
	ProviderDeploymentContract,
	ProviderRouteContract
} from './provider-onboarding';

const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const budget = (maximum: number) => ({ maximum, minimum: 1024 });

/** The model facts that every cloud deployment of a Claude model shares. */
export const claudeModels = {
	'claude-fable-5-2': model(1_000_000, 128_000, 'required', efforts),
	'claude-fable-5-1': model(1_000_000, 128_000, 'required', efforts),
	'claude-fable-5': model(1_000_000, 128_000, 'required', efforts),
	'claude-mythos-5-2': model(1_000_000, 128_000, 'required', efforts),
	'claude-mythos-5-1': model(1_000_000, 128_000, 'required', efforts),
	'claude-mythos-5': model(1_000_000, 128_000, 'required', efforts),
	'claude-opus-5-6': model(1_000_000, 128_000, 'required', efforts),
	'claude-opus-5-5': model(1_000_000, 128_000, 'required', efforts),
	'claude-opus-5': model(1_000_000, 128_000, 'optional', efforts),
	'claude-opus-4-8': model(1_000_000, 128_000, 'optional', efforts),
	'claude-opus-4-7': model(1_000_000, 128_000, 'optional', efforts),
	'claude-opus-4-6': model(
		1_000_000,
		128_000,
		'optional',
		['low', 'medium', 'high', 'max'],
		127_999
	),
	'claude-opus-4-5': model(200_000, 64_000, 'optional', ['low', 'medium', 'high'], 63_999),
	'claude-sonnet-5-6': model(1_000_000, 128_000, 'required', efforts),
	'claude-sonnet-5-5': model(1_000_000, 128_000, 'optional', efforts),
	'claude-sonnet-5': model(1_000_000, 128_000, 'optional', efforts),
	'claude-sonnet-4-6': model(
		1_000_000,
		128_000,
		'optional',
		['low', 'medium', 'high', 'max'],
		127_999
	),
	'claude-haiku-5-5': model(1_000_000, 128_000, 'optional', efforts),
	'claude-haiku-4-5': model(200_000, 64_000, 'optional', [], 63_999)
} as const;
export type ClaudeModelId = keyof typeof claudeModels;

/** The versions of Claude's web search and web fetch that Anthropic runs, oldest first. */
export const claudeWebSearchVersions = [
	'web_search_20250305',
	'web_search_20260209',
	'web_search_20260318'
];
export const claudeWebFetchVersions = [
	'web_fetch_20250910',
	'web_fetch_20260209',
	'web_fetch_20260309',
	'web_fetch_20260318'
];

/**
 * Anthropic's MCP connector, whose server the request names, so the build states nothing known. The
 * Claude API and Claude on Google Cloud that Anthropic manages run both versions.
 */
export const claudeMCPOffer = {
	dataHandling: {
		certifications: [],
		endToEndEncrypted: false,
		processingLocation: 'unknown',
		retentionDays: null,
		sharedWith: ['unknown'],
		storageLocation: 'unknown',
		tee: false,
		teeVerified: false,
		trainingUse: null,
		zeroDataRetention: false
	},
	versions: ['mcp-client-2025-11-20', 'mcp-client-2026-09-15']
};

/**
 * Code execution in Anthropic's containers, which keep what they processed for up to 30 days and
 * whose time no reply reports.
 */
export const claudeCodeExecutionOffer = {
	dataHandling: {
		processingLocation: 'unknown',
		retentionDays: 30,
		storageLocation: 'unknown',
		zeroDataRetention: false
	},
	// The time of the container.
	unreportedCharges: true,
	versions: ['code_execution_20250825', 'code_execution_20260120', 'code_execution_20260521']
} satisfies HostedToolContract;

/** The audits that Anthropic names for its own service. */
export const anthropicCertifications = ['soc2-type2', 'iso-27001', 'iso-42001'];

/**
 * The tools of a messages route that Anthropic's business associate agreement covers. It leaves out
 * web fetch and code execution, so each keeps the route's certifications but hipaa-eligible.
 */
export function underAgreement(
	tools: NonNullable<ProviderRouteContract['hostedTools']>
): ProviderRouteContract['hostedTools'] {
	const uncovered = (offer: HostedToolContract) => ({
		...offer,
		dataHandling: { ...offer.dataHandling, certifications: anthropicCertifications }
	});
	return {
		...tools,
		web_fetch: uncovered(tools.web_fetch!),
		code_interpreter: uncovered(tools.code_interpreter!)
	};
}

// The Claude models that refuse a forced tool choice wherever they run.
const forcedToolChoiceRefused = new Set<ClaudeModelId>([
	'claude-fable-5-2',
	'claude-fable-5-1',
	'claude-mythos-5-2',
	'claude-mythos-5-1',
	'claude-opus-5-6',
	'claude-opus-5-5',
	'claude-sonnet-5-6',
	'claude-sonnet-5-5'
]);

// Anthropic requires these models' prompts and responses to be kept for 30 days wherever they run.
const retentionRequired = /^claude-(?:fable-|mythos-|opus-5-6$)/;
export const requiresRetention = (model: ClaudeModelId) => retentionRequired.test(model);

// Anthropic's pages list the async tools from Claude Opus 4.8 on, and programs that call the tools of
// a request from Claude Opus 4.5 on, but for Claude Haiku 4.5. Reviewed 2026-12-30:
// https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools and
// https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling
const withoutAsyncTools = new Set<ClaudeModelId>([
	'claude-opus-4-7',
	'claude-opus-4-6',
	'claude-opus-4-5',
	'claude-sonnet-4-6',
	'claude-haiku-4-5'
]);

/** A route's capabilities as a deployment of the model serves them. */
export function claudeCapabilities(model: ClaudeModelId, capabilities: Record<string, boolean>) {
	return {
		...capabilities,
		...(forcedToolChoiceRefused.has(model) && { toolChoice: false }),
		...(withoutAsyncTools.has(model) && { asyncTools: false }),
		...(model === 'claude-haiku-4-5' && { programmaticToolCalling: false })
	};
}

/**
 * The deployments that Anthropic runs on a cloud: each model at Standard, at Fast for the models
 * in `fast`, and through the Message Batches API, globally and, from Claude 4.6, with US-only
 * inference.
 */
export function anthropicHosted(
	providerId: string,
	models: readonly ClaudeModelId[],
	fast: readonly ClaudeModelId[] = []
) {
	const usOnly = new Set(['claude-opus-4-5', 'claude-haiku-4-5']);
	return models.flatMap((model) =>
		['', ...(fast.includes(model) ? ['-fast'] : []), '-batch'].flatMap((variant) =>
			['', ...(usOnly.has(model) ? [] : ['-us'])].map(
				(geo) => `${providerId}-${model}-anthropic-hosted${variant}${geo}`
			)
		)
	);
}

function model(
	contextWindowTokens: number,
	maxOutputTokens: number,
	modelReasoning: 'optional' | 'required',
	modelReasoningEfforts: string[],
	budgetMaximum?: number
): Pick<
	ProviderDeploymentContract,
	| 'authorId'
	| 'contextWindowTokens'
	| 'inputModalities'
	| 'maxOutputTokens'
	| 'modelReasoning'
	| 'modelReasoningEfforts'
	| 'modelReasoningMaxTokens'
	| 'outputModalities'
> {
	return {
		authorId: 'anthropic',
		contextWindowTokens,
		inputModalities: ['text', 'image'],
		maxOutputTokens,
		modelReasoning,
		modelReasoningEfforts,
		modelReasoningMaxTokens: budgetMaximum === undefined ? null : budget(budgetMaximum),
		outputModalities: ['text']
	};
}

/**
 * Token prices per million: input, cache read, 5-minute and 1-hour cache writes and output, and
 * the same five for prompts over 100,000 tokens where a model charges more for them.
 */
export function tokenPrices(
	input: string,
	cached: string,
	write5m: string,
	write1h: string,
	output: string,
	over100k?: [string, string, string, string, string]
) {
	const meters = [
		'input_tokens',
		'cached_input_tokens',
		'cache_write_5m_input_tokens',
		'cache_write_1h_input_tokens',
		'output_tokens'
	];
	return Object.fromEntries(
		[input, cached, write5m, write1h, output].map((price, index) => [
			meters[index]!,
			{
				per_1m_tokens: price,
				...(over100k ? { per_1m_tokens_context_gt_100k: over100k[index]! } : {})
			}
		])
	);
}
