import { describe, expect, test } from 'bun:test';
import { catalogAt } from '../source/scripts/schedule.mjs';
import { catalog } from './generated-catalog';

type AzureTarget = {
	id: string;
	modelId: string;
	routeIds: string[];
	hosting: string;
	upstream: Record<string, string>;
};

const allReasoningEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const chatReasoningEfforts = ['low', 'medium', 'high', 'xhigh'];

function azureDeployments() {
	return Object.entries(catalog.graph.deployments).filter(([, deployment]) =>
		Object.keys(deployment.routes).some((routeId) => routeId.startsWith('azure-'))
	);
}

type AzureLocation = 'global' | 'apac' | 'au' | 'eu' | 'instant' | 'us';

// Each node is a deployment for both routes, or both batch routes, plus, for models with Pro, a
// Responses-only Pro deployment.
function gptTargets(
	modelId: string,
	modelVersion: string,
	nodes: readonly (readonly ['standard' | 'flex' | 'fast' | 'batch', AzureLocation])[],
	{
		model = modelId,
		pro = true,
		routeIds = ['azure-chat-completions', 'azure-responses']
	}: { model?: string; pro?: boolean; routeIds?: string[] } = {}
): AzureTarget[] {
	return nodes.flatMap(([tier, location]) => {
		const tierSuffix = tier === 'standard' ? '' : `-${tier}`;
		const suffix = `${tierSuffix}${location === 'global' ? '' : `-${location}`}`;
		const kind = tier === 'batch' ? 'batch' : 'standard';
		const upstream = {
			deploymentType:
				location === 'global'
					? `global_${kind}`
					: location === 'instant'
						? 'instant'
						: location === 'au'
							? `regional_${kind}_${location}`
							: `data_zone_${kind}_${location}`,
			model,
			modelFormat: 'OpenAI',
			modelVersion,
			serviceTier: tier === 'batch' ? 'standard' : tier
		};
		const base = {
			id: `azure-${modelId}${suffix}`,
			modelId,
			routeIds:
				tier === 'batch'
					? routeIds.map((routeId) => routeId.replace('azure-', 'azure-batch-'))
					: routeIds,
			hosting: 'microsoft',
			upstream
		};
		return pro
			? [
					base,
					{
						id: `azure-${modelId}-pro${suffix}`,
						modelId,
						routeIds: ['azure-responses'],
						hosting: 'microsoft',
						upstream: { ...upstream, reasoningMode: 'pro' }
					}
				]
			: [base];
	});
}

const standardNodes = (['global', 'eu', 'instant', 'us'] as const).map(
	(location) => ['standard', location] as const
);
const gpt54Nodes = [
	...standardNodes,
	['standard', 'apac'],
	['fast', 'global'],
	['fast', 'us'],
	['batch', 'global'],
	['batch', 'us']
] as const;

// The versions that Anthropic hosts, and those that Microsoft hosts at each location. Anthropic
// hosts a model before Claude 4.6 under the date of its snapshot.
const otherTargets: AzureTarget[] = (
	[
		['claude-fable-5', '1', []],
		['claude-fable-5-1', '1', []],
		['claude-fable-5-2', '1', []],
		['claude-haiku-4-5', '20251001', ['global']],
		['claude-haiku-5-5', '1', ['global', 'us']],
		['claude-mythos-5', '1', []],
		['claude-mythos-5-1', '1', []],
		['claude-mythos-5-2', '1', []],
		['claude-opus-4-5', '20251101', []],
		['claude-opus-4-6', '1', []],
		['claude-opus-4-7', '1', []],
		['claude-opus-4-8', '1', ['global', 'us']],
		['claude-opus-5', '1', ['global', 'us']],
		['claude-opus-5-5', '1', ['global', 'us']],
		['claude-opus-5-6', '1', []],
		['claude-sonnet-4-6', '1', []],
		['claude-sonnet-5', '1', ['global', 'us']],
		['claude-sonnet-5-5', '1', ['global', 'us']],
		['claude-sonnet-5-6', '1', ['global', 'us']]
	] as const
).flatMap(([modelId, anthropicVersion, locations]) =>
	[
		{
			id: `azure-${modelId}${anthropicVersion === '1' ? '-v1' : ''}-anthropic-hosted`,
			hosting: 'anthropic',
			modelVersion: anthropicVersion,
			deploymentType: 'global_standard'
		},
		...locations.map((location) => ({
			id: `azure-${modelId}-v2${location === 'global' ? '' : '-us'}`,
			hosting: 'microsoft',
			modelVersion: '2',
			deploymentType: location === 'global' ? 'global_standard' : 'data_zone_standard_us'
		}))
	].map(({ id, hosting, modelVersion, deploymentType }) => ({
		id,
		modelId,
		routeIds: ['azure-anthropic-messages'],
		hosting,
		upstream: { deploymentType, model: modelId, modelFormat: 'Anthropic', modelVersion }
	}))
);

otherTargets.push(
	// Azure sells Fast as its own model: Anthropic runs it for Claude Fable 5.2 and Mythos 5.2.
	...(['claude-fable-5-2', 'claude-mythos-5-2'] as const).map((modelId) => ({
		id: `azure-${modelId}-v1-anthropic-hosted-fast`,
		modelId,
		routeIds: ['azure-anthropic-messages'],
		hosting: 'anthropic',
		upstream: {
			deploymentType: 'global_standard',
			model: `${modelId}-fast`,
			modelFormat: 'Anthropic',
			modelVersion: '1',
			serviceTier: 'fast'
		}
	})),
	// Azure sells Claude Opus 5.5 Fast as its own model.
	...(['global', 'us'] as const).map((location) => ({
		id: `azure-claude-opus-5-5-v2-fast${location === 'global' ? '' : '-us'}`,
		modelId: 'claude-opus-5-5',
		routeIds: ['azure-anthropic-messages'],
		hosting: 'microsoft',
		upstream: {
			deploymentType: location === 'global' ? 'global_standard' : 'data_zone_standard_us',
			model: 'claude-opus-5-5-fast',
			modelFormat: 'Anthropic',
			modelVersion: '2',
			serviceTier: 'fast'
		}
	})),
	...(['global', 'eu', 'us'] as const).map((location) => ({
		id: `azure-deepseek-v4-flash-0423${location === 'global' ? '' : `-${location}`}`,
		modelId: 'deepseek-v4-flash-0423',
		routeIds: ['azure-chat-completions'],
		hosting: 'microsoft',
		upstream: {
			deploymentType: location === 'global' ? 'global_standard' : `data_zone_standard_${location}`,
			model: 'DeepSeek-V4-Flash',
			modelFormat: 'DeepSeek',
			modelVersion: '2026-04-23'
		}
	})),
	...(['global', 'us'] as const).map((location) => ({
		id: `azure-deepseek-v4-pro-0423${location === 'global' ? '' : `-${location}`}`,
		modelId: 'deepseek-v4-pro-0423',
		routeIds: ['azure-chat-completions'],
		hosting: 'microsoft',
		upstream: {
			deploymentType: location === 'global' ? 'global_standard' : 'data_zone_standard_us',
			model: 'DeepSeek-V4-Pro',
			modelFormat: 'DeepSeek',
			modelVersion: '2026-04-23'
		}
	})),
	// Models that only the global deployment runs.
	...(
		[
			['deepseek-v3.2', 'DeepSeek-V3.2', 'DeepSeek', '1'],
			['deepseek-v3.2-speciale', 'DeepSeek-V3.2-Speciale', 'DeepSeek', '1'],
			['deepseek-v4-flash-0731', 'DeepSeek-V4-Flash-0731', 'DeepSeek', '2026-07-31'],
			['deepseek-v4-pro-0813', 'DeepSeek-V4-Pro-0813', 'DeepSeek', '2026-08-13'],
			['deepseek-v4.1-flash-0910', 'DeepSeek-V4.1-Flash', 'DeepSeek', '2026-09-10'],
			['deepseek-v4.1-flash-1017', 'DeepSeek-V4.1-Flash-1017', 'DeepSeek', '2026-10-17'],
			['kimi-k2.5', 'Kimi-K2.5', 'MoonshotAI', '1'],
			['kimi-k2.6', 'Kimi-K2.6', 'MoonshotAI', '2026-04-20'],
			['kimi-k2.7-code', 'Kimi-K2.7-Code', 'MoonshotAI', '2026-06-12'],
			['muse-ember-1.1', 'muse-ember-1.1', 'Meta', '1'],
			['muse-spark-1.3', 'muse-spark-1.3', 'Meta', '1'],
			['muse-wonder-1.0', 'muse-wonder-1.0', 'Meta', '1']
		] as const
	).map(([modelId, model, modelFormat, modelVersion]) => ({
		id: `azure-${modelId}${modelVersion === '1' ? '-v1' : ''}`,
		modelId,
		routeIds: ['azure-chat-completions'],
		hosting: 'microsoft',
		upstream: { deploymentType: 'global_standard', model, modelFormat, modelVersion }
	})),
	// Azure sells versions 2 to 4 only in West Central US, at the meters of version 1.
	...(['global', 'us'] as const).flatMap((location) =>
		(['1', '2', '3', '4'] as const).map((modelVersion) => ({
			id: `azure-gpt-oss-120b-v${modelVersion}${location === 'global' ? '' : '-us'}`,
			modelId: 'gpt-oss-120b',
			routeIds: ['azure-chat-completions'],
			hosting: 'microsoft',
			upstream: {
				deploymentType: location === 'global' ? 'global_standard' : 'data_zone_standard_us',
				model: 'gpt-oss-120b',
				modelFormat: 'OpenAI-OSS',
				modelVersion
			}
		}))
	),
	{
		id: 'azure-minimax-m3-v1-fireworks-hosted-us',
		modelId: 'minimax-m3',
		routeIds: ['azure-chat-completions'],
		hosting: 'fireworks',
		upstream: {
			deploymentType: 'data_zone_standard_us',
			model: 'FW-MiniMax-M3',
			modelFormat: 'Fireworks',
			modelVersion: '1'
		}
	},
	{
		id: 'azure-grok-4.6-v1',
		modelId: 'grok-4.6',
		routeIds: ['azure-chat-completions'],
		hosting: 'microsoft',
		upstream: {
			deploymentType: 'global_standard',
			model: 'grok-4.6',
			modelFormat: 'xAI',
			modelVersion: '1'
		}
	},
	{
		id: 'azure-kimi-k3.1-pro',
		modelId: 'kimi-k3.1-pro',
		routeIds: ['azure-chat-completions'],
		hosting: 'microsoft',
		upstream: {
			deploymentType: 'global_standard',
			model: 'Kimi-K3.1-Pro',
			modelFormat: 'MoonshotAI',
			modelVersion: '2026-11-04'
		}
	},
	...(
		[
			['grok-4.20-non-reasoning', 'grok-4-20-non-reasoning', 'xAI', ['global', 'us']],
			['grok-4.20-reasoning', 'grok-4-20-reasoning', 'xAI', ['global', 'us']],
			['grok-4.3', 'grok-4.3', 'xAI', ['global', 'us']],
			['grok-4.7', 'grok-4.7', 'xAI', ['global', 'us']],
			['mistral-large-2512', 'Mistral-Large-3', 'Mistral AI', ['global', 'eu', 'us']],
			['mistral-large-4', 'mistral-large-4-latest', 'Mistral AI', ['global', 'eu', 'us']],
			['mistral-medium-3-5', 'mistral-medium-3-5', 'Mistral AI', ['global', 'eu', 'us']]
		] as const
	).flatMap(([modelId, model, modelFormat, locations]) =>
		locations.map((location) => ({
			id: `azure-${modelId}-v1${location === 'global' ? '' : `-${location}`}`,
			modelId,
			routeIds: ['azure-chat-completions'],
			hosting: 'microsoft',
			upstream: {
				deploymentType:
					location === 'global' ? 'global_standard' : `data_zone_standard_${location}`,
				model,
				modelFormat,
				modelVersion: '1'
			}
		}))
	)
);

// Independent exact arithmetic for the reviewed price relationships.
function scaled(value: string, numerator: bigint, denominator = 1n) {
	const [whole, fraction = ''] = value.split('.');
	const coefficient = BigInt(whole! + fraction.padEnd(36, '0'));
	const scaledValue = coefficient * numerator;
	expect(scaledValue % denominator).toBe(0n);
	const digits = (scaledValue / denominator).toString().padStart(37, '0');
	return `${digits.slice(0, -36)}.${digits.slice(-36)}`.replace(/0+$/, '').replace(/\.$/, '');
}

// Long prompts double the input prices and raise the output price by half. A 30-minute cache write
// costs 1.25 times input, and a 12-hour one 2.5 times the input price at `longWriteNumerator`.
function gptPricing(
	rates: readonly string[],
	numerator: bigint,
	denominator: bigint,
	longWriteNumerator = numerator
) {
	const [input, cached, output] = rates.map((rate) => scaled(rate, numerator, denominator));
	const write = scaled(input!, 5n, 4n);
	const longWrite = scaled(scaled(rates[0]!, longWriteNumerator, denominator), 5n, 2n);
	return {
		cache_write_12h_input_tokens: {
			per_1m_tokens_context_gt_272k: scaled(longWrite, 2n),
			per_1m_tokens: longWrite
		},
		cache_write_input_tokens: {
			per_1m_tokens_context_gt_272k: scaled(write, 2n),
			per_1m_tokens: write
		},
		cached_input_tokens: {
			per_1m_tokens_context_gt_272k: scaled(cached!, 2n),
			per_1m_tokens: cached
		},
		input_tokens: {
			per_1m_tokens_context_gt_272k: scaled(input!, 2n),
			per_1m_tokens: input
		},
		output_tokens: {
			per_1m_tokens_context_gt_272k: scaled(output!, 3n, 2n),
			per_1m_tokens: output
		}
	};
}

function claudePricing(
	input: string,
	output: string,
	options: { dataZone: boolean; cacheReadDivisor: bigint; longPromptMultiplier?: bigint }
) {
	const adjustedInput = options.dataZone ? scaled(input, 11n, 10n) : input;
	const adjustedOutput = options.dataZone ? scaled(output, 11n, 10n) : output;
	const rate = (value: string) =>
		options.longPromptMultiplier === undefined
			? { per_1m_tokens: value }
			: {
					per_1m_tokens_context_gt_100k: scaled(value, options.longPromptMultiplier),
					per_1m_tokens: value
				};
	return {
		cache_write_1h_input_tokens: rate(scaled(adjustedInput, 2n)),
		cache_write_5m_input_tokens: rate(scaled(adjustedInput, 5n, 4n)),
		cached_input_tokens: rate(scaled(adjustedInput, 1n, options.cacheReadDivisor)),
		input_tokens: rate(adjustedInput),
		output_tokens: rate(adjustedOutput)
	};
}

describe('Azure provider onboarding contract', () => {
	test('publishes the exact verified Azure target matrix without duplicates', () => {
		const responsesOnly = { pro: false, routeIds: ['azure-responses'] };
		const withInstant = [
			['standard', 'global'],
			['standard', 'instant']
		] as const;
		const expected = [
			...gptTargets('gpt-5-nano-2025-08-07', '2025-08-07', standardNodes, {
				model: 'gpt-5-nano',
				pro: false
			}),
			...gptTargets(
				'gpt-5.1-2025-11-13',
				'2025-11-13',
				[
					...standardNodes,
					['fast', 'global'],
					['fast', 'us'],
					['batch', 'global'],
					['batch', 'us']
				],
				{ model: 'gpt-5.1', pro: false }
			),
			...gptTargets('gpt-5.1-codex', '2025-11-13', withInstant, responsesOnly),
			...gptTargets('gpt-5.1-codex-max', '2025-12-04', [['standard', 'global']], responsesOnly),
			...gptTargets('gpt-5.1-codex-mini', '2025-11-13', withInstant, responsesOnly),
			...gptTargets(
				'gpt-5.2-2025-12-11',
				'2025-12-11',
				[
					...withInstant,
					['standard', 'apac'],
					['standard', 'us'],
					['fast', 'global'],
					['fast', 'us']
				],
				{ model: 'gpt-5.2', pro: false }
			),
			...gptTargets('gpt-5.2-codex', '2026-01-14', withInstant, responsesOnly),
			...gptTargets(
				'gpt-5.3-codex',
				'2026-02-24',
				[...withInstant, ['standard', 'apac'], ['standard', 'us']],
				responsesOnly
			),
			...gptTargets('gpt-5.4-2026-03-05', '2026-03-05', gpt54Nodes, {
				model: 'gpt-5.4',
				pro: false
			}),
			...gptTargets('gpt-5.4-mini-2026-03-17', '2026-03-17', gpt54Nodes, {
				model: 'gpt-5.4-mini',
				pro: false
			}),
			...gptTargets('gpt-5.4-nano-2026-03-17', '2026-03-17', standardNodes, {
				model: 'gpt-5.4-nano',
				pro: false
			}),
			...gptTargets('gpt-5.4-pro-2026-03-05', '2026-03-05', withInstant, {
				...responsesOnly,
				model: 'gpt-5.4-pro'
			}),
			...gptTargets(
				'gpt-5.5-2026-04-23',
				'2026-04-24',
				[...standardNodes, ['standard', 'apac'], ['fast', 'global'], ['fast', 'us']],
				{ model: 'gpt-5.5', pro: false }
			),
			...gptTargets('gpt-5.6-luna', '2026-07-09', [
				...standardNodes,
				['standard', 'apac'],
				['flex', 'global']
			]),
			...gptTargets('gpt-5.6-sol', '2026-07-09', [
				...standardNodes,
				['standard', 'apac'],
				['standard', 'au'],
				['flex', 'global'],
				['fast', 'global']
			]),
			...gptTargets('gpt-5.6-terra', '2026-07-09', [
				...standardNodes,
				['standard', 'apac'],
				['flex', 'global'],
				['fast', 'global']
			]),
			...gptTargets('gpt-6-astra', '2026-09-03', [...standardNodes, ['flex', 'global']]),
			...gptTargets('gpt-6-luna', '2026-09-22', [
				...standardNodes,
				['standard', 'apac'],
				['flex', 'global']
			]),
			...gptTargets('gpt-6-sol', '2026-09-22', [
				...standardNodes,
				['flex', 'global'],
				['fast', 'global'],
				['fast', 'us']
			]),
			...gptTargets('gpt-6.1-sol', '2026-09-29', [
				...standardNodes,
				['standard', 'apac'],
				['flex', 'global']
			]),
			...gptTargets('gpt-6.1-terra', '2026-10-26', [...standardNodes, ['standard', 'apac']]),
			...gptTargets(
				'gpt-6.2-astra',
				'2026-11-17',
				[...standardNodes, ['standard', 'apac'], ['flex', 'global']],
				{ pro: false }
			),
			...gptTargets(
				'gpt-6.2-sol',
				'2026-11-17',
				[...standardNodes, ['standard', 'apac'], ['flex', 'global']],
				{ pro: false }
			),
			...gptTargets('gpt-6.3-astra', '2026-12-11', [...standardNodes, ['standard', 'apac']], {
				pro: false
			}),
			// Azure Government offers GPT-5.1, the GPT-5.6 models and GPT-6.2 Sol in its own Data Zone.
			...[
				['gpt-5.1-2025-11-13', 'gpt-5.1', '2025-11-13'],
				['gpt-5.6-luna', 'gpt-5.6-luna', '2026-07-09'],
				['gpt-5.6-sol', 'gpt-5.6-sol', '2026-07-09'],
				['gpt-5.6-terra', 'gpt-5.6-terra', '2026-07-09'],
				['gpt-6.2-sol', 'gpt-6.2-sol', '2026-11-17']
			].map(([modelId, model, modelVersion]) => ({
				id: `azure-${modelId}-us-gov`,
				modelId,
				routeIds: ['azure-chat-completions', 'azure-responses'],
				hosting: 'microsoft',
				upstream: {
					deploymentType: 'data_zone_standard_us_gov',
					model,
					modelFormat: 'OpenAI',
					modelVersion
				}
			})),
			...otherTargets
		]
			.map((target) => ({ ...target, upstream: { serviceTier: 'standard', ...target.upstream } }))
			.sort((left, right) => left.id.localeCompare(right.id));
		const actual = azureDeployments()
			.map(([id, deployment]) => ({
				id,
				modelId: deployment.modelId,
				routeIds: Object.keys(deployment.routes).sort(),
				hosting: deployment.hosting,
				upstream: deployment.upstream
			}))
			.sort((left, right) => left.id.localeCompare(right.id));
		expect(actual).toEqual(expected);
		expect(new Set(actual.map(({ id }) => id)).size).toBe(actual.length);
	});

	test('keeps Azure BYOK-only and lists only its verified routes', () => {
		// Product names such as Azure OpenAI are not aliases; see the catalog alias rule.
		expect(catalog.graph.providers.azure).toEqual({
			// The Azure geographies that offer Foundry models, where a resource keeps data at rest.
			accountLocations: [
				...['AE', 'AT', 'AU', 'BE', 'BR', 'CA', 'CH', 'CL', 'DE', 'DK', 'ES', 'FI', 'FR', 'GB'],
				...['ID', 'IL', 'IN', 'IT', 'JP', 'KR', 'MX', 'MY', 'NO', 'NZ', 'PL', 'QA', 'SA', 'SE'],
				...['SG', 'TW', 'US', 'ZA', 'apac', 'europe']
			],
			// Microsoft's settings cover the models that Azure runs, and Anthropic's agreement its own.
			accountOptions: [
				{
					dataHandling: { retentionDays: 0, storageLocation: 'none', zeroDataRetention: true },
					grants: [],
					group: null,
					id: 'modified-abuse-monitoring',
					name: 'Modified abuse monitoring',
					routes: ['azure-chat-completions', 'azure-responses']
				},
				{
					dataHandling: {},
					grants: ['hipaa'],
					group: null,
					id: 'business-associate-agreement',
					name: 'Business associate agreement',
					routes: [
						'azure-batch-chat-completions',
						'azure-batch-responses',
						'azure-chat-completions',
						'azure-responses'
					]
				},
				// Anthropic's Legacy ZDR reaches no Fable or Mythos deployment, and Claude Opus 5.6 only
				// where Anthropic also confirmed it for that model. Each option retires with the last
				// deployment that it reaches.
				{
					dataHandling: { retentionDays: 0 },
					grants: [],
					group: 'data-retention',
					id: 'zero-data-retention',
					name: 'Anthropic legacy zero data retention',
					retirementDate: '2028-12-21',
					routes: ['azure-anthropic-messages']
				},
				{
					dataHandling: { retentionDays: 0 },
					grants: [],
					group: 'data-retention',
					id: 'claude-opus-5-6-zero-data-retention',
					name: 'Anthropic legacy zero data retention with Claude Opus 5.6',
					retirementDate: '2028-12-21',
					routes: ['azure-anthropic-messages']
				},
				{
					dataHandling: {},
					grants: ['hipaa'],
					group: null,
					id: 'anthropic-business-associate-agreement',
					name: 'Anthropic business associate agreement',
					routes: ['azure-anthropic-messages']
				},
				{
					dataHandling: {},
					grants: [],
					group: null,
					id: 'cyber-verification-program',
					name: 'Anthropic Cyber Verification Program',
					routes: ['azure-anthropic-messages']
				}
			],
			aliases: [],
			companyId: 'microsoft',
			headquarteredCountry: 'US',
			name: 'Azure',
			websiteUrl: 'https://azure.microsoft.com'
		});
		// Stogas serves Azure only with your own credential, and no batch route at all.
		expect(
			Object.fromEntries(
				Object.entries(catalog.graph.routes)
					.filter(([, route]) => route.providerId === 'azure')
					.map(([id, route]) => [id, [route.stogasByok, route.stogasManaged]])
			)
		).toEqual({
			'azure-anthropic-messages': [true, false],
			'azure-batch-chat-completions': [false, false],
			'azure-batch-responses': [false, false],
			'azure-chat-completions': [true, false],
			'azure-responses': [true, false]
		});
	});

	test('pins GPT prices and retirement for every Azure location, tier, and reasoning mode', () => {
		// Global input, cached input, and output prices; EU Data Zone price in tenths of Global;
		// retirement. US Data Zones cost 1.1 times Global, Asia Pacific Data Zones 1.2 times and
		// Standard in Australia 1.25 times. Microsoft prices 12-hour cache writes in EU Data Zones at
		// 1.2 times Global for every model. Microsoft's promotional prices of GPT-5.6 Sol ended with
		// December 31, 2026, but its meters for 12-hour cache writes, for long prompts at Fast and for
		// Australia kept them.
		const models = {
			'gpt-5.6-luna': [['0.2', '0.02', '1.2'], 11n, '2028-01-11'],
			'gpt-5.6-sol': [['5', '0.5', '30'], 11n, '2028-01-11'],
			'gpt-5.6-terra': [['2', '0.2', '12'], 11n, '2028-01-11'],
			'gpt-6-astra': [['10', '1', '50'], 12n, '2028-01-11'],
			'gpt-6-luna': [['0.1', '0.01', '0.5'], 12n, '2028-03-11'],
			'gpt-6-sol': [['2', '0.2', '10'], 12n, '2028-03-11'],
			'gpt-6.1-sol': [['2', '0.1', '10'], 12n, '2028-03-11'],
			'gpt-6.1-terra': [['1', '0.05', '5'], 12n, '2027-10-26']
		} as const;
		for (const [, deployment] of azureDeployments()) {
			if (!(deployment.modelId in models)) continue;
			const [rates, euTenths, retirement] = models[deployment.modelId as keyof typeof models];
			const { deploymentType, serviceTier } = deployment.upstream;
			// Azure Government charges 1.25 times the US Data Zone, has no cache write meter and
			// names no retirement, and its records list only the authorizations that name it.
			if (deploymentType === 'data_zone_standard_us_gov') {
				const { cached_input_tokens, input_tokens, output_tokens } = gptPricing(rates, 11n, 8n);
				expect(deployment.pricing).toEqual({ cached_input_tokens, input_tokens, output_tokens });
				expect(deployment.retirementDate).toBeNull();
				expect([deployment.stogasByok, deployment.stogasManaged]).toEqual([false, false]);
				expect(deployment.dataHandling).toMatchObject({
					certifications: ['fedramp-moderate', 'fedramp-high', 'dod-il2', 'dod-il4'],
					processingLocation: 'US',
					storageLocation: 'US'
				});
				for (const route of Object.values(deployment.routes))
					expect(route.capabilities.explicitPromptCaching).toBe(false);
				continue;
			}
			const regionHundredths =
				deploymentType === 'data_zone_standard_us'
					? 110n
					: deploymentType === 'data_zone_standard_apac'
						? 120n
						: deploymentType === 'regional_standard_au'
							? 125n
							: deploymentType === 'data_zone_standard_eu'
								? euTenths * 10n
								: 100n;
			const [tierNumerator, tierDenominator] =
				serviceTier === 'fast' ? [2n, 1n] : serviceTier === 'flex' ? [1n, 2n] : [1n, 1n];
			const longWriteHundredths =
				deploymentType === 'data_zone_standard_eu' ? 120n : regionHundredths;
			const priced = (global: readonly string[]) =>
				gptPricing(
					global,
					regionHundredths * tierNumerator,
					100n * tierDenominator,
					longWriteHundredths * tierNumerator
				);
			const regular = priced(rates);
			const promotional = priced(['4', '0.4', '20']);
			const keptPromotion = (meter: string, rateKey: string) =>
				deployment.modelId === 'gpt-5.6-sol' &&
				(meter === 'cache_write_12h_input_tokens' ||
					deploymentType === 'regional_standard_au' ||
					(serviceTier === 'fast' && rateKey === 'per_1m_tokens_context_gt_272k'));
			expect(deployment.pricing).toEqual(
				Object.fromEntries(
					Object.entries(regular).map(([meter, list]) => [
						meter,
						Object.fromEntries(
							Object.entries(list).map(([rateKey, price]) => [
								rateKey,
								keptPromotion(meter, rateKey)
									? promotional[meter as keyof typeof promotional][rateKey as keyof typeof list]
									: price
							])
						)
					])
				)
			);
			expect(deployment.retirementDate).toBe(retirement);
			expect(deployment.contextWindowTokens).toBe(1_050_000);
			expect(deployment.maxOutputTokens).toBe(128_000);
			expect(deployment.reasoningMaxTokens).toBeNull();
			expect(
				Object.fromEntries(
					Object.entries(deployment.routes).map(([routeId, route]) => [
						routeId,
						route.reasoningEfforts
					])
				)
			).toEqual(
				deployment.upstream.reasoningMode === 'pro'
					? { 'azure-responses': allReasoningEfforts }
					: {
							'azure-chat-completions': chatReasoningEfforts,
							'azure-responses': allReasoningEfforts
						}
			);
		}
	});

	test('prices the models before GPT-5.5 and gives them the windows that OpenAI does', () => {
		// Asia Pacific Data Zones cost 1.2 times Global, the US and EU Data Zones 1.1 times, and
		// Azure Government 1.25 times the US Data Zone.
		const zoneThousandths = (deploymentType: string) =>
			deploymentType === 'data_zone_standard_apac'
				? 1200n
				: deploymentType === 'data_zone_standard_us_gov'
					? 1375n
					: deploymentType.startsWith('data_zone_')
						? 1100n
						: 1000n;
		let compared = 0;
		for (const [, deployment] of azureDeployments()) {
			const { deploymentType, serviceTier } = deployment.upstream;
			const tier = deploymentType.includes('batch')
				? '-batch'
				: serviceTier === 'standard'
					? ''
					: `-${serviceTier}`;
			const openai = catalog.graph.deployments[`openai-${deployment.modelId}${tier}`];
			if (!/^gpt-5(?:-nano|\.[1-4])-/.test(deployment.modelId) || !openai) continue;
			const thousandths = zoneThousandths(deploymentType);
			expect(deployment.pricing).toEqual(
				Object.fromEntries(
					Object.entries(openai.pricing as Record<string, Record<string, string>>).map(
						([meter, rates]) => [
							meter,
							Object.fromEntries(
								Object.entries(rates).map(([key, value]) => [
									key,
									scaled(value, thousandths, 1000n)
								])
							)
						]
					)
				)
			);
			expect([
				deployment.contextWindowTokens,
				deployment.maxInputTokens,
				deployment.maxOutputTokens
			]).toEqual([openai.contextWindowTokens, openai.maxInputTokens, openai.maxOutputTokens]);
			compared++;
		}
		// Every deployment but the Codex models that OpenAI no longer serves.
		expect(compared).toBe(47);
	});

	test('pins the Codex models that OpenAI no longer serves and the end of each older model', () => {
		// Cached input, input and output, the same at each location.
		const prices: Record<string, string[]> = {
			'gpt-5.1-codex': ['0.125', '1.25', '10'],
			'gpt-5.1-codex-max': ['0.125', '1.25', '10'],
			'gpt-5.1-codex-mini': ['0.025', '0.25', '2'],
			'gpt-5.2-codex': ['0.175', '1.75', '14']
		};
		for (const [id, { modelId, pricing }] of azureDeployments())
			if (modelId in prices)
				expect([
					id,
					Object.values(pricing as Record<string, object>).flatMap(Object.values)
				]).toEqual([id, prices[modelId]]);
		const ends = {
			'gpt-5-nano-2025-08-07': '2027-02-09',
			'gpt-5.1-2025-11-13': '2027-07-13',
			'gpt-5.1-codex': '2027-05-15',
			'gpt-5.1-codex-max': '2027-05-18',
			'gpt-5.1-codex-mini': '2027-05-15',
			'gpt-5.2-2025-12-11': '2027-06-08',
			'gpt-5.2-codex': '2027-07-13',
			'gpt-5.3-codex': '2027-08-24',
			'claude-haiku-4-5': '2027-02-22',
			'claude-opus-4-5': '2027-02-22',
			'claude-opus-4-6': '2027-02-02',
			'claude-opus-4-7': '2027-04-06',
			'claude-opus-5': '2027-07-08',
			'claude-sonnet-4-6': '2027-02-10',
			'claude-sonnet-5': '2027-06-30',
			'deepseek-v3.2': '2027-11-02',
			'deepseek-v3.2-speciale': '2027-11-02',
			'deepseek-v4-flash-0731': '2027-03-06',
			'deepseek-v4-pro-0813': '2027-03-06',
			'deepseek-v4.1-flash-0910': '2027-03-06',
			'deepseek-v4.1-flash-1017': '2027-03-06',
			'grok-4.20-non-reasoning': '2027-04-06',
			'grok-4.20-reasoning': '2027-04-06',
			'grok-4.3': '2027-05-12',
			'kimi-k2.5': '2027-01-26',
			'kimi-k2.6': '2027-04-16',
			'kimi-k2.7-code': '2027-04-16',
			'muse-ember-1.1': '2027-03-18',
			'muse-spark-1.3': null,
			'muse-wonder-1.0': '2027-03-18'
		};
		expect(
			Object.fromEntries(
				azureDeployments().flatMap(([, { modelId, retirementDate }]) =>
					modelId in ends ? [[modelId, retirementDate]] : []
				)
			)
		).toEqual(ends);
	});

	test('pins GPT-5.5 prices, windows, and retirement for every location and tier', () => {
		for (const [, deployment] of azureDeployments()) {
			if (deployment.modelId !== 'gpt-5.5-2026-04-23') continue;
			// US and EU Data Zones cost 1.1 times Global, and the Asia Pacific Data Zone 1.2 times.
			const zoneTenths =
				deployment.upstream.deploymentType === 'data_zone_standard_apac'
					? 12n
					: deployment.upstream.deploymentType.startsWith('data_zone_standard_')
						? 11n
						: 10n;
			if (deployment.upstream.serviceTier === 'fast') {
				// Priority has short prompt meters only, at 2.5 times the Standard rates.
				const rate = (value: string) => ({
					per_1m_tokens: scaled(value, zoneTenths * 25n, 100n)
				});
				expect(deployment.pricing).toEqual({
					cached_input_tokens: rate('0.5'),
					input_tokens: rate('5'),
					output_tokens: rate('30')
				});
				expect(deployment.contextWindowTokens).toBe(272_000);
			} else {
				const { cached_input_tokens, input_tokens, output_tokens } = gptPricing(
					['5', '0.5', '30'],
					zoneTenths,
					10n
				);
				expect(deployment.pricing).toEqual({ cached_input_tokens, input_tokens, output_tokens });
				expect(deployment.contextWindowTokens).toBe(922_000);
			}
			expect(deployment.retirementDate).toBe('2027-10-26');
		}
	});

	test('pins Claude hosting, reasoning, model-specific retention, and prices separately', () => {
		// Input, output, and the divisor that gives the cache read price from the input price.
		const prices = {
			'claude-fable-5': ['10', '50', 10n],
			'claude-fable-5-1': ['10', '50', 40n],
			'claude-fable-5-2': ['8', '40', 40n],
			'claude-haiku-4-5': ['1', '5', 10n],
			'claude-haiku-5-5': ['0.1', '0.5', 10n],
			'claude-mythos-5': ['10', '50', 10n],
			'claude-mythos-5-1': ['10', '50', 40n],
			'claude-mythos-5-2': ['8', '40', 40n],
			'claude-opus-4-5': ['5', '25', 10n],
			'claude-opus-4-6': ['5', '25', 10n],
			'claude-opus-4-7': ['5', '25', 10n],
			'claude-opus-4-8': ['5', '25', 10n],
			'claude-opus-5': ['5', '25', 10n],
			'claude-opus-5-5': ['4', '20', 20n],
			'claude-opus-5-6': ['4', '20', 20n],
			'claude-sonnet-4-6': ['3', '15', 10n],
			'claude-sonnet-5': ['2', '10', 10n],
			'claude-sonnet-5-5': ['2', '10', 20n],
			'claude-sonnet-5-6': ['2', '10', 20n]
		} as const;
		for (const [, deployment] of azureDeployments()) {
			if (deployment.upstream.modelFormat !== 'Anthropic') continue;
			const [input, output, cacheReadDivisor] = prices[deployment.modelId as keyof typeof prices];
			// Azure sells Fast as a model whose name ends in -fast, at twice the standard rates.
			const fast = deployment.upstream.serviceTier === 'fast';
			expect(fast).toBe(deployment.upstream.model === `${deployment.modelId}-fast`);
			const route = deployment.routes['azure-anthropic-messages'];
			expect(route.hostedTools.web_search.pricing).toEqual({
				anthropic_web_search_calls: { per_1k_calls: '10' }
			});
			expect(deployment.pricing).toEqual(
				claudePricing(fast ? scaled(input, 2n) : input, fast ? scaled(output, 2n) : output, {
					dataZone: deployment.upstream.deploymentType === 'data_zone_standard_us',
					cacheReadDivisor,
					// Haiku 5.5 charges five times every rate once the prompt is over 100K tokens.
					longPromptMultiplier: deployment.modelId === 'claude-haiku-5-5' ? 5n : undefined
				})
			);
			// Anthropic operates Claude on both hostings under its own retention terms, so it also
			// receives what Microsoft's systems run.
			expect(deployment.dataHandling.retentionDays).toBe(30);
			expect(deployment.dataHandling.sharedWith).toEqual(
				deployment.hosting === 'anthropic' ? [] : ['anthropic']
			);
			// Foundry offers no max effort for Claude Fable and Mythos.
			const fableOrMythos = /^claude-(?:fable|mythos)-/.test(deployment.modelId);
			expect(route.reasoningEfforts.includes('max')).toBe(
				!fableOrMythos && catalog.graph.models[deployment.modelId].reasoningEfforts.includes('max')
			);
		}
	});

	test('states an isolated prompt cache only for the OpenAI and Anthropic formats', () => {
		// Microsoft states it for its OpenAI models and Anthropic for Claude, and nothing for the
		// other formats, gpt-oss among them.
		const formats = new Set<string>();
		for (const [, deployment] of azureDeployments()) {
			const format = deployment.upstream.modelFormat;
			formats.add(format);
			expect(deployment.dataHandling.isolatedPromptCache).toBe(
				format === 'OpenAI' || format === 'Anthropic'
			);
		}
		expect([...formats]).toEqual(
			expect.arrayContaining(['Anthropic', 'OpenAI', 'OpenAI-OSS', 'xAI'])
		);
	});

	test('pins all non-GPT and non-Claude token prices', () => {
		const expected = {
			'azure-deepseek-v4-flash-0423': ['0.19', '0.028', '0.51'],
			'azure-deepseek-v4-flash-0423-eu': ['0.21', '0.031', '0.56'],
			'azure-deepseek-v4-flash-0423-us': ['0.21', '0.031', '0.56'],
			'azure-deepseek-v4-flash-0731': ['0.44', '0.014', '1.32'],
			'azure-deepseek-v4-pro-0423': ['1.74', '0.145', '3.48'],
			'azure-deepseek-v4-pro-0423-us': ['1.91', '0.16', '3.83'],
			'azure-deepseek-v4.1-flash-0910': ['0.3', '0.006', '1.2'],
			'azure-deepseek-v4.1-flash-1017': ['0.3', '0.006', '1.2'],
			'azure-grok-4.3-v1': ['1.25', '0.2', '2.5'],
			'azure-grok-4.3-v1-us': ['1.375', '0.22', '2.75'],
			'azure-grok-4.6-v1': ['2', '0.5', '6'],
			'azure-kimi-k2.5-v1': ['0.6', '0.1', '3'],
			'azure-kimi-k2.6': ['0.95', '0.16', '4'],
			'azure-kimi-k2.7-code': ['0.95', '0.19', '4'],
			'azure-kimi-k3.1-pro': ['2.3', '0.23', '11.5'],
			'azure-minimax-m3-v1-fireworks-hosted-us': ['0.33', '0.066', '1.32'],
			'azure-mistral-large-4-v1': ['0.7', '0.07', '2.1'],
			'azure-mistral-large-4-v1-eu': ['0.84', '0.084', '2.52'],
			'azure-mistral-large-4-v1-us': ['0.77', '0.077', '2.31']
		} as const;
		const deployments = catalog.graph.deployments;
		for (const [id, [input, cached, output]] of Object.entries(expected)) {
			expect(deployments[id as keyof typeof deployments].pricing).toEqual({
				cached_input_tokens: { per_1m_tokens: cached },
				input_tokens: { per_1m_tokens: input },
				output_tokens: { per_1m_tokens: output }
			});
		}
		// Azure publishes no cached input meter for gpt-oss-120b, and sells each version at the same
		// meters.
		for (const version of ['1', '2', '3', '4']) {
			expect(
				deployments[`azure-gpt-oss-120b-v${version}` as keyof typeof deployments].pricing
			).toEqual({
				input_tokens: { per_1m_tokens: '0.15' },
				output_tokens: { per_1m_tokens: '0.6' }
			});
			expect(
				deployments[`azure-gpt-oss-120b-v${version}-us` as keyof typeof deployments].pricing
			).toEqual({
				input_tokens: { per_1m_tokens: '0.165' },
				output_tokens: { per_1m_tokens: '0.66' }
			});
		}
		// Nor for DeepSeek V3.2, Grok 4.20, Mistral Large 3 and Mistral Medium 3.5.
		for (const [id, input, output] of [
			['azure-deepseek-v3.2-speciale-v1', '0.58', '1.68'],
			['azure-deepseek-v3.2-v1', '0.58', '1.68'],
			['azure-grok-4.20-non-reasoning-v1', '1.25', '2.5'],
			['azure-grok-4.20-non-reasoning-v1-us', '1.375', '2.75'],
			['azure-grok-4.20-reasoning-v1', '1.25', '2.5'],
			['azure-grok-4.20-reasoning-v1-us', '1.375', '2.75'],
			['azure-mistral-large-2512-v1', '0.5', '1.5'],
			['azure-mistral-large-2512-v1-eu', '0.55', '1.65'],
			['azure-mistral-large-2512-v1-us', '0.55', '1.65'],
			['azure-mistral-medium-3-5-v1', '1.5', '7.5'],
			['azure-mistral-medium-3-5-v1-eu', '1.65', '8.25'],
			['azure-mistral-medium-3-5-v1-us', '1.65', '8.25']
		] as const) {
			expect(deployments[id].pricing).toEqual({
				input_tokens: { per_1m_tokens: input },
				output_tokens: { per_1m_tokens: output }
			});
		}
		// Azure offers these models without a price, so Stogas serves none of them.
		expect(
			azureDeployments()
				.filter(([, { pricing }]) => pricing === null)
				.map(([id, { stogasByok, stogasManaged }]) => [id, stogasByok, stogasManaged])
		).toEqual(
			[
				'azure-deepseek-v4-pro-0813',
				'azure-gpt-6.2-sol-us-gov',
				'azure-muse-ember-1.1-v1',
				'azure-muse-spark-1.3-v1',
				'azure-muse-wonder-1.0-v1'
			].map((id) => [id, false, false])
		);
		// Grok 4.7 bills every token of a prompt above 200,000 tokens at twice the rate.
		for (const [id, [input, cached, output]] of [
			['azure-grok-4.7-v1', ['2', '0.5', '6']],
			['azure-grok-4.7-v1-us', ['2.2', '0.55', '6.6']]
		] as const) {
			const twice = (rate: string) => String(Number(rate) * 2);
			expect(deployments[id].pricing).toEqual({
				cached_input_tokens: {
					per_1m_tokens: cached,
					per_1m_tokens_context_gt_200k: twice(cached)
				},
				input_tokens: { per_1m_tokens: input, per_1m_tokens_context_gt_200k: twice(input) },
				output_tokens: { per_1m_tokens: output, per_1m_tokens_context_gt_200k: twice(output) }
			});
		}
	});

	test("states custom tools only for OpenAI's models", () => {
		const others = Object.entries(catalog.graph.deployments)
			.filter(([, deployment]) => catalog.graph.models[deployment.modelId].authorId !== 'openai')
			.filter(([, deployment]) =>
				Object.values(deployment.routes).some(
					(route) => (route as { capabilities: { customTools: boolean } }).capabilities.customTools
				)
			);
		expect(others.map(([id]) => id)).toEqual([]);
	});

	// Microsoft's price list has a meter of its own for a file search in a Data Zone of the EU or the
	// US, one for global deployments in every region, and none in Azure Government.
	test("prices a file search by the deployment's type", () => {
		const prices: Record<string, string | undefined> = {
			global_standard: '2.5',
			instant: '2.5',
			data_zone_standard_apac: '2.5',
			regional_standard_au: '2.5',
			data_zone_standard_eu: '2.75',
			data_zone_standard_us: '2.75'
		};
		const seen = new Set<string>();
		for (const [id, deployment] of azureDeployments()) {
			const offer = deployment.routes['azure-responses']?.hostedTools?.file_search;
			if (!offer) continue;
			const type = deployment.upstream.deploymentType!;
			seen.add(type);
			expect([id, offer.pricing]).toEqual([
				id,
				{ openai_responses_file_search_calls: { per_1k_calls: prices[type] } }
			]);
		}
		expect([...seen].sort()).toEqual(Object.keys(prices).sort());
	});

	test("prices Microsoft's web search for every GPT model on Responses, but in Azure Government", () => {
		for (const [id, deployment] of azureDeployments())
			for (const [routeId, route] of Object.entries(deployment.routes)) {
				if (routeId === 'azure-anthropic-messages') continue;
				const search = route.hostedTools?.web_search;
				const offered =
					routeId === 'azure-responses' &&
					deployment.upstream.deploymentType !== 'data_zone_standard_us_gov';
				expect([id, routeId, search?.pricing]).toEqual([
					id,
					routeId,
					offered ? { azure_web_search_calls: { per_1k_calls: '7' } } : undefined
				]);
				// Web IQ states no place and no retention.
				if (search)
					expect(search.dataHandling).toMatchObject({
						processingLocation: 'unknown',
						storageLocation: 'unknown',
						retentionDays: null,
						zeroDataRetention: false
					});
			}
	});

	test('offers modified abuse monitoring for the OpenAI models that Microsoft offers it for', () => {
		// Microsoft keeps it for models made available before January 15, 2027, offers it for none
		// after, and has not described what replaces it, so the retention of a later model is unknown.
		const { deployments, models } = catalogAt(catalog, Date.parse('2027-02-01T00:00:00Z'));
		const offered = new Set<string>();
		for (const [id, { modelId }] of azureDeployments()) {
			const model = models![modelId]!;
			if (model.authorId !== 'openai') continue;
			const { accountOptions, dataHandling } = deployments![id]!;
			const reaches = accountOptions.includes('modified-abuse-monitoring');
			if (reaches) offered.add(modelId);
			if (model.releaseDate >= '2027-01-15')
				expect([id, dataHandling.retentionDays, reaches]).toEqual([id, null, false]);
		}
		expect(offered).toContain('gpt-6.2-sol');
	});

	test('keeps public regions conservative and does not invent capacity-metered deployments', () => {
		// Microsoft's preview terms let it process and store data of these models in any country.
		const previews = new Set([
			'azure-deepseek-v4-flash-0731',
			'azure-deepseek-v4-pro-0813',
			'azure-deepseek-v4.1-flash-0910',
			'azure-deepseek-v4.1-flash-1017',
			'azure-grok-4.20-non-reasoning-v1',
			'azure-grok-4.20-non-reasoning-v1-us',
			'azure-grok-4.20-reasoning-v1',
			'azure-grok-4.20-reasoning-v1-us',
			'azure-grok-4.3-v1',
			'azure-grok-4.3-v1-us',
			'azure-kimi-k2.5-v1',
			'azure-kimi-k2.6',
			'azure-kimi-k2.7-code',
			'azure-mistral-large-4-v1-eu',
			'azure-mistral-large-4-v1-us',
			'azure-mistral-medium-3-5-v1-eu',
			'azure-mistral-medium-3-5-v1-us',
			'azure-muse-ember-1.1-v1',
			'azure-muse-spark-1.3-v1',
			'azure-muse-wonder-1.0-v1'
		]);
		for (const [id, deployment] of azureDeployments()) {
			const { accountOptions, dataHandling: handling } = deployment;
			for (const routeId of Object.keys(deployment.routes)) {
				// Modified abuse monitoring reaches no record under Microsoft's preview terms, which
				// leave retention unknown, as on Instant, Flex and preview models, and none that
				// another company runs.
				if (routeId === 'azure-chat-completions' || routeId === 'azure-responses')
					expect([id, accountOptions.includes('modified-abuse-monitoring')]).toEqual([
						id,
						handling.retentionDays !== null
					]);
				// An agreement reaches a record only where the record is eligible for what it grants.
				if (routeId !== 'azure-anthropic-messages')
					expect([id, accountOptions.includes('business-associate-agreement')]).toEqual([
						id,
						handling.certifications.includes('hipaa-eligible')
					]);
				// The preview terms leave out Microsoft's audits and its business associate agreement.
				if (
					previews.has(id) ||
					deployment.upstream.deploymentType === 'instant' ||
					deployment.upstream.serviceTier === 'flex'
				)
					expect([id, handling.certifications, accountOptions]).toEqual([id, [], []]);
				if (previews.has(id)) {
					expect(handling).toMatchObject({
						processingLocation: 'world',
						retentionDays: null,
						storageLocation: 'unknown',
						trainingUse: null
					});
					continue;
				}
				if (
					deployment.hosting === 'microsoft' &&
					deployment.upstream.deploymentType === 'data_zone_standard_us'
				) {
					expect(handling).toMatchObject({ processingLocation: 'US', storageLocation: 'US' });
				}
				if (
					deployment.hosting === 'microsoft' &&
					deployment.upstream.deploymentType === 'data_zone_standard_eu'
				) {
					expect(handling).toMatchObject({
						processingLocation: 'europe',
						storageLocation: 'europe'
					});
				}
				if (deployment.upstream.deploymentType === 'regional_standard_au') {
					expect(handling).toMatchObject({ processingLocation: 'AU', storageLocation: 'AU' });
				}
				if (deployment.hosting === 'fireworks') {
					expect(handling).toMatchObject({
						processingLocation: 'US',
						retentionDays: null,
						storageLocation: 'unknown',
						trainingUse: null
					});
				}
			}
		}
		const azureModelIds = new Set(azureDeployments().map(([, deployment]) => deployment.modelId));
		for (const modelId of [
			'gemma-4-31b',
			'gemma-4-26b-a4b',
			'nemotron-3-super',
			'nemotron-3-ultra'
		]) {
			expect(catalog.graph.models[modelId]).toBeDefined();
			expect(azureModelIds.has(modelId)).toBe(false);
		}
	});
});
