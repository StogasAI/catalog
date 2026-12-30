import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
	CATALOG_CHAINS_LIMIT,
	CATALOG_LIMIT,
	CATALOG_PART_LIMIT,
	CATALOG_ROOT_LIMIT,
	catalogFiles,
	stogasServes
} from '../source/scripts/catalog-files.mjs';
import { ancestorGroupIds } from '../source/scripts/model-groups.mjs';
import { countriesIn, placeIndex } from '../source/scripts/locations.mjs';
import { catalogAt } from '../source/scripts/schedule.mjs';
import { selectorKey as key } from '../source/scripts/selectors.mjs';
import {
	claudeCodeExecutionOffer,
	claudeMCPOffer,
	claudeWebFetchVersions,
	claudeWebSearchVersions
} from './cloud-claude';
import { catalog, catalogRoot } from './generated-catalog';

const graphNodeTypes = ['authors', 'models', 'providers', 'routes', 'deployments'] as const;
const rootBytes = readFileSync('generated/catalog.json');
const fileBytes = (sha512: string) => readFileSync(`generated/catalog.parts/${sha512}.json`);
const canonicalEffortOrder = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const canonicalEfforts = new Set(canonicalEffortOrder);
const reasoningValues = new Set(['unsupported', 'optional', 'required']);
// Exact decimal price scaled to an integer.
const coefficient = (value: string) => {
	const [whole, fraction = ''] = value.split('.');
	return BigInt(whole! + fraction.padEnd(36, '0'));
};

describe('compiled catalog', () => {
	test('holds every kind of record in one graph, which the root summarizes', () => {
		expect(Object.keys(catalog.graph).sort()).toEqual([...graphNodeTypes, 'groups'].sort());
		for (const [kind, records] of Object.entries(catalog.graph))
			expect(
				Object.keys(catalogRoot.summaries[kind as keyof typeof catalogRoot.summaries])
			).toEqual(Object.keys(records));
		expect(
			Object.fromEntries(
				graphNodeTypes.map((nodeType) => [nodeType, Object.keys(catalog.graph[nodeType]).length])
			)
		).toEqual({ authors: 20, models: 180, providers: 7, routes: 33, deployments: 1666 });
		expect(JSON.stringify(catalog)).not.toMatch(
			/providerOfferings|executionVariants|modelReleases|providerEndpoints|stogasEndpoints/
		);
	});

	test('names every file by its SHA-512 and size, within the limits', () => {
		expect(rootBytes.byteLength).toBeLessThanOrEqual(CATALOG_ROOT_LIMIT);
		let total = rootBytes.byteLength;
		for (const { sha512, size } of catalogFiles(catalogRoot)) {
			const bytes = fileBytes(sha512);
			expect(createHash('sha512').update(bytes).digest('hex')).toBe(sha512);
			expect(bytes.byteLength).toBe(size);
			total += size;
		}
		for (const { size } of catalogRoot.parts) expect(size).toBeLessThanOrEqual(CATALOG_PART_LIMIT);
		expect(catalogRoot.chains.size).toBeLessThanOrEqual(CATALOG_CHAINS_LIMIT);
		expect(total).toBeLessThanOrEqual(CATALOG_LIMIT);
	});

	test('resolves every graph reference without semantic inference from IDs', () => {
		for (const [modelId, model] of Object.entries(catalog.graph.models)) {
			expect(catalog.graph.authors[model.authorId]).toBeDefined();
			expect(modelId).not.toBe('');
		}
		for (const [routeId, route] of Object.entries(catalog.graph.routes)) {
			expect(catalog.graph.providers[route.providerId]).toBeDefined();
			expect(route.acceptedInterfaces.length).toBeGreaterThan(0);
			expect(routeId).not.toBe('');
		}
		for (const deployment of Object.values(catalog.graph.deployments)) {
			expect(catalog.graph.models[deployment.modelId]).toBeDefined();
			expect(Object.keys(deployment.routes).length).toBeGreaterThan(0);
			expect(deployment.upstream.model).not.toBe('');
			for (const routeId of Object.keys(deployment.routes)) {
				expect(catalog.graph.routes[routeId]).toBeDefined();
			}
		}
	});

	test('keeps Azure request selectors independent from canonical model IDs', () => {
		const selectors = Object.fromEntries(
			Object.entries(catalog.graph.deployments)
				.filter(([, deployment]) =>
					Object.keys(deployment.routes).some((routeId) => routeId.startsWith('azure-'))
				)
				.map(([id, deployment]) => [id, deployment.upstream.model])
		);
		expect(Object.keys(selectors)).toHaveLength(265);
		expect(selectors).toMatchObject({
			'azure-claude-haiku-4-5-anthropic-hosted': 'claude-haiku-4-5',
			'azure-claude-opus-5-5-v2': 'claude-opus-5-5',
			'azure-claude-opus-5-5-v1-anthropic-hosted': 'claude-opus-5-5',
			'azure-deepseek-v4-flash-0423-eu': 'DeepSeek-V4-Flash',
			'azure-deepseek-v4-pro-0423': 'DeepSeek-V4-Pro',
			'azure-deepseek-v4.1-flash-0910': 'DeepSeek-V4.1-Flash',
			'azure-gpt-5.6-luna-instant': 'gpt-5.6-luna',
			'azure-gpt-5.6-sol-fast': 'gpt-5.6-sol',
			'azure-gpt-5.6-sol-pro-fast': 'gpt-5.6-sol',
			'azure-gpt-5.6-terra-us': 'gpt-5.6-terra',
			'azure-gpt-6-astra-pro-flex': 'gpt-6-astra',
			'azure-gpt-6-sol-pro-fast-us': 'gpt-6-sol',
			'azure-gpt-oss-120b-v4-us': 'gpt-oss-120b',
			'azure-minimax-m3-v1-fireworks-hosted-us': 'FW-MiniMax-M3'
		});
	});

	test('keeps each name to one model and one group', () => {
		const selectors = new Set<string>();
		for (const [modelId, model] of Object.entries(catalog.graph.models)) {
			for (const selector of [modelId, ...model.aliases]) {
				expect(selector).not.toContain('/');
				expect(selectors.has(key(selector))).toBe(false);
				selectors.add(key(selector));
			}
		}
		const groups = new Set(Object.keys(catalog.graph.groups).map(key));
		expect(groups.size).toBe(Object.keys(catalog.graph.groups).length);
		expect(catalog.graph.models['claude-haiku-4-5'].aliases).toEqual(['claude-haiku-4-5-20251001']);
		// Other gateways write Claude models version first, which the ID itself matches.
		expect(selectors.has(key('claude-4.5-haiku'))).toBe(true);
		// OpenAI's aliases name the model that its API serves under them, beside the groups.
		expect(catalog.graph.models['gpt-5.6-sol'].aliases).toEqual(['gpt-5.6']);
		expect(catalog.graph.models['gpt-5.5-2026-04-23'].aliases).toEqual(['gpt-5.5']);
		expect(groups.has(key('gpt-5.6')) && groups.has(key('gpt-5.5'))).toBe(true);
		// OpenAI has no gpt-6 model, so the GPT-6 group takes `group:`.
		expect(selectors.has('gpt-6')).toBe(false);
		expect(groups.has('gpt-6')).toBe(true);
		expect(selectors.has('claude-haiku-latest')).toBe(false);
		// A model names its own groups, and readers add their ancestors.
		expect(catalog.graph.models['claude-haiku-4-5'].groupIds).toEqual(['claude-4', 'claude-haiku']);
		expect(
			ancestorGroupIds(catalog.graph.groups, catalog.graph.models['claude-haiku-4-5'].groupIds)
		).toEqual(['claude', 'claude-4', 'claude-haiku']);
		expect(selectors.size).toBeGreaterThan(50);
		expect(catalog).not.toHaveProperty('aliases');
		expect(catalog.graph.authors.deepseek.aliases).toEqual(['deepseek-ai']);
		expect(catalog.graph.providers['google-cloud'].aliases).toEqual(['gcp']);
	});

	test('keeps models that their providers retired, with the dates that the providers gave', () => {
		expect(catalog.graph.deployments['anthropic-claude-opus-4-6'].retirementDate).toBeNull();
		// Retired before this catalog, retiring within weeks or months, and a model whose every
		// deployment has a date, so the model, and a group that holds only such models, retire with
		// the last of them.
		for (const [deploymentId, date] of [
			['openai-gpt-4o-search-preview-2025-03-11', '2026-07-23'],
			['openai-gpt-4o-mini-search-preview-2025-03-11', '2026-07-23'],
			['anthropic-claude-opus-4-1', '2026-08-05'],
			['anthropic-claude-sonnet-4-5', '2026-11-30'],
			['openai-gpt-5-nano-2025-08-07', '2026-12-11'],
			['openai-gpt-5-nano-2025-08-07-batch', '2026-12-11'],
			['azure-gpt-5-nano-2025-08-07', '2027-02-09'],
			['google-cloud-gemini-3.7-flash', '2027-01-28'],
			['aws-gemma-3-4b-us', '2027-03-30']
		])
			expect(catalog.graph.deployments[deploymentId].retirementDate).toBe(date);
		const { groups, models } = catalogRoot.summaries;
		expect(models['claude-opus-4-1'].retirementDate).toBe('2026-08-05');
		expect(models['gpt-5-nano-2025-08-07'].retirementDate).toBe('2027-02-09');
		expect(models['kimi-k3']).not.toHaveProperty('retirementDate');
		expect(groups['gpt-4o'].retirementDate).toBe('2026-07-23');
		expect(groups['gemma-3'].retirementDate).toBe('2027-03-30');
		expect(groups['claude-opus']).not.toHaveProperty('retirementDate');
		for (const deployment of Object.values(catalog.graph.deployments))
			expect(deployment).toHaveProperty('retirementDate');
	});

	test('materializes runtime admission and billing facts', () => {
		for (const model of Object.values(catalog.graph.models)) {
			expect(reasoningValues.has(model.reasoning)).toBe(true);
			expect(Array.isArray(model.reasoningEfforts)).toBe(true);
			expect(model).toHaveProperty('reasoningMaxTokens');
			expect(model.reasoningEfforts).toEqual(
				model.reasoningEfforts.toSorted(
					(left, right) => canonicalEffortOrder.indexOf(left) - canonicalEffortOrder.indexOf(right)
				)
			);
			if (model.reasoningMaxTokens) {
				expect(model.reasoningMaxTokens.minimum).toBeGreaterThan(0);
				expect(model.reasoningMaxTokens.maximum).toBeGreaterThanOrEqual(
					model.reasoningMaxTokens.minimum
				);
				expect(model.reasoningMaxTokens.maximum).toBeLessThan(model.maxOutputTokens);
			}
		}
		for (const deployment of Object.values(catalog.graph.deployments)) {
			expect(reasoningValues.has(deployment.reasoning)).toBe(true);
			expect(deployment.contextWindowTokens).toBeGreaterThan(0);
			expect(deployment.maxInputTokens).toBeGreaterThan(0);
			expect(deployment.maxInputTokens).toBeLessThanOrEqual(deployment.contextWindowTokens);
			expect(deployment.maxOutputTokens).toBeGreaterThan(0);
			expect(deployment.maxOutputTokens).toBeLessThanOrEqual(deployment.contextWindowTokens);
			expect(deployment.outputModalities.length).toBeGreaterThan(0);
			for (const route of Object.values(deployment.routes)) {
				expect(route.inputModalities[0]).toBe('text');
				for (const effort of route.reasoningEfforts) {
					expect(canonicalEfforts.has(effort)).toBe(true);
				}
				expect(route.reasoningEfforts).toEqual(
					route.reasoningEfforts.toSorted(
						(left, right) =>
							canonicalEffortOrder.indexOf(left) - canonicalEffortOrder.indexOf(right)
					)
				);
			}
			expect(deployment).toHaveProperty('reasoningMaxTokens');
			if (deployment.reasoningMaxTokens) {
				expect(deployment.reasoningMaxTokens.minimum).toBeGreaterThan(0);
				expect(deployment.reasoningMaxTokens.maximum).toBeGreaterThanOrEqual(
					deployment.reasoningMaxTokens.minimum
				);
				expect(deployment.reasoningMaxTokens.maximum).toBeLessThan(deployment.maxOutputTokens);
			}
			if (Object.hasOwn(deployment.routes, 'chutes-chat-completions-tee')) {
				expect(deployment.upstream.gpuCount).toBeGreaterThanOrEqual(1);
				expect(deployment.upstream.gpuCount).toBeLessThanOrEqual(8);
			}
		}
	});

	test('keeps canonical reasoning facts separate from deployment limits', () => {
		expect(catalog.graph.models['glm-5.2']).toMatchObject({
			reasoning: 'optional',
			reasoningEfforts: ['high', 'max'],
			reasoningMaxTokens: null
		});
		expect(catalog.graph.deployments['chutes-glm-5.2']).toMatchObject({
			reasoning: 'optional',
			reasoningMaxTokens: null,
			routes: { 'chutes-chat-completions-tee': { reasoningEfforts: ['high', 'max'] } }
		});
		expect(catalog.graph.deployments['anthropic-claude-opus-4-6']).toMatchObject({
			reasoningMaxTokens: { maximum: 127999, minimum: 1024 }
		});
		expect(catalog.graph.models['nemotron-3-nano-omni-30b']).toMatchObject({
			reasoning: 'optional',
			reasoningEfforts: [],
			reasoningMaxTokens: { maximum: 32768, minimum: 1 }
		});
	});

	test('keeps the model window and inputs, and the limits and efforts that a deployment serves', () => {
		expect(catalog.graph.models['gemma-4-26b-a4b']).toMatchObject({
			inputModalities: ['text', 'image', 'video'],
			reasoning: 'optional',
			reasoningEfforts: []
		});
		expect(catalog.graph.models['gemma-4-31b']).toMatchObject({
			inputModalities: ['text', 'image', 'video'],
			reasoningEfforts: []
		});
		// The Chutes route carries only text, whatever the model accepts.
		expect(catalog.graph.deployments['chutes-gemma-4-31b']).toMatchObject({
			contextWindowTokens: 131072,
			maxOutputTokens: 65536,
			routes: { 'chutes-chat-completions-tee': { inputModalities: ['text'] } }
		});
		// Chutes served fewer efforts and output tokens than the model has, and Azure serves every
		// effort and rounds the output limit down.
		expect(catalog.graph.models['deepseek-v4-flash-0731']).toMatchObject({
			maxOutputTokens: 393_216,
			name: 'DeepSeek V4 Flash 0731',
			reasoningEfforts: ['low', 'high', 'max']
		});
		expect(catalog.graph.deployments['chutes-deepseek-v4-flash-0731']).toMatchObject({
			maxOutputTokens: 131_072,
			routes: { 'chutes-chat-completions-tee': { reasoningEfforts: ['high', 'max'] } }
		});
		expect(catalog.graph.deployments['azure-deepseek-v4-flash-0731']).toMatchObject({
			maxOutputTokens: 384_000,
			routes: { 'azure-chat-completions': { reasoningEfforts: ['low', 'high', 'max'] } }
		});
		expect(catalog.graph.models['mistral-nemo-instruct-2407']).toMatchObject({
			groupIds: ['mistral'],
			knowledgeCutoff: null,
			name: 'Mistral NeMo Instruct 2407'
		});
		// The author's window stays on the model, and its output limit is the one that its only
		// deployment serves.
		for (const [modelId, contextWindowTokens, maxOutputTokens] of [
			['qwen3-32b', 131_072, 32_768],
			['qwen3.5-27b', 1_010_000, 262_144],
			['qwen3.5-397b-a17b', 1_010_000, 65_536],
			['qwen3.6-27b', 1_010_000, 65_536],
			['qwen3.8-27b', 1_000_000, 65_536]
		] as const) {
			expect(catalog.graph.models[modelId]).toMatchObject({ contextWindowTokens, maxOutputTokens });
		}
		for (const deploymentId of [
			'chutes-qwen3.5-397b-a17b',
			'chutes-qwen3.6-27b',
			'chutes-qwen3.8-27b'
		]) {
			expect(catalog.graph.deployments[deploymentId]).toMatchObject({
				contextWindowTokens: 262_144,
				maxOutputTokens: 65_536
			});
		}
		for (const modelId of ['nemotron-3-super', 'nemotron-3-ultra']) {
			expect(catalog.graph.models[modelId]).toMatchObject({
				reasoning: 'optional',
				reasoningEfforts: []
			});
		}
		expect(catalog.graph.models['gpt-oss-120b'].knowledgeCutoff).toBe('2024-06-01');
	});

	test('states how content is handled on each deployment, and on no other record', () => {
		const { authors, deployments, groups, models, providers, routes } = catalog.graph;
		for (const kind of [authors, groups, models, providers, routes])
			for (const [id, record] of Object.entries(kind))
				expect(record, id).not.toHaveProperty('dataHandling');
		const dataHandlingFields = [
			'certifications',
			'endToEndEncrypted',
			'isolatedPromptCache',
			'processingLocation',
			'retentionDays',
			'sharedWith',
			'storageLocation',
			'tee',
			'teeVerified',
			'trainingUse',
			'zeroDataRetention'
		];
		for (const { dataHandling, routes: served } of Object.values(deployments)) {
			expect(Object.keys(dataHandling).sort()).toEqual(dataHandlingFields);
			expect(dataHandling.teeVerified && !dataHandling.tee).toBe(false);
			// Every route of an offer gives it these terms, so no route repeats them.
			for (const route of Object.values(served)) expect(route).not.toHaveProperty('dataHandling');
		}
		expect(catalog).not.toHaveProperty('evidence');
	});

	test('publishes every known model release and only disclosed knowledge cutoffs', () => {
		const undated = [];
		for (const [modelId, model] of Object.entries(catalog.graph.models)) {
			if (model.releaseDate === null) undated.push(modelId);
			else expect(model.releaseDate, `${modelId} releaseDate`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(
				model.knowledgeCutoff === null || /^\d{4}-\d{2}-\d{2}$/.test(String(model.knowledgeCutoff)),
				`${modelId} knowledgeCutoff`
			).toBe(true);
		}
		// Their authors date neither.
		expect(undated).toEqual(['gpt-6.2-astra-law', 'gpt-6.3-astra-law', 'grok-4.3']);
		expect(catalog.graph.models['gemma-4-31b']).toMatchObject({
			knowledgeCutoff: '2025-01-01',
			releaseDate: '2026-04-02'
		});
	});

	test('links each version to the one before it and derives the ones after it', () => {
		const { models } = catalog.graph;
		expect(models['claude-opus-5']).toMatchObject({
			succeeds: 'claude-opus-4-8',
			successorIds: ['claude-opus-5-5'],
			weightsUrl: null
		});
		expect(models['claude-opus-4-1']).toMatchObject({ succeeds: null });
		expect(models['kimi-k3']).toMatchObject({
			succeeds: 'kimi-k2.6',
			successorIds: ['kimi-k3.1-pro'],
			weightsUrl: 'https://huggingface.co/moonshotai/Kimi-K3'
		});
		for (const [modelId, model] of Object.entries(models)) {
			expect(model.weightsUrl !== null, `${modelId} weightsUrl`).toBe(
				model.openWeights && !modelId.endsWith('-unversioned')
			);
			for (const successorId of model.successorIds)
				expect(models[successorId]!.succeeds, successorId).toBe(modelId);
		}
	});

	test('names each model that another one was made from, and whose weights it so contains', () => {
		const { deployments, models } = catalog.graph;
		const made = Object.entries(models).filter(([, { baseModelIds }]) => baseModelIds.length);
		const [open, closed] = [true, false].map((state) =>
			Object.fromEntries(
				made
					.filter(([, { openWeights }]) => openWeights === state)
					.map(([id, { baseModelIds }]) => [id, baseModelIds.join(', ')])
			)
		);
		expect(open).toEqual({
			'affine-i-9b': 'mimo-v2.6-distill-qwen-9b, qwen3.5-9b',
			'deepseek-v4.1-flash-1017-uncensored-dealignai': 'deepseek-v4.1-flash-1017',
			'deepseek-v4.1-flash-1214-uncensored-dealignai': 'deepseek-v4.1-flash-1214',
			'gemma-4-31b-it-heretic-coder3101': 'gemma-4-31b',
			'glm-5.3-flash-uncensored-dealignai': 'glm-5.3-flash',
			'gpt-oss-safeguard-120b': 'gpt-oss-120b',
			'gpt-oss-safeguard-20b': 'gpt-oss-20b',
			'mimo-v2.6-distill-qwen-9b': 'qwen3.5-9b',
			'qwen3.8-27b-uncensored-orcarouter': 'qwen3.8-27b'
		});
		expect(closed).toEqual({
			'gemini-3.1-pro-preview-customtools': 'gemini-3.1-pro-preview',
			'gemini-3.8-flash-cyber': 'gemini-3.8-flash',
			'gemini-4-argon-cyber-permissive': 'gemini-4-argon',
			'gemini-4-carbon-cyber-permissive': 'gemini-4-carbon',
			'gemini-4-neon-cyber-permissive': 'gemini-4-neon',
			'gemini-helium-cyber-permissive': 'gemini-helium',
			'gemini-robotics-er-2-preview': 'gemini-3.5-flash',
			'gpt-5.1-codex': 'gpt-5.1-2025-11-13',
			'gpt-5.1-codex-max': 'gpt-5.1-codex, gpt-5.1-2025-11-13',
			'gpt-5.2-codex': 'gpt-5.2-2025-12-11',
			'gpt-5.4-pro-2026-03-05': 'gpt-5.4-2026-03-05',
			'gpt-5.5-pro-2026-04-23': 'gpt-5.5-2026-04-23',
			'gpt-6-astra-healthcare': 'gpt-6-astra',
			'gpt-6-astra-law': 'gpt-6-astra',
			'gpt-6-luna-healthcare': 'gpt-6-luna',
			'gpt-6.1-sol-healthcare': 'gpt-6.1-sol',
			'gpt-6.1-terra-healthcare': 'gpt-6.1-terra',
			'gpt-6.2-astra-healthcare': 'gpt-6.2-astra',
			'gpt-6.2-astra-law': 'gpt-6.2-astra',
			'gpt-6.2-sol-healthcare': 'gpt-6.2-sol',
			'gpt-6.3-astra-healthcare': 'gpt-6.3-astra',
			'gpt-6.3-astra-law': 'gpt-6.3-astra',
			'gpt-daybreak-blue-5.6-sol': 'gpt-5.6-sol',
			'gpt-daybreak-blue-6-luna': 'gpt-6-luna',
			'gpt-daybreak-blue-6-sol': 'gpt-6-sol'
		});
		expect(made.filter(([, { refusalsRemoved }]) => refusalsRemoved).map(([id]) => id)).toEqual([
			'deepseek-v4.1-flash-1017-uncensored-dealignai',
			'deepseek-v4.1-flash-1214-uncensored-dealignai',
			'gemma-4-31b-it-heretic-coder3101',
			'glm-5.3-flash-uncensored-dealignai',
			'qwen3.8-27b-uncensored-orcarouter'
		]);
		// Affine names no country, and a rule about the origin of weights still finds China.
		expect(models['affine-i-9b']).toMatchObject({
			originAuthorIds: ['affine', 'alibaba', 'xiaomi'],
			originCountries: ['CN', 'unknown']
		});
		// The original can be a model that no listed provider serves.
		expect(models['glm-5.3-flash']).toMatchObject({
			authorId: 'z-ai',
			derivedModelIds: ['glm-5.3-flash-uncensored-dealignai'],
			refusalsRemoved: false
		});
		expect(Object.values(deployments).some(({ modelId }) => modelId === 'glm-5.3-flash')).toBe(
			false
		);
	});

	test('keeps GPT-5.6 release dates separate from provider checkpoint selectors', () => {
		for (const tier of ['luna', 'sol', 'terra'] as const) {
			const modelId = `gpt-5.6-${tier}`;
			expect(catalog.graph.models[modelId]).toMatchObject({
				releaseDate: '2026-07-09',
				snapshot: null
			});
			for (const deployment of Object.values(catalog.graph.deployments)) {
				if (deployment.modelId !== modelId) continue;
				if (!Object.keys(deployment.routes).some((routeId) => routeId.startsWith('openai-')))
					continue;
				expect(deployment.upstream.model).toBe(modelId);
			}
		}
		expect(catalog.graph.deployments['openai-gpt-5.5-2026-04-23']).toMatchObject({
			upstream: { model: 'gpt-5.5-2026-04-23' }
		});
		expect(catalog.graph.models['gpt-5.5-2026-04-23'].snapshot).toBe('2026-04-23');
	});

	test('keeps Anthropic selection literal and its guarantee normalized', () => {
		const deployment = catalog.graph.deployments['anthropic-claude-opus-5-5-fast-us'];
		expect(Object.keys(deployment.routes)).toEqual(['anthropic-messages']);
		expect(deployment.hosting).toBe('anthropic');
		expect(deployment.upstream).toEqual({
			inferenceGeo: 'us',
			model: 'claude-opus-5-5',
			serviceTier: 'fast'
		});
		expect(
			catalog.graph.deployments['anthropic-claude-opus-5-5-fast-us'].dataHandling.processingLocation
		).toBe('US');
	});

	test('enumerates current first-party Anthropic models and only supported variants', () => {
		const expectedActiveModels = [
			'claude-fable-5',
			'claude-fable-5-1',
			'claude-fable-5-2',
			'claude-haiku-4-5',
			'claude-haiku-5-5',
			'claude-mythos-5',
			'claude-mythos-5-1',
			'claude-mythos-5-2',
			'claude-opus-4-6',
			'claude-opus-4-7',
			'claude-opus-4-8',
			'claude-opus-5',
			'claude-opus-5-5',
			'claude-opus-5-6',
			'claude-sonnet-4-6',
			'claude-sonnet-5',
			'claude-sonnet-5-5',
			'claude-sonnet-5-6'
		];
		const activeModels = Object.entries(catalog.graph.models)
			.filter(
				([modelId, model]) =>
					model.authorId === 'anthropic' &&
					Object.values(catalog.graph.deployments).some(
						(deployment) =>
							deployment.modelId === modelId &&
							Object.hasOwn(deployment.routes, 'anthropic-messages') &&
							deployment.retirementDate === null
					)
			)
			.map(([modelId]) => modelId)
			.sort();
		expect(activeModels).toEqual(expectedActiveModels);
		expect(catalog.graph.models['claude-fable-5'].reasoningEfforts).toEqual([
			'low',
			'medium',
			'high',
			'xhigh',
			'max'
		]);
		const baseDeploymentsByModel = new Map(
			Object.entries(catalog.graph.deployments)
				.filter(([, deployment]) => Object.hasOwn(deployment.routes, 'anthropic-messages'))
				.map(([deploymentId, deployment]) => [deployment.modelId, deploymentId])
		);
		for (const modelId of expectedActiveModels)
			expect(baseDeploymentsByModel.has(modelId)).toBe(true);

		expect(catalog.graph.deployments['anthropic-claude-haiku-4-5']).toMatchObject({
			modelId: 'claude-haiku-4-5',
			upstream: { model: 'claude-haiku-4-5-20251001' }
		});

		const geoModels = new Set([
			'claude-fable-5',
			'claude-fable-5-1',
			'claude-fable-5-2',
			'claude-haiku-5-5',
			'claude-mythos-5',
			'claude-mythos-5-1',
			'claude-mythos-5-2',
			'claude-opus-4-6',
			'claude-opus-4-7',
			'claude-opus-4-8',
			'claude-opus-5',
			'claude-opus-5-5',
			'claude-opus-5-6',
			'claude-sonnet-4-6',
			'claude-sonnet-5',
			'claude-sonnet-5-5',
			'claude-sonnet-5-6'
		]);
		// AWS and Google Cloud have US endpoints for other models, so look only at Anthropic's API.
		const usModels = new Set(
			Object.values(catalog.graph.deployments)
				.filter(
					(deployment) =>
						Object.hasOwn(deployment.routes, 'anthropic-messages') &&
						deployment.upstream.inferenceGeo === 'us'
				)
				.map((deployment) => deployment.modelId)
		);
		expect(usModels).toEqual(geoModels);
		for (const deployment of Object.values(catalog.graph.deployments)) {
			if (!Object.hasOwn(deployment.routes, 'anthropic-messages')) continue;
			if (!geoModels.has(deployment.modelId)) {
				expect(deployment.upstream).not.toHaveProperty('inferenceGeo');
			}
		}

		const fastModels = new Set(
			Object.values(catalog.graph.deployments)
				.filter(
					(deployment) =>
						Object.hasOwn(deployment.routes, 'anthropic-messages') &&
						deployment.upstream.serviceTier === 'fast'
				)
				.map((deployment) => deployment.modelId)
		);
		expect(fastModels).toEqual(
			new Set(['claude-fable-5-2', 'claude-mythos-5-2', 'claude-opus-5', 'claude-opus-5-5'])
		);
		// Search and fetch run outside inference_geo, fetch sends URLs to website publishers, who can
		// keep them, and the request names the MCP server.
		expect(catalog.graph.routes['anthropic-messages'].hostedTools).toEqual([
			{
				tool: 'web_search',
				versions: claudeWebSearchVersions,
				pricing: { anthropic_web_search_calls: { per_1k_calls: '10' } },
				dataHandling: { processingLocation: 'unknown' }
			},
			{
				tool: 'web_fetch',
				versions: claudeWebFetchVersions,
				dataHandling: {
					processingLocation: 'unknown',
					storageLocation: 'unknown',
					retentionDays: null,
					zeroDataRetention: false,
					sharedWith: ['unknown'],
					// Anthropic's business associate agreement does not cover web fetch.
					certifications: ['soc2-type2', 'iso-27001', 'iso-42001']
				}
			},
			claudeMCPOffer,
			// Anthropic's business associate agreement does not cover code execution.
			{
				...claudeCodeExecutionOffer,
				dataHandling: {
					...claudeCodeExecutionOffer.dataHandling,
					certifications: ['soc2-type2', 'iso-27001', 'iso-42001']
				}
			}
		]);
		const opus = catalog.graph.deployments['anthropic-claude-opus-5-us'];
		const servedOpus = opus.routes['anthropic-messages'];
		expect(opus.dataHandling).toMatchObject({
			endToEndEncrypted: false,
			storageLocation: 'unknown',
			retentionDays: 30,
			zeroDataRetention: false
		});
		expect(servedOpus.hostedTools.web_search.pricing).toHaveProperty('anthropic_web_search_calls');
		expect(Object.keys(servedOpus.hostedTools)).toEqual([
			'code_interpreter',
			'mcp',
			'web_fetch',
			'web_search'
		]);
		// Code execution and a web tool's later versions run only where Anthropic hosts the model:
		// Microsoft's own hosting on Azure runs the basic web search alone.
		for (const [id, deployment] of Object.entries(catalog.graph.deployments)) {
			for (const [routeId, served] of Object.entries(deployment.routes)) {
				const route = catalog.graph.routes[routeId];
				if (route.interface !== 'messages') continue;
				const offered = route.hostedTools?.some((offer) => offer.tool === 'code_interpreter');
				expect([id, routeId, served.hostedTools?.code_interpreter !== undefined]).toEqual([
					id,
					routeId,
					Boolean(offered) && deployment.hosting === 'anthropic'
				]);
				for (const offer of route.hostedTools ?? []) {
					if (!offer.versions || !served.hostedTools?.[offer.tool]) continue;
					expect([id, routeId, served.hostedTools[offer.tool].versions]).toEqual([
						id,
						routeId,
						deployment.hosting === 'anthropic' ? offer.versions : offer.versions.slice(0, 1)
					]);
				}
			}
		}
		expect(
			catalog.graph.deployments['azure-claude-opus-5-5-v2'].routes['azure-anthropic-messages']
				.hostedTools.web_search.versions
		).toEqual(['web_search_20250305']);
		// The deployment's own facts stay inference's: US processing.
		expect(opus.dataHandling.processingLocation).toBe('US');
		// Anthropic keeps inputs and outputs for 30 days on every model.
		for (const { routes, dataHandling } of Object.values(catalog.graph.deployments))
			if (routes['anthropic-messages'])
				expect(dataHandling).toMatchObject({ storageLocation: 'unknown', retentionDays: 30 });
	});

	test('names the account options that a deployment requires', () => {
		type Gated = {
			modelId: string;
			requiredAccountOptions: string[];
			stogasManaged: boolean;
			accountOptions: string[];
			routes: Record<string, unknown>;
		};
		const required: Record<string, Record<string, string[]>> = {};
		const all: Record<string, number> = {};
		for (const [id, deployment] of Object.entries(
			catalog.graph.deployments as Record<string, Gated>
		)) {
			const { modelId, requiredAccountOptions: options, routes } = deployment;
			const { providerId } = catalog.graph.routes[Object.keys(routes)[0]!]!;
			all[`${providerId}/${modelId}`] = (all[`${providerId}/${modelId}`] ?? 0) + 1;
			if (options.length === 0) continue;
			((required[`${providerId}: ${options.join(' or ')}`] ??= {})[modelId] ??= []).push(id);
			// Each required option reaches the deployment, so a credential can hold it there, and
			// Stogas's own accounts hold none.
			expect(deployment.stogasManaged, id).toBe(false);
			expect(deployment.accountOptions, id).toEqual(expect.arrayContaining(options));
		}
		// A model stands for its deployments at the provider when every one of them needs the option.
		expect(
			Object.fromEntries(
				Object.entries(required).map(([option, models]) => [
					option,
					Object.entries(models).flatMap(([modelId, ids]) =>
						ids.length === all[`${option.split(':')[0]}/${modelId}`] ? [modelId] : ids
					)
				])
			)
		).toEqual({
			'anthropic: claude-opus-5-fast-access': [
				'anthropic-claude-opus-5-fast',
				'anthropic-claude-opus-5-fast-us'
			],
			'anthropic: cyber-verification-program': ['claude-mythos-5'],
			'anthropic: cyber-verification-program or life-sciences-verification-program': [
				'claude-mythos-5-1',
				'claude-mythos-5-2'
			],
			// AWS offers Claude Opus 5.6 in GovCloud only with zero data retention.
			'aws: bedrock-zero-data-retention': [
				'aws-claude-opus-5-6-batch-us-gov',
				'aws-claude-opus-5-6-us-gov'
			],
			'aws: cyber-verification-program': [
				'claude-mythos-5-1',
				'claude-mythos-5-2',
				'claude-mythos-5'
			],
			// OpenAI approves an AWS account for its models for security work, and Daybreak Red opens
			// what Daybreak Blue does.
			'aws: daybreak-blue or daybreak-red': [
				'gpt-daybreak-blue-5.6-sol',
				'gpt-daybreak-blue-6-luna',
				'gpt-daybreak-blue-6-sol'
			],
			'aws: daybreak-red': ['gpt-5.6-cyber', 'gpt-6-cyber'],
			'aws: glm-5.3-access': ['glm-5.3'],
			'aws: glm-5.4-access': ['glm-5.4'],
			'aws: gpt-6.2-cyber-access': ['gpt-6.2-cyber'],
			// AWS closes a model to new customers once it has announced the model's end.
			'aws: legacy-model-access': [
				'deepseek-v3.1',
				'devstral-2512',
				'gemma-3-12b',
				'gemma-3-27b',
				'gemma-3-4b',
				'glm-4.7',
				'glm-4.7-flash',
				'glm-5',
				'kimi-k2-thinking',
				'kimi-k2.5',
				'kimi-k3',
				'minimax-m2',
				'minimax-m2.1',
				'ministral-14b-2512',
				'ministral-3b-2512',
				'ministral-8b-2512',
				'nemotron-nano-12b-v2-vl',
				'nemotron-nano-9b-v2',
				'qwen3-coder-30b-a3b-instruct',
				'qwen3-coder-480b-a35b-instruct'
			],
			'azure: cyber-verification-program': [
				'claude-mythos-5-1',
				'claude-mythos-5-2',
				'claude-mythos-5'
			],
			'google-cloud: cyber-verification-program': [
				'claude-mythos-5-1',
				'claude-mythos-5-2',
				'claude-mythos-5'
			],
			// Google serves Gemini 4 Carbon and Neon to verified enterprise customers, and each of its
			// cyber models to the projects on that model's allowlist.
			'google-cloud: gemini-3.8-flash-cyber-access': ['gemini-3.8-flash-cyber'],
			'google-cloud: gemini-4-argon-cyber-access': ['gemini-4-argon-cyber-permissive'],
			'google-cloud: gemini-4-carbon-cyber-access': ['gemini-4-carbon-cyber-permissive'],
			'google-cloud: gemini-4-neon-cyber-access': ['gemini-4-neon-cyber-permissive'],
			'google-cloud: gemini-helium-cyber-access': ['gemini-helium-cyber-permissive'],
			'google-cloud: openai-model-access': [
				'gpt-6-astra',
				'gpt-6-luna',
				'gpt-6.1-sol',
				'gpt-6.1-terra',
				'gpt-6.2-astra',
				'gpt-6.2-sol',
				'gpt-6.3-astra'
			],
			'google-cloud: verified-enterprise-access': [
				'gemini-4-carbon',
				'gemini-4-neon',
				'gemini-helium'
			],
			'openai: astra-for-law-access': ['gpt-6-astra-law', 'gpt-6.2-astra-law', 'gpt-6.3-astra-law'],
			'openai: daybreak-red': ['gpt-5.6-cyber', 'gpt-6-cyber'],
			'openai: gpt-6.2-cyber-access': ['gpt-6.2-cyber'],
			// OpenAI opens its United Arab Emirates endpoint through sales.
			'openai: uae-data-residency': [
				'openai-gpt-5.2-2025-12-11-ae',
				'openai-gpt-5.5-2026-04-23-ae',
				'openai-gpt-5.5-pro-2026-04-23-ae',
				'openai-gpt-5.6-luna-ae'
			]
		});
	});

	test('ends a required retention only under an arrangement that covers the model', () => {
		// Anthropic requires 30 days for Claude Fable, Mythos and Opus 5.6 wherever they run. Its
		// arrangements for zero retention, and those of each cloud, are approved apart from each other,
		// so one that covers the other Claude models leaves these models' 30 days in force.
		const legacy = 'zero-data-retention';
		const legacyWithOpus = 'claude-opus-5-6-zero-data-retention';
		const exemption = 'data-retention-exemption';
		const safeguards = 'enterprise-frontier-safeguards';
		const bedrock = 'bedrock-zero-data-retention';
		const anthropic = {
			'claude-fable-5-2': [30, [exemption, safeguards]],
			'claude-mythos-5-2': [30, [safeguards]],
			'claude-opus-5-6': [30, [legacyWithOpus, exemption, safeguards]],
			'claude-sonnet-5-6': [30, [legacy, legacyWithOpus, exemption, safeguards]]
		};
		const { 'claude-mythos-5-2': _, ...withoutMythos } = anthropic;
		const models = Object.keys(anthropic);
		const actual: Record<string, Record<string, unknown>> = {};
		for (const deployment of Object.values(catalog.graph.deployments)) {
			if (!models.includes(deployment.modelId)) continue;
			for (const routeId of Object.keys(deployment.routes)) {
				const route = catalog.graph.routes[routeId]!;
				if (route.batch) continue;
				const ending = catalog.graph.providers[route.providerId]!.accountOptions.filter(
					(option: { dataHandling: { retentionDays?: number }; routes: string[] }) =>
						option.routes.includes(routeId) && option.dataHandling.retentionDays === 0
				).map((option: { id: string }) => option.id);
				const facts = [
					deployment.dataHandling.retentionDays,
					deployment.accountOptions.filter((id: string) => ending.includes(id))
				];
				const known = (actual[routeId] ??= {});
				// Every geography and tier of a model has the same terms.
				expect(facts).toEqual((known[deployment.modelId] ??= facts));
			}
		}
		expect(actual).toEqual({
			'anthropic-messages': anthropic,
			'aws-bedrock-runtime-messages': {
				'claude-fable-5-2': [30, [bedrock]],
				'claude-mythos-5-2': [30, [bedrock]],
				'claude-opus-5-6': [30, [bedrock]],
				'claude-sonnet-5-6': [0, []]
			},
			'aws-claude-platform-messages': withoutMythos,
			// Anthropic offers neither the exemption nor Enterprise Frontier Safeguards on Foundry.
			'azure-anthropic-messages': {
				'claude-fable-5-2': [30, []],
				'claude-mythos-5-2': [30, []],
				'claude-opus-5-6': [30, [legacyWithOpus]],
				'claude-sonnet-5-6': [30, [legacy, legacyWithOpus]]
			},
			// Google approves Claude Opus 5.6 through its account teams, and its legacy arrangement
			// covers Fable alone.
			'google-cloud-agent-platform-messages': {
				'claude-fable-5-2': [30, ['agent-platform-legacy-zero-data-retention']],
				'claude-opus-5-6': [30, ['agent-platform-claude-opus-5-6-zero-data-retention']],
				'claude-sonnet-5-6': [0, []]
			},
			'google-cloud-anthropic-managed-messages': anthropic
		});
	});

	test("states what OpenAI's newest cyber model takes and what ends its retention", () => {
		// Its page lists text alone and no hosted tool.
		const { deployments, models } = catalog.graph;
		const served = deployments['openai-gpt-6.2-cyber'].routes['openai-responses'];
		expect(models['gpt-6.2-cyber'].inputModalities).toEqual(['text']);
		expect(served.documentFormats).toEqual({ extensions: [], mediaTypes: [] });
		expect(served.hostedTools ?? {}).toEqual({});
		// Only storage of the customer's own ends the 30 days of OpenAI's abuse monitoring logs.
		for (const modelId of ['gpt-6-cyber', 'gpt-6.2-cyber']) {
			const { dataHandling, accountOptions } =
				deployments[`openai-${modelId}` as keyof typeof deployments];
			expect(dataHandling.retentionDays).toBe(30);
			expect(accountOptions).toContain('private-safety-processing');
			expect(accountOptions).not.toContain('zero-data-retention');
			expect(accountOptions).not.toContain('modified-abuse-monitoring');
		}
	});

	test('the root marks each account option that reaches no deployment Stogas serves', () => {
		// A credential form offers an option only while holding it can change a request, so the root
		// states the options whose deployments Stogas serves with no customer credential.
		const reached = new Set<string>();
		const deployments = catalog.graph.deployments as Record<
			string,
			{ accountOptions: string[]; stogasByok: boolean; routes: Record<string, unknown> }
		>;
		for (const { accountOptions, routes, stogasByok } of Object.values(deployments))
			if (stogasByok)
				for (const routeId of Object.keys(routes))
					for (const optionId of accountOptions)
						reached.add(`${catalog.graph.routes[routeId as never].providerId}/${optionId}`);
		const unserved = Object.entries(catalogRoot.summaries.providers).flatMap(
			([providerId, provider]) =>
				(
					(provider as { accountOptions?: { id: string; stogasByok?: false }[] }).accountOptions ??
					[]
				).flatMap((option) => {
					expect(option.stogasByok).toBe(
						reached.has(`${providerId}/${option.id}`) ? undefined : false
					);
					return option.stogasByok === false ? [`${providerId}/${option.id}`] : [];
				})
		);
		expect(unserved).toEqual([
			'google-cloud/gemini-3.8-flash-cyber-access',
			'google-cloud/gemini-4-argon-cyber-access',
			'google-cloud/gemini-4-carbon-cyber-access',
			'google-cloud/gemini-4-neon-cyber-access',
			'google-cloud/gemini-helium-cyber-access',
			'openai/uae-data-residency'
		]);
	});

	test('publishes OpenAI Fast naming and current GPT-5.6 prices', () => {
		const deployments = catalog.graph.deployments;
		const prices = (deploymentId: keyof typeof deployments) => deployments[deploymentId].pricing;
		expect(catalog.graph.models['gpt-5-search-api-2025-10-14']).toMatchObject({
			capabilities: { functionCalling: false },
			contextWindowTokens: 200_000,
			maxOutputTokens: 100_000
		});
		// A model without function calling makes no parallel calls and takes no tool choice.
		expect(
			catalog.graph.deployments['openai-gpt-5-search-api-2025-10-14'].routes[
				'openai-chat-completions'
			].capabilities
		).toMatchObject({ parallelFunctionCalling: false, toolChoice: false, toolChoiceNone: false });
		for (const fastId of [
			'openai-gpt-5.5-2026-04-23-fast',
			'openai-gpt-5.6-luna-fast',
			'openai-gpt-5.6-sol-fast',
			'openai-gpt-5.6-terra-fast'
		] as const) {
			expect(deployments[fastId]).toMatchObject({
				upstream: { serviceTier: 'fast' }
			});
		}

		expect(prices('openai-gpt-5.6-luna')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '0.2',
				per_1m_tokens_context_gt_272k: '0.4'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.02',
				per_1m_tokens_context_gt_272k: '0.04'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '0.25',
				per_1m_tokens_context_gt_272k: '0.5'
			},
			output_tokens: {
				per_1m_tokens: '1.2',
				per_1m_tokens_context_gt_272k: '1.8'
			}
		});
		expect(prices('openai-gpt-5.6-luna-flex')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '0.1',
				per_1m_tokens_context_gt_272k: '0.2'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.01',
				per_1m_tokens_context_gt_272k: '0.02'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '0.125',
				per_1m_tokens_context_gt_272k: '0.25'
			},
			output_tokens: {
				per_1m_tokens: '0.6',
				per_1m_tokens_context_gt_272k: '0.9'
			}
		});
		expect(prices('openai-gpt-5.6-luna-fast')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '0.4',
				per_1m_tokens_context_gt_272k: '0.8'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.04',
				per_1m_tokens_context_gt_272k: '0.08'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '0.5',
				per_1m_tokens_context_gt_272k: '1'
			},
			output_tokens: {
				per_1m_tokens: '2.4',
				per_1m_tokens_context_gt_272k: '3.6'
			}
		});
		expect(deployments['openai-gpt-5.6-luna-fast'].contextWindowTokens).toBe(1_050_000);
		expect(deployments['openai-gpt-5.6-luna-fast'].maxInputTokens).toBe(922_000);

		expect(prices('openai-gpt-5.6-sol-fast')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '10',
				per_1m_tokens_context_gt_272k: '20'
			},
			cached_input_tokens: {
				per_1m_tokens: '1',
				per_1m_tokens_context_gt_272k: '2'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '12.5',
				per_1m_tokens_context_gt_272k: '25'
			},
			output_tokens: {
				per_1m_tokens: '60',
				per_1m_tokens_context_gt_272k: '90'
			}
		});
		expect(prices('openai-gpt-5.6-sol')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '5',
				per_1m_tokens_context_gt_272k: '10'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.5',
				per_1m_tokens_context_gt_272k: '1'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '6.25',
				per_1m_tokens_context_gt_272k: '12.5'
			},
			output_tokens: {
				per_1m_tokens: '30',
				per_1m_tokens_context_gt_272k: '45'
			}
		});
		for (const meter of [
			'input_tokens',
			'cached_input_tokens',
			'cache_write_input_tokens',
			'output_tokens'
		] as const) {
			for (const band of ['per_1m_tokens', 'per_1m_tokens_context_gt_272k'] as const) {
				const standard = coefficient(prices('openai-gpt-5.6-sol')[meter][band]);
				const flex = coefficient(prices('openai-gpt-5.6-sol-flex')[meter][band]);
				const fast = coefficient(prices('openai-gpt-5.6-sol-fast')[meter][band]);
				expect(flex * 2n).toBe(standard);
				expect(fast).toBe(standard * 2n);
			}
		}
		expect(deployments['openai-gpt-5.6-sol-fast'].contextWindowTokens).toBe(1_050_000);
		expect(deployments['openai-gpt-5.6-sol-fast'].maxInputTokens).toBe(922_000);

		expect(prices('openai-gpt-5.6-terra')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '2',
				per_1m_tokens_context_gt_272k: '4'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.2',
				per_1m_tokens_context_gt_272k: '0.4'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '2.5',
				per_1m_tokens_context_gt_272k: '5'
			},
			output_tokens: {
				per_1m_tokens: '12',
				per_1m_tokens_context_gt_272k: '18'
			}
		});
		expect(prices('openai-gpt-5.6-terra-flex')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '1',
				per_1m_tokens_context_gt_272k: '2'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.1',
				per_1m_tokens_context_gt_272k: '0.2'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '1.25',
				per_1m_tokens_context_gt_272k: '2.5'
			},
			output_tokens: {
				per_1m_tokens: '6',
				per_1m_tokens_context_gt_272k: '9'
			}
		});
		expect(prices('openai-gpt-5.6-terra-fast')).toMatchObject({
			input_tokens: {
				per_1m_tokens: '4',
				per_1m_tokens_context_gt_272k: '8'
			},
			cached_input_tokens: {
				per_1m_tokens: '0.4',
				per_1m_tokens_context_gt_272k: '0.8'
			},
			cache_write_input_tokens: {
				per_1m_tokens: '5',
				per_1m_tokens_context_gt_272k: '10'
			},
			output_tokens: {
				per_1m_tokens: '24',
				per_1m_tokens_context_gt_272k: '36'
			}
		});
		expect(deployments['openai-gpt-5.6-terra-fast'].contextWindowTokens).toBe(1_050_000);
		expect(deployments['openai-gpt-5.6-terra-fast'].maxInputTokens).toBe(922_000);
	});

	test.each([
		['programs', 'programmaticToolCalling', 'gpt-5.6-luna'],
		['asynchronous tools', 'asyncTools', 'gpt-6-astra']
	] as const)(
		'runs %s of models other than Claude on the Responses API of OpenAI and Azure alone, from the release of the first on',
		(_name, capability, firstModel) => {
			const runs = new Set([
				'azure-batch-responses',
				'azure-responses',
				'openai-batch-responses',
				'openai-responses'
			]);
			const { deployments, models } = catalog.graph;
			const first = models[firstModel].releaseDate;
			// A model without a date is a version of the one that it was made from.
			const released = (id: string): string =>
				models[id].releaseDate ?? models[models[id].baseModelIds[0]!]?.releaseDate ?? '';
			for (const [id, { modelId, routes, upstream }] of Object.entries(deployments)) {
				if (models[modelId].authorId === 'anthropic') continue;
				for (const [routeId, { capabilities }] of Object.entries(routes))
					expect([id, routeId, capabilities[capability]]).toEqual([
						id,
						routeId,
						// Nothing shows that Azure Government runs them.
						runs.has(routeId) &&
							released(modelId) >= first &&
							upstream.deploymentType !== 'data_zone_standard_us_gov'
					]);
			}
		}
	);

	// https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools and
	// https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling
	test('gives Claude async tools and programs where Anthropic documents them', () => {
		const { deployments, models, routes: apis } = catalog.graph;
		const claude = Object.keys(models).filter((id) => models[id].authorId === 'anthropic');
		const withoutPrograms = ['claude-haiku-4-5', 'claude-opus-4-1', 'claude-sonnet-4-5'];
		const withoutAsyncTools = [
			...withoutPrograms,
			'claude-opus-4-5',
			'claude-opus-4-6',
			'claude-opus-4-7',
			'claude-sonnet-4-6'
		];
		expect(claude).toEqual(expect.arrayContaining(withoutAsyncTools));
		for (const [id, { hosting, modelId, routes, upstream }] of Object.entries(deployments)) {
			if (!claude.includes(modelId)) continue;
			for (const [routeId, { capabilities }] of Object.entries(routes))
				expect([
					id,
					routeId,
					capabilities.asyncTools,
					capabilities.programmaticToolCalling,
					capabilities.videoRead
				]).toEqual([
					id,
					routeId,
					!withoutAsyncTools.includes(modelId) &&
						!apis[routeId].batch &&
						!(routeId === 'aws-bedrock-runtime-messages' && upstream.inferenceGeo === 'us-gov'),
					// Only Anthropic runs the code that calls the tools.
					!withoutPrograms.includes(modelId) && hosting === 'anthropic',
					false
				]);
		}
	});

	test("reads videos on OpenAI's own Responses API alone, with GPT-6.3 Astra and its versions", () => {
		const readers = Object.entries(catalog.graph.deployments).flatMap(([id, { routes }]) =>
			Object.entries(routes).flatMap(([routeId, { capabilities }]) =>
				capabilities.videoRead ? [`${id} on ${routeId}`] : []
			)
		);
		const expected = Object.entries(catalog.graph.deployments).flatMap(
			([id, { modelId, routes }]) =>
				['gpt-6.3-astra', 'gpt-6.3-astra-healthcare', 'gpt-6.3-astra-law'].includes(modelId) &&
				'openai-responses' in routes
					? [`${id} on openai-responses`]
					: []
		);
		expect(readers).toEqual(expected);
		expect(readers.length).toBeGreaterThan(0);
	});

	test('publishes every GPT-5.6 and GPT-6 Pro service tier as a Responses-only deployment', () => {
		const deployments = catalog.graph.deployments;
		for (const modelId of [
			'gpt-5.6-luna',
			'gpt-5.6-sol',
			'gpt-5.6-terra',
			'gpt-6-astra',
			'gpt-6-luna',
			'gpt-6-sol',
			'gpt-6.1-sol',
			'gpt-6.1-terra'
		] as const) {
			for (const [suffix, serviceTier] of [
				['', 'standard'],
				['-flex', 'flex'],
				['-fast', 'fast']
			] as const) {
				const deploymentId = `openai-${modelId}-pro${suffix}`;
				const peer = deployments[`openai-${modelId}${suffix}`];
				const pro = deployments[deploymentId];
				expect(pro).toMatchObject({
					modelId,
					upstream: { model: modelId, reasoningMode: 'pro', serviceTier }
				});
				expect(Object.keys(pro.routes)).toEqual(['openai-responses']);
				expect(pro.pricing).toEqual(peer.pricing);
				expect(pro.contextWindowTokens).toBe(peer.contextWindowTokens);
				expect(catalog.graph.deployments[deploymentId]).toBeDefined();
			}
		}
	});

	test('publishes exact GPT-6 tier prices and Ultrafast only where OpenAI and AWS offer it', () => {
		const deployments = catalog.graph.deployments;
		const ultrafast: Record<string, Set<string>> = {};
		for (const { modelId, routes, upstream } of Object.values(deployments)) {
			if (upstream.serviceTier !== 'ultrafast') continue;
			for (const routeId of Object.keys(routes)) {
				const { interface: api, providerId } = catalog.graph.routes[routeId]!;
				expect(api, routeId).toBe('responses');
				(ultrafast[providerId] ??= new Set()).add(modelId);
			}
		}
		expect(ultrafast).toEqual({
			aws: new Set(['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.2-astra']),
			openai: new Set(['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.2-astra', 'gpt-6.2-sol'])
		});

		// OpenAI Standard input, cached input, and output prices per million tokens up to 272K.
		const standardRates = {
			'gpt-6-astra': ['10', '1', '50'],
			'gpt-6-luna': ['0.1', '0.01', '0.5'],
			'gpt-6-sol': ['2', '0.2', '10'],
			'gpt-6.1-sol': ['2', '0.1', '10'],
			'gpt-6.1-terra': ['1', '0.05', '5'],
			'gpt-6.2-astra': ['8', '0.4', '40'],
			'gpt-6.2-sol': ['2', '0.1', '10'],
			'gpt-6.3-astra': ['8', '0.4', '40']
		} as const;
		const tierScale = {
			standard: [1n, 1n],
			flex: [1n, 2n],
			batch: [1n, 2n],
			fast: [2n, 1n],
			ultrafast: [6n, 1n]
		} as const;
		const checked: string[] = [];
		for (const [deploymentId, deployment] of Object.entries(deployments)) {
			if (!deploymentId.startsWith('openai-') || !(deployment.modelId in standardRates)) continue;
			const [input, cached, output] =
				standardRates[deployment.modelId as keyof typeof standardRates].map(coefficient);
			const batch = Object.keys(deployment.routes).some(
				(routeId) => catalog.graph.routes[routeId].batch
			);
			const [tierNumerator, tierDenominator] =
				tierScale[batch ? 'batch' : (deployment.upstream.serviceTier as keyof typeof tierScale)];
			// A data residency endpoint costs 10% more for a model released since March 5, 2026.
			const regional = 'inferenceGeo' in deployment.upstream;
			// A background request costs 30% less with a 2-hour completion window and 40% less with an
			// 8-hour one.
			const window = { '2h': 7n, '8h': 6n }[
				(deployment.upstream as { completionWindow?: '2h' | '8h' }).completionWindow ?? ''
			];
			const numerator = tierNumerator * (regional ? 11n : 1n) * (window ?? 1n);
			const denominator = tierDenominator * (regional ? 10n : 1n) * (window ? 10n : 1n);
			// Cache writes cost 1.25x input for 30 minutes and 2.5x for 12 hours. Prompts over 272K
			// double input rates and raise output by half.
			for (const [meter, short, long] of [
				['input_tokens', input, input * 2n],
				['cached_input_tokens', cached, cached * 2n],
				['cache_write_input_tokens', (input * 5n) / 4n, (input * 5n) / 2n],
				['cache_write_12h_input_tokens', (input * 5n) / 2n, input * 5n],
				['output_tokens', output, (output * 3n) / 2n]
			] as const) {
				const rates = deployment.pricing[meter];
				expect(Object.keys(rates).sort()).toEqual([
					'per_1m_tokens',
					'per_1m_tokens_context_gt_272k'
				]);
				expect(coefficient(rates.per_1m_tokens)).toBe((short * numerator) / denominator);
				expect(coefficient(rates.per_1m_tokens_context_gt_272k)).toBe(
					(long * numerator) / denominator
				);
			}
			const chat = (deployment.routes as Record<string, { reasoningEfforts: string[] }>)[
				'openai-chat-completions'
			];
			if (chat) expect(chat.reasoningEfforts).toEqual(['low', 'medium', 'high', 'xhigh']);
			checked.push(deploymentId);
		}
		expect(checked).toHaveLength(82);
	});

	test('puts each place in every place that holds all of its countries, and in no other', () => {
		const { locations } = catalog;
		const places = placeIndex(locations);
		const regions = [...places.countries.keys()];
		expect(regions.length).toBeGreaterThan(0);
		for (const [id, location] of Object.entries(locations)) {
			if (id === 'world' || /^[A-Z]{2}-/.test(id)) continue;
			if (location.kind === 'cloud_region') {
				// A cloud region lies in one country and so in every place that holds that country.
				const [country, ...others] = location.parentIds;
				expect(others, id).toEqual([]);
				expect(locations[country!]!.kind, id).toBe('country');
				expect(places.within.get(id)).toEqual([...places.within.get(country!)!, id].sort());
				expect(id.startsWith(`${location.provider}-`), id).toBe(true);
				continue;
			}
			const own = countriesIn(places, id);
			// A policy that names a place admits a deployment in a place that it holds.
			const holders = regions.filter(
				(region) =>
					region !== id && own.every((country) => places.countries.get(region)!.includes(country))
			);
			expect(
				places.within.get(id)!.filter((place) => place !== id && place !== 'world'),
				id
			).toEqual(holders);
		}
	});

	test('schedules launch and promotional prices, cache writes and the end of an option', () => {
		expect(catalog.schema).toBe('stogas.catalog.v1');
		const ids = (pattern: RegExp, count: number) => {
			const found = Object.keys(catalog.graph.deployments)
				.filter((id) => pattern.test(id))
				.sort();
			expect(found, String(pattern)).toHaveLength(count);
			return found;
		};
		// OpenAI and AWS charge half the list price until March 1, 2027.
		const ultrafast = ids(/^(?:aws|openai)-gpt-6\.2-(?:astra|sol)-ultrafast(?:-|$)/, 5);
		// Microsoft's promotional prices of GPT-5.6 Sol run from September 1 through December 31, 2026,
		// in UTC.
		const sol = ids(/^azure-gpt-5\.6-sol(?:-|$)/, 17);
		// The Gemini API charges half the list price for three models through December 31, 2026, since
		// August 13, September 2 and October 27, Pacific time. The later two started with the model.
		const flash36 = ids(/^google-ai-studio-gemini-3\.6-flash(?:-|$)/, 4);
		const flash38 = ids(/^google-ai-studio-gemini-3\.8-flash(?:-|$)/, 4);
		const robotics = ids(/^google-ai-studio-gemini-robotics-er-2-preview(?:-|$)/, 2);
		const halved = [...flash36, ...flash38, ...robotics].sort();
		// Google bills the cache writes of Gemini 4 from January 12, 2027, Pacific time: on Agent
		// Platform those of Neon, Hydrogen and Helium, and on the Gemini API those of every request
		// outside its Batch API.
		const writes = ids(
			/^google-(?:cloud-gemini-(?:4-neon|4-hydrogen|helium)|ai-studio-gemini-(?:4-[a-z]+|helium))(?:-(?!batch)|$)/,
			38
		);
		// Google offers legacy zero data retention for Fable through June 30, 2027, so it ends when July
		// 1 first starts, at UTC+14.
		const option = 'agent-platform-legacy-zero-data-retention';
		const fable = Object.entries(catalog.graph.deployments)
			.filter(([, { accountOptions }]) => accountOptions.includes(option))
			.map(([id]) => id)
			.sort();
		expect(fable).toHaveLength(12);
		const changes = Object.fromEntries(
			catalog.schedule.map(({ start, graph }) => [start, graph.deployments ?? {}])
		);
		expect(
			Object.entries(changes).map(([start, records]) => [start, Object.keys(records).sort()])
		).toEqual([
			['2026-08-13T07:00:00Z', flash36],
			['2026-09-01T00:00:00Z', sol],
			['2026-09-02T07:00:00Z', flash38],
			['2026-10-27T07:00:00Z', robotics],
			['2026-11-18T00:00:00Z', ultrafast],
			['2027-01-01T00:00:00Z', sol],
			['2027-01-01T08:00:00Z', halved],
			['2027-01-12T08:00:00Z', writes],
			['2027-03-01T08:00:00Z', ultrafast],
			['2027-06-30T10:00:00Z', fable]
		]);
		// The end of the option takes it from each record and leaves every other fact.
		for (const id of fable) {
			const before = catalog.graph.deployments[id]!;
			expect(changes['2027-06-30T10:00:00Z']![id]).toEqual({
				...before,
				accountOptions: before.accountOptions.filter((held: string) => held !== option)
			});
		}
		// A period that ends returns each record to what the base graph holds.
		for (const [start, ended] of [
			['2027-01-01T00:00:00Z', sol],
			['2027-01-01T08:00:00Z', halved],
			['2027-03-01T08:00:00Z', ultrafast]
		] as const)
			for (const id of ended) expect(changes[start]![id]).toEqual(catalog.graph.deployments[id]!);
		// Each launch price is half of the list price. Microsoft's promotion takes 20 percent off input
		// and a third off output.
		const dated = catalogAt(catalog, Date.parse('2026-12-01T00:00:00Z')).deployments!;
		for (const id of [...ultrafast, ...sol, ...halved]) {
			const listed = catalog.graph.deployments[id]!.pricing;
			for (const [meter, rates] of Object.entries(listed)) {
				const [part, whole] = !sol.includes(id)
					? ([1n, 2n] as const)
					: meter === 'output_tokens'
						? ([2n, 3n] as const)
						: ([4n, 5n] as const);
				for (const [key, rate] of Object.entries(rates as Record<string, string>))
					expect(
						coefficient((dated[id]!.pricing as typeof listed)[meter]![key]!) * whole,
						`${id} ${meter}.${key}`
					).toBe(coefficient(rate) * part);
			}
		}
		// A cache write costs 1.25 times the input price from its date, and nothing prices one before.
		for (const id of writes) {
			const listed = catalog.graph.deployments[id]!.pricing;
			expect(listed.cache_write_input_tokens, id).toBeUndefined();
			const pricing = changes['2027-01-12T08:00:00Z']![id]!.pricing as typeof listed;
			expect(pricing, id).toEqual({
				...listed,
				cache_write_input_tokens: pricing.cache_write_input_tokens!
			});
			expect(coefficient(pricing.cache_write_input_tokens!.per_1m_tokens!) * 4n, id).toBe(
				coefficient(listed.input_tokens!.per_1m_tokens!) * 5n
			);
		}
	});

	test('orders parts so that they retire as a whole', () => {
		// Parts follow by how Stogas serves their records, those of what it does not serve last, and
		// the gateway never reads them.
		const served = catalogRoot.parts.filter(stogasServes);
		expect(catalogRoot.parts.slice(0, served.length)).toEqual(served);
		const ways = [
			[true, true],
			[true, false],
			[false, true],
			[false, false]
		].map(([byok, managed]) =>
			catalogRoot.parts.filter(
				({ stogasByok, stogasManaged }) => stogasByok === byok && stogasManaged === managed
			)
		);
		expect(ways.flat()).toEqual(catalogRoot.parts);
		for (const parts of ways) {
			const dates = parts.map(({ through }) => through);
			const undated = dates.filter((date) => date === null).length;
			// Parts without a retirement date come first, and the others follow by their latest date.
			expect(dates.slice(0, undated).every((date) => date === null)).toBe(true);
			expect(dates.slice(undated)).toEqual(dates.slice(undated).toSorted());
		}
		for (const [kind, summaries] of Object.entries(catalogRoot.summaries))
			for (const summary of Object.values(summaries)) {
				if (!('part' in summary)) continue;
				// A part's date is the latest of its records', and it has one only when they all do.
				const { through } = catalogRoot.parts[summary.part]!;
				if (summary.retirementDate === undefined) expect(through).toBeNull();
				else expect(through !== null && summary.retirementDate <= through, kind).toBe(true);
			}
	});
});
