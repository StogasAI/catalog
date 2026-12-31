import { describe, expect, test } from 'bun:test';
import { canonicalJson } from '../source/scripts/canonical-json.mjs';
import { buildCatalog, catalogArtifacts, main } from '../source/scripts/build.mjs';
import {
	assembleCatalog,
	openCatalogRoot,
	partsInEffect,
	servingOf
} from '../source/scripts/catalog-files.mjs';
import { catalogChain } from '../source/scripts/chain.mjs';
import { chainHashes } from '../source/scripts/chain-hashes.mjs';
import { everyStateCatalogChains } from '../source/scripts/resolved-chains.mjs';
import { countriesIn, locationWithin, placeIndex } from '../source/scripts/locations.mjs';
import { periodStates } from '../source/scripts/periods.mjs';
import { catalogAt } from '../source/scripts/schedule.mjs';

type Source = ReturnType<typeof sourceFixture>;
type Mutator = (source: Source) => void;
type RejectionCase = readonly [name: string, mutate: Mutator, message: string | RegExp];

/** A root as a reader opens it. */
const openRoot = (rootJson: string) =>
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Catalog JSON of any shape, which these tests read.
	openCatalogRoot<any>(JSON.parse(rootJson), Buffer.byteLength(rootJson));

const capabilities = {
	streaming: true,
	functionCalling: true,
	parallelFunctionCalling: true,
	customTools: false,
	toolSearch: false,
	programmaticToolCalling: false,
	asyncTools: false,
	videoRead: false,
	implicitPromptCaching: true,
	explicitPromptCaching: true,
	structuredOutputs: true,
	toolChoice: true,
	toolChoiceNone: true,
	toolResultImages: true,
	toolResultDocuments: false
};

const sampling = {
	temperature: true,
	topP: true,
	topK: false,
	frequencyPenalty: true,
	presencePenalty: true,
	repetitionPenalty: false,
	seed: true,
	logitBias: true
};

// How a test route handles data. Source states of the other facts only the guarantees that hold, the
// audits and the companies that content is shared with.
const dataHandling: {
	processingLocation: string;
	storageLocation: string;
	retentionDays: number | null;
	trainingUse: boolean | null;
	zeroDataRetention?: boolean;
	endToEndEncrypted?: boolean;
	tee?: boolean;
	teeVerified?: boolean;
	certifications?: string[];
	sharedWith?: string[];
} = {
	processingLocation: 'world',
	storageLocation: 'unknown',
	retentionDays: 30,
	trainingUse: false
};

// Web search as OpenAI's Responses API offers it, with every call meter of its wire.
function openaiWebSearch(price: string) {
	return {
		web_search: {
			pricing: {
				openai_responses_web_search_calls: { per_1k_calls: price },
				openai_responses_web_search_preview_calls: { per_1k_calls: price },
				openai_responses_web_search_preview_non_reasoning_calls: { per_1k_calls: price }
			}
		}
	};
}

/** Web search in the pages that OpenAI holds already, with the call meter of its wire. */
function openaiCachedSearch(price: string) {
	return {
		web_search_cached: { pricing: { openai_responses_web_search_calls: { per_1k_calls: price } } }
	};
}

function sourceFixture() {
	return {
		locations: {
			world: { name: 'World', kind: 'world' },
			europe: { name: 'Europe', kind: 'continent', countries: ['CH', 'CY', 'DE', 'FR'] },
			eu: { name: 'European Union', kind: 'union', countries: ['CY', 'DE', 'FR'] },
			CH: { name: 'Switzerland', kind: 'country' },
			CY: { name: 'Cyprus', kind: 'country' },
			DE: { name: 'Germany', kind: 'country' },
			FR: { name: 'France', kind: 'country' },
			'north-america': { name: 'North America', kind: 'continent', countries: ['CA', 'US'] },
			CA: { name: 'Canada', kind: 'country' },
			US: { name: 'United States', kind: 'country' }
		} as Record<
			string,
			{
				name: string;
				kind?: string;
				countries?: string[];
				parentIds?: string[];
				provider?: string;
				in?: string;
			}
		>,
		companies: {
			openai: { name: 'OpenAI', headquarteredCountry: 'US' }
		} as Record<string, { name: string; headquarteredCountry: string }>,
		graph: {
			authors: {
				openai: { name: 'OpenAI', companyId: 'openai' }
			},
			models: {
				'gpt-test': {
					authorId: 'openai',
					name: 'GPT Test',
					contextWindowTokens: 1000,
					maxInputTokens: undefined as number | undefined,
					maxOutputTokens: 200,
					inputModalities: ['text', 'image'],
					outputModalities: ['text'],
					reasoning: 'optional',
					reasoningEfforts: ['low', 'high'],
					reasoningMaxTokens: null,
					minimumRetentionDays: undefined as number | undefined,
					accountOptions: undefined as Record<string, boolean> | undefined,
					releaseDate: '2026-01-02'
				}
			},
			providers: {
				openai: {
					name: 'OpenAI',
					stogasByok: true as true | undefined,
					stogasManaged: undefined as true | undefined,
					companyId: 'openai',
					accountLocations: ['DE', 'US'] as string[] | undefined,
					accountOptions: undefined as Array<Record<string, unknown>> | undefined
				}
			},
			routes: {
				'openai-responses': {
					providerId: 'openai',
					interface: 'responses',
					inputModalities: ['text', 'image'],
					capabilities: structuredClone(capabilities),
					sampling: structuredClone(sampling),
					hosting: undefined as string | undefined,
					documentFormats: undefined as { extensions: string[]; mediaTypes: string[] } | undefined,
					dataHandling: structuredClone(dataHandling),
					hostedTools: {} as Record<string, object>
				}
			},
			deployments: {
				'openai-gpt-test': {
					modelId: 'gpt-test',
					routeIds: ['openai-responses'],
					hosting: undefined as string | undefined,
					upstream: { model: 'gpt-test' } as Record<string, unknown>,
					pricing: {
						input_tokens: { per_1m_tokens: '1' },
						cached_input_tokens: { per_1m_tokens: '0.5' },
						output_tokens: { per_1m_tokens: '2' }
					}
				}
			}
		}
	};
}

function changed(mutator: Mutator) {
	const source = sourceFixture();
	mutator(source);
	return source;
}

function testRejections(cases: RejectionCase[]) {
	test.each(cases)('%s', (_name, mutate, message) => {
		expect(() => buildCatalog(changed(mutate))).toThrow(message);
	});
}

/** The hash of a deployment's chain on a route, as the catalog's file of chain hashes states it. */
function chainHash(
	catalog: ReturnType<typeof buildCatalog>,
	id = 'openai-gpt-test',
	routeId = 'openai-responses'
) {
	return chainHashes(catalog).graph[id][routeId];
}

function frozen<Value>(value: Value): Value {
	if (value !== null && typeof value === 'object') {
		Object.values(value).forEach(frozen);
		Object.freeze(value);
	}
	return value;
}

function setPeriods(node: object, periods: unknown[]) {
	Object.assign(node, { periods });
}

function addSecondOpenAIRoute(source: Source) {
	source.graph.routes['openai-chat-completions'] = {
		providerId: 'openai',
		interface: 'chat_completions',
		inputModalities: ['text', 'image'],
		capabilities: structuredClone(capabilities),
		sampling: structuredClone(sampling),
		dataHandling: structuredClone(dataHandling)
	};
}

/** A route as a batch API, which runs a file of requests as one job and never streams. */
function asBatch(source: Source, routeId: string) {
	const route = source.graph.routes[routeId];
	route.batch = true;
	route.capabilities.streaming = false;
}

/** A later checkpoint of the test model's name. */
function addCheckpoint(source: Source, id: string) {
	const models: Record<string, object> = source.graph.models;
	const [earlier] = Object.keys(models);
	models[id] = {
		...models[earlier!],
		name: 'GPT Test 0813',
		releaseDate: '2026-08-13',
		succeeds: earlier
	};
}

/**
 * Ends the test model's ID with the date of its checkpoint, which its deployment does not name, and
 * makes its name a group.
 */
function dateCheckpoint(source: Source) {
	const { models, deployments } = source.graph as unknown as Record<
		string,
		Record<string, Record<string, unknown>>
	>;
	Object.assign(source.graph, {
		groups: { 'gpt-test': { authorId: 'openai', name: 'GPT Test', type: 'checkpoints' } }
	});
	models!['gpt-test-0102'] = { ...models!['gpt-test']!, groupIds: ['gpt-test'] };
	deployments!['openai-gpt-test-0102'] = {
		...deployments!['openai-gpt-test'],
		modelId: 'gpt-test-0102'
	};
	delete models!['gpt-test'];
	delete deployments!['openai-gpt-test'];
}

/** Gives the dated test model a weights repository, and what its deployment calls, beside a later checkpoint. */
function callsWeights(source: Source, repository: string, model: string) {
	dateCheckpoint(source);
	addCheckpoint(source, 'gpt-test-0813');
	const graph = source.graph as unknown as Record<string, Record<string, object>>;
	Object.assign(graph.models!['gpt-test-0102']!, {
		openWeights: true,
		weightsUrl: `https://weights.example/openai/${repository}`
	});
	Object.assign(graph.deployments!['openai-gpt-test-0102']!, { upstream: { model } });
}

/**
 * Moves the test deployment to the unversioned model of a name with two checkpoints, whose facts are
 * the test model's own.
 */
function unversionedOffer(
	source: Source,
	facts: object = {},
	upstream: object = { model: 'gpt-test' }
) {
	dateCheckpoint(source);
	addCheckpoint(source, 'gpt-test-0813');
	const { models, deployments } = source.graph as unknown as Record<string, Record<string, object>>;
	models!['gpt-test-unversioned'] = {
		...models!['gpt-test-0102']!,
		name: 'GPT Test (unversioned)',
		...facts
	};
	deployments!['openai-gpt-test-unversioned'] = {
		...deployments!['openai-gpt-test-0102']!,
		modelId: 'gpt-test-unversioned',
		upstream
	};
	delete deployments!['openai-gpt-test-0102'];
}

/** Gives both checkpoints beside the unversioned model of the test published weights. */
function openCheckpoints(source: Source) {
	const models: Record<string, object> = source.graph.models;
	for (const id of ['gpt-test-0102', 'gpt-test-0813'])
		Object.assign(models[id]!, {
			openWeights: true,
			weightsUrl: `https://weights.example/openai/${id}`
		});
}

/** Adds a model that an author made from another one, which nothing deploys. */
function madeFrom(source: Source, id: string, authorId: string, ...baseModelIds: string[]) {
	const models: Record<string, object> = source.graph.models;
	models[id] = {
		...models['gpt-test'],
		authorId,
		name: `${id} model`,
		openWeights: true,
		weightsUrl: `https://weights.example/${authorId}/${id}`,
		...(baseModelIds.length && { baseModelIds })
	};
}

/** Adds an author's weights of a model without its refusals, which nothing deploys. */
function withoutRefusals(
	source: Source,
	id: string,
	{ authorId = 'openai', original = 'gpt-test' } = {}
) {
	const models: Record<string, object> = source.graph.models;
	models[id] = {
		...models[original],
		authorId,
		name: `${id} uncensored`,
		openWeights: true,
		weightsUrl: `https://weights.example/${authorId}/${id}`,
		baseModelIds: [original],
		refusalsRemoved: true
	};
}

/** A second deployment of the model that serves the model's own values. */
function addPlainDeployment(source: Source) {
	source.graph.deployments['openai-gpt-test-us'] = {
		...structuredClone(source.graph.deployments['openai-gpt-test']),
		upstream: { model: 'gpt-test', inferenceGeo: 'us' }
	};
}

/**
 * Three deployments of the model at the provider, of which those in `without` serve no structured
 * outputs because their route has none.
 */
function threeDeployments(source: Source, without: string[] = []) {
	addSecondOpenAIRoute(source);
	source.graph.routes['openai-chat-completions'].capabilities.structuredOutputs = false;
	addPlainDeployment(source);
	const { deployments } = source.graph;
	deployments['openai-gpt-test-flex'] = {
		...structuredClone(deployments['openai-gpt-test']),
		upstream: { model: 'gpt-test', serviceTier: 'flex' }
	};
	for (const id of without) deployments[id].routeIds = ['openai-chat-completions'];
	return deployments as Record<string, object>;
}

/** The fixture's provider under another ID, as the offering of another company. */
function asProvider(source: Source, providerId: string, companyId: string, name: string) {
	source.companies[companyId] = { name, headquarteredCountry: 'US' };
	source.graph.providers[providerId] = { ...source.graph.providers.openai, companyId };
	delete source.graph.providers.openai;
}

/** Azure beside OpenAI, each offering the fixture's model. */
function withAzure(source: Source) {
	source.companies.microsoft = { name: 'Microsoft', headquarteredCountry: 'US' };
	source.graph.providers.azure = { ...source.graph.providers.openai, companyId: 'microsoft' };
	source.graph.routes['azure-responses'] = {
		...source.graph.routes['openai-responses'],
		providerId: 'azure'
	};
	source.graph.deployments['azure-gpt-test'] = {
		...source.graph.deployments['openai-gpt-test'],
		routeIds: ['azure-responses'],
		upstream: {
			model: 'gpt-test',
			modelFormat: 'OpenAI',
			modelVersion: '2026-01-01',
			deploymentType: 'global_standard'
		}
	};
}

function asAzure(source: Source) {
	asProvider(source, 'azure', 'microsoft', 'Microsoft');
	source.graph.routes['azure-responses'] = {
		...source.graph.routes['openai-responses'],
		providerId: 'azure'
	};
	delete source.graph.routes['openai-responses'];
	source.graph.deployments['azure-gpt-test'] = {
		...source.graph.deployments['openai-gpt-test'],
		routeIds: ['azure-responses'],
		upstream: {
			model: 'gpt-test',
			modelFormat: 'OpenAI',
			modelVersion: '2026-01-01',
			deploymentType: 'global_standard'
		}
	};
	delete source.graph.deployments['openai-gpt-test'];
}

function asAnthropic(source: Source) {
	asProvider(source, 'anthropic', 'anthropic', 'Anthropic');
	source.graph.routes['anthropic-messages'] = {
		...source.graph.routes['openai-responses'],
		providerId: 'anthropic',
		interface: 'messages'
	};
	delete source.graph.routes['openai-responses'];
	source.graph.deployments['anthropic-gpt-test-us'] = {
		...source.graph.deployments['openai-gpt-test'],
		routeIds: ['anthropic-messages'],
		upstream: { model: 'gpt-test', inferenceGeo: 'us' }
	};
	delete source.graph.deployments['openai-gpt-test'];
}

/** Google AI Studio, which calls the fixture's model on Gemini's wire, with these tools. */
function asGoogleAIStudio(source: Source, hostedTools: Record<string, object>) {
	asProvider(source, 'google-ai-studio', 'google', 'Google');
	source.graph.routes['google-ai-studio-generate-content'] = {
		...source.graph.routes['openai-responses'],
		providerId: 'google-ai-studio',
		interface: 'generate_content',
		hostedTools
	};
	delete source.graph.routes['openai-responses'];
	source.graph.deployments['google-ai-studio-gpt-test'] = {
		...source.graph.deployments['openai-gpt-test'],
		routeIds: ['google-ai-studio-generate-content']
	};
	delete source.graph.deployments['openai-gpt-test'];
}

function asAzureClaude(source: Source) {
	asAzure(source);
	source.companies.anthropic = { name: 'Anthropic', headquarteredCountry: 'US' };
	source.graph.authors.anthropic = { name: 'Anthropic', companyId: 'anthropic' };
	source.graph.models['gpt-test'].authorId = 'anthropic';
	source.graph.routes['azure-anthropic-messages'] = {
		...source.graph.routes['azure-responses'],
		interface: 'messages'
	};
	delete source.graph.routes['azure-responses'];
	source.graph.deployments['azure-gpt-test'].routeIds = ['azure-anthropic-messages'];
	source.graph.deployments['azure-gpt-test'].upstream.modelFormat = 'Anthropic';
}

/**
 * Amazon Bedrock running the fixture's model in one Region, or in the Regions of an inference
 * geography. The model has open weights there, because OpenAI's others use routes of their own.
 */
function asBedrock(
	source: Source,
	inferenceGeo: string,
	regions?: string[],
	{
		model = 'gpt-test',
		openWeights = true,
		routeId = 'aws-bedrock-runtime-chat-completions',
		serviceTier
	}: { model?: string; openWeights?: boolean; routeId?: string; serviceTier?: string } = {}
) {
	asProvider(source, 'aws', 'amazon', 'Amazon');
	if (openWeights)
		Object.assign(source.graph.models['gpt-test'], {
			openWeights,
			weightsUrl: 'https://weights.example/openai/GPT-Test'
		});
	source.graph.routes[routeId] = {
		...source.graph.routes['openai-responses'],
		providerId: 'aws',
		interface: 'chat_completions'
	};
	delete source.graph.routes['openai-responses'];
	// The ID of an inference profile names its geography, so its deployment does not.
	const profile = model.startsWith(`${inferenceGeo}.`);
	source.graph.deployments = {
		[['aws-gpt-test', serviceTier, inferenceGeo].filter(Boolean).join('-')]: {
			...source.graph.deployments['openai-gpt-test'],
			routeIds: [routeId],
			upstream: {
				model,
				...(!profile && { inferenceGeo }),
				...(regions && { regions }),
				...(serviceTier && { serviceTier })
			}
		}
	};
	for (const [country, name, ...inCountry] of [
		['DE', 'Germany', 'eu-central-1', 'eusc-de-east-1'],
		['ES', 'Spain', 'eu-south-2'],
		['FR', 'France', 'eu-west-3'],
		['GB', 'United Kingdom', 'eu-west-2'],
		['IE', 'Ireland', 'eu-west-1'],
		['IT', 'Italy', 'eu-south-1'],
		['SE', 'Sweden', 'eu-north-1'],
		[
			'US',
			'United States',
			'us-east-1',
			'us-east-2',
			'us-gov-east-1',
			'us-gov-west-1',
			'us-west-1',
			'us-west-2'
		]
	] as const) {
		source.locations[country] = { name, kind: 'country' };
		for (const region of inCountry)
			source.locations[`aws-${region}`] = {
				name: `AWS ${region}`,
				kind: 'cloud_region',
				provider: 'aws',
				in: country
			};
	}
	source.locations.eu!.countries = ['CY', 'DE', 'ES', 'FR', 'IE', 'IT', 'SE'];
}

describe('catalog source compiler invariants', () => {
	test('rejects invalid IDs in every collection before interpreting their node fields', () => {
		for (const kind of ['authors', 'groups', 'models', 'providers', 'routes', 'deployments']) {
			for (const id of [
				'Uppercase',
				'has/slash',
				'kind:id',
				'__proto__',
				'trailing\n',
				'a: injected',
				'a'.repeat(129),
				// The value of a fact that no source states.
				'unknown'
			]) {
				const source = sourceFixture();
				source.graph[kind] = { ...source.graph[kind], [id]: { unvalidated: true } };
				expect(() => buildCatalog(source)).toThrow(`${kind}: invalid node ID`);
			}
		}
	});

	test('compiles the groups of a version and of a line without changing execution identity', () => {
		const source = sourceFixture();
		const original = buildCatalog(source);
		source.graph.groups = {
			root: { authorId: 'openai', name: 'Root', type: 'family' },
			version: { authorId: 'openai', name: 'Version', type: 'generation', parentIds: ['root'] },
			minor: { authorId: 'openai', name: 'Minor', type: 'generation', parentIds: ['version'] },
			line: { authorId: 'openai', name: 'Line', type: 'line', parentIds: ['root'] }
		};
		source.graph.models['gpt-test'].groupIds = ['minor', 'line'];
		const grouped = buildCatalog(source);
		expect(grouped.graph.groups.minor).toEqual({
			authorId: 'openai',
			name: 'Minor',
			type: 'generation',
			parentIds: ['version']
		});
		expect(grouped.graph.models['gpt-test'].groupIds).toEqual(['line', 'minor']);
		expect(chainHash(grouped)).toBe(chainHash(original));
		for (const [mutate, message] of [
			[
				(value) => {
					value.graph.groups.root.parentIds = ['line'];
				},
				'acyclic'
			],
			[
				(value) => {
					value.graph.groups.version.type = 'family';
				},
				'Group version: a family has no parent'
			],
			[
				(value) => {
					value.graph.groups.root.type = 'line';
				},
				'Group root: name the parent of the line'
			],
			// Every pair of a version and a line would need a group of its own, and each new model an
			// entry in it that nothing asks for.
			[
				(value) => {
					value.graph.groups.line.parentIds = ['root', 'version'];
				},
				'Group line: a line has one parent, and a model that belongs to two groups names both'
			],
			[
				(value) => {
					value.graph.groups.line.parentIds = ['version'];
				},
				'Group line: the parent version is of the type generation, which holds no line'
			],
			[
				(value) => {
					value.graph.groups.version.parentIds = ['line'];
				},
				'Group version: the parent line is of the type line, which holds no generation'
			],
			[
				(value) => {
					value.graph.groups.line.parentIds = ['missing'];
				},
				'missing parent'
			],
			[
				(value) => {
					value.graph.groups.line.parentIds = ['root', 'root'];
				},
				'unique list'
			],
			[
				(value) => {
					value.graph.models['gpt-test'].groupIds = ['missing'];
				},
				'missing referenced node'
			],
			[
				(value) => {
					value.graph.models['gpt-test'].groupIds = ['minor', 'version'];
				},
				'Model gpt-test: leave out the group version, which holds minor'
			],
			[
				(value) => {
					value.graph.groups.minor.type = 'checkpoints';
				},
				'gpt-test: leave out the group minor, which holds only the checkpoints of its name'
			],
			[
				(value) => {
					value.graph.authors.other = { name: 'Other', companyId: 'openai' };
					value.graph.groups.line.authorId = 'other';
				},
				'another author'
			]
		] as const) {
			const invalid = structuredClone(source);
			mutate(invalid);
			expect(() => buildCatalog(invalid)).toThrow(message);
		}
	});

	describe('links a model to the models that its weights were made from', () => {
		type Models = Record<string, Record<string, unknown>>;
		const modelsOf = (source: Source) => source.graph.models as unknown as Models;
		/**
		 * DeepSeek's weights, those that an author without a known country made from them, and those
		 * that Anthropic made from these.
		 */
		function line(mutate?: Mutator) {
			return changed((source) => {
				source.companies.anthropic = { name: 'Anthropic', headquarteredCountry: 'US' };
				source.companies.deepseek = { name: 'DeepSeek', headquarteredCountry: 'CN' };
				source.locations.CN = { name: 'China', kind: 'country' };
				Object.assign(source.graph.authors, {
					anthropic: { name: 'Anthropic', companyId: 'anthropic' },
					deepseek: { name: 'DeepSeek', companyId: 'deepseek' },
					somebody: { name: 'Somebody', companyId: 'unknown' }
				});
				madeFrom(source, 'original', 'deepseek');
				madeFrom(source, 'tuned', 'somebody', 'original');
				madeFrom(source, 'edited', 'anthropic', 'tuned');
				mutate?.(source);
			});
		}
		const built = (source: Source) => buildCatalog(source).graph.models as unknown as Models;
		const links = ({
			baseModelIds,
			derivedModelIds,
			originAuthorIds,
			originCountries
		}: Record<string, unknown>) => [
			baseModelIds,
			derivedModelIds,
			originAuthorIds,
			originCountries
		];

		test('through each step, with every author and country that a rule about weights asks for', () => {
			const models = built(line());
			expect(links(models['gpt-test'])).toEqual([[], [], ['openai'], ['US']]);
			expect(links(models.original)).toEqual([[], ['edited', 'tuned'], ['deepseek'], ['CN']]);
			expect(links(models.tuned)).toEqual([
				['original'],
				['edited'],
				['deepseek', 'somebody'],
				['CN', 'unknown']
			]);
			// The nearest one comes first.
			expect(links(models.edited)).toEqual([
				['tuned', 'original'],
				[],
				['anthropic', 'deepseek', 'somebody'],
				['CN', 'US', 'unknown']
			]);
		});

		test('and lists a model that two others share once', () => {
			const models = built(
				line((source) => {
					madeFrom(source, 'other', 'anthropic', 'original');
					madeFrom(source, 'merged', 'anthropic', 'edited', 'other');
				})
			);
			expect(links(models.merged)).toEqual([
				['edited', 'other', 'tuned', 'original'],
				[],
				['anthropic', 'deepseek', 'somebody'],
				['CN', 'US', 'unknown']
			]);
			expect(models.original.derivedModelIds).toEqual(['edited', 'merged', 'other', 'tuned']);
		});

		test('and keeps the chain of a model from which another one is made', () => {
			const chain = chainHash(buildCatalog(line()));
			expect(
				chainHash(buildCatalog(line((source) => madeFrom(source, 'later', 'openai', 'gpt-test'))))
			).toBe(chain);
		});

		test('and says which of them had their refusals removed, under any name', () => {
			const models = built(
				line((source) => {
					withoutRefusals(source, 'gpt-test-uncensored-anthropic', { authorId: 'anthropic' });
					madeFrom(source, 'seeker', 'anthropic', 'original');
					modelsOf(source).seeker.refusalsRemoved = true;
				})
			);
			expect(models['gpt-test-uncensored-anthropic']).toMatchObject({
				baseModelIds: ['gpt-test'],
				groupIds: [],
				refusalsRemoved: true
			});
			expect(models.seeker.refusalsRemoved).toBe(true);
			expect(models.tuned.refusalsRemoved).toBe(false);
			expect(models['gpt-test']).toMatchObject({
				derivedModelIds: ['gpt-test-uncensored-anthropic'],
				refusalsRemoved: false
			});
		});

		test('and says so where an author does not name the model that it used', () => {
			const models = built(
				line((source) => {
					madeFrom(source, 'undisclosed', 'anthropic', 'unknown');
					madeFrom(source, 'merged', 'openai', 'original', 'undisclosed');
					withoutRefusals(source, 'gpt-test-uncensored-anthropic', { authorId: 'anthropic' });
					modelsOf(source)['gpt-test-uncensored-anthropic'].baseModelIds = ['unknown'];
				})
			);
			const origins = ['anthropic', 'unknown'];
			expect(links(models.undisclosed)).toEqual([
				['unknown'],
				['merged'],
				origins,
				['US', 'unknown']
			]);
			expect(links(models['gpt-test-uncensored-anthropic'])).toEqual([
				['unknown'],
				[],
				origins,
				['US', 'unknown']
			]);
			// What a base does not name stays unknown in everything that is made from it.
			expect(links(models.merged)).toEqual([
				['original', 'undisclosed', 'unknown'],
				[],
				['anthropic', 'deepseek', 'openai', 'unknown'],
				['CN', 'US', 'unknown']
			]);
		});

		const rejections: [string, (models: Models) => unknown, string][] = [
			[
				'a base that the catalog does not list',
				(models) => (models.tuned.baseModelIds = ['unlisted']),
				'Model tuned: baseModelIds: missing referenced node unlisted'
			],
			[
				'a model made from itself',
				(models) => (models.tuned.baseModelIds = ['tuned']),
				'Model tuned: baseModelIds leads back to tuned, so it forms a loop'
			],
			[
				'two models made from each other',
				(models) => (models.original.baseModelIds = ['edited']),
				'leads back to original, so it forms a loop'
			],
			[
				'a base named twice',
				(models) => (models.tuned.baseModelIds = ['original', 'original']),
				'tuned: baseModelIds names original twice'
			],
			[
				'a base that was released later',
				(models) => (models.original.releaseDate = '2027-01-01'),
				'tuned: original was released later, so these weights were not made from it'
			],
			[
				'removed refusals without the model that had them',
				(models) => (models.original.refusalsRemoved = true),
				'original: name the model that had the refusals in baseModelIds, or unknown if its author does not'
			],
			...(
				[
					['ID', {}],
					['name', { name: 'Tuned Heretic' }],
					['alias', { aliases: ['tuned-abliterated'] }],
					['repository', { weightsUrl: 'https://weights.example/somebody/Decensored' }]
				] as const
			).map(([where, facts]): [string, (models: Models) => unknown, string] => {
				const id = where === 'ID' ? 'derestricted-somebody' : 'tuned';
				return [
					`a model whose ${where} alone says that its refusals were removed`,
					(models) => (models[id] = { ...models.tuned, name: 'Tuned too', ...facts }),
					`${id}: state refusalsRemoved, because its names say that its refusals were removed`
				];
			})
		];
		test.each(rejections)('and rejects %s', (_name, mutate, message) => {
			expect(() => buildCatalog(line((source) => void mutate(modelsOf(source))))).toThrow(message);
		});
	});

	test('rejects a group that names no author', () => {
		expect(() =>
			buildCatalog(
				changed((source) =>
					Object.assign(source.graph, { groups: { gpt: { name: 'GPT', type: 'family' } } })
				)
			)
		).toThrow('missing referenced node');
	});

	test.each(['0', '0.001', '0.042', '0.000000000000000000000000000000000001', '1000000000000'])(
		'preserves exact rate %s USD',
		(rate) => {
			const source = sourceFixture();
			source.graph.deployments['openai-gpt-test'].pricing.output_tokens.per_1m_tokens = rate;
			expect(
				buildCatalog(source).graph.deployments['openai-gpt-test'].pricing.output_tokens
					.per_1m_tokens
			).toBe(rate);
		}
	);
	test('gives an author whose company no source names unknown headquarters', () => {
		const source = sourceFixture();
		source.graph.authors.openai = { name: 'OpenAI', companyId: 'unknown' };
		expect(buildCatalog(source).graph.authors.openai).toMatchObject({
			companyId: 'unknown',
			headquarteredCountry: 'unknown'
		});
	});

	test('materializes one minimal graph without provider defaults', () => {
		const catalogs = buildCatalog(sourceFixture());
		expect(catalogs.graph.deployments['openai-gpt-test']).toMatchObject({
			contextWindowTokens: 1000,
			maxOutputTokens: 200,
			routes: { 'openai-responses': { reasoningEfforts: ['low', 'high'] } }
		});
		expect(catalogs.graph.providers.openai).toEqual({
			accountLocations: ['DE', 'US'],
			accountOptions: [],
			aliases: [],
			companyId: 'openai',
			headquarteredCountry: 'US',
			name: 'OpenAI'
		});
	});

	test('keeps the note of a route on the route and in its chains, and nowhere else', () => {
		const source = changed(addSecondOpenAIRoute);
		source.graph.deployments['openai-gpt-test'].routeIds.push('openai-chat-completions');
		Object.assign(source.graph.routes['openai-responses'], { note: 'Of the route.' });
		const { graph } = buildCatalog(source);
		expect(graph.routes['openai-responses'].note).toBe('Of the route.');
		expect(graph.routes['openai-chat-completions']).not.toHaveProperty('note');
		expect(JSON.stringify(graph.deployments)).not.toContain('Of the route.');
		const { route } = catalogChain(graph, 'openai-gpt-test', 'openai-responses');
		expect(route.data.note).toBe('Of the route.');
	});

	test('states of every model whether it reasons past the output limit of a request', () => {
		const source = changed((source) => {
			madeFrom(source, 'other', 'openai');
			Object.assign(source.graph.models['gpt-test'], { reasonsPastOutputLimit: true });
		});
		const { graph } = buildCatalog(source);
		expect(graph.models['gpt-test'].reasonsPastOutputLimit).toBe(true);
		expect(graph.models.other!.reasonsPastOutputLimit).toBe(false);
		const { model } = catalogChain(graph, 'openai-gpt-test', 'openai-responses');
		expect(model.data.reasonsPastOutputLimit).toBe(true);
	});

	test('accepts aliases that add or remove the snapshot date, or name a group', () => {
		const source = sourceFixture();
		const { models } = source.graph;
		Object.assign(source.graph, {
			groups: { gpt: { authorId: 'openai', name: 'GPT', type: 'family' } }
		});
		Object.assign(models['gpt-test'], { aliases: ['gpt'], groupIds: ['gpt'] });
		models['gpt-opus-4-5'] = {
			...models['gpt-test'],
			name: 'GPT Opus 4.5',
			aliases: ['gpt-opus-4-5-20260102'],
			groupIds: [],
			snapshot: '2026-01-02'
		};
		models['gpt-snap-2026-01-03'] = {
			...models['gpt-test'],
			name: 'GPT Snap',
			aliases: ['gpt-snap'],
			groupIds: [],
			snapshot: '2026-01-03'
		};
		const built = buildCatalog(source).graph;
		expect(built.models['gpt-test'].aliases).toEqual(['gpt']);
		expect(built.models['gpt-opus-4-5'].aliases).toEqual(['gpt-opus-4-5-20260102']);
		expect(built.models['gpt-snap-2026-01-03'].aliases).toEqual(['gpt-snap']);
		// The model that the author's API serves under a group's ID shares it as an alias.
		expect(Object.keys(built.groups)).toEqual(['gpt']);
	});

	test('accepts a deployment that calls weights by a name without a date, as their author published them', () => {
		const source = changed((source) => callsWeights(source, 'GPT-Test', 'openai/gpt-test-maas'));
		const { deployments, groups } = buildCatalog(source).graph;
		expect(deployments['openai-gpt-test-0102'].upstream.model).toBe('openai/gpt-test-maas');
		expect(Object.keys(groups)).toEqual(['gpt-test']);
	});

	test('lists an offer that does not say which checkpoint runs under the unversioned model of the name', () => {
		const { deployments, models } = buildCatalog(
			changed((source) => unversionedOffer(source))
		).graph;
		expect(deployments['openai-gpt-test-unversioned'].modelId).toBe('gpt-test-unversioned');
		expect(models['gpt-test-unversioned']).toMatchObject({
			groupIds: ['gpt-test'],
			releaseDate: '2026-01-02',
			snapshot: null,
			succeeds: null,
			successorIds: [],
			weightsUrl: null
		});
		// What only some checkpoints have is left out, and a smaller window than theirs is allowed.
		const narrower = {
			contextWindowTokens: 900,
			inputModalities: ['text'],
			reasoningEfforts: ['low']
		};
		expect(
			buildCatalog(changed((source) => unversionedOffer(source, narrower))).graph.models[
				'gpt-test-unversioned'
			]
		).toMatchObject(narrower);
		// Whichever checkpoint runs, its weights are published, but nobody says which.
		const open = changed((source) => {
			unversionedOffer(source, { openWeights: true });
			openCheckpoints(source);
		});
		expect(buildCatalog(open).graph.models['gpt-test-unversioned']).toMatchObject({
			openWeights: true,
			weightsUrl: null
		});
	});

	test('gives a model the names of its weights repository', () => {
		const aliases = (repository: string, id = 'gpt-test', change?: Mutator) =>
			buildCatalog(
				changed((source) => {
					const models: Record<string, object> = source.graph.models;
					if (id !== 'gpt-test') models[id] = { ...models['gpt-test'], name: id };
					Object.assign(models[id]!, {
						openWeights: true,
						weightsUrl: `https://weights.example/openai/${repository}`
					});
					change?.(source);
				})
			).graph.models[id].aliases;
		// The whole name, then without the precision, then without the author, whom the ID leaves out.
		expect(aliases('OpenAI-GPT-Test-120B-BF16')).toEqual([
			'openai-gpt-test-120b-bf16',
			'openai-gpt-test-120b',
			'gpt-test-120b'
		]);
		expect(aliases('GPT-Test-120B.v2-NVFP4')).toEqual([
			'gpt-test-120b.v2-nvfp4',
			'gpt-test-120b.v2'
		]);
		expect(aliases('GPT-Test-9B-it')).toEqual(['gpt-test-9b-it']);
		// An author's name goes in each form that clients send.
		expect(
			aliases('Open-AI-Test-9B', 'gpt-test', (source) =>
				Object.assign(source.graph.authors.openai, { aliases: ['open-ai'] })
			)
		).toEqual(['open-ai-test-9b', 'test-9b']);
		// A request finds the ID in any spelling, and an author's name that the ID holds is part of it.
		expect(aliases('Test_GPT')).toEqual([]);
		expect(aliases('OpenAI-Nine-9B', 'openai-nine')).toEqual(['openai-nine-9b']);
		// The names of an ID that ends with its author do too, because other authors have them as well.
		expect(
			aliases('GPT-Test-Uncensored-FP8', 'gpt-test-uncensored-openai', (source) => {
				Object.assign(source.graph.models['gpt-test'], { openWeights: true });
				Object.assign(source.graph.models, {
					'gpt-test-uncensored-openai': {
						...(source.graph.models as Record<string, object>)['gpt-test-uncensored-openai'],
						baseModelIds: ['gpt-test'],
						refusalsRemoved: true
					}
				});
				Object.assign(source.graph.models['gpt-test'], {
					weightsUrl: 'https://weights.example/openai/GPT-Test'
				});
			})
		).toEqual(['gpt-test-uncensored-fp8-openai']);
		// They stand beside the aliases that the file lists.
		expect(
			aliases('GPT-Test-9B', 'gpt-test', (source) =>
				Object.assign(source.graph.models['gpt-test'], {
					aliases: ['gpt-test-2026-01-02'],
					snapshot: '2026-01-02'
				})
			)
		).toEqual(['gpt-test-2026-01-02', 'gpt-test-9b']);
		// A name that the author has given to several checkpoints stays the group's.
		const { graph } = buildCatalog(
			changed((source) => callsWeights(source, 'GPT-Test', 'openai/gpt-test-maas'))
		);
		expect(graph.models['gpt-test-0102'].aliases).toEqual([]);
	});

	test('lets a model and a deployment share an ID, because a reference states its kind', () => {
		const { deployments, models } = buildCatalog(
			changed((source) => {
				source.graph.models['openai-gpt-test'] = {
					...structuredClone(source.graph.models['gpt-test']),
					name: 'GPT Other'
				};
			})
		).graph;
		expect(Object.keys(models)).toContain('openai-gpt-test');
		expect(Object.keys(deployments)).toContain('openai-gpt-test');
	});

	test('is deterministic across source map insertion order', () => {
		const source = sourceFixture();
		const reversed = structuredClone(source);
		reversed.graph = Object.fromEntries(
			Object.entries(reversed.graph).reverse()
		) as Source['graph'];
		for (const key of Object.keys(reversed.graph) as Array<keyof Source['graph']>) {
			reversed.graph[key] = Object.fromEntries(
				Object.entries(reversed.graph[key]).reverse()
			) as never;
		}
		expect(canonicalJson(buildCatalog(reversed))).toBe(canonicalJson(buildCatalog(source)));
	});

	test('derives the places that contain each place from the countries that regions list', () => {
		const source = sourceFixture();
		source.locations['US-CA'] = { name: 'California', kind: 'subdivision' };
		source.locations.JP = { name: 'Japan', kind: 'country' };
		source.locations.AQ = { name: 'Antarctica', kind: 'country' };
		source.locations.asia = {
			name: 'Asia',
			kind: 'continent',
			countries: ['CY', 'JP']
		};
		source.graph.providers.openai.accountLocations = ['AQ', 'CY', 'DE'];
		Object.assign(source.graph.routes['openai-responses'].dataHandling, {
			processingLocation: 'eu',
			storageLocation: 'US-CA'
		});
		const { locations } = buildCatalog(source);
		expect(Object.keys(locations)).toEqual(Object.keys(locations).sort());
		expect(locations.world).toEqual({ name: 'World', kind: 'world', parentIds: [] });
		expect(locations.asia).toEqual({
			name: 'Asia',
			kind: 'continent',
			countries: ['CY', 'JP'],
			parentIds: ['world']
		});
		// The EU lists Cyprus and lies in Europe, which also lists it, so Europe is no parent.
		expect(locations.CY).toEqual({ name: 'Cyprus', kind: 'country', parentIds: ['asia', 'eu'] });
		expect(locations.eu!.parentIds).toEqual(['europe']);
		expect(locations.europe!.parentIds).toEqual(['world']);
		// A country that no region lists lies in world, and a subdivision in its country.
		expect(locations.AQ).toEqual({ name: 'Antarctica', kind: 'country', parentIds: ['world'] });
		expect(locations['US-CA']).toEqual({
			name: 'California',
			kind: 'subdivision',
			parentIds: ['US']
		});
	});

	test('places a cloud region in its country, though no record names it', () => {
		// A policy can name a region before a deployment runs there, as it can name any country.
		const source = sourceFixture();
		source.locations['openai-frankfurt'] = {
			name: 'OpenAI Frankfurt',
			kind: 'cloud_region',
			provider: 'openai',
			in: 'DE'
		};
		const { locations } = buildCatalog(source);
		expect(locations['openai-frankfurt']).toEqual({
			name: 'OpenAI Frankfurt',
			kind: 'cloud_region',
			provider: 'openai',
			parentIds: ['DE']
		});
		// A policy that names the country or the union still takes the region, and one that names the
		// region takes nothing wider.
		const places = placeIndex(locations);
		expect(locationWithin(places, 'openai-frankfurt')).toEqual([
			'DE',
			'eu',
			'europe',
			'openai-frankfurt',
			'world'
		]);
		expect(locationWithin(places, 'DE')).not.toContain('openai-frankfurt');
		expect(countriesIn(places, 'openai-frankfurt')).toEqual([]);
	});

	test('lists a country that no record names', () => {
		// A company's headquarters and an access policy name any country, so every one is a place.
		const source = sourceFixture();
		Object.assign(source.companies.openai, { headquarteredCountry: 'FR' });
		const { companies, locations } = buildCatalog(source);
		expect(companies.openai!.headquarteredCountry).toBe('FR');
		expect(locations.FR).toEqual({ name: 'France', kind: 'country', parentIds: ['eu'] });
		expect(locations.CA!.parentIds).toEqual(['north-america']);
	});

	test('keeps a region inside another only when the other lists all of its countries', () => {
		const source = sourceFixture();
		// The EU holds Germany but not Switzerland, so a region of both lies only in Europe.
		source.locations.alps = { name: 'Alps', kind: 'region', countries: ['CH', 'DE'] };
		source.graph.routes['openai-responses'].dataHandling.processingLocation = 'alps';
		const { locations } = buildCatalog(source);
		expect(locations.alps!.parentIds).toEqual(['europe']);
		expect(locations.DE!.parentIds).toEqual(['alps', 'eu']);
	});

	test('reads a place index that a catalog lists, and rejects one that cannot be', () => {
		const places = placeIndex(buildCatalog(sourceFixture()).locations);
		expect(places.countries.get('eu')).toEqual(['CY', 'DE', 'FR']);
		expect(countriesIn(places, 'eu')).toEqual(['CY', 'DE', 'FR']);
		expect(countriesIn(places, 'DE')).toEqual(['DE']);
		expect(locationWithin(places, 'FR')).toEqual(['FR', 'eu', 'europe', 'world']);
		// A place that the catalog does not list holds only itself.
		expect(locationWithin(places, 'JP')).toEqual(['JP']);
		expect(locationWithin(places, 'unknown')).toEqual(['unknown']);
		// Nothing kept lies within every place.
		expect(locationWithin(places, 'none')).toEqual([...places.within.keys(), 'none'].sort());
		const place = (parentIds: string[]) => ({ name: 'Place', parentIds });
		for (const [locations, message] of [
			[{ world: place(['eu']), eu: place(['world']) }, 'Locations must have world'],
			[{ world: place([]), eu: place([]) }, 'Location eu lies in no place'],
			[{ world: place([]), eu: place(['emea']) }, 'Location eu lies in unknown place emea'],
			[{ world: place([]), eu: place(['world', 'world']) }, 'Location eu repeats a parent'],
			[{ world: place([]), eu: place(['europe']), europe: place(['eu']) }, 'lies in itself']
		] as const)
			expect(() => placeIndex(locations), message).toThrow(message);
	});

	describe('rejects invalid locations and places that they do not list', () => {
		testRejections([
			[
				'no world',
				(source: Source) => {
					delete source.locations.world;
				},
				'Locations must have world'
			],
			[
				'listed parents',
				(source: Source) => (source.locations.DE.parentIds = ['eu']),
				'Location DE: the places that contain it follow from the countries that regions list, so it lists no parentIds'
			],
			...(
				[
					['region without countries', (source: Source) => delete source.locations.eu.countries],
					['country with countries', (source: Source) => (source.locations.DE.countries = ['DE'])],
					['world with countries', (source: Source) => (source.locations.world.countries = ['DE'])]
				] as const
			).map(
				([name, mutate]) =>
					[
						name,
						mutate,
						/a continent, region or union lists its countries, and no other place does/
					] as const
			),
			...(
				[
					['no countries', []],
					['countries out of order', ['DE', 'CY', 'FR']],
					['a country listed twice', ['CY', 'DE', 'DE', 'FR']],
					['a code that is not a country', ['CY', 'DE', 'FRA']],
					['a lowercase code', ['CY', 'de', 'FR']]
				] as const
			).map(
				([name, countries]) =>
					[
						name,
						(source: Source) => (source.locations.eu.countries = [...countries]),
						'Location eu: countries must list ISO 3166-1 codes in order, once each'
					] as const
			),
			[
				'regions that list the same countries',
				(source: Source) =>
					(source.locations.emea = { name: 'EMEA', kind: 'region', countries: ['CY', 'DE', 'FR'] }),
				'Locations emea and eu list the same countries'
			],
			[
				'IDs that differ only in case',
				(source: Source) => (source.locations.EU = { name: 'EU', kind: 'country' }),
				'Locations EU and eu differ only in case'
			],
			[
				'subdivision of a country that locations does not list',
				(source: Source) => (source.locations['JP-13'] = { name: 'Tokyo', kind: 'subdivision' }),
				'Location JP-13 lies in unknown place JP'
			],
			...['unknown', 'none', 'Europe', 'e_u', 'DEU'].map(
				(id) =>
					[
						`invalid ID ${id}`,
						(source: Source) =>
							(source.locations[id] = { name: id, kind: 'region', countries: ['DE'] }),
						`Location ${JSON.stringify(id)} has an invalid ID`
					] as const
			),
			...(
				[
					['DE', 'region'],
					['eu', 'country'],
					['world', 'continent'],
					['europe', 'world'],
					['US', undefined]
				] as const
			).map(
				([id, kind]) =>
					[
						`${id} as a ${kind}`,
						(source: Source) => (source.locations[id]!.kind = kind as string),
						`Location ${id}: kind ${kind} does not fit its ID`
					] as const
			),
			[
				'subdivision that no record names',
				(source: Source) => (source.locations['US-TX'] = { name: 'Texas', kind: 'subdivision' }),
				'Location US-TX: no record names it, so remove it'
			],
			...(
				[
					[
						'names a provider that the catalog does not have',
						{ id: 'azure-frankfurt', provider: 'azure' },
						'Location azure-frankfurt: azure is not a provider'
					],
					[
						'does not start with its provider',
						{ id: 'frankfurt' },
						"Location frankfurt: a cloud region's ID is its provider's ID and then the provider's code for the region"
					],
					[
						'lies in a region',
						{ in: 'eu' },
						'Location openai-frankfurt: a cloud region lies in a country that locations lists'
					],
					[
						'lies in a country that locations does not list',
						{ in: 'JP' },
						'Location openai-frankfurt: a cloud region lies in a country that locations lists'
					],
					[
						'names no country',
						{ in: undefined },
						'Location openai-frankfurt: a cloud region lies in a country that locations lists'
					],
					[
						'lists countries',
						{ countries: ['DE'] },
						'Location openai-frankfurt: a continent, region or union lists its countries, and no other place does'
					],
					[
						'lists its parents',
						{ parentIds: ['DE'] },
						'Location openai-frankfurt: the places that contain it follow from the countries that regions list, so it lists no parentIds'
					]
				] as const
			).map(
				([name, { id = 'openai-frankfurt', ...change }, message]) =>
					[
						`cloud region that ${name}`,
						(source: Source) => {
							source.locations[id] = {
								name: 'Frankfurt',
								kind: 'cloud_region',
								provider: 'openai',
								in: 'DE',
								...change
							};
						},
						message
					] as const
			),
			...(
				[
					['country', 'DE'],
					['union', 'eu']
				] as const
			).map(
				([kind, id]) =>
					[
						`${kind} that names a provider`,
						(source: Source) => (source.locations[id].provider = 'openai'),
						`Location ${id}: a cloud region names its provider and the country it lies in, and no other place does`
					] as const
			),
			[
				'region with a country that locations does not list',
				(source: Source) => (source.locations.eu!.countries = ['CY', 'DE', 'FR', 'IT']),
				'Location eu: lists IT, which locations does not list'
			],
			[
				'account location that locations does not list',
				(source: Source) => (source.graph.providers.openai.accountLocations = ['DE', 'JP', 'US']),
				'openai: accountLocations must list places that locations lists, in order, once each'
			],
			[
				'account locations out of order',
				(source: Source) => (source.graph.providers.openai.accountLocations = ['US', 'DE']),
				'openai: accountLocations must list places that locations lists, in order, once each'
			],
			[
				'account location listed twice',
				(source: Source) => (source.graph.providers.openai.accountLocations = ['DE', 'DE', 'US']),
				'openai: accountLocations must list places that locations lists, in order, once each'
			],
			[
				'unlisted processing location',
				(source: Source) =>
					(source.graph.routes['openai-responses'].dataHandling.processingLocation = 'JP'),
				'dataHandling names a place that locations does not list'
			],
			[
				'none as a processing location',
				(source: Source) =>
					(source.graph.routes['openai-responses'].dataHandling.processingLocation = 'none'),
				'dataHandling names a place that locations does not list'
			],
			[
				'unlisted storage location',
				(source: Source) =>
					(source.graph.routes['openai-responses'].dataHandling.storageLocation = 'JP'),
				'dataHandling names a place that locations does not list'
			],
			[
				'headquarters that locations does not list',
				(source: Source) => Object.assign(source.companies.openai, { headquarteredCountry: 'JP' }),
				'Company openai: headquarteredCountry is not a country that locations lists'
			],
			[
				'region as headquarters',
				(source: Source) => Object.assign(source.companies.openai, { headquarteredCountry: 'eu' }),
				'Company openai: headquarteredCountry is not a country that locations lists'
			],
			// Their pages find a company and a place by any spelling of its ID.
			[
				'two companies with one name',
				(source: Source) => {
					source.companies['acme-labs'] = { name: 'Acme Labs', headquarteredCountry: 'US' };
					source.companies['labs-acme'] = { name: 'Labs Acme', headquarteredCountry: 'US' };
				},
				'company name labs-acme belongs to both acme-labs and labs-acme'
			],
			[
				'two places with one name',
				(source: Source) => {
					source.locations['north-eu'] = { name: 'North', kind: 'region', countries: ['DE'] };
					source.locations['eu-north'] = { name: 'EU North', kind: 'region', countries: ['FR'] };
				},
				'location name north-eu belongs to both eu-north and north-eu'
			]
		]);
	});

	describe('rejects invalid references', () => {
		testRejections([
			[
				'unknown author',
				(source: Source) => (source.graph.models['gpt-test'].authorId = 'missing'),
				'missing referenced node missing'
			],
			...Object.entries({
				author: (source: Source) => (source.graph.models['gpt-test'].authorId = 'constructor'),
				group: (source: Source) => (source.graph.models['gpt-test'].groupIds = ['constructor']),
				provider: (source: Source) =>
					(source.graph.routes['openai-responses'].providerId = 'constructor'),
				model: (source: Source) =>
					(source.graph.deployments['openai-gpt-test'].modelId = 'constructor'),
				route: (source: Source) =>
					(source.graph.deployments['openai-gpt-test'].routeIds = ['constructor'])
			}).map(([kind, mutate]): RejectionCase => [
				`inherited object property as ${kind}`,
				mutate,
				'missing referenced node constructor'
			])
		]);
	});

	describe('rejects invalid model dates, limits, modalities, and reasoning', () => {
		testRejections([
			[
				'impossible release date',
				(source: Source) => (source.graph.models['gpt-test'].releaseDate = '2026-02-30'),
				'releaseDate is invalid'
			],
			[
				'a weights link on a closed model',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						weightsUrl: 'https://huggingface.co/openai/gpt-test'
					}),
				'state weightsUrl exactly when openWeights is true'
			],
			[
				'an open model without a weights link',
				(source: Source) => Object.assign(source.graph.models['gpt-test'], { openWeights: true }),
				'state weightsUrl exactly when openWeights is true'
			],
			[
				'a model that succeeds itself',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], { succeeds: 'gpt-test' }),
				'succeeds must name a model of the same author that was released earlier'
			],
			[
				'models without a release date that succeed each other',
				(source: Source) => {
					Object.assign(source.graph.models['gpt-test'], {
						releaseDate: 'unknown',
						succeeds: 'other'
					});
					madeFrom(source, 'other', 'openai');
					Object.assign(source.graph.models, {
						other: { ...source.graph.models['gpt-test'], name: 'Other', succeeds: 'gpt-test' }
					});
				},
				'succeeds must name a model of the same author that was released earlier'
			],
			[
				'a model older than the version before one without a release date',
				(source: Source) => {
					const { models } = source.graph as unknown as Record<string, Record<string, object>>;
					const version = models!['gpt-test']!;
					Object.assign(models!, {
						middle: { ...version, name: 'Middle', releaseDate: 'unknown', succeeds: 'gpt-test' },
						latest: { ...version, name: 'Latest', releaseDate: '2026-01-01', succeeds: 'middle' }
					});
				},
				'latest: succeeds must name a model of the same author that was released earlier'
			],
			[
				'a model that reasons past an output limit without reasoning',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						reasoning: 'unsupported',
						reasoningEfforts: undefined,
						reasonsPastOutputLimit: true
					}),
				'gpt-test: a model without reasoning cannot reason past an output limit'
			],
			[
				'a model that succeeds a missing model',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], { succeeds: 'gpt-none' }),
				'succeeds must name a model of the same author that was released earlier'
			],
			[
				'a later version of a line that names no earlier one',
				(source: Source) => {
					const models: Record<string, object> = source.graph.models;
					models['gpt-test-2'] = {
						...models['gpt-test'],
						name: 'GPT Test 2',
						releaseDate: '2026-02-02'
					};
				},
				'gpt-test-2: state succeeds, because gpt-test is an earlier version of its line'
			],
			[
				'a model whose alias continues an earlier line',
				(source: Source) => {
					const models: Record<string, object> = source.graph.models;
					models['gpt-next-sol'] = {
						...models['gpt-test'],
						name: 'GPT Next Sol',
						aliases: ['gpt-test-2'],
						releaseDate: '2026-02-02'
					};
				},
				'gpt-next-sol: state succeeds, because gpt-test is an earlier version of its line'
			],
			[
				'a model without a date beside another checkpoint of its name',
				(source: Source) => addCheckpoint(source, 'gpt-test-0813'),
				'gpt-test: add the date of its checkpoint to the ID, because gpt-test-0813 is another checkpoint of this name'
			],
			[
				'a model without a date beside another checkpoint of its name, where the IDs name the author',
				(source: Source) => {
					withoutRefusals(source, 'gpt-test-uncensored-openai');
					withoutRefusals(source, 'gpt-test-uncensored-0813-openai');
				},
				'gpt-test-uncensored-openai: add the date of its checkpoint to the ID, because gpt-test-uncensored-0813-openai is another checkpoint of this name'
			],
			[
				'a model without refusals whose ID does not say whose weights it means',
				(source: Source) => withoutRefusals(source, 'gpt-test-uncensored'),
				'gpt-test-uncensored: end gpt-test-uncensored with -openai, because other publishers give their weights without refusals this name'
			],
			[
				'an alias of a model without refusals that does not say whose weights it means',
				(source: Source) => {
					withoutRefusals(source, 'gpt-test-uncensored-openai');
					Object.assign(source.graph.models, {
						'gpt-test-uncensored-openai': {
							...(source.graph.models as Record<string, object>)['gpt-test-uncensored-openai'],
							aliases: ['gpt-test-uncensored']
						}
					});
				},
				'gpt-test-uncensored-openai: end gpt-test-uncensored with -openai, because other publishers give their weights without refusals this name'
			],
			[
				'two models of one name, whatever its case',
				(source: Source) => {
					addCheckpoint(source, 'gpt-test-next');
					const models: Record<string, object> = source.graph.models;
					Object.assign(models['gpt-test-next']!, { name: 'gpt test' });
				},
				"gpt-test-next: gpt-test is named gpt test too. Add to both names what sets them apart, the date of the checkpoint or the author's name in parentheses"
			],
			[
				'an alias that names the weights repository of another checkpoint',
				(source: Source) => {
					dateCheckpoint(source);
					addCheckpoint(source, 'gpt-test-0813');
					const models = source.graph.models as unknown as Record<string, object>;
					Object.assign(models['gpt-test-0102']!, {
						openWeights: true,
						weightsUrl: 'https://weights.example/openai/GPT-Test'
					});
					Object.assign(models['gpt-test-0813']!, { aliases: ['gpt-test'] });
				},
				'gpt-test-0813: alias gpt-test names the weights repository of gpt-test-0102'
			],
			[
				'an alias for the repository of one author that another author names the same',
				(source: Source) => {
					source.companies.anthropic = { name: 'Anthropic', headquarteredCountry: 'US' };
					source.graph.authors.anthropic = { name: 'Anthropic', companyId: 'anthropic' };
					const models: Record<string, object> = source.graph.models;
					const weights = { openWeights: true, name: 'GPT Test (Anthropic)' };
					Object.assign(models['gpt-test']!, {
						openWeights: true,
						weightsUrl: 'https://weights.example/openai/GPT-Test-9B'
					});
					models['gpt-test-anthropic'] = {
						...models['gpt-test'],
						...weights,
						authorId: 'anthropic',
						weightsUrl: 'https://weights.example/anthropic/GPT-Test-9B',
						aliases: ['gpt-test-9b']
					};
				},
				'gpt-test-anthropic: alias gpt-test-9b names the weights repository of gpt-test'
			],
			[
				'a checkpoint outside the group of its name',
				(source: Source) => {
					dateCheckpoint(source);
					addCheckpoint(source, 'gpt-test-0813');
					const models = source.graph.models as unknown as Record<string, object>;
					Object.assign(models['gpt-test-0813']!, { groupIds: [] });
				},
				'gpt-test-0813: name the group gpt-test, which holds every checkpoint of this name'
			],
			[
				'a group of several checkpoints of one name with another type',
				(source: Source) => {
					dateCheckpoint(source);
					addCheckpoint(source, 'gpt-test-0813');
					Object.assign(source.graph, {
						groups: { 'gpt-test': { authorId: 'openai', name: 'GPT Test', type: 'family' } }
					});
				},
				'Group gpt-test: state the type checkpoints, because gpt-test-0102 and gpt-test-0813 are checkpoints of this name'
			],
			[
				'a group of checkpoints whose name one checkpoint alone has',
				(source: Source) => dateCheckpoint(source),
				'Group gpt-test: leave it out until gpt-test-0102 is one of several checkpoints of this name'
			],
			[
				'a group of checkpoints that repeats the group above its version',
				(source: Source) => {
					dateCheckpoint(source);
					addCheckpoint(source, 'gpt-test-0813');
					const group = { authorId: 'openai', name: 'GPT' };
					Object.assign(source.graph, {
						groups: {
							gpt: { ...group, type: 'family' },
							'gpt-1': { ...group, name: 'GPT-1', type: 'generation', parentIds: ['gpt'] },
							'gpt-test': {
								...group,
								name: 'GPT Test',
								type: 'checkpoints',
								parentIds: ['gpt', 'gpt-1']
							}
						}
					});
				},
				'Group gpt-test: leave out the group gpt, which holds gpt-1'
			],
			[
				'a deployment that does not name which checkpoint of its name it runs',
				(source: Source) => {
					dateCheckpoint(source);
					addCheckpoint(source, 'gpt-test-0813');
				},
				'openai-gpt-test-0102: the upstream model or its version must name the checkpoint, because gpt-test-0102 is one of several of its name'
			],
			[
				'a deployment that names no checkpoint, of a model whose weights have a date',
				(source: Source) => callsWeights(source, 'GPT-Test-0102', 'gpt-test'),
				'openai-gpt-test-0102: the upstream model or its version must name the checkpoint, because gpt-test-0102 is one of several of its name'
			],
			[
				'a deployment that names another checkpoint than its model',
				(source: Source) => callsWeights(source, 'GPT-Test', 'gpt-test-0813'),
				'openai-gpt-test-0102: the upstream model or its version must name the checkpoint, because gpt-test-0102 is one of several of its name'
			],
			[
				'an unversioned model of a name with one checkpoint',
				(source: Source) => {
					unversionedOffer(source);
					delete (source.graph.models as Record<string, object>)['gpt-test-0813'];
				},
				'gpt-test-unversioned: put its offers under gpt-test-0102, because a name that no other checkpoint has leaves nothing open'
			],
			[
				'an unversioned model of a name that the catalog does not list',
				(source: Source) => {
					unversionedOffer(source);
					const models = source.graph.models as Record<string, object>;
					delete models['gpt-test-0102'];
					delete models['gpt-test-0813'];
				},
				'gpt-test-unversioned: put its offers under a model of this name, because a name that no other checkpoint has leaves nothing open'
			],
			[
				'an unversioned model outside the group of its name',
				(source: Source) => unversionedOffer(source, { groupIds: [] }),
				'gpt-test-unversioned: name the group gpt-test, which holds every checkpoint of this name'
			],
			...(
				[
					['knowledgeCutoff', '2025-06-01'],
					['snapshot', '2026-01-02'],
					['succeeds', 'gpt-test-0102'],
					['weightsUrl', 'https://weights.example/openai/GPT-Test']
				] as const
			).map(
				([field, value]) =>
					[
						`an unversioned model that states ${field}`,
						(source: Source) => unversionedOffer(source, { [field]: value }),
						field === 'succeeds'
							? 'gpt-test-unversioned: succeeds must name a model of the same author that was released earlier'
							: `gpt-test-unversioned: leave out ${field}, which only a known checkpoint has`
					] as const
			),
			[
				'an unversioned model with a release date, where that of one checkpoint is unknown',
				(source: Source) => {
					unversionedOffer(source);
					Object.assign((source.graph.models as Record<string, object>)['gpt-test-0813']!, {
						releaseDate: 'unknown'
					});
				},
				'gpt-test-unversioned: state the release date of the earliest checkpoint of its name, unknown'
			],
			[
				'an unversioned model with the release date of a later checkpoint',
				(source: Source) => unversionedOffer(source, { releaseDate: '2026-08-13' }),
				'gpt-test-unversioned: state the release date of the earliest checkpoint of its name, 2026-01-02'
			],
			...(
				[
					['contextWindowTokens', { contextWindowTokens: 2000 }],
					['inputModalities', { inputModalities: ['text', 'image', 'audio'] }],
					['reasoningEfforts', { reasoningEfforts: ['low', 'medium', 'high'] }],
					['reasoning', { reasoning: 'required' }]
				] as const
			).map(
				([field, facts]) =>
					[
						`an unversioned model whose ${field} one checkpoint lacks`,
						(source: Source) => unversionedOffer(source, facts),
						`gpt-test-unversioned: state only the ${field} that every checkpoint of its name has, because gpt-test-0102 can be the one that runs`
					] as const
			),
			[
				'an unversioned model with open weights, which one checkpoint lacks',
				(source: Source) => {
					unversionedOffer(source, { openWeights: true });
					openCheckpoints(source);
					Object.assign((source.graph.models as Record<string, object>)['gpt-test-0813']!, {
						openWeights: false,
						weightsUrl: undefined
					});
				},
				'gpt-test-unversioned: state openWeights false, because not every checkpoint of its name has open weights'
			],
			[
				'an unversioned model that hides the open weights of every checkpoint',
				(source: Source) => {
					unversionedOffer(source);
					openCheckpoints(source);
				},
				'gpt-test-unversioned: state openWeights true, because every checkpoint of its name has open weights'
			],
			[
				'an unversioned offer whose upstream model names a checkpoint',
				(source: Source) => unversionedOffer(source, {}, { model: 'gpt-test-0813' }),
				'openai-gpt-test-unversioned: put it under gpt-test-0813, which its upstream model names, because gpt-test-unversioned is for offers that name no checkpoint'
			],
			[
				'an unversioned offer that names the version it runs',
				(source: Source) => unversionedOffer(source, {}, { model: 'gpt-test', modelVersion: '4' }),
				'put it under the checkpoint that version 4 runs, because gpt-test-unversioned is for offers that name none'
			],
			[
				'invalid knowledge cutoff',
				(source: Source) => (source.graph.models['gpt-test'].knowledgeCutoff = '2026-13-01'),
				'knowledgeCutoff is invalid'
			],
			[
				'impossible snapshot date',
				(source: Source) => (source.graph.models['gpt-test'].snapshot = '2026-04-31'),
				'snapshot is invalid'
			],
			[
				'output exceeds context',
				(source: Source) => (source.graph.models['gpt-test'].maxOutputTokens = 1001),
				'output limit must fit inside the context window'
			],
			[
				'duplicate modality',
				(source: Source) => (source.graph.models['gpt-test'].inputModalities = ['text', 'text']),
				'inputModalities must use canonical order without repeats'
			],
			[
				'out-of-order modality',
				(source: Source) => (source.graph.models['gpt-test'].inputModalities = ['image', 'text']),
				'inputModalities must use canonical order without repeats'
			],
			[
				'unknown output modality',
				(source: Source) => (source.graph.models['gpt-test'].outputModalities = ['future']),
				'outputModalities must use canonical order without repeats'
			],
			[
				'out-of-order effort',
				(source: Source) => (source.graph.models['gpt-test'].reasoningEfforts = ['high', 'low']),
				'reasoningEfforts must use canonical order without repeats'
			],
			[
				'unsupported controls',
				(source: Source) => (source.graph.models['gpt-test'].reasoning = 'unsupported'),
				'unsupported reasoning cannot expose controls'
			],
			[
				'nonpositive manual bound',
				(source: Source) =>
					(source.graph.models['gpt-test'].reasoningMaxTokens = { minimum: 0, maximum: 10 }),
				'invalid manual reasoning token bounds'
			],
			[
				'reversed manual bounds',
				(source: Source) =>
					(source.graph.models['gpt-test'].reasoningMaxTokens = { minimum: 11, maximum: 10 }),
				'invalid manual reasoning token bounds'
			],
			[
				'manual bound consumes all output',
				(source: Source) =>
					(source.graph.models['gpt-test'].reasoningMaxTokens = { minimum: 1, maximum: 200 }),
				'invalid manual reasoning token bounds'
			]
		]);
	});

	test('accepts exact date and manual-reasoning boundaries', () => {
		const source = sourceFixture();
		source.graph.models['gpt-test'].snapshot = '2026-01-02';
		source.graph.models['gpt-test'].reasoningMaxTokens = { minimum: 1, maximum: 199 };
		asAzureClaude(source);
		Object.assign(source.graph.deployments['azure-gpt-test'], {
			dataHandling: { processingLocation: 'unknown' }
		});
		const catalogs = buildCatalog(source);
		expect(catalogs.graph.models['gpt-test']).toMatchObject({
			snapshot: '2026-01-02',
			reasoningMaxTokens: { minimum: 1, maximum: 199 }
		});

		const deploymentBoundary = sourceFixture();
		Object.assign(deploymentBoundary.graph.deployments['openai-gpt-test'], {
			retirementDate: '2026-01-02'
		});
		expect(
			buildCatalog(deploymentBoundary).graph.deployments['openai-gpt-test'].retirementDate
		).toBe('2026-01-02');
	});

	testRejections([
		[
			'rejects deployment retirement before the model release',
			(source) => {
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					retirementDate: '2026-01-01'
				});
			},
			'retirementDate precedes model releaseDate'
		],
		[
			'rejects an impossible deployment retirement date',
			(source) => {
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					retirementDate: '2026-02-30'
				});
			},
			'retirementDate is invalid'
		],
		[
			'rejects an impossible route retirement date',
			(source) => {
				Object.assign(source.graph.routes['openai-responses'], { retirementDate: '2026-02-30' });
			},
			'openai-responses: retirementDate is invalid'
		],
		[
			'rejects an impossible provider retirement date',
			(source) => {
				Object.assign(source.graph.providers.openai, { retirementDate: '2026-02-30' });
			},
			'openai: retirementDate is invalid'
		],
		[
			'rejects a provider retirement that ends a deployment before its model is released',
			(source) => {
				Object.assign(source.graph.providers.openai, { retirementDate: '2026-01-01' });
			},
			'retirementDate precedes model releaseDate'
		]
	]);

	test('a route or a provider retires on its own date, and so does each deployment it ends', () => {
		const source = sourceFixture();
		addSecondOpenAIRoute(source);
		const { deployments, models, providers, routes } = source.graph;
		models['gpt-only'] = { ...models['gpt-test'], name: 'GPT Only', aliases: [] };
		deployments['openai-gpt-test'].routeIds = ['openai-chat-completions', 'openai-responses'];
		deployments['openai-gpt-only'] = {
			...structuredClone(deployments['openai-gpt-test']),
			modelId: 'gpt-only',
			routeIds: ['openai-chat-completions'],
			upstream: { model: 'gpt-only' }
		};
		Object.assign(routes['openai-chat-completions'], { retirementDate: '2026-08-01' });
		let catalog = buildCatalog(source);
		expect(catalog.graph.routes['openai-chat-completions'].retirementDate).toBe('2026-08-01');
		expect(catalog.graph.routes['openai-responses'].retirementDate).toBeNull();
		// The other route still serves the first deployment.
		expect(catalog.graph.deployments['openai-gpt-test'].retirementDate).toBeNull();
		expect(catalog.graph.deployments['openai-gpt-only'].retirementDate).toBe('2026-08-01');
		let root = openRoot(catalogArtifacts(catalog).rootJson);
		expect(root.summaries.models['gpt-only'].retirementDate).toBe('2026-08-01');
		expect(root.summaries.routes['openai-chat-completions'].retirementDate).toBe('2026-08-01');
		expect(root.summaries.providers.openai).not.toHaveProperty('retirementDate');

		Object.assign(providers.openai, { retirementDate: '2026-07-01' });
		catalog = buildCatalog(source);
		expect(catalog.graph.routes['openai-chat-completions'].retirementDate).toBe('2026-07-01');
		expect(catalog.graph.routes['openai-responses'].retirementDate).toBe('2026-07-01');
		expect(catalog.graph.deployments['openai-gpt-test'].retirementDate).toBe('2026-07-01');
		// The provider's routes carry its date, so its record, which the root holds, does not.
		expect(catalog.graph.providers.openai).not.toHaveProperty('retirementDate');
		const { rootJson, files } = catalogArtifacts(catalog);
		root = openRoot(rootJson);
		expect(root.summaries.providers.openai.retirementDate).toBe('2026-07-01');
		expect(root.summaries.models['gpt-test'].retirementDate).toBe('2026-07-01');
		const parts = root.parts.map(({ sha512 }: { sha512: string }) =>
			JSON.parse(files.get(`${sha512}.json`)!)
		);
		expect(canonicalJson(assembleCatalog(root, parts).graph)).toBe(canonicalJson(catalog.graph));
	});

	test('serves no deployment with a value that its provider withdraws', () => {
		const source = sourceFixture();
		addPlainDeployment(source);
		Object.assign(source.graph.providers.openai, {
			stogasManaged: true,
			unserved: { inferenceGeo: ['us'] }
		});
		const { deployments, providers } = buildCatalog(source).graph;
		expect(deployments['openai-gpt-test']).toMatchObject({ stogasByok: true, stogasManaged: true });
		expect(deployments['openai-gpt-test-us']).toMatchObject({
			stogasByok: false,
			stogasManaged: false
		});
		// Each deployment says how Stogas serves it, so the published provider has no need to.
		expect(providers.openai).not.toHaveProperty('unserved');
	});

	test('lists what Stogas does not serve in parts that the gateway skips', () => {
		const source = sourceFixture();
		addSecondOpenAIRoute(source);
		const { authors, deployments, models, providers, routes } = source.graph;
		models['gpt-batch'] = { ...models['gpt-test'], name: 'GPT Batch', aliases: [] };
		deployments['openai-gpt-batch'] = {
			...structuredClone(deployments['openai-gpt-test']),
			modelId: 'gpt-batch',
			routeIds: ['openai-chat-completions'],
			upstream: { model: 'gpt-batch' }
		};
		Object.assign(routes['openai-chat-completions'], { stogasByok: false });
		let catalog = buildCatalog(source);
		const serving = (record: { stogasByok: boolean; stogasManaged: boolean }) => [
			record.stogasByok,
			record.stogasManaged
		];
		// The route's deployments go unserved with it; the other route and its deployment stay served
		// with a customer's credential, the only way that the provider offers.
		expect(serving(catalog.graph.routes['openai-chat-completions'])).toEqual([false, false]);
		expect(serving(catalog.graph.deployments['openai-gpt-batch'])).toEqual([false, false]);
		expect(serving(catalog.graph.routes['openai-responses'])).toEqual([true, false]);
		expect(serving(catalog.graph.deployments['openai-gpt-test'])).toEqual([true, false]);
		const { rootJson, files } = catalogArtifacts(catalog);
		let root = openRoot(rootJson);
		// A model goes unserved with its deployments, and a provider with its routes. Unserved records
		// follow the others in parts of their own, which readers skip by default, and the part says
		// how Stogas serves its records, so their summaries do not.
		const served = (kind: string, id: string) => {
			const summary = root.summaries[kind][id];
			if (Object.hasOwn(summary, 'part')) expect(summary).not.toHaveProperty('stogasByok');
			return serving(servingOf(root, summary));
		};
		expect(served('models', 'gpt-batch')).toEqual([false, false]);
		expect(served('routes', 'openai-chat-completions')).toEqual([false, false]);
		expect(served('deployments', 'openai-gpt-batch')).toEqual([false, false]);
		expect(served('models', 'gpt-test')).toEqual([true, false]);
		expect(served('providers', 'openai')).toEqual([true, false]);
		expect(root.parts.map(serving)).toEqual([
			[true, false],
			[false, false]
		]);
		expect(partsInEffect(root)).toEqual([0]);
		expect(partsInEffect(root, Date.now(), { unserved: true })).toEqual([0, 1]);
		const read = (positions: number[]) =>
			root.parts.map(({ sha512 }: { sha512: string }, index: number) =>
				positions.includes(index) ? JSON.parse(files.get(`${sha512}.json`)!) : null
			);
		expect(canonicalJson(assembleCatalog(root, read([0, 1])).graph)).toBe(
			canonicalJson(catalog.graph)
		);
		// The served records reach no unserved one, and the gateway gets the hashes of served chains.
		const { graph } = assembleCatalog(root, read([0]));
		expect(Object.keys(graph.deployments)).toEqual(['openai-gpt-test']);
		expect(Object.keys(graph.routes)).toEqual(['openai-responses']);
		expect(Object.keys(chainHashes(catalog).graph)).toEqual(['openai-gpt-test']);

		// With its own account too, Stogas serves the other route in both ways and the batch route in
		// that one, until a deployment withdraws it.
		providers.openai.stogasManaged = true;
		catalog = buildCatalog(source);
		expect(serving(catalog.graph.routes['openai-chat-completions'])).toEqual([false, true]);
		expect(serving(catalog.graph.deployments['openai-gpt-test'])).toEqual([true, true]);
		Object.assign(deployments['openai-gpt-batch'], { stogasManaged: false });
		catalog = buildCatalog(source);
		expect(serving(catalog.graph.deployments['openai-gpt-batch'])).toEqual([false, false]);
		root = openRoot(catalogArtifacts(catalog).rootJson);
		expect(serving(root.summaries.providers.openai)).toEqual([true, true]);
		expect(root.parts.map(serving)).toEqual([
			[true, true],
			[false, false]
		]);
		delete deployments['openai-gpt-batch'].stogasManaged;
		providers.openai.stogasManaged = undefined;

		// A provider that Stogas does not serve takes each route and deployment with it. Its record,
		// which the root holds whole, says so only in its summary.
		delete routes['openai-chat-completions'].stogasByok;
		Object.assign(providers.openai, { stogasByok: undefined });
		catalog = buildCatalog(source);
		expect(serving(catalog.graph.routes['openai-responses'])).toEqual([false, false]);
		expect(serving(catalog.graph.deployments['openai-gpt-test'])).toEqual([false, false]);
		expect(catalog.graph.providers.openai).not.toHaveProperty('stogasByok');
		root = openRoot(catalogArtifacts(catalog).rootJson);
		expect(serving(root.summaries.providers.openai)).toEqual([false, false]);
		expect(serving(root.summaries.authors.openai)).toEqual([false, false]);
		expect(root.parts.every((part: { stogasByok: boolean }) => !part.stogasByok)).toBe(true);
		expect(partsInEffect(root)).toEqual([]);
		expect(authors.openai).not.toHaveProperty('stogasByok');
	});

	testRejections([
		[
			'rejects a deployment on routes that Stogas serves and on one that it does not',
			(source) => {
				addSecondOpenAIRoute(source);
				source.graph.deployments['openai-gpt-test'].routeIds = [
					'openai-chat-completions',
					'openai-responses'
				];
				Object.assign(source.graph.routes['openai-chat-completions'], { stogasByok: false });
			},
			'openai-gpt-test: split the routes that offer stogasByok from the others'
		],
		[
			'rejects a hosted tool on a route that Stogas serves with its own account',
			(source) => {
				source.graph.providers.openai.stogasManaged = true;
				source.graph.routes['openai-responses'].hostedTools = openaiWebSearch('10');
			},
			"openai-gpt-test on openai-responses: Stogas's own account runs no hosted tools"
		],
		[
			'rejects programs on a route that Stogas serves with its own account',
			(source) => {
				source.graph.providers.openai.stogasManaged = true;
				source.graph.routes['openai-responses'].capabilities.programmaticToolCalling = true;
			},
			"openai-gpt-test on openai-responses: Stogas's own account runs no programs"
		],
		[
			'rejects a route that withdraws a way that its provider does not offer',
			(source) => {
				Object.assign(source.graph.routes['openai-responses'], { stogasManaged: false });
			},
			'openai-responses: stogasManaged is false already'
		],
		[
			'rejects a batch route that withdraws a way of serving, which it never offers',
			(source) => {
				asBatch(source, 'openai-responses');
				source.graph.routes['openai-responses'].stogasByok = false;
			},
			'openai-responses: stogasByok is false already'
		],
		[
			'rejects a batch route that streams',
			(source) => {
				source.graph.routes['openai-responses'].batch = true;
			},
			'openai-responses: a batch route cannot stream'
		],
		[
			'rejects a key exchange stated for a route that the gateway never connects to',
			(source) => {
				asBatch(source, 'openai-responses');
				source.graph.routes['openai-responses'].postQuantumTls = true;
			},
			'openai-responses: postQuantumTls is stated for a route that Stogas does not serve'
		],
		[
			'rejects a deployment that withdraws a way that its routes do not offer',
			(source) => {
				Object.assign(source.graph.routes['openai-responses'], { stogasByok: false });
				Object.assign(source.graph.deployments['openai-gpt-test'], { stogasByok: false });
			},
			'openai-gpt-test: stogasByok is false already'
		],
		[
			'rejects a deployment that withdraws a way that its provider withdraws',
			(source) => {
				addPlainDeployment(source);
				Object.assign(source.graph.providers.openai, { unserved: { inferenceGeo: ['us'] } });
				Object.assign(source.graph.deployments['openai-gpt-test-us'], { stogasByok: false });
			},
			'openai-gpt-test-us: stogasByok is false already'
		],
		[
			'rejects a provider that withdraws deployments that it lacks',
			(source) => {
				Object.assign(source.graph.providers.openai, { unserved: { inferenceGeo: ['us'] } });
			},
			'openai.unserved.inferenceGeo: us withdraws no deployment'
		],
		[
			'rejects a provider that withdraws deployments of a route that Stogas does not serve',
			(source) => {
				addPlainDeployment(source);
				Object.assign(source.graph.providers.openai, { unserved: { inferenceGeo: ['us'] } });
				Object.assign(source.graph.routes['openai-responses'], { stogasByok: false });
			},
			'openai.unserved.inferenceGeo: us withdraws no deployment'
		],
		[
			'rejects a period that changes which deployments a provider withdraws',
			(source) => {
				addPlainDeployment(source);
				setPeriods(source.graph.providers.openai, [
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						set: { unserved: { inferenceGeo: ['us'] } }
					}
				]);
			},
			'cannot change unserved'
		],
		[
			'rejects a deployment on a batch route and on another',
			(source) => {
				addSecondOpenAIRoute(source);
				source.graph.deployments['openai-gpt-test'].routeIds = [
					'openai-chat-completions',
					'openai-responses'
				];
				asBatch(source, 'openai-chat-completions');
			},
			'openai-gpt-test: split the batch routes from the others'
		],
		[
			'rejects a service tier on a batch deployment',
			(source) => {
				asBatch(source, 'openai-responses');
				Object.assign(source.graph.deployments['openai-gpt-test'].upstream, {
					serviceTier: 'flex'
				});
			},
			'openai-gpt-test: a batch deployment names no service tier'
		],
		[
			'rejects a period that changes whether Stogas serves a record',
			(source) =>
				setPeriods(source.graph.deployments['openai-gpt-test'], [
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						set: { stogasByok: false }
					}
				]),
			'cannot change stogasByok'
		]
	]);

	test('compiles dated periods into a schedule of whole changed nodes', () => {
		const source = sourceFixture();
		setPeriods(source.graph.deployments['openai-gpt-test'], [
			{
				name: 'November output discount',
				start: '2026-11-01T00:00:00Z',
				end: '2026-12-01T00:00:00Z',
				set: { pricing: { output_tokens: { per_1m_tokens: '1' } } }
			},
			{
				name: 'Lower input price',
				start: '2026-12-01T00:00:00Z',
				set: { pricing: { input_tokens: { per_1m_tokens: '0.5' } } }
			}
		]);
		setPeriods(source.graph.models['gpt-test'], [
			{
				name: 'Output limit test',
				start: '2026-11-15T00:00:00Z',
				end: '2026-11-20T00:00:00Z',
				set: { maxOutputTokens: 100, reasoningEfforts: ['low'] }
			}
		]);
		const catalogs = buildCatalog(source);
		const base = buildCatalog(sourceFixture());
		expect(catalogs.graph).toEqual(base.graph);
		expect(base.schedule).toEqual([]);

		const [promotion, limited, promotionAgain, raised] = catalogs.schedule;
		expect(catalogs.schedule.map(({ start }) => start)).toEqual([
			'2026-11-01T00:00:00Z',
			'2026-11-15T00:00:00Z',
			'2026-11-20T00:00:00Z',
			'2026-12-01T00:00:00Z'
		]);
		const baseDeployment = base.graph.deployments['openai-gpt-test'];
		expect(Object.keys(promotion.graph)).toEqual(['deployments']);
		expect(promotion.graph.deployments['openai-gpt-test'].pricing).toEqual({
			input_tokens: { per_1m_tokens: '1' },
			cached_input_tokens: { per_1m_tokens: '0.5' },
			output_tokens: { per_1m_tokens: '1' }
		});
		expect(limited.graph.models['gpt-test']).toMatchObject({
			maxOutputTokens: 100,
			reasoningEfforts: ['low']
		});
		expect(limited.graph.deployments['openai-gpt-test']).toMatchObject({
			maxOutputTokens: 100,
			pricing: { output_tokens: { per_1m_tokens: '1' } },
			routes: { 'openai-responses': { reasoningEfforts: ['low'] } }
		});
		// The test's end returns the model, and leaves the promotion that goes on.
		expect(promotionAgain.graph).toEqual({
			deployments: promotion.graph.deployments,
			models: { 'gpt-test': base.graph.models['gpt-test'] }
		});
		expect(raised.graph.deployments['openai-gpt-test'].pricing).toEqual({
			input_tokens: { per_1m_tokens: '0.5' },
			cached_input_tokens: { per_1m_tokens: '0.5' },
			output_tokens: { per_1m_tokens: '2' }
		});
		// The promotion changes the price and nothing else.
		expect({
			...promotion.graph.deployments['openai-gpt-test'],
			pricing: baseDeployment.pricing
		}).toEqual(baseDeployment);

		expect(catalogs.periods).toEqual([
			{
				kind: 'deployments',
				id: 'openai-gpt-test',
				name: 'November output discount',
				start: '2026-11-01T00:00:00Z',
				end: '2026-12-01T00:00:00Z'
			},
			{
				kind: 'models',
				id: 'gpt-test',
				name: 'Output limit test',
				start: '2026-11-15T00:00:00Z',
				end: '2026-11-20T00:00:00Z'
			},
			{
				kind: 'deployments',
				id: 'openai-gpt-test',
				name: 'Lower input price',
				start: '2026-12-01T00:00:00Z',
				end: null
			}
		]);
		expect(base.periods).toEqual([]);

		// Each state names the chain that its facts make, and history holds each chain that a request
		// could log, once.
		const dated = chainHashes(catalogs).schedule.map(
			({ graph }) => graph['openai-gpt-test']['openai-responses']
		);
		expect(dated[2]).toBe(dated[0]);
		expect(new Set([chainHash(base), ...dated]).size).toBe(4);
		expect([...everyStateCatalogChains(catalogs)].map((entry) => entry.hash)).toEqual([
			chainHash(base),
			dated[0],
			dated[1],
			dated[3]
		]);

		const at = (time: string) => catalogAt(catalogs, new Date(time));
		expect(at('2026-10-31T23:59:59Z')).toEqual(base.graph);
		expect(at('2026-11-01T00:00:00Z').deployments['openai-gpt-test']).toEqual(
			promotion.graph.deployments['openai-gpt-test']
		);
		expect(at('2026-11-19T23:59:59Z').models['gpt-test'].maxOutputTokens).toBe(100);
		expect(at('2027-01-01T00:00:00Z').deployments['openai-gpt-test'].pricing).toMatchObject({
			input_tokens: { per_1m_tokens: '0.5' }
		});
	});

	test("keeps a period's name and dates out of the chain", () => {
		// A request logs the hash of the facts that served it. What a period is called and when
		// it runs are not among them, so equal facts keep one identity and one history record.
		const dated = (name: string, start: string, end?: string) => {
			const source = sourceFixture();
			setPeriods(source.graph.deployments['openai-gpt-test'], [
				{ name, start, end, set: { pricing: { output_tokens: { per_1m_tokens: '1' } } } }
			]);
			const catalog = buildCatalog(source);
			return {
				before: chainHash(catalog),
				changes: chainHashes(catalog).schedule.map(
					({ graph }) => graph['openai-gpt-test']['openai-responses']
				),
				chains: [...everyStateCatalogChains(catalog)].length
			};
		};
		const base = chainHash(buildCatalog(sourceFixture()));
		const discount = dated('November discount', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z');
		const later = dated('Lower output price', '2027-01-01T00:00:00Z');
		// A change that the catalog lists for a later date leaves the hash as it is until then.
		expect([discount.before, later.before]).toEqual([base, base]);
		// The discount ends at the base facts, so its end brings back their hash and adds no chain.
		const [during] = later.changes;
		expect(during).not.toBe(base);
		expect([discount.changes, later.changes]).toEqual([[during, base], [during]]);
		expect([discount.chains, later.chains]).toEqual([2, 2]);

		// The same price written into the source has the hash that the period gave it.
		const source = sourceFixture();
		source.graph.deployments['openai-gpt-test'].pricing.output_tokens.per_1m_tokens = '1';
		expect(chainHash(buildCatalog(source))).toBe(during);
	});

	test('applies the periods of a node that change different fields at the same time', () => {
		const source = sourceFixture();
		setPeriods(source.graph.deployments['openai-gpt-test'], [
			{
				name: 'New output price',
				start: '2026-11-15T00:00:00Z',
				set: { pricing: { output_tokens: { per_1m_tokens: '3' } } }
			},
			{
				name: 'Launch discount',
				start: '2026-11-01T00:00:00Z',
				end: '2026-12-01T00:00:00Z',
				set: { pricing: { input_tokens: { per_1m_tokens: '0.5' } } }
			}
		]);
		const catalog = buildCatalog(source);
		const pricing = (time: string) =>
			catalogAt(catalog, new Date(time)).deployments['openai-gpt-test'].pricing;
		const prices = (input: string, output: string) => ({
			input_tokens: { per_1m_tokens: input },
			cached_input_tokens: { per_1m_tokens: '0.5' },
			output_tokens: { per_1m_tokens: output }
		});
		expect(pricing('2026-11-01T00:00:00Z')).toEqual(prices('0.5', '2'));
		expect(pricing('2026-11-15T00:00:00Z')).toEqual(prices('0.5', '3'));
		expect(pricing('2026-12-01T00:00:00Z')).toEqual(prices('1', '3'));
		expect(catalog.periods.map(({ name }) => name)).toEqual([
			'Launch discount',
			'New output price'
		]);
	});

	test('changes the price of one hosted tool of a route for a time', () => {
		const source = sourceFixture();
		const route = source.graph.routes['openai-responses'];
		route.hostedTools = { ...openaiWebSearch('10'), code_interpreter: { unreportedCharges: true } };
		setPeriods(route, [
			{
				name: 'Search discount',
				start: '2026-11-01T00:00:00Z',
				end: '2026-12-01T00:00:00Z',
				set: { hostedTools: openaiWebSearch('5') }
			}
		]);
		const catalog = buildCatalog(source);
		const { web_search, code_interpreter } = catalog.graph.routes['openai-responses'].hostedTools;
		for (const [time, price] of [
			['2026-10-31T00:00:00Z', '10'],
			['2026-11-01T00:00:00Z', '5'],
			['2026-12-01T00:00:00Z', '10']
		] as const) {
			const { deployments, routes } = catalogAt(catalog, new Date(time));
			const { pricing } = openaiWebSearch(price).web_search;
			expect(routes['openai-responses'].hostedTools).toEqual({
				web_search: { ...web_search, pricing },
				code_interpreter
			});
			expect(deployments['openai-gpt-test'].routes['openai-responses'].hostedTools).toMatchObject({
				web_search: { pricing },
				code_interpreter: { unreportedCharges: true }
			});
		}
	});

	test('gives each dated state the records that a catalog of its facts has', () => {
		const source = sourceFixture();
		const { authors, deployments, models, providers, routes } = source.graph;
		const group = { authorId: 'openai', name: 'GPT', type: 'family' };
		Object.assign(source.graph, { groups: { gpt: group } });
		models['gpt-other'] = Object.assign(
			{ ...models['gpt-test'] },
			{ name: 'GPT Other', groupIds: ['gpt'] }
		);
		deployments['openai-gpt-other'] = {
			...structuredClone(deployments['openai-gpt-test']),
			modelId: 'gpt-other',
			upstream: { model: 'gpt-other' }
		};
		// One period on each kind of record that a deployment reads, which run at the same time. The
		// build compiles a deployment again only when one of its records changes.
		const during = (node: object, start: number, end: number | null, set: object) =>
			setPeriods(node, [
				{
					name: 'Test',
					start: `2026-11-${start}T00:00:00Z`,
					...(end && { end: `2026-11-${end}T00:00:00Z` }),
					set
				}
			]);
		during(authors.openai, 10, 28, { name: 'Another author name' });
		during(models['gpt-test'], 11, 25, { maxOutputTokens: 100 });
		during(providers.openai, 12, null, { name: 'Another provider name' });
		during(deployments['openai-gpt-other'], 13, 22, {
			pricing: { output_tokens: { per_1m_tokens: '1' } }
		});
		during(routes['openai-responses'], 14, 20, {
			dataHandling: { retentionDays: 10 },
			sampling: { seed: false }
		});
		during(group, 15, 18, { name: 'Another group name' });
		// Compiled records share values with their source and with the states before them, so a build
		// that writes into one throws here.
		const catalog = buildCatalog(frozen(source));
		const { base, states } = periodStates(source.graph);
		expect(states).toHaveLength(11);
		const facts = {
			graph: base,
			schedule: states.map(({ start, changed }) => ({ start, graph: changed }))
		};
		for (const { start } of states)
			expect(catalogAt(catalog, Date.parse(start)), start).toEqual(
				buildCatalog({ ...source, graph: catalogAt(facts, Date.parse(start)) } as Source).graph
			);
	});

	test('returns to the base graph when the last period ends', () => {
		const source = sourceFixture();
		setPeriods(source.graph.authors.openai, [
			{
				name: 'Rename test',
				start: '2026-11-01T00:00:00Z',
				end: '2026-11-02T00:00:00Z',
				set: { name: 'OpenAI Labs' }
			}
		]);
		const catalog = buildCatalog(source);
		expect(catalog.schedule).toHaveLength(2);
		expect(catalog.schedule[0].graph.authors.openai.name).toBe('OpenAI Labs');
		// The author is in the chain of each deployment of its models, so their hashes change, though
		// nothing on the deployment does.
		expect(Object.keys(catalog.schedule[0].graph)).toEqual(['authors']);
		const chains = chainHashes(catalog);
		expect(chains.schedule).toEqual([
			{
				start: '2026-11-01T00:00:00Z',
				graph: {
					'openai-gpt-test': {
						'openai-responses': expect.stringMatching(/^sha512:[0-9a-f]{128}$/)
					}
				}
			},
			{ start: '2026-11-02T00:00:00Z', graph: chains.graph }
		]);
		expect(chains.schedule[0]!.graph).not.toEqual(chains.graph);
		expect(catalog.schedule[1]).toEqual({
			start: '2026-11-02T00:00:00Z',
			graph: { authors: { openai: catalog.graph.authors.openai } }
		});
		// The root holds the author whole, so it lists each change of it.
		const root = openRoot(catalogArtifacts(catalog).rootJson);
		expect(
			root.schedule.map(
				({ summaries }: { summaries: { authors: { openai: { name: string } } } }) =>
					summaries.authors.openai.name
			)
		).toEqual(['OpenAI Labs', 'OpenAI']);
	});

	test('keeps retired records, with the dates by which readers leave them out', () => {
		const source = sourceFixture();
		const deployment = source.graph.deployments['openai-gpt-test'];
		const { models, deployments } = source.graph;
		models['gpt-other'] = { ...models['gpt-test'], name: 'GPT Other', aliases: [] };
		models['gpt-listed'] = { ...models['gpt-test'], name: 'GPT Listed' };
		deployments['openai-gpt-test-flex'] = {
			...structuredClone(deployment),
			upstream: { model: 'gpt-test', serviceTier: 'flex' },
			retirementDate: '2026-09-01'
		};
		deployments['openai-gpt-other'] = {
			...structuredClone(deployment),
			modelId: 'gpt-other',
			upstream: { model: 'gpt-other' },
			retirementDate: '2026-05-01'
		};
		Object.assign(deployment, { retirementDate: '2026-06-01' });
		setPeriods(deployment, [
			{
				name: 'Last price',
				start: '2026-05-01T00:00:00Z',
				set: { pricing: { input_tokens: { per_1m_tokens: '0.5' } } }
			}
		]);
		const catalog = buildCatalog(source);
		expect(Object.keys(catalog.graph.deployments).sort()).toEqual([
			'openai-gpt-other',
			'openai-gpt-test',
			'openai-gpt-test-flex'
		]);
		expect(catalog.schedule[0].graph.deployments['openai-gpt-test']).toBeDefined();
		const root = openRoot(catalogArtifacts(catalog).rootJson);
		// A model retires with its last deployment, and a model without one never does.
		expect(root.summaries.models['gpt-other'].retirementDate).toBe('2026-05-01');
		expect(root.summaries.models['gpt-test'].retirementDate).toBe('2026-09-01');
		expect(root.summaries.models['gpt-listed']).not.toHaveProperty('retirementDate');
		expect(root.summaries.authors.openai).not.toHaveProperty('retirementDate');
		expect(root.summaries.providers.openai.retirementDate).toBe('2026-09-01');
		// Readers leave out the part of the dated records once the last of them has retired.
		expect(root.parts.map(({ through }: { through: string | null }) => through)).toEqual([
			null,
			'2026-09-01'
		]);
		expect(partsInEffect(root, Date.parse('2026-09-02T11:59:59Z'))).toEqual([0, 1]);
		expect(partsInEffect(root, Date.parse('2026-09-02T12:00:00Z'))).toEqual([0]);
	});

	testRejections([
		[
			'rejects a period that ends when it starts',
			(source) =>
				setPeriods(source.graph.deployments['openai-gpt-test'], [
					{
						name: 'Test',
						start: '2026-12-01T00:00:00Z',
						end: '2026-12-01T00:00:00Z',
						set: { name: 'x' }
					}
				]),
			'must end after it starts'
		],
		[
			'rejects periods that change one field at the same time',
			(source) =>
				setPeriods(source.graph.models['gpt-test'], [
					{ name: 'Test', start: '2026-12-01T00:00:00Z', set: { name: 'B' } },
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						end: '2026-12-01T00:00:01Z',
						set: { name: 'A' }
					}
				]),
			'models.gpt-test.periods[1] changes name while models.gpt-test.periods[0] changes name'
		],
		[
			'rejects a period that changes a field while one without an end does',
			(source) =>
				setPeriods(source.graph.models['gpt-test'], [
					{ name: 'Test', start: '2026-11-01T00:00:00Z', set: { name: 'A' } },
					{ name: 'Test', start: '2027-11-01T00:00:00Z', set: { name: 'B' } }
				]),
			'models.gpt-test.periods[1] changes name while models.gpt-test.periods[0] changes name'
		],
		[
			'rejects periods of which one changes a fact and the other a part of it at the same time',
			(source) => {
				Object.assign(source.graph.models['gpt-test'], { reasoningMaxTokens: { minimum: 1 } });
				setPeriods(source.graph.models['gpt-test'], [
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						end: '2026-12-01T00:00:00Z',
						set: { reasoningMaxTokens: { minimum: 10 } }
					},
					{ name: 'Test', start: '2026-11-30T00:00:00Z', set: { reasoningMaxTokens: null } }
				]);
			},
			'models.gpt-test.periods[1] changes reasoningMaxTokens while models.gpt-test.periods[0] changes reasoningMaxTokens.minimum'
		],
		[
			'rejects an impossible period time',
			(source) =>
				setPeriods(source.graph.models['gpt-test'], [
					{ name: 'Test', start: '2026-02-30T00:00:00Z', set: { name: 'A' } }
				]),
			'has an invalid time 2026-02-30T00:00:00Z'
		],
		[
			'rejects a period that changes nothing',
			(source) =>
				setPeriods(source.graph.models['gpt-test'], [
					{ name: 'Test', start: '2026-11-01T00:00:00Z', set: {} }
				]),
			'models.gpt-test.periods[0] changes nothing'
		],
		[
			'rejects a period that repeats a value',
			(source) =>
				setPeriods(source.graph.deployments['openai-gpt-test'], [
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						set: { pricing: { input_tokens: { per_1m_tokens: '1' } } }
					}
				]),
			'sets pricing.input_tokens.per_1m_tokens to the value it already has'
		],
		[
			'rejects a period that moves a node',
			(source) =>
				setPeriods(source.graph.deployments['openai-gpt-test'], [
					{ name: 'Test', start: '2026-11-01T00:00:00Z', set: { modelId: 'other' } }
				]),
			'cannot change modelId; add or edit nodes instead'
		],
		[
			'rejects a period that moves a route to another service',
			(source) =>
				setPeriods(source.graph.routes['openai-responses'], [
					{ name: 'Test', start: '2026-11-01T00:00:00Z', set: { service: 'other' } }
				]),
			'cannot change service; add or edit nodes instead'
		],
		[
			'rejects a period of a provider that changes one of its services',
			(source) =>
				setPeriods(source.graph.providers.openai, [
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						set: { services: { api: { dataHandling: { retentionDays: 7 } } } }
					}
				]),
			'cannot change services; state it in the service that it changes'
		],
		[
			'rejects a period that moves a retirement',
			(source) =>
				setPeriods(source.graph.deployments['openai-gpt-test'], [
					{ name: 'Test', start: '2026-11-01T00:00:00Z', set: { retirementDate: '2027-01-01' } }
				]),
			'cannot change retirementDate'
		],
		[
			'rejects a dated state that breaks a graph invariant',
			(source) =>
				setPeriods(source.graph.models['gpt-test'], [
					{ name: 'Test', start: '2026-11-01T00:00:00Z', set: { maxOutputTokens: 1001 } }
				]),
			'output limit must fit inside the context window'
		],
		[
			'rejects a dated long prompt price at the input limit',
			(source) =>
				setPeriods(source.graph.deployments['openai-gpt-test'], [
					{
						name: 'Test',
						start: '2026-11-01T00:00:00Z',
						set: { pricing: { input_tokens: { per_1m_tokens_context_gt_1k: '2' } } }
					}
				]),
			'openai-gpt-test.pricing.input_tokens.per_1m_tokens_context_gt_1k must be below the input limit'
		]
	]);

	describe('lets a deployment state only facts that differ and narrow', () => {
		test('keeps independent input and combined context limits', () => {
			const source = sourceFixture();
			addPlainDeployment(source);
			const base = buildCatalog(source).graph.deployments['openai-gpt-test'];
			expect(base.maxInputTokens).toBe(1000);
			source.graph.models['gpt-test'].maxInputTokens = 900;
			Object.assign(source.graph.deployments['openai-gpt-test'], { contextWindowTokens: 800 });
			expect(buildCatalog(source).graph.deployments['openai-gpt-test'].maxInputTokens).toBe(800);
			Object.assign(source.graph.deployments['openai-gpt-test'], {
				contextWindowTokens: undefined
			});
			expect(buildCatalog(source).graph.deployments['openai-gpt-test'].maxInputTokens).toBe(900);
			// The window holds no more than the two limits together.
			Object.assign(source.graph.deployments['openai-gpt-test'], {
				maxInputTokens: 500,
				maxOutputTokens: 100
			});
			expect(buildCatalog(source).graph.deployments['openai-gpt-test']).toMatchObject({
				contextWindowTokens: 600,
				maxInputTokens: 500,
				maxOutputTokens: 100
			});
			source.graph.models['gpt-test'].maxInputTokens = 1001;
			expect(() => buildCatalog(source)).toThrow('input limit must fit inside');
		});

		test('materializes valid narrowing', () => {
			const valid = changed((source) => {
				addPlainDeployment(source);
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					contextWindowTokens: 800,
					maxOutputTokens: 100,
					capabilities: { structuredOutputs: false },
					reasoningEfforts: ['high']
				});
			});
			expect(buildCatalog(valid).graph.deployments['openai-gpt-test']).toMatchObject({
				contextWindowTokens: 800,
				maxOutputTokens: 100,
				routes: {
					'openai-responses': {
						capabilities: { structuredOutputs: false },
						reasoningEfforts: ['high']
					}
				}
			});
		});

		test('gives a feature that few models have only to a model that states it', () => {
			const videoRead = (mutate: Mutator) => {
				const { routes } = buildCatalog(changed(mutate)).graph.deployments['openai-gpt-test'];
				return routes['openai-responses'].capabilities.videoRead;
			};
			const onRoute: Mutator = ({ graph }) => {
				graph.routes['openai-responses'].capabilities.videoRead = true;
			};
			const onModel: Mutator = ({ graph }) => {
				Object.assign(graph.models['gpt-test'], { capabilities: { videoRead: true } });
			};
			const both: Mutator = (source) => [onRoute, onModel].forEach((mutate) => mutate(source));
			expect(videoRead(onRoute)).toBe(false);
			expect(videoRead(onModel)).toBe(false);
			expect(videoRead(both)).toBe(true);
			const model = buildCatalog(changed(both)).graph.models['gpt-test'];
			expect(model.capabilities).toEqual({ videoRead: true });
		});

		test('narrows input, modalities, reasoning and hosted tools', () => {
			const valid = changed((source) => {
				source.graph.models['gpt-test'].outputModalities = ['text', 'image'];
				source.graph.routes['openai-responses'].hostedTools = openaiWebSearch('10');
				addPlainDeployment(source);
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					maxInputTokens: 600,
					inputModalities: ['text'],
					outputModalities: ['text'],
					reasoning: 'unsupported',
					reasoningEfforts: [],
					hostedTools: false
				});
			});
			const deployment = buildCatalog(valid).graph.deployments['openai-gpt-test'];
			expect(deployment).toMatchObject({
				maxInputTokens: 600,
				outputModalities: ['text'],
				reasoning: 'unsupported',
				routes: { 'openai-responses': { inputModalities: ['text'], reasoningEfforts: [] } }
			});
			expect(deployment.routes['openai-responses'].hostedTools).toEqual({});
		});

		test('runs none of the tools that its route has or gains', () => {
			const toolless = changed((source) => {
				source.graph.routes['openai-responses'].hostedTools = openaiWebSearch('10');
				addPlainDeployment(source);
				Object.assign(source.graph.deployments['openai-gpt-test'], { hostedTools: false });
			});
			const tools = (source: Source) =>
				Object.fromEntries(
					Object.entries(buildCatalog(source).graph.deployments).map(([id, { routes }]) => [
						id,
						Object.keys(routes['openai-responses'].hostedTools)
					])
				);
			expect(tools(toolless)).toEqual({
				'openai-gpt-test': [],
				'openai-gpt-test-us': ['web_search']
			});
			Object.assign(
				toolless.graph.routes['openai-responses'].hostedTools,
				openaiCachedSearch('10')
			);
			expect(tools(toolless)).toEqual({
				'openai-gpt-test': [],
				'openai-gpt-test-us': ['web_search', 'web_search_cached']
			});
		});

		test('takes from the route which types of Azure deployment run a tool, and at what price', () => {
			const fileSearch = (price: string) => ({
				openai_responses_file_search_calls: { per_1k_calls: price }
			});
			const source = changed((candidate) => {
				asAzure(candidate);
				candidate.graph.routes['azure-responses'].hostedTools = {
					code_interpreter: { unreportedCharges: true },
					file_search: {
						pricing: fileSearch('2.5'),
						deploymentTypes: {
							data_zone_standard_eu: false,
							data_zone_standard_us: { pricing: fileSearch('2.75') }
						}
					}
				};
				const { deployments } = candidate.graph;
				for (const zone of ['eu', 'us'])
					deployments[`azure-gpt-test-${zone}`] = {
						...structuredClone(deployments['azure-gpt-test']),
						upstream: {
							...deployments['azure-gpt-test'].upstream,
							deploymentType: `data_zone_standard_${zone}`
						}
					};
			});
			const { deployments, routes } = buildCatalog(source).graph;
			const tools = (id: string) => deployments[id].routes['azure-responses'].hostedTools;
			expect(tools('azure-gpt-test').file_search.pricing).toEqual(fileSearch('2.5'));
			expect(tools('azure-gpt-test-us').file_search.pricing).toEqual(fileSearch('2.75'));
			expect(Object.keys(tools('azure-gpt-test-eu'))).toEqual(['code_interpreter']);
			// A deployment shows what it runs, so the published route has no need to name the types.
			for (const offer of Object.values(routes['azure-responses'].hostedTools))
				expect(offer).not.toHaveProperty('deploymentTypes');
			// The type decides it, so no deployment states it again.
			Object.assign(source.graph.deployments['azure-gpt-test-eu'], {
				hostedTools: { file_search: false }
			});
			expect(() => buildCatalog(source)).toThrow(
				'azure-gpt-test-eu.hostedTools.file_search does not change what the deployment serves'
			);
		});

		test('lets a request turn off reasoning that the model always uses', () => {
			const valid = changed((source) => {
				addPlainDeployment(source);
				source.graph.models['gpt-test'].reasoning = 'required';
				Object.assign(source.graph.deployments['openai-gpt-test'], { reasoning: 'optional' });
			});
			expect(buildCatalog(valid).graph.deployments['openai-gpt-test']).toMatchObject({
				reasoning: 'optional',
				routes: { 'openai-responses': { reasoningEfforts: ['low', 'high'] } }
			});
		});

		test("states a closed model's window and reasoning as its author serves them", () => {
			const narrowed = (source: Source) => {
				source.graph.models['gpt-test'].reasoningEfforts = [];
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					contextWindowTokens: 800,
					reasoning: 'unsupported'
				});
			};
			expect(() => buildCatalog(changed(narrowed))).toThrow(
				"gpt-test.contextWindowTokens is 1000, but its author's deployments serve at most 800"
			);
			expect(() =>
				buildCatalog(
					changed((source) => {
						narrowed(source);
						Object.assign(source.graph.deployments['openai-gpt-test'], {
							contextWindowTokens: undefined
						});
					})
				)
			).toThrow("gpt-test.reasoning is optional, which none of its author's deployments serves");
			// A model card states what open weights take, which a host can serve less of.
			const open = changed((source) => {
				narrowed(source);
				Object.assign(source.graph.models['gpt-test'], {
					openWeights: true,
					weightsUrl: 'https://huggingface.co/openai/gpt-test'
				});
			});
			expect(buildCatalog(open).graph.deployments['openai-gpt-test']).toMatchObject({
				contextWindowTokens: 800,
				reasoning: 'unsupported'
			});
			// Another company's server says nothing about the author's API.
			const hosted = changed((source) => {
				narrowed(source);
				source.companies.lab = { name: 'Lab', headquarteredCountry: 'US' };
				source.graph.authors.openai.companyId = 'lab';
			});
			expect(buildCatalog(hosted).graph.deployments['openai-gpt-test'].contextWindowTokens).toBe(
				800
			);
		});

		test('one of its siblings serves already is shared, or stated by the others when one differs', () => {
			const structuredOutputs = (stating: string[], without: string[]) => {
				const { deployments } = buildCatalog(
					changed((source) => {
						const files = threeDeployments(source, without);
						for (const id of stating)
							Object.assign(files[id]!, { capabilities: { structuredOutputs: false } });
					})
				).graph;
				return Object.fromEntries(
					Object.entries(deployments).map(([id, { routes }]) => [
						id,
						(Object.values(routes) as Array<{ capabilities: typeof capabilities }>)[0]!.capabilities
							.structuredOutputs
					])
				);
			};
			const every = ['openai-gpt-test', 'openai-gpt-test-flex', 'openai-gpt-test-us'];
			expect(structuredOutputs(every, ['openai-gpt-test-us'])).toEqual({
				'openai-gpt-test': false,
				'openai-gpt-test-flex': false,
				'openai-gpt-test-us': false
			});
			expect(structuredOutputs(['openai-gpt-test-flex', 'openai-gpt-test-us'], [])).toMatchObject({
				'openai-gpt-test': true,
				'openai-gpt-test-us': false
			});
			// One statement repeats nothing, whatever its siblings serve.
			expect(
				structuredOutputs(['openai-gpt-test'], ['openai-gpt-test-flex', 'openai-gpt-test-us'])
			).toMatchObject({ 'openai-gpt-test': false, 'openai-gpt-test-us': false });
		});

		test('is a tool that two deployments lack beside one that runs no tool', () => {
			const { deployments } = buildCatalog(
				changed((source) => {
					const files = threeDeployments(source);
					for (const route of Object.values(source.graph.routes))
						route.hostedTools = { ...openaiWebSearch('10'), ...openaiCachedSearch('10') };
					Object.assign(files['openai-gpt-test-us']!, { hostedTools: false });
					for (const id of ['openai-gpt-test', 'openai-gpt-test-flex'])
						Object.assign(files[id]!, { hostedTools: { web_search_cached: false } });
				})
			).graph;
			const tools = Object.fromEntries(
				Object.entries(deployments).map(([id, { routes }]) => [
					id,
					(Object.values(routes) as Array<{ hostedTools: object }>).flatMap(({ hostedTools }) =>
						Object.keys(hostedTools)
					)
				])
			);
			expect(tools).toEqual({
				'openai-gpt-test': ['web_search'],
				'openai-gpt-test-flex': ['web_search'],
				'openai-gpt-test-us': []
			});
		});

		testRejections([
			[
				'shared fact that changes no deployment',
				(source: Source) => {
					const ids = ['openai-gpt-test', 'openai-gpt-test-flex', 'openai-gpt-test-us'];
					for (const deployment of Object.values(threeDeployments(source, ids)))
						Object.assign(deployment, { capabilities: { structuredOutputs: false } });
				},
				'providers/openai/deployments/gpt-test.yaml: shared.capabilities.structuredOutputs does not change what a deployment serves'
			],
			[
				'fact of two deployments that holds for all',
				(source: Source) => {
					const deployments = threeDeployments(source, ['openai-gpt-test-us']);
					for (const id of ['openai-gpt-test', 'openai-gpt-test-flex'])
						Object.assign(deployments[id]!, { capabilities: { structuredOutputs: false } });
				},
				'providers/openai/deployments/gpt-test.yaml: capabilities.structuredOutputs of openai-gpt-test and openai-gpt-test-flex holds for every deployment, so state it once in shared'
			],
			[
				'fact that changes one of the two deployments that state it',
				(source: Source) => {
					const deployments = threeDeployments(source, ['openai-gpt-test-us']);
					for (const id of ['openai-gpt-test', 'openai-gpt-test-us'])
						Object.assign(deployments[id]!, { capabilities: { structuredOutputs: false } });
				},
				'openai-gpt-test-us.capabilities.structuredOutputs does not change what the deployment serves'
			],
			[
				'fact that changes nothing from a date on',
				(source: Source) => {
					Object.assign(source.graph.deployments['openai-gpt-test'], { maxOutputTokens: 150 });
					addPlainDeployment(source);
					Object.assign(source.graph.deployments['openai-gpt-test-us'], {
						maxOutputTokens: undefined
					});
					setPeriods(source.graph.models['gpt-test'], [
						{ name: 'Shorter', start: '2026-05-01T00:00:00Z', set: { maxOutputTokens: 150 } }
					]);
				},
				'openai-gpt-test.maxOutputTokens does not change what the deployment serves'
			],
			[
				'redundant context',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						contextWindowTokens: 1000
					}),
				'openai-gpt-test.contextWindowTokens does not change what the deployment serves'
			],
			[
				'wider input',
				(source: Source) => {
					source.graph.models['gpt-test'].maxInputTokens = 900;
					Object.assign(source.graph.deployments['openai-gpt-test'], { maxInputTokens: 950 });
				},
				'input limit may only narrow'
			],
			[
				'modality the model lacks',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						outputModalities: ['text', 'image']
					}),
				'openai-gpt-test.outputModalities may only remove a modality'
			],
			[
				'modality the route lacks',
				(source: Source) => {
					source.graph.routes['openai-responses'].inputModalities = ['text'];
					source.graph.routes['openai-responses'].capabilities.toolResultImages = false;
					Object.assign(source.graph.deployments['openai-gpt-test'], { inputModalities: ['text'] });
				},
				'openai-gpt-test.inputModalities does not change what the deployment serves'
			],
			[
				'tool the route does not run',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						hostedTools: { web_fetch: false }
					}),
				'openai-gpt-test.hostedTools.web_fetch does not change what the deployment serves'
			],
			[
				'lack of every tool on a route that runs none',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], { hostedTools: false }),
				'openai-gpt-test.hostedTools does not change what the deployment serves'
			],
			[
				'list of every tool of its route as one that it lacks',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						...openaiWebSearch('10'),
						...openaiCachedSearch('10')
					};
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						hostedTools: { web_search: false, web_search_cached: false }
					});
				},
				'openai-gpt-test: write hostedTools: false, because it runs no hosted tool'
			],
			[
				'price of a tool that the route states already',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = openaiWebSearch('10');
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						hostedTools: openaiWebSearch('10')
					});
				},
				'openai-gpt-test.hostedTools.web_search does not change what the deployment serves'
			],
			...(
				[
					[
						"price of a tool on another tool's call meter",
						'code_interpreter',
						{},
						{ pricing: { openai_responses_file_search_calls: { per_1k_calls: '2.75' } } },
						'azure-responses.hostedTools.code_interpreter.deploymentTypes.global_standard: code_interpreter has no call meter openai_responses_file_search_calls'
					],
					[
						'price that the tool has already',
						'web_search',
						{ pricing: { azure_web_search_calls: { per_1k_calls: '7' } } },
						{ pricing: { azure_web_search_calls: { per_1k_calls: '7' } } },
						'azure-responses.hostedTools.web_search.deploymentTypes.global_standard repeats the price of the tool'
					],
					[
						"price on the meter of another provider's search",
						'web_search',
						{ pricing: { azure_web_search_calls: { per_1k_calls: '7' } } },
						{ pricing: { openai_responses_web_search_calls: { per_1k_calls: '8' } } },
						'azure-gpt-test on azure-responses: web_search needs exactly the meters azure_web_search_calls'
					]
				] as const
			).map(
				([name, tool, offer, differs, message]) =>
					[
						name,
						(source: Source) => {
							asAzure(source);
							source.graph.routes['azure-responses'].hostedTools = {
								[tool]: { ...offer, deploymentTypes: { global_standard: differs } }
							};
						},
						message
					] as const
			),
			[
				'type of deployment that nobody has on the route of the tool',
				(source: Source) => {
					asAzure(source);
					source.graph.routes['azure-responses'].hostedTools = {
						code_interpreter: { deploymentTypes: { data_zone_standard_us: false } }
					};
				},
				'azure-responses.hostedTools.code_interpreter: no deployment on the route has the type data_zone_standard_us'
			],
			[
				'tool that nobody knows',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						hostedTools: { crystal_ball: false }
					}),
				'openai-gpt-test.hostedTools.crystal_ball: unknown tool'
			],
			[
				'reasoning for a model without it',
				(source: Source) => {
					source.graph.models['gpt-test'].reasoning = 'unsupported';
					source.graph.models['gpt-test'].reasoningEfforts = [];
					Object.assign(source.graph.deployments['openai-gpt-test'], { reasoning: 'optional' });
				},
				'openai-gpt-test.reasoning gives reasoning to a model without it'
			],
			[
				'reasoning that the model states',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], { reasoning: 'optional' }),
				'openai-gpt-test.reasoning does not change what the deployment serves'
			],
			[
				'unsupported reasoning with efforts',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], { reasoning: 'unsupported' }),
				'unsupported reasoning cannot expose controls'
			],
			[
				'capability the model already lacks',
				(source: Source) => {
					source.graph.models['gpt-test'].capabilities = { structuredOutputs: false };
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						capabilities: { structuredOutputs: false }
					});
				},
				'openai-gpt-test.capabilities.structuredOutputs does not change what the deployment serves'
			],
			[
				'wider context',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						contextWindowTokens: 1001
					}),
				'context limit may only narrow'
			],
			[
				'wider output',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], { maxOutputTokens: 201 }),
				"output limit may only narrow the limit of its author's API"
			],
			[
				'output outside narrowed context',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						contextWindowTokens: 100,
						maxOutputTokens: 150
					}),
				'output limit must fit inside the context window'
			],
			[
				'enabled capability',
				(source: Source) => {
					source.graph.routes['openai-responses'].capabilities.structuredOutputs = false;
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						capabilities: { structuredOutputs: true }
					});
				},
				'openai-gpt-test.capabilities.structuredOutputs may only remove a capability'
			],
			[
				'model that states a feature that most models have',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], { capabilities: { asyncTools: true } }),
				'gpt-test.capabilities.asyncTools may only remove a capability'
			],
			[
				'model that lacks a feature that few models have',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], { capabilities: { videoRead: false } }),
				'gpt-test.capabilities.videoRead may only add a capability'
			],
			[
				'new effort',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						reasoningEfforts: ['low', 'medium']
					}),
				'reasoning effort medium is absent from the model'
			],
			[
				'interface effort outside the model',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						reasoningEffortsByInterface: { responses: ['medium'] }
					}),
				'reasoningEffortsByInterface.responses must be a subset of reasoningEfforts'
			],
			[
				'interface efforts that repeat the model',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						reasoningEffortsByInterface: { responses: ['low', 'high'] }
					}),
				'reasoningEffortsByInterface.responses redundantly repeats reasoningEfforts'
			],
			[
				'effort alias for a level that the model has',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						reasoningEffortAliases: { low: 'high' }
					}),
				'gpt-test: reasoningEffortAliases.low must be an effort level that the model lacks'
			],
			[
				'effort alias of a level that the model lacks',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						reasoningEffortAliases: { max: 'xhigh' }
					}),
				"gpt-test: reasoningEffortAliases.max must be one of the model's levels"
			],
			[
				'effort alias that stops a model which always reasons',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						reasoning: 'required',
						reasoningEffortAliases: { minimal: 'none' }
					}),
				"gpt-test: reasoningEffortAliases.minimal must be one of the model's levels"
			]
		]);

		test('narrows efforts on routes that pass one interface through to the provider', () => {
			const source = sourceFixture();
			Object.assign(source.graph.models['gpt-test'], {
				reasoningEffortsByInterface: { responses: ['low'] }
			});
			addSecondOpenAIRoute(source);
			source.graph.deployments['openai-gpt-test'].routeIds.push('openai-chat-completions');
			const efforts = () =>
				Object.fromEntries(
					Object.entries(buildCatalog(source).graph.deployments['openai-gpt-test'].routes).map(
						([routeId, route]) => [routeId, route.reasoningEfforts]
					)
				);
			expect(efforts()).toEqual({
				'openai-chat-completions': ['low', 'high'],
				'openai-responses': ['low']
			});

			// A route of an API that the model names no list for keeps the deployment's list.
			source.graph.deployments['openai-gpt-test'].routeIds = ['openai-responses'];
			source.graph.routes['openai-responses'].interface = 'generate_content';
			expect(efforts()).toEqual({ 'openai-responses': ['low', 'high'] });

			// A route left with none of the deployment's efforts is a source error.
			source.graph.routes['openai-responses'].interface = 'responses';
			Object.assign(source.graph.deployments['openai-gpt-test'], { reasoningEfforts: ['high'] });
			expect(efforts).toThrow(
				'openai-gpt-test: openai-responses serves none of its reasoning efforts'
			);
		});

		test('keeps facts that differ between routes on each route', () => {
			const source = sourceFixture();
			addSecondOpenAIRoute(source);
			source.graph.routes['openai-chat-completions'].capabilities.streaming = false;
			source.graph.routes['openai-chat-completions'].capabilities.toolResultImages = false;
			source.graph.routes['openai-chat-completions'].inputModalities = ['text'];
			source.graph.routes['openai-responses'].hostedTools = {
				...openaiWebSearch('10'),
				code_interpreter: { unreportedCharges: true }
			};
			source.graph.deployments['openai-gpt-test'].routeIds.push('openai-chat-completions');
			const { graph } = buildCatalog(source);
			const { pricing, routes } = graph.deployments['openai-gpt-test'];
			expect(routes['openai-chat-completions'].capabilities.streaming).toBe(false);
			expect(routes['openai-responses'].capabilities.streaming).toBe(true);
			expect(routes['openai-chat-completions'].inputModalities).toEqual(['text']);
			expect(routes['openai-responses'].inputModalities).toEqual(['text', 'image']);
			// The deployment's prices hold on both routes, and each route prices the tools that it runs.
			expect(Object.keys(pricing)).toEqual([
				'input_tokens',
				'cached_input_tokens',
				'output_tokens'
			]);
			expect(routes['openai-chat-completions'].hostedTools).toEqual({});
			expect(routes['openai-responses'].hostedTools).toEqual({
				web_search: { dataHandling: {}, pricing: openaiWebSearch('10').web_search.pricing },
				code_interpreter: { dataHandling: {}, pricing: {}, unreportedCharges: true }
			});
			expect(graph.routes['openai-responses'].hostedTools).toMatchObject({
				web_search: {},
				code_interpreter: { unreportedCharges: true }
			});
		});
	});

	test('rejects contradictory data handling while allowing valid TEE and zero retention', () => {
		expect(() =>
			buildCatalog(
				changed((source) => {
					source.graph.routes['openai-responses'].dataHandling.teeVerified = true;
				})
			)
		).toThrow('verified TEE handling requires TEE processing');
		expect(() =>
			buildCatalog(
				changed((source) => {
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						dataHandling: { teeVerified: true }
					});
				})
			)
		).toThrow('verified TEE handling requires TEE processing');

		for (const dataHandling of [
			{ zeroDataRetention: true },
			{ zeroDataRetention: true, storageLocation: 'none', retentionDays: 1 },
			{
				zeroDataRetention: true,
				storageLocation: 'none',
				retentionDays: 0,
				trainingUse: true
			}
		]) {
			expect(() =>
				buildCatalog(
					changed((source) => {
						Object.assign(source.graph.deployments['openai-gpt-test'], { dataHandling });
					})
				)
			).toThrow('zero data retention conflicts with data handling');
		}

		const valid = changed((source) => {
			source.graph.routes['openai-responses'].dataHandling = {
				...source.graph.routes['openai-responses'].dataHandling,
				storageLocation: 'none',
				retentionDays: 0,
				zeroDataRetention: true,
				tee: true,
				teeVerified: true
			};
			Object.assign(source.graph.deployments['openai-gpt-test'], {
				dataHandling: { teeVerified: false }
			});
		});
		const handling = buildCatalog(valid).graph.deployments['openai-gpt-test'].dataHandling;
		expect(handling).toMatchObject({
			storageLocation: 'none',
			retentionDays: 0,
			zeroDataRetention: true,
			tee: true,
			teeVerified: false
		});
	});

	test("validates a route's data handling even when its deployment masks the contradiction", () => {
		expect(() =>
			buildCatalog(
				changed((source) => {
					source.graph.routes['openai-responses'].dataHandling.zeroDataRetention = true;
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						dataHandling: { storageLocation: 'none', retentionDays: 0 }
					});
				})
			)
		).toThrow('openai-responses: zero data retention conflicts with data handling');
	});

	test('records unknown training use as null, which zero data retention cannot claim', () => {
		const unknown = buildCatalog(
			changed((source) => {
				source.graph.routes['openai-responses'].dataHandling.trainingUse = null;
			})
		);
		expect(unknown.graph.deployments['openai-gpt-test'].dataHandling.trainingUse).toBeNull();
		expect(() =>
			buildCatalog(
				changed((source) => {
					source.graph.routes['openai-responses'].dataHandling = {
						...source.graph.routes['openai-responses'].dataHandling,
						storageLocation: 'none',
						retentionDays: 0,
						trainingUse: null,
						zeroDataRetention: true
					};
				})
			)
		).toThrow('zero data retention conflicts with data handling');
	});

	test('rejects training on content that the provider does not keep', () => {
		expect(() =>
			buildCatalog(
				changed((source) => {
					Object.assign(source.graph.routes['openai-responses'].dataHandling, {
						storageLocation: 'none',
						retentionDays: 0,
						trainingUse: true
					});
				})
			)
		).toThrow('training use requires a retention and a storage location');
	});

	test('rejects end-to-end encryption that does not run in a TEE', () => {
		expect(() =>
			buildCatalog(
				changed((source) => {
					source.graph.routes['openai-responses'].dataHandling.endToEndEncrypted = true;
				})
			)
		).toThrow('openai-responses: end-to-end encryption requires TEE processing');
		expect(() =>
			buildCatalog(
				changed((source) => {
					Object.assign(source.graph.routes['openai-responses'].dataHandling, {
						endToEndEncrypted: true,
						tee: true
					});
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						dataHandling: { tee: false }
					});
				})
			)
		).toThrow('openai-gpt-test on openai-responses: end-to-end encryption requires TEE processing');
	});

	test('takes data handling from the route, then the deployment, and states it on it alone', () => {
		const source = sourceFixture();
		const serving = () => {
			const { graph } = buildCatalog(source);
			// A provider and a route hold what differs between deployments on no compiled record.
			expect(graph.providers.openai).not.toHaveProperty('dataHandling');
			expect(graph.routes['openai-responses']).not.toHaveProperty('dataHandling');
			return graph.deployments['openai-gpt-test'].dataHandling;
		};
		// Each guarantee that source leaves out is false, and each list is empty.
		const compiled = {
			...dataHandling,
			endToEndEncrypted: false,
			zeroDataRetention: false,
			tee: false,
			teeVerified: false,
			isolatedPromptCache: false,
			sharedWith: [],
			certifications: []
		};
		expect(serving()).toEqual(compiled);
		const route = {
			processingLocation: 'unknown',
			storageLocation: 'world',
			retentionDays: null,
			trainingUse: null
		};
		source.graph.routes['openai-responses'].dataHandling = route;
		expect(serving()).toEqual({ ...compiled, ...route });
		Object.assign(source.graph.deployments['openai-gpt-test'], {
			dataHandling: { retentionDays: 5 }
		});
		expect(serving()).toEqual({ ...compiled, ...route, retentionDays: 5 });
	});

	test('states the terms of an offer once for all of its routes, which cannot differ', () => {
		const source = changed((source) => {
			addSecondOpenAIRoute(source);
			source.graph.deployments['openai-gpt-test'].routeIds.push('openai-chat-completions');
		});
		const offer = () => buildCatalog(source).graph.deployments['openai-gpt-test'];
		expect(offer().dataHandling).toMatchObject(dataHandling);
		expect(offer().accountOptions).toEqual([]);
		for (const route of Object.values(offer().routes as Record<string, object>)) {
			expect(route).not.toHaveProperty('dataHandling');
			expect(route).not.toHaveProperty('accountOptions');
		}
		source.graph.routes['openai-chat-completions'].dataHandling.retentionDays = 7;
		expect(offer).toThrow(
			'openai-gpt-test: openai-chat-completions and openai-responses differ in dataHandling, so state what holds on both or list one of them'
		);
		Object.assign(source.graph.deployments['openai-gpt-test'], {
			dataHandling: { retentionDays: 30 }
		});
		expect(offer().dataHandling.retentionDays).toBe(30);
	});

	test('serves a model whose author states no release date', () => {
		const catalog = buildCatalog(
			changed(({ graph }) => {
				graph.providers.openai.stogasManaged = true;
				Object.assign(graph.models['gpt-test'], { releaseDate: 'unknown' });
			})
		);
		expect(catalog.graph.models['gpt-test'].releaseDate).toBeNull();
		expect(catalog.graph.deployments['openai-gpt-test']).toMatchObject({
			stogasByok: true,
			stogasManaged: true
		});
		const root = openRoot(catalogArtifacts(catalog).rootJson);
		expect(root.summaries.models['gpt-test'].releaseDate).toBeNull();
		expect(partsInEffect(root)).toContain(root.summaries.models['gpt-test'].part);
	});

	test('lists an offer that its provider prices in euros, apart from every price in US dollars', () => {
		const list = {
			input_tokens: { per_1m_tokens: '0.1657656' },
			cached_input_tokens: { per_1m_tokens: '0.0828828' },
			output_tokens: { per_1m_tokens: '0.473616' }
		};
		const inEuros = (prices: object, mutate?: Mutator) =>
			changed((source) => {
				addPlainDeployment(source);
				source.graph.providers.openai.stogasManaged = true;
				Object.assign(source.graph.deployments['openai-gpt-test-us'], {
					pricing: { currency: 'EUR', ...prices }
				});
				mutate?.(source);
			});
		const { deployments } = buildCatalog(inEuros(list)).graph;
		expect(deployments['openai-gpt-test-us']).toMatchObject({
			pricing: null,
			localPricing: { currency: 'EUR', pricing: list },
			stogasByok: false,
			stogasManaged: false
		});
		expect(deployments['openai-gpt-test']).toMatchObject({ stogasByok: true, stogasManaged: true });
		expect(deployments['openai-gpt-test']).not.toHaveProperty('localPricing');
		// Its prices follow the rules of every other price list.
		const { cached_input_tokens: _cached, ...uncached } = list;
		expect(() => buildCatalog(inEuros(uncached))).toThrow(
			'openai-gpt-test-us caches prompts, so it prices cached_input_tokens'
		);
		expect(() =>
			buildCatalog(
				inEuros(list, ({ graph }) =>
					setPeriods(graph.deployments['openai-gpt-test'], [
						{ name: 'Euros', start: '2027-01-01T00:00:00Z', set: { pricing: { currency: 'EUR' } } }
					])
				)
			)
		).toThrow(
			'openai-gpt-test: a period changes from 2027-01-01T00:00:00Z on whether Stogas can serve it'
		);
	});

	describe('lists an offer whose price its provider does not publish', () => {
		const unpriced = (mutate?: Mutator) =>
			changed((source) => {
				addPlainDeployment(source);
				source.graph.providers.openai.stogasManaged = true;
				Object.assign(source.graph.deployments['openai-gpt-test-us'], { pricing: 'unknown' });
				mutate?.(source);
			});

		test('without a price, in a part that the gateway skips', () => {
			const catalog = buildCatalog(unpriced());
			const { deployments } = catalog.graph;
			expect(deployments['openai-gpt-test-us']).toMatchObject({
				pricing: null,
				stogasByok: false,
				stogasManaged: false
			});
			expect(deployments['openai-gpt-test']).toMatchObject({
				stogasByok: true,
				stogasManaged: true
			});
			const { rootJson, files } = catalogArtifacts(catalog);
			const root = openRoot(rootJson);
			const { part } = root.summaries.deployments['openai-gpt-test-us'];
			expect(partsInEffect(root)).not.toContain(part);
			const parts = root.parts.map(({ sha512 }: { sha512: string }) =>
				JSON.parse(files.get(`${sha512}.json`)!)
			);
			expect(canonicalJson(assembleCatalog(root, parts).graph)).toBe(canonicalJson(catalog.graph));
			expect(Object.keys(chainHashes(catalog).graph)).toEqual(['openai-gpt-test']);
		});

		testRejections([
			[
				'and rejects one that says again that Stogas does not serve it',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						pricing: 'unknown',
						stogasByok: false
					}),
				'openai-gpt-test: stogasByok is false already'
			],
			[
				'and rejects a date from which its price is known',
				(source: Source) => {
					const deployment = source.graph.deployments['openai-gpt-test'];
					const { pricing } = deployment;
					Object.assign(deployment, { pricing: 'unknown' });
					setPeriods(deployment, [
						{ name: 'Launch', start: '2027-01-01T00:00:00Z', set: { pricing } }
					]);
				},
				'openai-gpt-test: a period changes from 2027-01-01T00:00:00Z on whether Stogas can serve it'
			]
		]);
	});

	describe('selects Chutes upstreams by the kind of route', () => {
		const chuteId = '08901219-159f-55a7-87cf-9d0d02744668';

		function chutesSource(
			routeId: string,
			upstream: Record<string, unknown>,
			id = 'chutes-gpt-test'
		) {
			return changed((source) => {
				source.companies.chutes = { name: 'Chutes', headquarteredCountry: 'US' };
				source.graph.providers.chutes = {
					name: 'Chutes',
					stogasManaged: true,
					companyId: 'chutes'
				} as never;
				source.graph.routes['chutes-chat-completions-tee'] = {
					providerId: 'chutes',
					interface: 'chat_completions',
					inputModalities: ['text'],
					capabilities: { ...structuredClone(capabilities), toolResultImages: false },
					sampling: structuredClone(sampling),
					dataHandling: { ...dataHandling, endToEndEncrypted: true, tee: true },
					hostedTools: {}
				};
				source.graph.routes['chutes-chat-completions'] = {
					providerId: 'chutes',
					hosting: 'unknown',
					interface: 'chat_completions',
					inputModalities: ['text'],
					capabilities: { ...structuredClone(capabilities), toolResultImages: false },
					sampling: structuredClone(sampling),
					dataHandling: { ...dataHandling, trainingUse: null },
					hostedTools: {}
				};
				source.graph.deployments[id] = {
					modelId: 'gpt-test',
					routeIds: [routeId],
					hosting: undefined,
					upstream: { model: 'org/gpt-test', chuteId, ...upstream } as never,
					pricing: {
						input_tokens: { per_1m_tokens: '1' },
						cached_input_tokens: { per_1m_tokens: '0.5' },
						output_tokens: { per_1m_tokens: '2' }
					}
				};
			});
		}

		test.each([
			{
				name: 'Chutes runs it on an encrypted route, with a GPU count',
				routeId: 'chutes-chat-completions-tee',
				hosting: 'chutes',
				upstream: { gpuCount: 8 },
				id: 'chutes-gpt-test'
			},
			{
				name: 'Chutes forwards it on a standard route to an operator that it does not name',
				routeId: 'chutes-chat-completions',
				hosting: 'unknown',
				upstream: {},
				id: 'chutes-gpt-test-unknown-hosted'
			}
		])('accepts a deployment that $name', ({ routeId, hosting, upstream, id }) => {
			const { graph } = buildCatalog(chutesSource(routeId, upstream, id));
			// The route says who runs its deployments.
			expect(graph.deployments[id].hosting).toBe(hosting);
			expect(graph.deployments[id].upstream).toEqual({
				model: 'org/gpt-test',
				chuteId,
				...upstream,
				serviceTier: 'standard'
			});
		});

		test.each([
			[
				'an encrypted route without a GPU count',
				'chutes-chat-completions-tee',
				{},
				'chutes-gpt-test'
			],
			[
				'a standard route with a GPU count',
				'chutes-chat-completions',
				{ gpuCount: 8 },
				'chutes-gpt-test-unknown-hosted'
			]
		])('rejects %s', (_name, routeId, upstream, id) => {
			expect(() => buildCatalog(chutesSource(routeId, upstream, id))).toThrow(
				`${id}: upstream selector does not match provider chutes`
			);
		});

		test('rejects a deployment whose routes take different selectors', () => {
			const source = chutesSource('chutes-chat-completions-tee', { gpuCount: 8 });
			// Both routes are Chat Completions, so the deployment needs a route of another interface.
			source.graph.routes['chutes-chat-completions'].interface = 'responses';
			const deployment = source.graph.deployments['chutes-gpt-test'];
			deployment.routeIds.push('chutes-chat-completions');
			// The routes name different hostings, so the deployment must name its own.
			expect(() => buildCatalog(source)).toThrow(
				'chutes-gpt-test: its routes name different hostings, so name its own'
			);
			deployment.hosting = 'chutes';
			expect(() => buildCatalog(source)).toThrow(
				'chutes-gpt-test: upstream selector does not match provider chutes'
			);
		});
	});

	describe('accepts only canonical interfaces', () => {
		testRejections([
			[
				'rejects an interface that is no provider API',
				(source) => {
					source.graph.routes['openai-responses'].interface = 'future';
				},
				'openai-responses: interface must be a provider API'
			]
		]);
	});

	describe('rejects route, pricing, selector, and alias ambiguity', () => {
		testRejections([
			[
				'duplicate route',
				(source: Source) =>
					(source.graph.deployments['openai-gpt-test'].routeIds = [
						'openai-responses',
						'openai-responses'
					]),
				'routes must have different interfaces'
			],
			[
				'mixed providers',
				(source: Source) => {
					source.graph.providers.anthropic = {
						...structuredClone(source.graph.providers.openai),
						name: 'Anthropic'
					};
					source.graph.routes['anthropic-messages'] = {
						...structuredClone(source.graph.routes['openai-responses']),
						providerId: 'anthropic'
					};
					source.graph.deployments['openai-gpt-test'].routeIds.push('anthropic-messages');
				},
				'all routes must belong to one provider'
			],
			[
				'direct repetition of inherited pricing',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = openaiWebSearch('1');
					(source.graph.deployments['openai-gpt-test'].pricing as Record<string, unknown>)[
						'openai_responses_web_search_calls'
					] = { per_1k_calls: '2' };
				},
				'openai-gpt-test.pricing.openai_responses_web_search_calls repeats the web_search price of route openai-responses'
			],
			[
				'hosted tool call meter of another tool',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						web_fetch: {
							pricing: { openai_responses_web_search_calls: { per_1k_calls: '1' } },
							dataHandling: {}
						}
					};
				},
				'openai-responses.hostedTools.web_fetch: web_fetch has no call meter openai_responses_web_search_calls'
			],
			[
				'web search without every call meter of its wire',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						web_search: {
							pricing: { openai_responses_web_search_calls: { per_1k_calls: '1' } },
							dataHandling: {}
						}
					};
				},
				'openai-gpt-test on openai-responses: web_search needs exactly the meters'
			],
			[
				"Azure's web search on OpenAI's call meters",
				(source: Source) => {
					asAzure(source);
					source.graph.routes['azure-responses'].hostedTools = openaiWebSearch('7');
				},
				'azure-gpt-test on azure-responses: web_search needs exactly the meters azure_web_search_calls'
			],
			[
				"OpenAI's web search on Azure's call meter",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						web_search: { pricing: { azure_web_search_calls: { per_1k_calls: '7' } } }
					};
				},
				'openai-gpt-test on openai-responses: web_search needs exactly the meters openai_responses_web_search_calls'
			],
			[
				'cached web search on the meters of the older search tool',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						web_search_cached: openaiWebSearch('10').web_search
					};
				},
				'openai-responses.hostedTools.web_search_cached: web_search_cached has no call meter openai_responses_web_search_preview_calls'
			],
			[
				"Azure's cached web search on OpenAI's call meter",
				(source: Source) => {
					asAzure(source);
					source.graph.routes['azure-responses'].hostedTools = openaiCachedSearch('7');
				},
				'azure-gpt-test on azure-responses: web_search_cached needs exactly the meters azure_web_search_calls'
			],
			[
				"cached web search on Claude's wire",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = openaiCachedSearch('10');
					asAnthropic(source);
				},
				"anthropic-gpt-test-us on anthropic-messages: Claude's wire has no web_search_cached"
			],
			[
				"cached web search on Gemini's wire",
				(source: Source) => asGoogleAIStudio(source, openaiCachedSearch('10')),
				"google-ai-studio-gpt-test on google-ai-studio-generate-content: Gemini's wire has no web_search_cached"
			],
			[
				'file search without its call meter',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						file_search: { dataHandling: {} }
					};
				},
				'openai-gpt-test on openai-responses: file_search needs exactly the meters openai_responses_file_search_calls'
			],
			[
				"web search on file search's call meter",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						web_search: {
							pricing: { openai_responses_file_search_calls: { per_1k_calls: '2.5' } },
							dataHandling: {}
						}
					};
				},
				'openai-responses.hostedTools.web_search: web_search has no call meter openai_responses_file_search_calls'
			],
			[
				"file search on Claude's wire",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						file_search: {
							pricing: { openai_responses_file_search_calls: { per_1k_calls: '2.5' } },
							dataHandling: {}
						}
					};
					asAnthropic(source);
				},
				"anthropic-gpt-test-us on anthropic-messages: Claude's wire has no file_search"
			],
			[
				"a call price for file search on Gemini's wire",
				(source: Source) =>
					asGoogleAIStudio(source, {
						file_search: {
							pricing: { openai_responses_file_search_calls: { per_1k_calls: '2.5' } }
						}
					}),
				'google-ai-studio-gpt-test on google-ai-studio-generate-content: file_search bills no calls'
			],
			[
				'Google Maps without its call meter',
				(source: Source) => asGoogleAIStudio(source, { google_maps: {} }),
				'google-ai-studio-gpt-test on google-ai-studio-generate-content: google_maps needs exactly the meters google_maps_calls'
			],
			[
				"Google Maps on OpenAI's wire",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = { google_maps: {} };
				},
				"openai-gpt-test on openai-responses: only Gemini's wire has google_maps"
			],
			[
				'a call price on a hosted shell',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						shell: { pricing: { openai_responses_file_search_calls: { per_1k_calls: '2.5' } } }
					};
				},
				'openai-responses.hostedTools.shell: shell has no call meter openai_responses_file_search_calls'
			],
			[
				"Claude's code interpreter without its versions",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = { code_interpreter: {} };
					asAnthropic(source);
				},
				'anthropic-messages.hostedTools.code_interpreter: list the versions that it runs'
			],
			[
				"a version of Claude's web fetch on its code interpreter",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						code_interpreter: { versions: ['web_fetch_20250910'] }
					};
					asAnthropic(source);
				},
				'anthropic-messages.hostedTools.code_interpreter: list each of its versions once, oldest first'
			],
			[
				"versions of code interpreter on OpenAI's wire",
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						code_interpreter: { versions: ['code_execution_20250825'] }
					};
				},
				"openai-responses.hostedTools.code_interpreter: only Claude's tools list versions"
			],
			[
				'hosted tool data handling in an unlisted place',
				(source: Source) => {
					source.graph.routes['openai-responses'].hostedTools = {
						web_fetch: { dataHandling: { processingLocation: 'mars' } }
					};
				},
				'openai-responses.hostedTools.web_fetch: dataHandling names a place that locations does not list'
			],
			[
				'long prompt price that no prompt can reach',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'].pricing.input_tokens, {
						per_1m_tokens_context_gt_1k: '2'
					}),
				'openai-gpt-test.pricing.input_tokens.per_1m_tokens_context_gt_1k must be below the input limit'
			],
			[
				'wrong selector shape',
				(source: Source) =>
					((source.graph.deployments['openai-gpt-test'].upstream as Record<string, unknown>)[
						'chuteId'
					] = 'not-allowed'),
				'upstream selector does not match provider openai'
			],
			[
				'two models whose IDs differ only in punctuation',
				(source: Source) => {
					source.graph.models['gpt.test'] = {
						...structuredClone(source.graph.models['gpt-test']),
						name: 'GPT Other'
					};
				},
				'gpt.test selects both model:gpt-test and model:gpt.test'
			],
			[
				'two models whose IDs differ only in the order of their words',
				(source: Source) => {
					source.graph.models['test-gpt'] = {
						...structuredClone(source.graph.models['gpt-test']),
						name: 'GPT Other'
					};
				},
				'test-gpt selects both model:gpt-test and model:test-gpt'
			],
			[
				'two models whose weights repositories have one name',
				(source: Source) => {
					const models: Record<string, object> = source.graph.models;
					const weights = {
						openWeights: true,
						weightsUrl: 'https://weights.example/openai/GPT-Test-9B'
					};
					Object.assign(models['gpt-test']!, weights);
					models['gpt-other'] = { ...models['gpt-test'], name: 'GPT Other' };
				},
				'gpt-test-9b selects both model:gpt-test and model:gpt-other'
			],
			[
				'model with the name of a request that names no model',
				(source: Source) => {
					source.graph.models['auto'] = {
						...structuredClone(source.graph.models['gpt-test']),
						name: 'GPT Other'
					};
				},
				'auto selects both any model and model:auto'
			],
			[
				'group selector collision under request matching',
				(source: Source) =>
					Object.assign(source.graph, {
						groups: {
							'gpt.test': { authorId: 'openai', name: 'GPT Test', type: 'family' },
							'gpt-test': { authorId: 'openai', name: 'GPT Test', type: 'family' }
						}
					}),
				'gpt-test selects both group:gpt.test and group:gpt-test'
			],
			[
				'route selector collision under request matching',
				(source: Source) => {
					source.graph.routes['openai.responses'] = structuredClone(
						source.graph.routes['openai-responses']
					);
				},
				'openai.responses selects both route:openai-responses and route:openai.responses'
			],
			[
				'alias that only respells the ID',
				(source: Source) => (source.graph.models['gpt-test'].aliases = ['GPT.test']),
				'gpt-test: remove alias GPT.test, because a request finds the ID in any case, with its words in any order'
			],
			[
				'alias that only reorders the words of the ID',
				(source: Source) => (source.graph.models['gpt-test'].aliases = ['test-gpt']),
				'gpt-test: remove alias test-gpt, because a request finds the ID in any case, with its words in any order'
			],
			[
				'alias with the version of the ID in another place',
				(source: Source) => {
					source.graph.models['gpt-test-4-5'] = {
						...source.graph.models['gpt-test'],
						name: 'GPT Test 4.5',
						aliases: ['gpt-4.5-test']
					};
				},
				'gpt-test-4-5: remove alias gpt-4.5-test, because a request finds the ID'
			],
			[
				'alias that the weights repository gives',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						openWeights: true,
						weightsUrl: 'https://weights.example/openai/GPT-Test-9B-FP8',
						aliases: ['gpt-test-9b']
					}),
				'gpt-test: remove alias gpt-test-9b, because the build adds the names of the weights repository itself'
			],
			[
				'alias that names another model',
				(source: Source) => (source.graph.models['gpt-test'].aliases = ['gpt-latest']),
				'gpt-test: alias gpt-latest must add or remove the snapshot date of the ID, or name the group whose ID begins the ID'
			],
			[
				'alias with the numbers of the ID in another order',
				(source: Source) => {
					source.graph.models['gpt-test-4-5'] = {
						...source.graph.models['gpt-test'],
						name: 'GPT Test 4.5',
						aliases: ['gpt-test-5-4']
					};
				},
				'gpt-test-4-5: alias gpt-test-5-4 must add or remove the snapshot date of the ID, or name the group whose ID begins the ID'
			],
			[
				'snapshot alias with another date',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						aliases: ['gpt-test-2026-01-03'],
						snapshot: '2026-01-02'
					}),
				'gpt-test: alias gpt-test-2026-01-03 must add or remove the snapshot date'
			],
			[
				'snapshot alias in a short date form',
				(source: Source) =>
					Object.assign(source.graph.models['gpt-test'], {
						aliases: ['gpt-test-0102'],
						snapshot: '2026-01-02'
					}),
				'gpt-test: alias gpt-test-0102 must add or remove the snapshot date'
			],
			[
				'alias that names a group whose ID does not begin the ID',
				(source: Source) => {
					Object.assign(source.graph, {
						groups: { other: { authorId: 'openai', name: 'Other', type: 'family' } }
					});
					Object.assign(source.graph.models['gpt-test'], {
						aliases: ['other'],
						groupIds: ['other']
					});
				},
				'gpt-test: alias other must add or remove the snapshot date'
			],
			[
				'noncanonical provider alias',
				(source: Source) =>
					Object.assign(source.graph.providers.openai, { aliases: ['bad/alias'] }),
				'provider openai: name bad/alias is not canonical'
			],
			[
				'too many aliases',
				(source: Source) =>
					Object.assign(source.graph.providers.openai, {
						aliases: Array.from({ length: 9 }, (_, index) => `alias-${index}`)
					}),
				'provider openai: select at most 8 aliases'
			],
			[
				'deployment ID that its facts do not give',
				(source: Source) => {
					const deployment = source.graph.deployments['openai-gpt-test'];
					source.graph.deployments = { 'openai-gpt-test-a': deployment };
				},
				"openai-gpt-test-a: the deployment's facts name it openai-gpt-test"
			],
			[
				'deployment ID without its tier',
				(source: Source) =>
					(source.graph.deployments['openai-gpt-test'].upstream.serviceTier = 'flex'),
				"openai-gpt-test: the deployment's facts name it openai-gpt-test-flex"
			]
		]);
	});

	test('names a deployment by who runs it, its mode, its tier and where it runs', () => {
		const source = changed(asAzure);
		const deployment = source.graph.deployments['azure-gpt-test'];
		deployment.hosting = 'fireworks';
		source.companies.fireworks = { name: 'Fireworks AI', headquarteredCountry: 'US' };
		Object.assign(deployment.upstream, {
			modelFormat: 'Fireworks',
			deploymentType: 'data_zone_standard_us'
		});
		source.graph.deployments = { 'azure-gpt-test-fireworks-hosted-us': deployment };
		expect(
			buildCatalog(source).graph.deployments['azure-gpt-test-fireworks-hosted-us'].hosting
		).toBe('fireworks');

		const pro = changed((candidate) => {
			const upstream = candidate.graph.deployments['openai-gpt-test'].upstream;
			Object.assign(upstream, { reasoningMode: 'pro', serviceTier: 'flex' });
			candidate.graph.deployments = {
				'openai-gpt-test-pro-flex': candidate.graph.deployments['openai-gpt-test']
			};
		});
		expect(buildCatalog(pro).graph.deployments['openai-gpt-test-pro-flex']).toBeDefined();
	});

	describe('names who runs a deployment and who else receives its requests', () => {
		const company = { headquarteredCountry: 'US' };

		/** Azure's deployment with a hosting of its own, under the ID that the hosting gives it. */
		function hosted(hosting: string | undefined, id: string, mutate?: Mutator) {
			return changed((source) => {
				asAzure(source);
				const deployment = source.graph.deployments['azure-gpt-test'];
				deployment.hosting = hosting;
				if (hosting && hosting !== 'unknown' && hosting !== 'microsoft')
					source.companies[hosting] = { name: hosting, ...company };
				source.graph.deployments = { [id]: deployment };
				mutate?.(source);
			});
		}

		test("takes the provider's company when no record names another", () => {
			const { graph, companies } = buildCatalog(hosted(undefined, 'azure-gpt-test'));
			expect(graph.deployments['azure-gpt-test'].hosting).toBe('microsoft');
			expect(graph.deployments['azure-gpt-test']).not.toHaveProperty('companies');
			// A route's record states no hosting, because a deployment can name another.
			expect(graph.routes['azure-responses']).not.toHaveProperty('hosting');
			expect(graph.providers.azure).toMatchObject({
				companyId: 'microsoft',
				headquarteredCountry: 'US'
			});
			expect(companies.microsoft).toEqual({ name: 'Microsoft', headquarteredCountry: 'US' });
		});

		test.each([
			['anthropic', 'azure-gpt-test-anthropic-hosted'],
			['unknown', 'azure-gpt-test-unknown-hosted']
		])('names %s in the ID of a deployment that names it', (hosting, id) => {
			expect(buildCatalog(hosted(hosting, id)).graph.deployments[id].hosting).toBe(hosting);
		});

		test('gives every deployment of a route the hosting that the route names', () => {
			const id = 'azure-gpt-test-anthropic-hosted';
			const source = hosted(undefined, id, (candidate) => {
				candidate.companies.anthropic = { name: 'Anthropic', ...company };
				candidate.graph.routes['azure-responses'].hosting = 'anthropic';
			});
			expect(buildCatalog(source).graph.deployments[id].hosting).toBe('anthropic');
			// A deployment can still name another.
			source.companies.fireworks = { name: 'Fireworks AI', ...company };
			source.graph.deployments = {
				...source.graph.deployments,
				'azure-gpt-test-fireworks-hosted': {
					...source.graph.deployments[id],
					hosting: 'fireworks'
				}
			};
			expect(
				buildCatalog(source).graph.deployments['azure-gpt-test-fireworks-hosted'].hosting
			).toBe('fireworks');
		});

		test.each([
			[
				"a route that repeats its provider's company",
				hosted(undefined, 'azure-gpt-test', (source) => {
					source.graph.routes['azure-responses'].hosting = 'microsoft';
				}),
				"azure-responses.hosting redundantly repeats its provider's company"
			],
			[
				"a deployment that repeats its route's hosting",
				hosted('microsoft', 'azure-gpt-test'),
				"azure-gpt-test.hosting redundantly repeats its route's hosting"
			],
			[
				'a hosting that companies does not list',
				hosted('anthropic', 'azure-gpt-test-anthropic-hosted', (source) => {
					delete source.companies.anthropic;
				}),
				'azure-gpt-test-anthropic-hosted: companies does not list the hosting anthropic'
			],
			[
				'a company that no record names',
				hosted(undefined, 'azure-gpt-test', (source) => {
					source.companies.fireworks = { name: 'Fireworks AI', ...company };
				}),
				'Company fireworks: no record names it, so remove it'
			],
			[
				'a provider whose company is not listed',
				hosted(undefined, 'azure-gpt-test', (source) => {
					delete source.companies.microsoft;
				}),
				'provider azure: companies does not list microsoft'
			]
		])('rejects %s', (_name, source, message) => {
			expect(() => buildCatalog(source)).toThrow(message);
		});

		test('lets an option share with a company that runs some of its deployments', () => {
			const program = {
				id: 'security-program',
				name: 'Security program',
				routes: ['azure-responses'],
				dataHandling: { sharedWith: ['anthropic'] }
			};
			const source = (required: boolean) =>
				hosted('anthropic', 'azure-gpt-test-anthropic-hosted', (candidate) => {
					const deployment = candidate.graph.deployments['azure-gpt-test-anthropic-hosted'];
					candidate.graph.providers.azure.accountOptions = [program];
					candidate.graph.deployments['azure-gpt-test'] = {
						...structuredClone(deployment),
						hosting: undefined
					};
					if (required) deployment.requiredAccountOptions = ['security-program'];
				});
			const options = (candidate: Source, id: string) =>
				buildCatalog(candidate).graph.deployments[id].accountOptions;
			// Anthropic receives every request of a model that it runs, so the option changes nothing
			// there and reaches the record only to open it.
			expect(options(source(false), 'azure-gpt-test-anthropic-hosted')).toEqual([]);
			expect(options(source(true), 'azure-gpt-test-anthropic-hosted')).toEqual([
				'security-program'
			]);
			expect(options(source(false), 'azure-gpt-test')).toEqual(['security-program']);
		});

		test('lists the companies that requests are shared with on each record that states them', () => {
			const shared = (source: Source, sharedWith: string[]) => {
				for (const id of sharedWith)
					if (id !== 'unknown') source.companies[id] = { name: id, ...company };
			};
			// A route's list holds on its deployments.
			const source = hosted(undefined, 'azure-gpt-test', (source) => {
				shared(source, ['anthropic']);
				Object.assign(source.graph.routes['azure-responses'].dataHandling, {
					sharedWith: ['anthropic']
				});
			});
			const sharedWith = (source: Source, id = 'azure-gpt-test') =>
				buildCatalog(source).graph.deployments[id].dataHandling.sharedWith;
			expect(sharedWith(source)).toEqual(['anthropic']);
			// A deployment's list replaces it, also with an empty one.
			Object.assign(source.graph.deployments['azure-gpt-test'], {
				dataHandling: { sharedWith: [] }
			});
			expect(() => buildCatalog(source)).toThrow(
				'Company anthropic: no record names it, so remove it'
			);
			shared(source, ['fireworks']);
			Object.assign(source.graph.deployments['azure-gpt-test'], {
				dataHandling: { sharedWith: ['anthropic', 'fireworks', 'unknown'] }
			});
			expect(sharedWith(source)).toEqual(['anthropic', 'fireworks', 'unknown']);
			// A record that states none has an empty list.
			expect(sharedWith(hosted(undefined, 'azure-gpt-test'))).toEqual([]);
		});

		test.each([
			["the provider's company", 'anthropic', ['microsoft']],
			['the hosting', 'anthropic', ['anthropic']],
			['a company twice', 'anthropic', ['openai', 'openai']],
			['companies out of order', 'anthropic', ['unknown', 'openai']],
			['a company that companies does not list', 'anthropic', ['fireworks']]
		])('rejects sharing with %s', (_name, hosting, sharedWith) => {
			const id = 'azure-gpt-test-anthropic-hosted';
			const source = hosted(hosting, id, (candidate) => {
				Object.assign(candidate.graph.deployments[id], { dataHandling: { sharedWith } });
			});
			expect(() => buildCatalog(source)).toThrow(`${id} on azure-responses: sharedWith`);
		});

		test('lists the companies that a hosted tool sends content to', () => {
			const source = changed((candidate) => {
				candidate.graph.routes['openai-responses'].hostedTools = {
					web_fetch: { dataHandling: { sharedWith: ['unknown'] } }
				};
			});
			const { graph } = buildCatalog(source);
			expect(
				graph.deployments['openai-gpt-test'].routes['openai-responses'].hostedTools.web_fetch
					.dataHandling
			).toEqual({ sharedWith: ['unknown'] });
			source.graph.routes['openai-responses'].hostedTools = {
				web_fetch: { dataHandling: { sharedWith: ['fireworks'] } }
			};
			expect(() => buildCatalog(source)).toThrow(
				'openai-responses.hostedTools.web_fetch: sharedWith must list companies'
			);
		});

		test('states nothing about the server that a remote MCP tool names', () => {
			const unknown = {
				processingLocation: 'unknown',
				storageLocation: 'unknown',
				retentionDays: null,
				trainingUse: null,
				zeroDataRetention: false,
				endToEndEncrypted: false,
				tee: false,
				teeVerified: false,
				sharedWith: ['unknown'],
				certifications: []
			};
			const offer = (dataHandling?: object) =>
				changed((candidate) => {
					candidate.graph.routes['openai-responses'].dataHandling.certifications = [
						'soc2-type2',
						'iso-27001'
					];
					candidate.graph.routes['openai-responses'].hostedTools = {
						mcp: { ...(dataHandling && { dataHandling }) }
					};
				});
			// The build states the facts, and a deployment's own certifications go too.
			const source = offer();
			Object.assign(source.graph.deployments['openai-gpt-test'], {
				dataHandling: { certifications: ['soc2-type2', 'iso-27001', 'iso-42001'] }
			});
			const { graph } = buildCatalog(source);
			expect(graph.routes['openai-responses'].hostedTools).toEqual({
				mcp: { dataHandling: unknown }
			});
			expect(
				graph.deployments['openai-gpt-test'].routes['openai-responses'].hostedTools.mcp
			).toEqual({ dataHandling: unknown, pricing: {} });
			// A record without certifications has none for the tool to lose.
			const bare = offer();
			bare.graph.routes['openai-responses'].dataHandling.certifications = [];
			const { certifications: _, ...stated } = unknown;
			expect(buildCatalog(bare).graph.routes['openai-responses'].hostedTools).toEqual({
				mcp: { dataHandling: stated }
			});
			expect(() => buildCatalog(offer({ trainingUse: null }))).toThrow(
				'openai-responses.hostedTools.mcp states no dataHandling, because the request names its server'
			);
		});

		test('lists the certifications of the company that runs a deployment', () => {
			const certifications = (source: Source, id = 'azure-gpt-test') =>
				buildCatalog(source).graph.deployments[id].dataHandling.certifications;
			const listed = (list: string[], hosting?: string, id = 'azure-gpt-test') =>
				hosted(hosting, id, (source) => {
					Object.assign(source.graph.routes['azure-responses'].dataHandling, {
						certifications: list
					});
				});
			// A record that states none has an empty list, and a route's list holds on its deployments.
			expect(certifications(hosted(undefined, 'azure-gpt-test'))).toEqual([]);
			const government = ['soc2-type2', 'fedramp-moderate', 'fedramp-high', 'dod-il2', 'dod-il4'];
			expect(certifications(listed(government))).toEqual(government);
			for (const [list, message] of [
				[['iso-27001', 'soc2-type2'], 'certifications must use canonical order'],
				[['soc2-type2', 'soc2-type2'], 'certifications must use canonical order'],
				[['soc-2'], 'certifications must use canonical order'],
				[['fedramp-high'], 'certifications lists fedramp-high, which includes fedramp-moderate'],
				[['dod-il2', 'dod-il5'], 'certifications lists dod-il5, which includes dod-il4']
			] as const)
				expect(() => buildCatalog(listed([...list]))).toThrow(message);
			// An audit covers the company that runs the service, so a deployment that another
			// company runs states its own list, which can be empty.
			const id = 'azure-gpt-test-anthropic-hosted';
			const other = listed(['soc2-type2'], 'anthropic', id);
			expect(() => buildCatalog(other)).toThrow(
				`${id} on azure-responses: state the certifications of anthropic, which runs it`
			);
			Object.assign(other.graph.deployments[id], { dataHandling: { certifications: [] } });
			expect(certifications(other, id)).toEqual([]);
			Object.assign(other.graph.deployments[id], {
				dataHandling: { certifications: ['iso-27001', 'iso-42001'] }
			});
			expect(certifications(other, id)).toEqual(['iso-27001', 'iso-42001']);
			// A deployment of a service that another company runs takes the list of its route, also
			// where the provider's own systems run it, as Azure's run some of Anthropic's service.
			const service = listed(['soc2-type2'], undefined, id);
			service.companies.anthropic = { name: 'Anthropic', ...company };
			service.graph.routes['azure-responses'].hosting = 'anthropic';
			service.graph.models['gpt-other'] = {
				...service.graph.models['gpt-test'],
				name: 'GPT Other'
			};
			service.graph.deployments['azure-gpt-other'] = {
				...structuredClone(service.graph.deployments[id]),
				modelId: 'gpt-other',
				hosting: 'microsoft'
			};
			for (const deploymentId of [id, 'azure-gpt-other'])
				expect(certifications(service, deploymentId), deploymentId).toEqual(['soc2-type2']);
		});

		test('lets a hosted tool keep part of the certifications that its route lists', () => {
			const source = changed((candidate) => {
				Object.assign(candidate.graph.routes['openai-responses'].dataHandling, {
					certifications: ['soc2-type2', 'hipaa-eligible']
				});
				candidate.graph.routes['openai-responses'].hostedTools = {
					web_fetch: { dataHandling: { certifications: ['soc2-type2'] } }
				};
			});
			const fetched = () =>
				buildCatalog(source).graph.deployments['openai-gpt-test'].routes['openai-responses']
					.hostedTools.web_fetch.dataHandling;
			expect(fetched()).toEqual({ certifications: ['soc2-type2'] });
			// A deployment keeps those of its own entries that the tool's list names, and the list
			// goes when it keeps them all.
			const deployment = source.graph.deployments['openai-gpt-test'];
			Object.assign(deployment, { dataHandling: { certifications: ['soc2-type2', 'iso-27001'] } });
			expect(fetched()).toEqual({ certifications: ['soc2-type2'] });
			Object.assign(deployment, { dataHandling: { certifications: ['soc2-type2'] } });
			expect(fetched()).toEqual({});
			Object.assign(deployment, { dataHandling: undefined });
			for (const [listed, message] of [
				[['pci-dss'], ': certifications names an entry that its route does not list'],
				[
					['soc2-type2', 'hipaa-eligible'],
					': certifications lists every entry of its route, so leave it out'
				],
				[
					['hipaa-eligible', 'soc2-type2'],
					'.certifications must use canonical order without repeats'
				]
			] as const) {
				source.graph.routes['openai-responses'].hostedTools = {
					web_fetch: { dataHandling: { certifications: [...listed] } }
				};
				expect(() => buildCatalog(source)).toThrow(
					`openai-responses.hostedTools.web_fetch${message}`
				);
			}
			// An empty list says that no certification covers the tool.
			source.graph.routes['openai-responses'].hostedTools = {
				web_fetch: { dataHandling: { certifications: [] } }
			};
			expect(fetched()).toEqual({ certifications: [] });
		});

		test('names what the agreement behind hipaa-eligible leaves out of a request', () => {
			const source = (dataHandling: object, deployment = {}) =>
				changed((candidate) => {
					Object.assign(candidate.graph.routes['openai-responses'].dataHandling, dataHandling);
					Object.assign(candidate.graph.deployments['openai-gpt-test'], deployment);
				});
			const excludes = (candidate: Source) => {
				const { graph } = buildCatalog(candidate);
				expect(graph.routes['openai-responses']).not.toHaveProperty('hipaaExcludes');
				const { hipaaExcludes, routes, dataHandling } = graph.deployments['openai-gpt-test'];
				expect(dataHandling).not.toHaveProperty('hipaaExcludes');
				expect(routes['openai-responses']).not.toHaveProperty('hipaaExcludes');
				return hipaaExcludes;
			};
			const certifications = ['soc2-type2', 'hipaa-eligible'];
			const hipaaExcludes = ['async_tools', 'tool_search'];
			expect(excludes(source({ certifications, hipaaExcludes }))).toEqual(hipaaExcludes);
			expect(excludes(source({ certifications }))).toBeUndefined();
			// A deployment that the agreement does not cover has nothing for it to leave out.
			expect(
				excludes(
					source(
						{ certifications, hipaaExcludes },
						{ dataHandling: { certifications: ['soc2-type2'] } }
					)
				)
			).toBeUndefined();
			for (const [stated, message] of [
				[{ hipaaExcludes }, 'names what the agreement behind hipaa-eligible leaves out'],
				[{ certifications, hipaaExcludes: [] }, 'must not be empty'],
				[
					{ certifications, hipaaExcludes: ['tool_search', 'async_tools'] },
					'must use canonical order without repeats'
				],
				[{ certifications, hipaaExcludes: ['web_fetch'] }, 'must use canonical order']
			] as const)
				expect(() => buildCatalog(source(stated))).toThrow(
					new RegExp(`^openai-responses: hipaaExcludes ${message}`)
				);
		});
	});

	test('gives Claude programs only beside the code execution that runs them', () => {
		const programs = (hostedTools: Record<string, object>) =>
			buildCatalog(
				changed((source) => {
					asAnthropic(source);
					const route = source.graph.routes['anthropic-messages'];
					Object.assign(route, { hostedTools });
					Object.assign(route.capabilities, { programmaticToolCalling: true });
				})
			).graph.deployments['anthropic-gpt-test-us'].routes['anthropic-messages'].capabilities
				.programmaticToolCalling;
		expect(programs({})).toBe(false);
		expect(
			programs({
				code_interpreter: { versions: ['code_execution_20260120'], unreportedCharges: true }
			})
		).toBe(true);
	});

	test('keeps Azure rules structural instead of model-name allowlists', () => {
		for (const modelFormat of ['OpenAI', 'OpenAI-OSS', 'DeepSeek', 'Meta']) {
			const source = changed(asAzure);
			source.graph.deployments['azure-gpt-test'].upstream.modelFormat = modelFormat;
			const { capabilities } = source.graph.routes['azure-responses'];
			Object.assign(capabilities, { customTools: true, toolResultImages: true });
			source.graph.routes['azure-chat-completions'] = {
				...source.graph.routes['azure-responses'],
				interface: 'chat_completions'
			};
			source.graph.deployments['azure-gpt-test'].routeIds.push('azure-chat-completions');
			const { routes, upstream } = buildCatalog(source).graph.deployments['azure-gpt-test'];
			expect(upstream.modelFormat).toBe(modelFormat);
			// Only the models of OpenAI's own format take custom tools on an API that serves them all,
			// and only they do not see an image in a tool message.
			const openai = modelFormat === 'OpenAI';
			expect(routes['azure-responses'].capabilities).toMatchObject({
				customTools: openai,
				toolResultImages: true
			});
			expect(routes['azure-chat-completions'].capabilities).toMatchObject({
				customTools: openai,
				toolResultImages: !openai
			});
		}
		const fast = changed((source) => {
			asAzure(source);
			source.graph.deployments['azure-gpt-test-fast'] = structuredClone(
				source.graph.deployments['azure-gpt-test']
			);
			source.graph.deployments['azure-gpt-test-fast'].upstream.serviceTier = 'fast';
		});
		expect(buildCatalog(fast).graph.deployments['azure-gpt-test-fast']).toBeDefined();

		const instant = changed((source) => {
			asAzure(source);
			const deployment = source.graph.deployments['azure-gpt-test'];
			deployment.upstream.deploymentType = 'instant';
			source.graph.deployments = { 'azure-gpt-test-instant': deployment };
		});
		expect(buildCatalog(instant).graph.deployments['azure-gpt-test-instant']).toBeDefined();

		const batch = changed((source) => {
			asAzure(source);
			asBatch(source, 'azure-responses');
			const deployment = source.graph.deployments['azure-gpt-test'];
			deployment.upstream.deploymentType = 'data_zone_batch_us';
			source.graph.deployments = { 'azure-gpt-test-batch-us': deployment };
		});
		expect(buildCatalog(batch).graph.deployments['azure-gpt-test-batch-us']).toBeDefined();
	});

	test("names a numbered Azure version in the deployment's ID, and Fast takes its Standard's version", () => {
		const versioned = (id: string, modelVersion: string) =>
			changed((source) => {
				asAzure(source);
				const deployment = source.graph.deployments['azure-gpt-test'];
				deployment.upstream.modelVersion = modelVersion;
				delete source.graph.deployments['azure-gpt-test'];
				source.graph.deployments[id] = deployment;
			});
		expect(
			buildCatalog(versioned('azure-gpt-test-v2', '2')).graph.deployments['azure-gpt-test-v2']
				.upstream.modelVersion
		).toBe('2');
		expect(() => buildCatalog(versioned('azure-gpt-test', '2'))).toThrow(
			"azure-gpt-test: the deployment's facts name it azure-gpt-test-v2"
		);
		for (const date of ['2026-01-02', '20260102']) {
			expect(() => buildCatalog(versioned(`azure-gpt-test-v${date}`, date))).toThrow(
				`azure-gpt-test-v${date}: the deployment's facts name it azure-gpt-test`
			);
			expect(
				buildCatalog(versioned('azure-gpt-test', date)).graph.deployments['azure-gpt-test'].upstream
					.modelVersion
			).toBe(date);
		}
		const fast = changed((source) => {
			asAzure(source);
			source.graph.deployments['azure-gpt-test-fast'] = structuredClone(
				source.graph.deployments['azure-gpt-test']
			);
			source.graph.deployments['azure-gpt-test-fast'].upstream.serviceTier = 'fast';
			source.graph.deployments['azure-gpt-test-fast'].upstream.modelVersion = '2026-01-02';
		});
		expect(() => buildCatalog(fast)).toThrow(
			'azure-gpt-test-fast: Fast needs a Standard deployment on azure-responses'
		);
	});

	describe('lists on each deployment the account options that reach it', () => {
		const zeroRetention = {
			id: 'zero-data-retention',
			name: 'Zero data retention',
			group: 'data-retention',
			routes: ['openai-responses'],
			dataHandling: { storageLocation: 'none', retentionDays: 0, zeroDataRetention: true }
		};
		const sharing = {
			id: 'data-sharing',
			name: 'Data sharing',
			routes: ['openai-responses'],
			dataHandling: { trainingUse: true }
		};
		// A second model keeps each option in use while the first one loses it.
		const withOptions = (mutate: Mutator = () => {}) =>
			changed((source) => {
				const { models, deployments, providers } = source.graph as unknown as Record<
					string,
					Record<string, Record<string, unknown>>
				>;
				providers.openai!.accountOptions = structuredClone([zeroRetention, sharing]);
				models['gpt-other'] = { ...structuredClone(models['gpt-test']!), name: 'GPT Other' };
				deployments['openai-gpt-other'] = {
					...structuredClone(deployments['openai-gpt-test']!),
					modelId: 'gpt-other',
					upstream: { model: 'gpt-other' }
				};
				mutate(source);
			});
		const reaching = (source: Source) =>
			buildCatalog(source).graph.deployments['openai-gpt-test'].accountOptions;

		test('in the provider order, with each option that the provider states', () => {
			const source = withOptions();
			expect(reaching(source)).toEqual(['zero-data-retention', 'data-sharing']);
			expect(buildCatalog(source).graph.providers.openai.accountOptions).toEqual([
				{ ...zeroRetention, grants: [] },
				{ ...sharing, group: null, grants: [] }
			]);
			expect(reaching(sourceFixture())).toEqual([]);
		});
		test('without an option that the model or the deployment takes away', () => {
			const without = { accountOptions: { 'zero-data-retention': false } };
			for (const kind of ['models', 'deployments'] as const) {
				const source = withOptions(({ graph }) => {
					Object.assign(Object.values(graph[kind])[0]!, without);
				});
				expect(reaching(source), kind).toEqual(['data-sharing']);
			}
			// The answer only settles which records list the option, so no compiled model repeats it.
			const { graph } = buildCatalog(
				withOptions((source) => Object.assign(source.graph.models['gpt-test'], without))
			);
			expect(graph.models['gpt-test']).not.toHaveProperty('accountOptions');
		});
		test('with one that keeps content for fewer days than the model requires as the model says', () => {
			const requiring = (accountOptions?: Record<string, boolean>) =>
				withOptions((source) =>
					Object.assign(source.graph.models['gpt-test'], {
						minimumRetentionDays: 30,
						accountOptions
					})
				);
			expect(reaching(requiring({ 'zero-data-retention': true }))).toEqual([
				'zero-data-retention',
				'data-sharing'
			]);
			expect(reaching(requiring({ 'zero-data-retention': false }))).toEqual(['data-sharing']);
			expect(() => buildCatalog(requiring())).toThrow(
				'gpt-test.accountOptions must say whether zero-data-retention of openai, which keeps content for 0 days, reaches the model, whose developer requires 30'
			);
			const { models } = buildCatalog(requiring({ 'zero-data-retention': true })).graph;
			expect(models['gpt-test'].minimumRetentionDays).toBe(30);
			expect(models['gpt-other'].minimumRetentionDays).toBeNull();
		});
		test('without one that states a fact which the deployment itself leaves unknown', () => {
			const unknown = { dataHandling: { retentionDays: null } };
			expect(
				reaching(
					withOptions((source) =>
						Object.assign(source.graph.deployments['openai-gpt-test'], unknown)
					)
				)
			).toEqual(['data-sharing']);
			// An option on a route that states no retention still says what it keeps.
			expect(
				reaching(
					withOptions((source) =>
						Object.assign(
							source.graph.routes['openai-responses'].dataHandling,
							unknown.dataHandling
						)
					)
				)
			).toEqual(['zero-data-retention', 'data-sharing']);
		});
		test('with one under which the provider names no end for what it keeps', () => {
			const contributing = {
				...sharing,
				dataHandling: { storageLocation: 'unknown', retentionDays: null, trainingUse: true }
			};
			// An unknown retention is no shorter one, so a model whose developer requires one answers
			// nothing.
			for (const minimumRetentionDays of [undefined, 30]) {
				const source = withOptions(({ graph }) => {
					graph.providers.openai.accountOptions = [contributing];
					graph.models['gpt-test'].minimumRetentionDays = minimumRetentionDays;
				});
				expect(reaching(source)).toEqual(['data-sharing']);
				expect(buildCatalog(source).graph.providers.openai.accountOptions).toEqual([
					{ ...contributing, group: null, grants: [] }
				]);
			}
		});
		test('through the entry of an option that covers its routes', () => {
			const entries = [
				{ ...zeroRetention, routes: ['openai-chat-completions'] },
				{ ...zeroRetention, dataHandling: { retentionDays: 7 } }
			];
			const source = withOptions((source) => {
				addSecondOpenAIRoute(source);
				source.graph.providers.openai.accountOptions = entries;
				source.graph.deployments['openai-gpt-other'].routeIds = ['openai-chat-completions'];
			});
			const { graph } = buildCatalog(source);
			for (const id of ['openai-gpt-other', 'openai-gpt-test'])
				expect(graph.deployments[id].accountOptions, id).toEqual(['zero-data-retention']);
			expect(graph.providers.openai.accountOptions).toHaveLength(2);
			// A chain holds the entry of its route, without the routes, so an option that covers one more
			// route keeps the chains of the others.
			const options = (id: string, routeId: string) =>
				catalogChain(graph, id, routeId).provider.data.accountOptions;
			const { routes: _routes, ...entry } = entries[1]!;
			expect(options('openai-gpt-test', 'openai-responses')).toEqual([{ ...entry, grants: [] }]);
			expect(options('openai-gpt-other', 'openai-chat-completions')).toEqual([
				{ ...entry, dataHandling: zeroRetention.dataHandling, grants: [] }
			]);
			// An offer has one set of terms, so an option changes the same facts on each of its routes.
			source.graph.deployments['openai-gpt-test'].routeIds.push('openai-chat-completions');
			expect(() => buildCatalog(source)).toThrow(
				'openai.accountOptions.zero-data-retention on openai-gpt-test: another entry of the option covers it on openai-responses, so list both routes in one'
			);
			source.graph.providers.openai.accountOptions = entries.slice(0, 1);
			expect(() => buildCatalog(source)).toThrow(
				'openai-gpt-test: openai-chat-completions and openai-responses differ in accountOptions'
			);
		});
		describe('and finds the routes that an option covers', () => {
			const other = 'openai-gpt-other';
			const covered = (source: Source) =>
				(buildCatalog(source).graph.providers.openai.accountOptions as { routes: string[] }[]).map(
					({ routes }) => routes
				);
			/** The test provider with two services: one with both of its routes, and one with a third. */
			const withServices = (options: Record<string, unknown>[], mutate: Mutator = () => {}) =>
				withOptions((source) => {
					addSecondOpenAIRoute(source);
					const { routes, deployments, providers } = source.graph as unknown as Record<
						string,
						Record<string, Record<string, unknown>>
					>;
					routes['openai-beta'] = { ...structuredClone(routes['openai-responses']!) };
					for (const [id, route] of Object.entries(routes))
						route.service = id === 'openai-beta' ? 'beta' : 'api';
					Object.assign(providers.openai!, {
						services: { api: {}, beta: {} },
						accountOptions: options
					});
					deployments['openai-gpt-test']!.routeIds = [
						'openai-chat-completions',
						'openai-responses'
					];
					deployments[other]!.routeIds = ['openai-beta'];
					mutate(source);
				});
			const { routes: _routes, ...agreement } = zeroRetention;

			test('as every route of the services that it names', () => {
				const source = withServices([{ ...agreement, services: ['api'] }]);
				expect(covered(source)).toEqual([['openai-chat-completions', 'openai-responses']]);
				expect(buildCatalog(source).graph.providers.openai.accountOptions[0]).not.toHaveProperty(
					'services'
				);
				expect(reaching(source)).toEqual(['zero-data-retention']);
				expect(covered(withServices([{ ...agreement, services: ['api', 'beta'] }]))).toEqual([
					['openai-beta', 'openai-chat-completions', 'openai-responses']
				]);
			});
			test('as those routes and the ones that it names alone', () => {
				expect(
					covered(withServices([{ ...agreement, services: ['api'], routes: ['openai-beta'] }]))
				).toEqual([['openai-beta', 'openai-chat-completions', 'openai-responses']]);
			});
			test('as the routes of the deployments that it opens', () => {
				const access = { id: 'gated-access', name: 'Gated access' };
				const requiring = (...ids: string[]) =>
					withServices([access], ({ graph }) => {
						for (const id of ids)
							Object.assign((graph.deployments as Record<string, object>)[id]!, {
								requiredAccountOptions: ['gated-access']
							});
					});
				expect(covered(requiring(other))).toEqual([['openai-beta']]);
				expect(covered(requiring('openai-gpt-test'))).toEqual([
					['openai-chat-completions', 'openai-responses']
				]);
				expect(covered(requiring(other, 'openai-gpt-test'))).toEqual([
					['openai-beta', 'openai-chat-completions', 'openai-responses']
				]);
				expect(() => covered(requiring())).toThrow(
					'openai.accountOptions.gated-access: changes nothing and no deployment requires it'
				);
			});
			test('as the ones that it opens beside an entry that changes a fact on others', () => {
				const entries = [
					{ ...zeroRetention, routes: ['openai-beta'] },
					{ id: zeroRetention.id, name: zeroRetention.name, group: zeroRetention.group }
				];
				const requiring = (...ids: string[]) =>
					withServices(entries, ({ graph }) => {
						for (const id of ids)
							Object.assign((graph.deployments as Record<string, object>)[id]!, {
								requiredAccountOptions: ['zero-data-retention']
							});
					});
				const both = requiring('openai-gpt-test', other);
				expect(covered(both)).toEqual([
					['openai-beta'],
					['openai-chat-completions', 'openai-responses']
				]);
				expect(
					Object.values(buildCatalog(both).graph.deployments).map(
						({ accountOptions }) => accountOptions
					)
				).toEqual([['zero-data-retention'], ['zero-data-retention']]);
				// The entry that changes a fact already covers the only deployment that requires the option.
				expect(() => covered(requiring(other))).toThrow(
					'openai.accountOptions.zero-data-retention: changes nothing and no deployment requires it'
				);
			});
			test.each<[string, Record<string, unknown>, string]>([
				['that names none', {}, 'name the services or the routes that it covers'],
				[
					'of a service that the provider does not list',
					{ services: ['other'] },
					'services must list services of openai, in order, once each'
				],
				[
					'of its services out of order',
					{ services: ['beta', 'api'] },
					'services must list services of openai, in order, once each'
				],
				[
					'of a service listed twice',
					{ services: ['api', 'api'] },
					'services must list services of openai, in order, once each'
				],
				[
					'of its routes out of order',
					{ routes: ['openai-responses', 'openai-beta'] },
					'routes must list routes of openai, in order, once each'
				],
				[
					'of a route and its service',
					{ services: ['api'], routes: ['openai-responses'] },
					'names the service of openai-responses, so remove it from routes'
				]
			])('and refuses one %s', (_name, coverage, message) => {
				expect(() => buildCatalog(withServices([{ ...agreement, ...coverage }]))).toThrow(
					`openai.accountOptions.zero-data-retention: ${message}`
				);
			});
			test.each([{ routes: ['openai-beta'] }, { services: ['beta'] }])(
				'and refuses %j on one that changes no fact',
				(coverage) => {
					const source = withServices(
						[{ id: 'gated-access', name: 'Gated access', ...coverage }],
						({ graph }) => {
							(graph.deployments as Record<string, Record<string, unknown>>)[
								other
							]!.requiredAccountOptions = ['gated-access'];
						}
					);
					expect(() => buildCatalog(source)).toThrow(
						'openai.accountOptions.gated-access: changes no fact, so it covers the routes of the deployments that require it and names none'
					);
				}
			);
		});
		test('until a date from which its model answers false', () => {
			const source = withOptions((source) => {
				source.graph.providers.openai.accountOptions = [zeroRetention];
				for (const model of Object.values(source.graph.models))
					Object.assign(model, {
						periods: [
							{
								name: 'Zero data retention ends',
								start: '2027-07-01T00:00:00Z',
								set: { accountOptions: { 'zero-data-retention': false } }
							}
						]
					});
			});
			expect(reaching(source)).toEqual(['zero-data-retention']);
			// The provider keeps the option, which then reaches no deployment.
			const [ended, ...later] = buildCatalog(source).schedule;
			expect(later).toEqual([]);
			expect(ended!.start).toBe('2027-07-01T00:00:00Z');
			expect(Object.keys(ended!.graph)).toEqual(['deployments']);
			expect(ended!.graph.deployments['openai-gpt-test'].accountOptions).toEqual([]);
		});
		test('without an option that changes nothing of the record', () => {
			expect(
				reaching(
					withOptions((source) => {
						source.graph.providers.openai.accountOptions = [sharing];
						Object.assign(source.graph.deployments['openai-gpt-test'], {
							dataHandling: { trainingUse: true }
						});
					})
				)
			).toEqual([]);
		});
		test('with an option that shares content with a company, unless the record shares with it', () => {
			const program = {
				id: 'abuse-sharing',
				name: 'Abuse sharing',
				routes: ['openai-responses'],
				dataHandling: { sharedWith: ['anthropic'] }
			};
			const source = withOptions((source) => {
				source.companies.anthropic = { name: 'Anthropic', headquarteredCountry: 'US' };
				source.graph.providers.openai.accountOptions = [program];
				Object.assign(source.graph.deployments['openai-gpt-other'], {
					dataHandling: { sharedWith: ['anthropic'] }
				});
			});
			const { deployments } = buildCatalog(source).graph;
			expect(deployments['openai-gpt-test'].accountOptions).toEqual(['abuse-sharing']);
			expect(deployments['openai-gpt-other'].accountOptions).toEqual([]);

			// An empty list ends the sharing of a record that states some.
			source.graph.providers.openai.accountOptions = [
				{ ...program, dataHandling: { sharedWith: [] } }
			];
			const ended = buildCatalog(source).graph.deployments;
			expect(ended['openai-gpt-test'].accountOptions).toEqual([]);
			expect(ended['openai-gpt-other'].accountOptions).toEqual(['abuse-sharing']);
		});
		test('without an agreement on a record that is not eligible for what it grants', () => {
			const agreement = {
				id: 'business-associate-agreement',
				name: 'Business associate agreement',
				routes: ['openai-responses'],
				grants: ['hipaa']
			};
			const source = withOptions((source) => {
				source.graph.providers.openai.accountOptions = [agreement];
				source.graph.routes['openai-responses'].dataHandling.certifications = [
					'soc2-type2',
					'hipaa-eligible'
				];
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					dataHandling: { certifications: ['soc2-type2'] }
				});
			});
			const { deployments } = buildCatalog(source).graph;
			expect(deployments['openai-gpt-test'].accountOptions).toEqual([]);
			expect(deployments['openai-gpt-other'].accountOptions).toEqual([
				'business-associate-agreement'
			]);
		});
		test('with an option that the deployment requires, which Stogas does not serve itself', () => {
			const access = { id: 'gated-access', name: 'Gated access' };
			const source = withOptions((source) => {
				source.graph.providers.openai.accountOptions = [access];
				source.graph.providers.openai.stogasManaged = true;
				source.graph.deployments['openai-gpt-test'].requiredAccountOptions = ['gated-access'];
			});
			const { deployments } = buildCatalog(source).graph;
			expect(deployments['openai-gpt-test']).toMatchObject({
				accountOptions: ['gated-access'],
				requiredAccountOptions: ['gated-access'],
				stogasManaged: false
			});
			expect(deployments['openai-gpt-other']).toMatchObject({
				accountOptions: [],
				requiredAccountOptions: [],
				stogasManaged: true
			});
		});
		test('and changes the chain of a record that an option reaches', () => {
			expect(chainHash(buildCatalog(withOptions()))).not.toBe(
				chainHash(buildCatalog(sourceFixture()))
			);
		});
		test('and keeps content for as long as both the route and the model state', () => {
			const handling = (days: number, mutate: Mutator = () => {}) =>
				buildCatalog(
					withOptions((source) => {
						source.graph.models['gpt-test'].minimumRetentionDays = days;
						source.graph.providers.openai.accountOptions = undefined;
						mutate(source);
					})
				).graph.deployments['openai-gpt-test'].dataHandling;
			expect(handling(31).retentionDays).toBe(31);
			expect(handling(7).retentionDays).toBe(30);
			// No requirement states a retention that the route leaves unknown.
			expect(
				handling(31, (source) => {
					source.graph.routes['openai-responses'].dataHandling.retentionDays = null;
				}).retentionDays
			).toBeNull();
			// Content that is kept is kept somewhere, which the deployment can name, and ends zero data
			// retention.
			const keepsNothing = (source: Source) =>
				Object.assign(source.graph.routes['openai-responses'].dataHandling, {
					storageLocation: 'none',
					retentionDays: 0,
					zeroDataRetention: true
				});
			expect(handling(31, keepsNothing)).toMatchObject({
				storageLocation: 'unknown',
				retentionDays: 31,
				zeroDataRetention: false
			});
			expect(
				handling(31, (source) => {
					keepsNothing(source);
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						dataHandling: { storageLocation: 'US' }
					});
				})
			).toMatchObject({ storageLocation: 'US', retentionDays: 31, zeroDataRetention: false });
			// What the deployment states itself replaces both.
			expect(
				handling(31, (source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						dataHandling: { retentionDays: 45 }
					})
				).retentionDays
			).toBe(45);
		});
		testRejections([
			[
				'deployment that restates the retention that its model requires',
				(source: Source) => {
					source.graph.models['gpt-test'].minimumRetentionDays = 31;
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						dataHandling: { retentionDays: 31 }
					});
				},
				'openai-gpt-test.dataHandling.retentionDays does not change what the deployment serves'
			],
			[
				'answer of a model that changes none of its deployments',
				(source: Source) => {
					source.graph.providers.openai.accountOptions = [sharing];
					source.graph.models['gpt-test'].accountOptions = { 'data-sharing': true };
				},
				'gpt-test.accountOptions.data-sharing changes none of its deployments'
			],
			[
				'deployment that forgets the recipient which its sibling states',
				(source: Source) => {
					source.companies.anthropic = { name: 'Anthropic', headquarteredCountry: 'US' };
					const { deployments } = source.graph;
					deployments['openai-gpt-test-flex'] = {
						...structuredClone(deployments['openai-gpt-test']),
						upstream: { model: 'gpt-test', serviceTier: 'flex' }
					};
					Object.assign(deployments['openai-gpt-test'], {
						dataHandling: { sharedWith: ['anthropic'] }
					});
				},
				'openai-gpt-test-flex on openai-responses: dataHandling.sharedWith differs from that of openai-gpt-test, the same model on the same route'
			],
			[
				'option that covers a route of no provider',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [
						{ ...zeroRetention, routes: ['azure-responses'] }
					]),
				'openai.accountOptions.zero-data-retention: routes must list routes of openai, in order, once each'
			],
			[
				'option that shares content with the company of its provider',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [
						{
							id: 'abuse-sharing',
							name: 'Abuse sharing',
							routes: ['openai-responses'],
							dataHandling: { sharedWith: ['openai'] }
						}
					]),
				"openai.accountOptions.abuse-sharing: sharedWith names only companies other than the provider's"
			],
			[
				'option that changes nothing',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [{ id: 'nothing', name: 'Nothing' }]),
				'openai.accountOptions.nothing: changes nothing and no deployment requires it'
			],
			[
				'required option that the provider does not state',
				(source: Source) =>
					(source.graph.deployments['openai-gpt-test'].requiredAccountOptions = ['gated-access']),
				"openai-gpt-test.requiredAccountOptions must list options of its provider that cover openai-responses, in the provider's order, once each"
			],
			[
				'option ID stated twice',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [zeroRetention, zeroRetention]),
				'openai.accountOptions.zero-data-retention: each route has one entry of the option'
			],
			...(
				[
					[
						'of two names',
						{ name: 'Zero retention' },
						'its entries must have one name and one group'
					],
					['of two groups', { group: undefined }, 'its entries must have one name and one group'],
					['that change the same', {}, 'two entries change the same, so list their routes in one']
				] as const
			).map(
				([name, change, message]) =>
					[
						`option with entries ${name}`,
						(source: Source) => {
							addSecondOpenAIRoute(source);
							addPlainDeployment(source);
							source.graph.deployments['openai-gpt-test-us'].routeIds = ['openai-chat-completions'];
							source.graph.providers.openai.accountOptions = [
								zeroRetention,
								{ ...zeroRetention, ...change, routes: ['openai-chat-completions'] }
							];
						},
						`openai.accountOptions.zero-data-retention: ${message}`
					] satisfies RejectionCase
			),
			[
				'option that leaves out a company which the record names',
				(source: Source) => {
					for (const id of ['anthropic', 'microsoft'])
						source.companies[id] = { name: id, headquarteredCountry: 'US' };
					Object.assign(source.graph.routes['openai-responses'].dataHandling, {
						sharedWith: ['anthropic']
					});
					source.graph.providers.openai.accountOptions = [
						{
							id: 'abuse-sharing',
							name: 'Abuse sharing',
							routes: ['openai-responses'],
							dataHandling: { sharedWith: ['microsoft'] }
						}
					];
				},
				'openai.accountOptions.abuse-sharing on openai-gpt-test: sharedWith leaves out anthropic, which the record names'
			],
			[
				'option that states what another option of no common group states',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [
						zeroRetention,
						{
							id: 'short-retention',
							name: 'Short retention',
							routes: ['openai-responses'],
							dataHandling: { retentionDays: 7 }
						}
					]),
				'openai.accountOptions.short-retention on openai-gpt-test: states a fact that zero-data-retention also states, so give both one group'
			],
			[
				'option that adds a certification',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [
						{
							id: 'audited',
							name: 'Audited',
							routes: ['openai-responses'],
							dataHandling: { certifications: ['soc2-type2'] }
						}
					]),
				'openai.accountOptions.audited on openai-gpt-test: an option only takes certifications away'
			],
			[
				'option ID that another provider spells differently',
				(source: Source) => {
					withAzure(source);
					source.graph.providers.openai.accountOptions = [
						{ ...zeroRetention, id: 'zero_data_retention' }
					];
					source.graph.providers.azure.accountOptions = [
						{ ...zeroRetention, routes: ['azure-responses'] }
					];
				},
				'azure.accountOptions.zero-data-retention: zero-data-retention and zero_data_retention read as one option'
			],
			[
				'zero data retention on a record that may train on content',
				(source: Source) => {
					source.graph.providers.openai.accountOptions = [zeroRetention];
					source.graph.routes['openai-responses'].dataHandling.trainingUse = null;
				},
				'openai.accountOptions.zero-data-retention on openai-gpt-test: zero data retention conflicts with data handling'
			],
			[
				'option that reaches no deployment on a route',
				(source: Source) => {
					source.graph.providers.openai.accountOptions = [zeroRetention];
					source.graph.models['gpt-test'].accountOptions = { 'zero-data-retention': false };
				},
				'openai.accountOptions.zero-data-retention: reaches no deployment on openai-responses'
			],
			[
				'grant that no record leads to',
				(source: Source) =>
					(source.graph.providers.openai.accountOptions = [{ ...sharing, grants: ['hipaa'] }]),
				'openai.accountOptions.data-sharing: no deployment on openai-responses lists hipaa-eligible'
			],
			[
				'removal of an option that does not reach the deployment',
				(source: Source) =>
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						accountOptions: { 'zero-data-retention': false }
					}),
				'openai-gpt-test.accountOptions.zero-data-retention does not change what the deployment serves'
			]
		]);
	});

	describe('takes the data handling that upstream fields decide', () => {
		const handling = (source: Source, id: string) =>
			buildCatalog(source).graph.deployments[id].dataHandling;

		/** Azure's deployment with other upstream fields, under the ID that they give it. */
		function azure(upstream: Record<string, string>, id: string, mutate?: Mutator) {
			return changed((source) => {
				asAzure(source);
				const deployment = source.graph.deployments['azure-gpt-test'];
				Object.assign(deployment.upstream, upstream);
				source.graph.deployments = { [id]: deployment };
				mutate?.(source);
			});
		}

		test('an inference geography says where inference runs', () => {
			expect(handling(changed(asAnthropic), 'anthropic-gpt-test-us')).toMatchObject({
				processingLocation: 'US',
				storageLocation: 'unknown'
			});
			// Anthropic runs a request that names no geography anywhere in the world.
			const global = changed((source) => {
				asAnthropic(source);
				const deployment = source.graph.deployments['anthropic-gpt-test-us'];
				delete deployment.upstream.inferenceGeo;
				source.graph.routes['anthropic-messages'].dataHandling.processingLocation = 'US';
				source.graph.deployments = { 'anthropic-gpt-test': deployment };
			});
			expect(handling(global, 'anthropic-gpt-test')).toMatchObject({
				processingLocation: 'world'
			});
		});

		// AWS keeps a request in its Region for a model without an inference profile, so a deployment
		// in one Region names that place, and one in several Regions the geography that holds them.
		test.each([
			['eu-west-3', undefined, 'aws-eu-west-3'],
			['us-gov-west-1', undefined, 'aws-us-gov-west-1'],
			['eusc-de-east-1', undefined, 'aws-eusc-de-east-1'],
			['eu', ['eu-central-1', 'eu-south-1', 'eu-west-1'], 'eu']
		])('Bedrock in %s without an inference profile', (geo, regions, processingLocation) => {
			const source = changed((source) => asBedrock(source, geo, regions));
			const deployment = buildCatalog(source).graph.deployments[`aws-gpt-test-${geo}`];
			expect(deployment).toMatchObject({
				dataHandling: { processingLocation, storageLocation: processingLocation },
				upstream: { inferenceGeo: geo, regions: regions ?? [geo] }
			});
		});

		// Bedrock stores what it keeps where it ran the request, so only a route that keeps something
		// for a known time leaves the place to the deployment. Batch files stand in buckets of the
		// customer's own.
		test.each([
			[{ storageLocation: 'unknown', retentionDays: 30 }, 'eu'],
			[{ storageLocation: 'unknown', retentionDays: 0 }, 'eu'],
			[{ storageLocation: 'unknown', retentionDays: null }, 'unknown'],
			[{ storageLocation: 'none', retentionDays: 0 }, 'none']
		])('Bedrock with %j stores in %s', (kept, storageLocation) => {
			const source = changed((candidate) => {
				asBedrock(candidate, 'eu', undefined, { model: 'eu.openai.gpt-test' });
				const [route] = Object.values(candidate.graph.routes);
				Object.assign(route.dataHandling, kept);
			});
			expect(handling(source, 'aws-gpt-test-eu')).toMatchObject({
				...kept,
				processingLocation: 'eu',
				storageLocation
			});
			const stated = structuredClone(source);
			Object.assign(stated.graph.deployments['aws-gpt-test-eu'], {
				dataHandling: { storageLocation: 'eu' }
			});
			if (storageLocation === 'eu')
				expect(() => buildCatalog(stated)).toThrow(
					'aws-gpt-test-eu.dataHandling.storageLocation follows from its upstream fields'
				);
			else expect(() => buildCatalog(stated)).not.toThrow('follows from its upstream fields');
		});

		// Anthropic's page leaves GovCloud out of async tools at bedrock-runtime alone.
		test.each([
			['us', 'us.anthropic.gpt-test', 'aws-bedrock-runtime-messages', true],
			['us-gov', 'us-gov.anthropic.gpt-test', 'aws-bedrock-runtime-messages', false],
			['us-gov-west-1', 'anthropic.gpt-test', 'aws-bedrock-mantle-messages', true]
		])('Bedrock in %s decides whether Claude takes async tools', (geo, model, routeId, takes) => {
			const source = changed((source) => {
				asBedrock(source, geo, undefined, { model, openWeights: false, routeId });
				source.companies.anthropic = { name: 'Anthropic', headquarteredCountry: 'US' };
				source.graph.authors.anthropic = { name: 'Anthropic', companyId: 'anthropic' };
				source.graph.models['gpt-test'].authorId = 'anthropic';
				const route = source.graph.routes[routeId];
				route.interface = 'messages';
				Object.assign(route.capabilities, { asyncTools: true });
			});
			const id = `aws-gpt-test-${geo}`;
			const { asyncTools } =
				buildCatalog(source).graph.deployments[id].routes[routeId].capabilities;
			expect(asyncTools).toBe(takes);
			Object.assign(source.graph.deployments[id], { capabilities: { asyncTools: false } });
			if (takes) expect(() => buildCatalog(source)).not.toThrow();
			else
				expect(() => buildCatalog(source)).toThrow(
					`${id}.capabilities.asyncTools does not change what the deployment serves`
				);
		});

		// OpenAI runs its tools only in the United States and Europe.
		test('a region of OpenAI’s data residency decides whether its tools run', () => {
			const source = changed(({ locations, graph }) => {
				locations.JP = { name: 'Japan', kind: 'country' };
				graph.routes['openai-responses'].hostedTools = openaiWebSearch('10');
				const deployment = graph.deployments['openai-gpt-test'];
				for (const inferenceGeo of ['eu', 'jp', 'us'])
					graph.deployments[`openai-gpt-test-${inferenceGeo}`] = {
						...structuredClone(deployment),
						upstream: { model: 'gpt-test', inferenceGeo }
					};
			});
			const { deployments } = buildCatalog(source).graph;
			expect(
				Object.fromEntries(
					Object.entries(deployments).map(([id, { routes }]) => [
						id,
						Object.keys(routes['openai-responses'].hostedTools)
					])
				)
			).toEqual({
				'openai-gpt-test': ['web_search'],
				'openai-gpt-test-eu': ['web_search'],
				'openai-gpt-test-jp': [],
				'openai-gpt-test-us': ['web_search']
			});
			// The region decides it, so no deployment there states it again.
			Object.assign(source.graph.deployments['openai-gpt-test-jp'], { hostedTools: false });
			expect(() => buildCatalog(source)).toThrow(
				'openai-gpt-test-jp.hostedTools does not change what the deployment serves'
			);
		});

		test('an Azure Data Zone that Microsoft runs keeps processing and storage in its zone', () => {
			const id = 'azure-gpt-test-eu';
			expect(handling(azure({ deploymentType: 'data_zone_standard_eu' }, id), id)).toMatchObject({
				processingLocation: 'europe',
				storageLocation: 'europe'
			});
			// A regional Standard deployment keeps them in the Azure geography that ends its type.
			const au = 'azure-gpt-test-au';
			const australia = azure({ deploymentType: 'regional_standard_au' }, au, (source) => {
				source.locations.AU = { name: 'Australia', kind: 'country' };
			});
			expect(handling(australia, au)).toMatchObject({
				processingLocation: 'AU',
				storageLocation: 'AU'
			});
			// Another company's Data Zone states its own locations.
			const other = 'azure-gpt-test-fireworks-hosted-us';
			const fireworks = azure(
				{ deploymentType: 'data_zone_standard_us', modelFormat: 'Fireworks' },
				other,
				(source) => {
					source.companies.fireworks = { name: 'Fireworks AI', headquarteredCountry: 'US' };
					source.graph.deployments[other].hosting = 'fireworks';
				}
			);
			expect(handling(fireworks, other)).toMatchObject({
				processingLocation: 'world',
				storageLocation: 'unknown'
			});
		});

		test('Claude on Azure runs where its type says and shares with Anthropic, if Microsoft runs it', () => {
			const source = changed((candidate) => {
				asAzureClaude(candidate);
				// Nobody says where Anthropic runs its part of the route.
				const route = candidate.graph.routes['azure-anthropic-messages'];
				Object.assign(route, { hosting: 'anthropic' });
				route.dataHandling.processingLocation = 'unknown';
				const { 'azure-gpt-test': claude } = candidate.graph.deployments;
				const microsoft = { ...claude, hosting: 'microsoft' };
				candidate.graph.deployments = {
					'azure-gpt-test-anthropic-hosted': claude,
					'azure-gpt-test': microsoft,
					'azure-gpt-test-us': {
						...microsoft,
						upstream: { ...claude.upstream, deploymentType: 'data_zone_standard_us' }
					}
				};
			});
			const { deployments } = buildCatalog(source).graph;
			const facts = Object.entries(deployments).map(([id, { dataHandling }]) => [
				id,
				[dataHandling.processingLocation, dataHandling.sharedWith]
			]);
			expect(Object.fromEntries(facts)).toEqual({
				'azure-gpt-test-anthropic-hosted': ['unknown', []],
				'azure-gpt-test': ['world', ['anthropic']],
				'azure-gpt-test-us': ['US', ['anthropic']]
			});
			Object.assign(source.graph.deployments['azure-gpt-test'], {
				dataHandling: { sharedWith: ['anthropic'] }
			});
			expect(() => buildCatalog(source)).toThrow(
				'azure-gpt-test.dataHandling.sharedWith follows from its upstream fields'
			);
		});

		test.each([
			['Instant', { deploymentType: 'instant' }, 'azure-gpt-test-instant'],
			['Flex', { serviceTier: 'flex' }, 'azure-gpt-test-flex']
		])('Azure %s leaves storage, retention and training unknown', (_name, upstream, id) => {
			expect(handling(azure(upstream, id), id)).toMatchObject({
				processingLocation: 'world',
				storageLocation: 'unknown',
				retentionDays: null,
				trainingUse: null
			});
		});

		testRejections([
			[
				'where an inference geography runs',
				(source: Source) => {
					asAnthropic(source);
					Object.assign(source.graph.deployments['anthropic-gpt-test-us'], {
						dataHandling: { processingLocation: 'world' }
					});
				},
				'anthropic-gpt-test-us.dataHandling.processingLocation follows from its upstream fields'
			],
			[
				'where a Data Zone stores',
				(source: Source) => {
					asAzure(source);
					const deployment = source.graph.deployments['azure-gpt-test'];
					deployment.upstream.deploymentType = 'data_zone_standard_us';
					Object.assign(deployment, { dataHandling: { storageLocation: 'world' } });
					source.graph.deployments = { 'azure-gpt-test-us': deployment };
				},
				'azure-gpt-test-us.dataHandling.storageLocation follows from its upstream fields'
			],
			[
				'what Azure Instant retains',
				(source: Source) => {
					asAzure(source);
					const deployment = source.graph.deployments['azure-gpt-test'];
					deployment.upstream.deploymentType = 'instant';
					Object.assign(deployment, { dataHandling: { retentionDays: 0 } });
					source.graph.deployments = { 'azure-gpt-test-instant': deployment };
				},
				'azure-gpt-test-instant.dataHandling.retentionDays follows from its upstream fields'
			]
		]);
	});

	describe("runs OpenAI's GPT models on Bedrock on routes of their own", () => {
		const gpt = {
			model: 'us.openai.gpt-test',
			openWeights: false,
			routeId: 'aws-bedrock-runtime-openai-responses'
		};

		test('at Standard, and at Ultrafast beside it', () => {
			const { deployments } = buildCatalog(
				changed((source) => {
					asBedrock(source, 'us', undefined, { ...gpt, serviceTier: 'ultrafast' });
					const ultrafast = source.graph.deployments['aws-gpt-test-ultrafast-us'];
					source.graph.deployments['aws-gpt-test-us'] = {
						...structuredClone(ultrafast),
						upstream: { model: gpt.model }
					};
				})
			).graph;
			const tiers = Object.entries(deployments).map(([id, { upstream }]) => [id, upstream]);
			const upstream = {
				model: gpt.model,
				inferenceGeo: 'us',
				regions: ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2']
			};
			expect(Object.fromEntries(tiers)).toEqual({
				'aws-gpt-test-us': { ...upstream, serviceTier: 'standard' },
				'aws-gpt-test-ultrafast-us': { ...upstream, serviceTier: 'ultrafast' }
			});
		});

		testRejections([
			[
				'on the route of the other models',
				(source: Source) =>
					asBedrock(source, 'us', undefined, {
						...gpt,
						routeId: 'aws-bedrock-runtime-chat-completions'
					}),
				"aws-gpt-test-us: OpenAI's GPT models do not use the aws-bedrock-runtime-chat-completions route"
			],
			[
				"OpenAI's open models there",
				(source: Source) => asBedrock(source, 'us', undefined, { ...gpt, openWeights: true }),
				"aws-gpt-test-us: only OpenAI's GPT models use the aws-bedrock-runtime-openai-responses route"
			],
			[
				'a tier that Bedrock does not offer',
				(source: Source) => asBedrock(source, 'us', undefined, { ...gpt, serviceTier: 'priority' }),
				'aws-gpt-test-priority-us: upstream selector does not match provider aws'
			],
			[
				'Ultrafast for another model',
				(source: Source) =>
					asBedrock(source, 'us', undefined, { model: gpt.model, serviceTier: 'ultrafast' }),
				'aws-gpt-test-ultrafast-us: upstream selector does not match provider aws'
			]
		]);
	});

	describe('rejects contradictory Bedrock Regions', () => {
		testRejections([
			[
				'several Regions under the name of one',
				(source: Source) => asBedrock(source, 'eu-west-1', ['eu-central-1', 'eu-west-1']),
				'aws-gpt-test-eu-west-1: a deployment in several Regions names their geography as its inferenceGeo'
			],
			[
				'a Region outside the geography of the others',
				(source: Source) => asBedrock(source, 'eu', ['eu-west-1', 'eu-west-2']),
				'aws-gpt-test-eu: aws-eu-west-2, a Region that can call it, does not lie in eu'
			],
			[
				'a Region that locations does not list',
				(source: Source) => asBedrock(source, 'eu', ['eu-west-1', 'eu-west-9']),
				'aws-gpt-test-eu: aws-eu-west-9, a Region that can call it, does not lie in eu'
			],
			[
				'a Region listed twice',
				(source: Source) => asBedrock(source, 'eu', ['eu-west-1', 'eu-west-1']),
				'aws-gpt-test-eu: list each Region once, in order'
			],
			[
				'an inference profile beside its Regions',
				(source: Source) =>
					asBedrock(source, 'eu', ['eu-central-1', 'eu-west-1'], { model: 'eu.openai.gpt-test' }),
				'aws-gpt-test-eu: its inference profile names eu, so state neither inferenceGeo nor regions'
			],
			[
				'an inference profile in one Region',
				(source: Source) =>
					asBedrock(source, 'eu-west-1', undefined, { model: 'global.openai.gpt-test' }),
				'aws-gpt-test-eu-west-1: its inference profile names global, so state neither inferenceGeo nor regions'
			],
			[
				'a Region that locations does not list alone',
				(source: Source) => asBedrock(source, 'eu-west-9'),
				'aws-gpt-test-eu-west-9 on aws-bedrock-runtime-chat-completions: dataHandling names a place that locations does not list'
			],
			[
				'several Regions without their list',
				(source: Source) => asBedrock(source, 'eu'),
				'aws-gpt-test-eu: name an inference profile of the model, or the Regions that run it'
			],
			[
				'an inference profile of a geography that Bedrock lacks',
				(source: Source) => asBedrock(source, 'ae', undefined, { model: 'ae.openai.gpt-test' }),
				'aws-gpt-test-ae: name an inference profile of the model, or the Regions that run it'
			],
			[
				'several Regions without their geography',
				(source: Source) => {
					asBedrock(source, 'eu', ['eu-central-1', 'eu-west-1']);
					delete source.graph.deployments['aws-gpt-test-eu'].upstream.inferenceGeo;
				},
				'aws-gpt-test-eu: a deployment in several Regions names their geography as its inferenceGeo'
			],
			[
				'an inference profile at the endpoint that has none',
				(source: Source) =>
					asBedrock(source, 'eu', undefined, {
						model: 'eu.openai.gpt-test',
						routeId: 'aws-bedrock-mantle-chat-completions'
					}),
				'aws-gpt-test-eu: name the Regions where aws-bedrock-mantle-chat-completions runs the model'
			]
		]);
	});

	describe('rejects contradictory Azure target structures', () => {
		testRejections([
			[
				'non-Anthropic model on the Anthropic route',
				(source: Source) => {
					asAzure(source);
					source.graph.routes['azure-anthropic-messages'] = {
						...source.graph.routes['azure-responses']
					};
					source.graph.deployments['azure-gpt-test'].routeIds = ['azure-anthropic-messages'];
				},
				'only Azure Anthropic-format models use the Azure Anthropic Messages route'
			],
			[
				'Anthropic model with a non-Anthropic format',
				(source: Source) => {
					asAzureClaude(source);
					source.graph.deployments['azure-gpt-test'].upstream.modelFormat = 'OpenAI';
				},
				'only Azure Anthropic-format models use the Azure Anthropic Messages route'
			],
			[
				'Anthropic model on another route',
				(source: Source) => {
					asAzureClaude(source);
					source.graph.routes['azure-responses'] = {
						...source.graph.routes['azure-anthropic-messages'],
						interface: 'responses'
					};
					source.graph.deployments['azure-gpt-test'].routeIds = ['azure-responses'];
				},
				'only Azure Anthropic-format models use the Azure Anthropic Messages route'
			],
			[
				'Azure batch type on a route that is not batch',
				(source: Source) => {
					asAzure(source);
					source.graph.deployments['azure-gpt-test'].upstream.deploymentType = 'global_batch';
				},
				'azure-gpt-test: only an Azure batch deployment type serves batch routes'
			],
			[
				'Azure Global Standard on a batch route',
				(source: Source) => {
					asAzure(source);
					asBatch(source, 'azure-responses');
				},
				'azure-gpt-test: only an Azure batch deployment type serves batch routes'
			],
			[
				'service tier on a model format without tiers',
				(source: Source) => {
					asAzure(source);
					source.graph.deployments['azure-gpt-test'].upstream.modelFormat = 'DeepSeek';
					source.graph.deployments['azure-gpt-test'].upstream.serviceTier = 'fast';
				},
				'Azure offers service tiers only for OpenAI-format models'
			]
		]);
	});

	describe.each([
		['Fast', 'fast'],
		['Ultrafast', 'ultrafast']
	])('rejects a deployment at %s that cannot be billed at Standard', (tier, serviceTier) => {
		function addQuick(source: Source) {
			source.graph.deployments[`openai-gpt-test-${serviceTier}`] = {
				...structuredClone(source.graph.deployments['openai-gpt-test']),
				upstream: { model: 'gpt-test', serviceTier }
			};
		}
		const refusal = `openai-gpt-test-${serviceTier}: ${tier} needs a Standard deployment on openai-responses`;
		testRejections([
			[
				'without a Standard one',
				(source: Source) => {
					addQuick(source);
					delete source.graph.deployments['openai-gpt-test'];
				},
				refusal
			],
			[
				'beside a Standard deployment that Stogas does not serve',
				(source: Source) => {
					addQuick(source);
					Object.assign(source.graph.deployments['openai-gpt-test'], { stogasByok: false });
				},
				refusal
			],
			[
				'beside a Standard deployment that Stogas serves only in fewer ways',
				(source: Source) => {
					addQuick(source);
					source.graph.providers.openai.stogasManaged = true;
					Object.assign(source.graph.deployments['openai-gpt-test'], { stogasManaged: false });
				},
				refusal
			],
			[
				'beside a Standard deployment that retires first',
				(source: Source) => {
					addQuick(source);
					Object.assign(source.graph.deployments['openai-gpt-test'], {
						retirementDate: '2099-01-01'
					});
				},
				`${tier} needs a Standard deployment`
			]
		]);
	});

	describe('lists an OpenAI completion window as an offer that Stogas does not serve', () => {
		const id = 'openai-gpt-test-background-2h';
		function addWindow(source: Source, change: Record<string, unknown> = {}) {
			const { 'openai-gpt-test': standard } = source.graph.deployments;
			// The window comes first, so a search for the Standard deployment meets it first.
			source.graph.deployments = {
				[id]: {
					...structuredClone(standard),
					upstream: { model: 'gpt-test', completionWindow: '2h' },
					...change
				},
				'openai-gpt-test': standard,
				'openai-gpt-test-fast': {
					...structuredClone(standard),
					upstream: { model: 'gpt-test', serviceTier: 'fast' }
				}
			} as typeof source.graph.deployments;
		}

		test('and bills a Fast request at the Standard deployment without a window', () => {
			const built = buildCatalog(
				changed((source) => {
					addWindow(source);
					source.graph.providers.openai.unserved = { completionWindow: ['2h'] };
				})
			);
			expect(built.graph.deployments[id]).toMatchObject({
				stogasByok: false,
				upstream: { completionWindow: '2h', serviceTier: 'standard' },
				routes: { 'openai-responses': { capabilities: { streaming: false } } }
			});
		});

		testRejections([
			[
				'a completion window that states what the window decides',
				(source: Source) => addWindow(source, { capabilities: { streaming: false } }),
				`${id}.capabilities.streaming does not change what the deployment serves`
			],
			[
				'a completion window on another tier',
				(source: Source) =>
					addWindow(source, {
						upstream: { model: 'gpt-test', completionWindow: '2h', serviceTier: 'flex' }
					}),
				`${id}: a completion window belongs to a Standard deployment on openai-responses alone`
			]
		]);
	});

	test('records an omitted service tier as standard', () => {
		const built = buildCatalog(sourceFixture());
		expect(built.graph.deployments['openai-gpt-test'].upstream.serviceTier).toBe('standard');
		expect(built.graph.deployments['openai-gpt-test'].upstream.serviceTier).toBe('standard');
	});

	test('allows fixed reasoning mode only on Responses routes', () => {
		const source = changed((candidate) => {
			const deployment = candidate.graph.deployments['openai-gpt-test'];
			deployment.upstream.reasoningMode = 'pro';
			candidate.graph.deployments = { 'openai-gpt-test-pro': deployment };
		});
		expect(buildCatalog(source).graph.deployments['openai-gpt-test-pro']).toBeDefined();

		expect(() =>
			buildCatalog(
				changed((candidate) => {
					candidate.graph.routes['openai-responses'].interface = 'chat_completions';
					candidate.graph.deployments['openai-gpt-test'].upstream.reasoningMode = 'pro';
				})
			)
		).toThrow('fixed reasoning mode requires Responses routes');
	});

	test('rejects a deployment on two routes of one API', () => {
		const source = changed((candidate) => {
			addSecondOpenAIRoute(candidate);
			candidate.graph.deployments['openai-gpt-test'].routeIds = [
				'openai-chat-completions',
				'openai-responses'
			];
		});
		expect(() => buildCatalog(source)).not.toThrow();
		source.graph.routes['openai-responses'].interface = 'chat_completions';
		expect(() => buildCatalog(source)).toThrow('routes must have different interfaces');
	});

	test('allows fixed reasoning mode for an Azure-hosted OpenAI-author model', () => {
		const source = changed((candidate) => {
			asAzure(candidate);
			const deployment = candidate.graph.deployments['azure-gpt-test'];
			deployment.upstream.reasoningMode = 'pro';
			candidate.graph.deployments = { 'azure-gpt-test-pro': deployment };
		});
		expect(buildCatalog(source).graph.deployments['azure-gpt-test-pro']).toBeDefined();
	});

	test('rejects unsafe CLI flag combinations before touching output', async () => {
		await expect(main(['--unknown'])).rejects.toThrow('Unknown catalog build argument');
		await expect(main(['--clean', '--check'])).rejects.toThrow(
			'--clean cannot be combined with another catalog build argument'
		);
		await expect(main(['--check', '--validate-only'])).rejects.toThrow(
			'--check and --validate-only cannot be combined'
		);
	});
});

describe('route document formats', () => {
	const pdf = { extensions: ['.pdf'], mediaTypes: ['application/pdf'] };
	const documents = { extensions: ['.pdf', '.txt'], mediaTypes: ['application/pdf', 'text/plain'] };

	test('stay on each route and reach each route of its deployments, which can narrow them', () => {
		const source = sourceFixture();
		source.graph.routes['openai-responses'].documentFormats = documents;
		addSecondOpenAIRoute(source);
		source.graph.routes['openai-chat-completions'].documentFormats = pdf;
		source.graph.deployments['openai-gpt-test'].routeIds.push('openai-chat-completions');
		const original = buildCatalog(source);
		expect(original.graph.routes['openai-responses'].documentFormats).toEqual(documents);
		expect(original.graph.routes['openai-chat-completions'].documentFormats).toEqual(pdf);
		const deployment = original.graph.deployments['openai-gpt-test'];
		expect(Object.keys(deployment.routes)).toEqual(['openai-chat-completions', 'openai-responses']);
		expect(deployment.routes['openai-responses'].documentFormats).toEqual(documents);
		expect(deployment.routes['openai-chat-completions'].documentFormats).toEqual(pdf);

		source.graph.routes['openai-responses'].documentFormats = pdf;
		const changedRoute = buildCatalog(source);
		const hash = (catalog: typeof original, routeId: string) =>
			chainHash(catalog, 'openai-gpt-test', routeId);
		expect(hash(changedRoute, 'openai-responses')).not.toBe(hash(original, 'openai-responses'));
		expect(hash(changedRoute, 'openai-chat-completions')).toBe(
			hash(original, 'openai-chat-completions')
		);

		source.graph.routes['openai-responses'].documentFormats = documents;
		const text = { extensions: ['.txt'], mediaTypes: ['text/plain'] };
		Object.assign(source.graph.deployments['openai-gpt-test'], { documentFormats: text });
		const narrowed = buildCatalog(source);
		expect(narrowed.graph.routes['openai-responses'].documentFormats).toEqual(documents);
		expect(narrowed.graph.deployments['openai-gpt-test'].routes).toMatchObject({
			'openai-chat-completions': { documentFormats: { extensions: [], mediaTypes: [] } },
			'openai-responses': { documentFormats: text }
		});
	});

	test('keep provider-processed PDFs for a text-only model', () => {
		const source = sourceFixture();
		asAnthropic(source);
		source.graph.routes['anthropic-messages'].documentFormats = documents;
		source.graph.models['gpt-test'].inputModalities = ['text'];
		const { graph } = buildCatalog(source);
		expect(graph.routes['anthropic-messages'].documentFormats).toEqual(documents);
		expect(
			graph.deployments['anthropic-gpt-test-us'].routes['anthropic-messages'].inputModalities
		).toEqual(['text']);
	});

	test('refuse a PDF on an OpenAI record that takes no images', () => {
		const source = sourceFixture();
		source.graph.routes['openai-responses'].documentFormats = documents;
		source.graph.models['gpt-test'].inputModalities = ['text'];
		expect(() => buildCatalog(source)).toThrow(
			'openai-gpt-test on openai-responses: OpenAI reads a PDF only for a model that takes images'
		);
	});

	test.each([
		{ extensions: ['pdf'], mediaTypes: ['application/pdf'] },
		{ extensions: ['.PDF'], mediaTypes: ['application/pdf'] },
		{ extensions: ['.pdf'], mediaTypes: ['application/*'] },
		{ extensions: ['.pdf'], mediaTypes: ['application/pdf', 'application/pdf'] },
		{ extensions: ['.txt', '.pdf'], mediaTypes: ['application/pdf'] },
		{ extensions: ['.pdf'], mediaTypes: [] },
		{ extensions: ['.pdf'], mediaTypes: ['application/pdf'], unknown: true }
	])('rejects ambiguous format facts %j', (formats) => {
		const source = sourceFixture();
		source.graph.routes['openai-responses'].documentFormats = formats;
		expect(() => buildCatalog(source)).toThrow(/documentFormats/);
	});
});

describe('input limits', () => {
	const audio = (source: Source) => {
		source.graph.routes['openai-responses'].inputModalities = ['text', 'image', 'audio'];
		Object.assign(source.graph.routes['openai-responses'], {
			inputLimits: { requestBytes: 2000, urlBytes: 1000, audio: { count: 10, seconds: 600 } }
		});
		Object.assign(source.graph.models['gpt-test'], {
			inputModalities: ['text', 'image', 'audio'],
			inputLimits: { urlBytes: 500, audio: { seconds: 300 } }
		});
	};
	const servedLimits = (source: Source) =>
		buildCatalog(source).graph.deployments['openai-gpt-test'].routes['openai-responses']
			.inputLimits;

	test('give a deployment the lowest limit of its route and model, and none for input that it cannot take', () => {
		const source = changed(audio);
		expect(servedLimits(source)).toMatchObject({
			requestBytes: 2000,
			urlBytes: 500,
			audio: { count: 10, bytes: null, totalBytes: null, seconds: 300 },
			video: { count: null, bytes: null, totalBytes: null, seconds: null }
		});
		Object.assign(source.graph.models['gpt-test'], {
			inputModalities: ['text', 'image'],
			inputLimits: { urlBytes: 500 }
		});
		expect(servedLimits(source)).toMatchObject({
			urlBytes: 500,
			audio: { count: null, bytes: null, totalBytes: null, seconds: null }
		});
	});

	testRejections([
		[
			'audio limits on a route without audio',
			(source: Source) =>
				Object.assign(source.graph.routes['openai-responses'], {
					inputLimits: { audio: { count: 1 } }
				}),
			'openai-responses: inputLimits.audio needs content or a tool that the route does not take'
		],
		[
			'video limits on a model without video',
			(source: Source) =>
				Object.assign(source.graph.models['gpt-test'], { inputLimits: { video: { seconds: 60 } } }),
			'gpt-test: inputLimits.video follows from its other facts, so leave it out'
		],
		[
			'an empty kind of limit',
			(source: Source) => {
				audio(source);
				Object.assign(source.graph.models['gpt-test'], { inputLimits: { audio: {} } });
			},
			'inputLimits.audio states no limit'
		],
		[
			'a URL limit on a deployment that its model states',
			(source: Source) => {
				audio(source);
				Object.assign(source.graph.deployments['openai-gpt-test'], {
					inputLimits: { urlBytes: 500 }
				});
			},
			'openai-gpt-test.inputLimits.urlBytes does not change what the deployment serves'
		]
	]);
});
