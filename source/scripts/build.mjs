import { spawn } from 'node:child_process';
import {
	existsSync,
	lstatSync,
	mkdtempSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	rmdirSync,
	writeFileSync
} from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { BEDROCK_SOURCE_REGIONS } from './bedrock.mjs';
import { canonicalJson } from './canonical-json.mjs';
import { STOGAS_MODES } from './catalog-files.mjs';
import { earliest, partitionCatalog } from './catalog-parts.mjs';
import { CATALOG_PARTS_DIRECTORY, CATALOG_ROOT, catalogFileList } from './release-format.mjs';
import { WORLD, isLocation, isPlaceId, placeIndex } from './locations.mjs';
import { ancestorGroupIds, orderModelGroups } from './model-groups.mjs';
import { periodStates } from './periods.mjs';
import { searchKey, selectorKey } from './selectors.mjs';
import { deploymentsPath, sourceFile, sourceGraph, validateNodeId } from './source-files.mjs';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const dataRoot = join(sourceRoot, 'data');
const repositoryRoot = join(sourceRoot, '..');
const generatedRoot = join(repositoryRoot, 'generated');
const rootPath = join(generatedRoot, CATALOG_ROOT);
const partsRoot = join(generatedRoot, CATALOG_PARTS_DIRECTORY);
const tempBuildRoot = join(sourceRoot, '.tmp-catalog-build');
const cueVersion = 'v0.18.1';
const toolCacheDir = join(resolveToolCacheRoot(), 'cue', cueVersion);
const cachedCue = join(toolCacheDir, process.platform === 'win32' ? 'cue.exe' : 'cue');
const canonicalEffortOrder = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const canonicalEffortRanks = new Map(canonicalEffortOrder.map((effort, index) => [effort, index]));
const canonicalModalityOrder = ['text', 'image', 'audio', 'video'];
const canonicalModalityRanks = new Map(
	canonicalModalityOrder.map((modality, index) => [modality, index])
);
// The APIs that a provider serves at a route.
const providerInterfaces = new Set([
	'chat_completions',
	'responses',
	'messages',
	'generate_content'
]);
const reasoningValues = new Set(['unsupported', 'optional', 'required']);
const capabilityNames = [
	'streaming',
	'functionCalling',
	'parallelFunctionCalling',
	'customTools',
	'toolSearch',
	'programmaticToolCalling',
	'asyncTools',
	'videoRead',
	'implicitPromptCaching',
	'explicitPromptCaching',
	'structuredOutputs',
	'toolChoice',
	'toolChoiceNone',
	'toolResultImages',
	'toolResultDocuments'
];
// The capabilities that few models have. A model states the ones that it has, and of every other
// capability only that it lacks it.
const rareCapabilities = new Set(['videoRead']);
const samplingNames = [
	'temperature',
	'topP',
	'topK',
	'frequencyPenalty',
	'presencePenalty',
	'repetitionPenalty',
	'seed',
	'logitBias'
];
const reasoningDefaults = new Set(['none', 'enabled', ...canonicalEffortOrder]);
// Each kind of input that a provider limits, with the limits that it can state in fixed order.
const inputLimitFields = {
	images: ['count', 'bytes', 'totalBytes', 'pixels'],
	documents: ['count', 'bytes', 'totalBytes', 'pages'],
	audio: ['count', 'bytes', 'totalBytes', 'seconds'],
	video: ['count', 'bytes', 'totalBytes', 'seconds']
};
// The limits of a whole request rather than of one kind of input.
const requestLimitFields = ['requestBytes', 'urlBytes'];
const dataHandlingFields = [
	'processingLocation',
	'storageLocation',
	'endToEndEncrypted',
	'retentionDays',
	'trainingUse',
	'zeroDataRetention',
	'tee',
	'teeVerified',
	'isolatedPromptCache',
	'sharedWith',
	'certifications'
];
// The audits and authorizations that a record can list, in canonical order, and those that each
// one includes: a FedRAMP High authorization meets Moderate, and a DoD impact level meets the
// levels below it.
const certificationIds = [
	'soc2-type2',
	'iso-27001',
	'iso-27017',
	'iso-27018',
	'iso-27701',
	'iso-42001',
	'pci-dss',
	'csa-star-level-2',
	'hipaa-eligible',
	'fedramp-moderate',
	'fedramp-high',
	'dod-il2',
	'dod-il4',
	'dod-il5'
];
const certificationRanks = new Map(certificationIds.map((value, index) => [value, index]));
const certificationIncludes = {
	'fedramp-high': 'fedramp-moderate',
	'dod-il4': 'dod-il2',
	'dod-il5': 'dod-il4'
};
// The parts of a request that a business associate agreement can leave out, in canonical order. A
// hosted tool is none of them, because it states its own certifications.
const requestFeatureRanks = new Map(
	[
		'async_tools',
		'browser_toolset',
		'context_management',
		'diagnostics',
		'files',
		'thinking_titles',
		'tool_search'
	].map((value, index) => [value, index])
);
// Hosted tools in canonical order, and the call meters that each may charge. Content that a tool
// adds to the context bills as input tokens, so only the searches that also charge for each call
// have call meters. What a provider charges beyond that, such as the time of a container or the
// tokens of an image model, no reply reports, so the offer says that it does. Azure bills each request
// that its web search sends to Microsoft's Web IQ, which its reply counts, at one price for either
// web search tool. Google bills each query of its searches and of Grounding with Google Maps, and
// each request that Gemini grounds with a data store.
const anthropicWebSearchMeters = ['anthropic_web_search_calls'];
const azureWebSearchMeters = ['azure_web_search_calls'];
const googleSearchMeters = ['google_search_calls'];
const googleEnterpriseSearchMeters = ['google_enterprise_web_search_calls'];
const googleMapsMeters = ['google_maps_calls'];
const googleDataStoreSearchMeters = ['google_vertex_ai_search_calls'];
const openaiWebSearchMeters = [
	'openai_responses_web_search_calls',
	'openai_responses_web_search_preview_calls',
	'openai_responses_web_search_preview_non_reasoning_calls'
];
// OpenAI's older web search tool always reads the live web, so a cached search bills no preview.
const openaiCachedSearchMeters = ['openai_responses_web_search_calls'];
const openaiFileSearchMeters = ['openai_responses_file_search_calls'];
// The meters on which the calls of each hosted tool can bill.
const hostedToolMeters = {
	web_search: [
		...anthropicWebSearchMeters,
		...azureWebSearchMeters,
		...googleSearchMeters,
		...openaiWebSearchMeters
	],
	web_search_cached: [...azureWebSearchMeters, ...openaiCachedSearchMeters],
	web_fetch: [],
	mcp: [],
	file_search: openaiFileSearchMeters,
	code_interpreter: [],
	shell: [],
	image_generation: [],
	enterprise_web_search: googleEnterpriseSearchMeters,
	google_maps: googleMapsMeters,
	vertex_ai_search: googleDataStoreSearchMeters
};
// The request names the server that a remote MCP tool sends content to, so the catalog knows no
// fact about it, and no audit or agreement covers it. The build states these facts, so source
// states none.
const unknownDestination = {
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

// A tool's facts for a record with these certifications. Its own list keeps only the record's
// entries that cover it, and goes when it keeps them all, as every other fact that changes nothing
// is left out.
function toolFacts({ certifications: covering, ...facts }, certifications) {
	const kept = covering && certifications.filter((id) => covering.includes(id));
	return {
		...facts,
		...(kept && kept.length < certifications.length && { certifications: kept })
	};
}
const maxAliasesPerNode = 8;
// Chutes selects an instance of an end-to-end encrypted route by the GPU count that the encrypted
// transport attests, and its other routes take none.
function chutesSelectorKeys(endToEndEncrypted) {
	return endToEndEncrypted ? ['chuteId', 'gpuCount', 'model'] : ['chuteId', 'model'];
}
const sourceFileSizeLimit = 1024 * 1024;
const processOutputLimit = 128 * 1024 * 1024;
let tempBuildDir = null;

const supportedArgs = new Set(['--check', '--clean', '--validate-only']);

function resolveToolCacheRoot() {
	const configured = process.env.STOGAS_CATALOG_TOOL_CACHE_DIR?.trim();
	if (configured) return configured;
	const xdgCache = process.env.XDG_CACHE_HOME?.trim();
	if (xdgCache) return join(xdgCache, 'stogas', 'catalog-tools');
	const home = homedir();
	if (home) return join(home, '.cache', 'stogas', 'catalog-tools');
	throw new Error(
		'Set STOGAS_CATALOG_TOOL_CACHE_DIR or HOME so the pinned CUE binary can be cached.'
	);
}

function walkFiles(dir, predicate) {
	const files = [];
	for (const entry of readdirSync(dir).sort()) {
		const path = join(dir, entry);
		const stats = lstatSync(path);
		if (stats.isSymbolicLink()) throw new Error(`${rel(path)} must not be a symbolic link`);
		if (stats.isDirectory()) files.push(...walkFiles(path, predicate));
		else if (!stats.isFile()) throw new Error(`${rel(path)} must be a regular file or directory`);
		else if (predicate(path)) {
			if (stats.size > sourceFileSizeLimit) {
				throw new Error(`${rel(path)} exceeds the ${sourceFileSizeLimit}-byte source file limit`);
			}
			files.push(path);
		}
	}
	return files;
}

function rel(path) {
	return relative(sourceRoot, path);
}

/** The facts of each source file by its path below source/data/. CUE reads the YAML. */
async function readSourceFiles(cue, paths) {
	const files = JSON.parse(
		await run([
			...cue,
			'export',
			...paths,
			'--with-context',
			'--path=filename',
			'--path="\\(index)"',
			'--out=json'
		])
	);
	return new Map(
		paths.map((path) => {
			const documents = Object.values(files[path] ?? {});
			if (documents.length !== 1) throw new Error(`${rel(path)} must hold one YAML document`);
			return [relative(dataRoot, path), documents[0]];
		})
	);
}

// CUE's memory grows with the records that one run reads, about 330 KB for each deployment, so
// it reads deployments in batches of this many.
const CUE_DEPLOYMENT_BATCH = 1000;

// Where each inference geography runs inference: Anthropic's, Bedrock's inference profiles' and
// Google Cloud's endpoints'.
const INFERENCE_GEO_PROCESSING = {
	au: 'AU',
	ca: 'CA',
	eu: 'eu',
	global: 'world',
	in: 'IN',
	jp: 'JP',
	us: 'US',
	'us-gov': 'US'
};

// The name of an AWS Region ends in its number, as eu-west-2, and no inference geography's does.
const isAWSRegion = (geo) => /-\d$/.test(geo);

/**
 * Where a Bedrock deployment runs. Bedrock runs a model through an inference profile, whose ID names
 * a geography and then the model, or in the Region of each request, by the model's own ID, which
 * begins with its author. Without a profile, a deployment names one Region, or a geography and those
 * of its Regions that share a price. `regions` are the Regions that can call it, undefined for the
 * global profile, which every commercial Region can call.
 */
function bedrockPlace(deploymentId, { model, inferenceGeo, regions }) {
	const [geo] = model.split('.');
	if (Object.hasOwn(INFERENCE_GEO_PROCESSING, geo)) {
		if (inferenceGeo !== undefined || regions !== undefined)
			throw new Error(
				`${deploymentId}: its inference profile names ${geo}, so state neither inferenceGeo nor regions`
			);
		return { profile: true, inferenceGeo: geo, regions: BEDROCK_SOURCE_REGIONS[geo] };
	}
	if (regions === undefined) {
		if (!isAWSRegion(inferenceGeo))
			throw new Error(
				`${deploymentId}: name an inference profile of the model, or the Regions that run it`
			);
		return { profile: false, inferenceGeo, regions: [inferenceGeo] };
	}
	if (!Object.hasOwn(INFERENCE_GEO_PROCESSING, inferenceGeo))
		throw new Error(
			`${deploymentId}: a deployment in several Regions names their geography as its inferenceGeo`
		);
	if (regions.some((region, index) => index > 0 && regions[index - 1] >= region))
		throw new Error(`${deploymentId}: list each Region once, in order`);
	return { profile: false, inferenceGeo, regions };
}

// Where Google processes a request that it takes at a single region: each Claude model's page
// names the US and Europe multi-regions for its regions there, and asia-southeast1 for itself,
// which is the cloud region's own place.
// Reviewed 2026-12-03:
// https://docs.cloud.google.com/gemini/platform/models/partner-models/claude/sonnet-4-6
const GOOGLE_REGION_PROCESSING = {
	'asia-southeast1': 'google-cloud-asia-southeast1',
	'europe-west1': 'eu',
	'us-east5': 'US'
};

// Where each OpenAI data residency endpoint that runs inference in its region keeps processing
// and storage. OpenAI's Europe is the European Economic Area and Switzerland, which only the
// continent contains.
const OPENAI_RESIDENCY_LOCATIONS = {
	ae: 'AE',
	au: 'AU',
	eu: 'europe',
	in: 'IN',
	jp: 'JP',
	us: 'US'
};
// The only regions of OpenAI's data residency that run its hosted tools too. Reviewed 2026-12-30:
// https://developers.openai.com/api/docs/guides/data-residency
const OPENAI_TOOL_REGIONS = new Set(['eu', 'us']);

// Where Microsoft keeps processing and storage for an Azure deployment that it runs, by the place
// that ends the deployment type: a Data Zone, as us in data_zone_batch_us and us-gov in
// data_zone_standard_us_gov, or the Azure geography of a regional Standard deployment, as au in
// regional_standard_au.
const AZURE_PLACE_LOCATIONS = { apac: 'apac', au: 'AU', eu: 'europe', us: 'US', 'us-gov': 'US' };

/**
 * The data handling that a deployment's upstream fields and preview status decide, which its record
 * takes without stating it: an inference geography says where inference runs, an OpenAI data
 * residency region also stores there, Bedrock stores what it keeps where it ran the request, an
 * Azure Data Zone that Microsoft runs keeps processing and storage in its zone, Microsoft shares
 * the Claude models that it runs with Anthropic, Microsoft's preview terms, which cover Instant,
 * Flex and the models that Azure lists as previews, let it process and store data in any country
 * and drop its commitments on retention, training and audits, Google's terms for its Flex tier, a
 * preview, drop its commitments on storage, retention and audits, and only some Azure model formats
 * keep prompt caches apart. `inherited` holds the facts of its route and its model.
 */
function selectedDataHandling(graph, providerId, hosting, { upstream, preview }, inherited) {
	const selected = {};
	// Anthropic runs a request that names no geography anywhere in the world.
	const geo = upstream.inferenceGeo ?? (providerId === 'anthropic' ? 'global' : undefined);
	if (providerId === 'openai') {
		if (geo === undefined) return selected;
		selected.processingLocation = OPENAI_RESIDENCY_LOCATIONS[geo];
		selected.storageLocation = OPENAI_RESIDENCY_LOCATIONS[geo];
		return selected;
	}
	// Bedrock keeps a request that names no inference profile in the Region that it goes to.
	// Reviewed 2026-12-22 on the card of each such model, as
	// https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5-5.html
	if (geo !== undefined)
		selected.processingLocation =
			providerId === 'google-cloud' && Object.hasOwn(GOOGLE_REGION_PROCESSING, geo)
				? GOOGLE_REGION_PROCESSING[geo]
				: isAWSRegion(geo)
					? `aws-${geo}`
					: INFERENCE_GEO_PROCESSING[geo];
	// Bedrock stores what it keeps for abuse detection in the Region that processed the request, which
	// lies in the geography of an inference profile. Reviewed 2026-12-30:
	// https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html and
	// https://aws.amazon.com/bedrock/faqs/
	if (
		providerId === 'aws' &&
		hosting === graph.providers.aws.companyId &&
		inherited.storageLocation === 'unknown' &&
		inherited.retentionDays !== null
	)
		selected.storageLocation = selected.processingLocation;
	// Google offers Flex PayGo as a Pre-GA Offering, to which no data processing terms apply, so
	// neither the Cloud Data Processing Addendum with its certifications nor Google's commitment on
	// where it keeps data. Google's documentation still says that it trains on no data of a model
	// that it serves, previews included. Reviewed 2026-12-03:
	// https://docs.cloud.google.com/gemini/platform/models/consumption-options/paygo/flex,
	// https://docs.cloud.google.com/gemini/platform/resources/zero-data-retention
	// and https://cloud.google.com/terms/service-terms (Pre-GA Offerings Terms)
	if (providerId === 'google-cloud' && upstream.serviceTier === 'flex') {
		selected.storageLocation = 'unknown';
		selected.retentionDays = null;
		selected.certifications = [];
	}
	if (providerId !== 'azure') return selected;
	if (hosting === graph.providers.azure.companyId) {
		const place = azurePlace(upstream.deploymentType);
		if (place) {
			if (!Object.hasOwn(AZURE_PLACE_LOCATIONS, place))
				throw new Error(`Azure place ${place} has no location`);
			selected.processingLocation = AZURE_PLACE_LOCATIONS[place];
			selected.storageLocation = AZURE_PLACE_LOCATIONS[place];
		} else if (inherited.processingLocation === 'unknown') selected.processingLocation = 'world';
		// Anthropic operates Claude on Azure's systems too, as an independent data processor. Reviewed
		// 2026-11-16:
		// https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/claude-models-hosting-comparison
		if (upstream.modelFormat === 'Anthropic')
			selected.sharedWith = [graph.authors.anthropic.companyId];
	}
	if (preview || upstream.deploymentType === 'instant' || upstream.serviceTier === 'flex') {
		selected.processingLocation = 'world';
		selected.storageLocation = 'unknown';
		selected.retentionDays = null;
		selected.trainingUse = null;
		// Microsoft's data protection addendum leaves its Data Security terms, which hold its audits,
		// and its HIPAA business associate terms out of a preview, unless the preview's own terms
		// allow personal data, and the terms of Foundry's model previews do not. Reviewed 2026-11-23:
		// https://aka.ms/DPA (Previews) and
		// https://azure.microsoft.com/support/legal/preview-supplemental-terms/
		selected.certifications = [];
	}
	// Microsoft keeps prompt caches apart between subscriptions only for its OpenAI models, and
	// Anthropic between workspaces for Claude. Azure states nothing for the other formats.
	if (upstream.modelFormat !== 'OpenAI' && upstream.modelFormat !== 'Anthropic')
		selected.isolatedPromptCache = false;
	return selected;
}

function azurePlace(deploymentType) {
	return /^(?:data_zone_(?:standard|batch)|regional_standard)_(.+)$/
		.exec(deploymentType ?? '')?.[1]
		.replace('_', '-');
}

function azureBatchType(deploymentType) {
	return /^(?:global|data_zone)_batch(?:_|$)/.test(deploymentType ?? '');
}

/** Deployments under their providers, as CUE reads them. */
function byProvider(deployments, deploymentProviders) {
	const providers = {};
	for (const [id, deployment] of deployments)
		(providers[deploymentProviders.get(id)] ??= {})[id] = deployment;
	return providers;
}

/**
 * The records as the parts that CUE checks apart: every record but the deployments, and batches of
 * deployments under their providers, since no constraint relates two deployments.
 */
function checkedParts({ graph: { deployments, ...graph }, ...lists }, deploymentProviders) {
	const entries = Object.entries(deployments);
	const parts = [{ ...lists, ...graph }];
	for (let start = 0; start < entries.length; start += CUE_DEPLOYMENT_BATCH)
		parts.push({
			deploymentsByProvider: byProvider(
				entries.slice(start, start + CUE_DEPLOYMENT_BATCH),
				deploymentProviders
			)
		});
	return parts;
}

/** Runs the tasks, at most `limit` at a time, and returns their results in order. */
async function runLimited(tasks, limit) {
	const results = [];
	let next = 0;
	const worker = async () => {
		while (next < tasks.length) {
			const index = next++;
			results[index] = await tasks[index]();
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
	return results;
}

function ensureTempBuildDir() {
	if (tempBuildDir) return tempBuildDir;
	if (existsSync(tempBuildRoot)) {
		const stats = lstatSync(tempBuildRoot);
		if (stats.isSymbolicLink() || !stats.isDirectory()) {
			throw new Error(`${rel(tempBuildRoot)} must be a regular directory`);
		}
	}
	mkdirSync(tempBuildRoot, { recursive: true });
	tempBuildDir = mkdtempSync(join(tempBuildRoot, 'build-'));
	return tempBuildDir;
}

function cleanupTempBuildDir() {
	if (!tempBuildDir) return;
	rmSync(tempBuildDir, { force: true, recursive: true });
	tempBuildDir = null;
	try {
		rmdirSync(tempBuildRoot);
	} catch {
		// Another catalog build may own a sibling directory.
	}
}

function run(command, options = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command[0], command.slice(1), {
			cwd: sourceRoot,
			env: { ...process.env, ...options.env },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let stdout = '';
		let stderr = '';
		let outputBytes = 0;
		let outputExceeded = false;
		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		const collect = (stream, chunk) => {
			if (outputExceeded) return;
			outputBytes += Buffer.byteLength(chunk);
			if (outputBytes > (options.maxOutputBytes ?? processOutputLimit)) {
				outputExceeded = true;
				child.kill('SIGKILL');
				return;
			}
			if (stream === 'stdout') stdout += chunk;
			else stderr += chunk;
		};
		child.stdout.on('data', (chunk) => collect('stdout', chunk));
		child.stderr.on('data', (chunk) => collect('stderr', chunk));
		child.on('error', reject);
		child.on('close', (code) => {
			if (outputExceeded) {
				reject(new Error(`${command[0]} output exceeded the configured limit`));
				return;
			}
			if (code === 0) resolve(stdout);
			else reject(new Error(`${command.join(' ')} failed\n${stderr || stdout}`));
		});
	});
}

async function commandWorks(command) {
	try {
		await run(command);
		return true;
	} catch {
		return false;
	}
}

async function commandIsPinnedCue(command) {
	try {
		const output = await run([...command, 'version']);
		return new RegExp(`^cue version ${cueVersion.replaceAll('.', '\\.')}$`, 'm').test(output);
	} catch {
		return false;
	}
}

async function resolveCueCommand() {
	const configured = process.env.CUE_BIN?.trim();
	if (configured) {
		if (await commandIsPinnedCue([configured])) return [configured];
		throw new Error(`CUE_BIN must select CUE ${cueVersion}.`);
	}
	if (existsSync(cachedCue) && (await commandIsPinnedCue([cachedCue]))) return [cachedCue];
	if (await commandIsPinnedCue(['cue'])) return ['cue'];
	if (await commandWorks(['go', 'version'])) {
		mkdirSync(toolCacheDir, { recursive: true });
		await run(['go', 'install', `cuelang.org/go/cmd/cue@${cueVersion}`], {
			env: { GOBIN: toolCacheDir }
		});
		if (!(await commandIsPinnedCue([cachedCue]))) {
			throw new Error(`Installed CUE does not match ${cueVersion}.`);
		}
		return [cachedCue];
	}
	throw new Error('CUE is required. Install CUE or Go, or set CUE_BIN.');
}

/**
 * Whether an alias is a name that only the API of the model's author makes one of this model: its ID
 * with the snapshot date added or removed (`gpt-5.5`), or its group whose ID begins its own (`gpt-5.6`
 * for `gpt-5.6-sol`). No file lists any other name that clients send, because it follows from the ID
 * (`selectorKey`) or from the weights (`weightsNames`).
 */
function isModelAlias(modelId, { groupIds, snapshot }, alias) {
	const name = selectorKey(alias);
	const dates = snapshot === null ? [] : [snapshot, snapshot.replaceAll('-', '')];
	return (
		dates.some(
			(date) =>
				name === selectorKey(`${modelId}-${date}`) ||
				selectorKey(modelId) === selectorKey(`${alias}-${date}`)
		) ||
		groupIds.some(
			(groupId) =>
				name === selectorKey(groupId) && searchKey(modelId).startsWith(`${searchKey(groupId)}-`)
		)
	);
}

// What ends an ID where its author has given the name to several checkpoints: the date of the
// model's own, or `unversioned` for the offers that do not say which of them runs.
const unversioned = 'unversioned';
const checkpointEnd = /-(\d{4}|\d{8}|\d{4}-\d{2}-\d{2}|unversioned)$/u;

/**
 * The name that a model's ID holds and what the ID says of its checkpoint. The author at the end of
 * an ID follows both and is a part of the name, because other authors use the name without it.
 */
function modelIdParts(graph, modelId) {
	const author = `-${graph.models[modelId].authorId}`;
	const end = modelId.endsWith(author) ? author : '';
	const own = modelId.slice(0, modelId.length - end.length);
	return { name: own.replace(checkpointEnd, '') + end, checkpoint: checkpointEnd.exec(own)?.[1] };
}

// What an ID, a name or a repository says when its publisher removed the refusals of a model.
const saysRefusalsRemoved = /uncensored|decensored|abliterat|derestricted|heretic/iu;

/**
 * A model is one checkpoint. Once its author has given one name to several, each record states its
 * own date in its ID, the name becomes the group that holds them, so that a client that sends it
 * learns what to send instead, and each deployment names the checkpoint in what it calls, because
 * a provider can move a name without a date to another one. Open weights that their author
 * published without a date are the exception: a provider that runs them has no other name for them.
 * An offer that does not say which checkpoint runs stands under the unversioned model of the name.
 */
function validateCheckpoints(graph) {
	const named = Map.groupBy(Object.keys(graph.models), (id) => modelIdParts(graph, id).name);
	for (const [name, ids] of named) {
		const [undated, checkpoints] = [true, false].map((wanted) =>
			ids.filter((id) => (modelIdParts(graph, id).checkpoint === unversioned) === wanted)
		);
		for (const id of undated) validateUnversioned(graph, id, checkpoints);
		if (ids.length === 1) continue;
		if (graph.models[name]) {
			throw new Error(
				`${name}: add the date of its checkpoint to the ID, because ${ids.find((id) => id !== name)} is another checkpoint of this name`
			);
		}
		const ungrouped = ids.find((id) => !graph.models[id].groupIds.includes(name));
		if (ungrouped) {
			throw new Error(
				`${ungrouped}: name the group ${name}, which holds every checkpoint of this name`
			);
		}
		if (graph.groups[name].type !== 'checkpoints')
			throw new Error(
				`Group ${name}: state the type checkpoints, because ${ids.join(' and ')} are checkpoints of this name`
			);
	}
	for (const [id, { groupIds }] of Object.entries(graph.models))
		for (const groupId of groupIds) {
			if (graph.groups[groupId].type !== 'checkpoints') continue;
			if (modelIdParts(graph, id).name !== groupId)
				throw new Error(
					`${id}: leave out the group ${groupId}, which holds only the checkpoints of its name`
				);
			if (named.get(groupId).length < 2)
				throw new Error(
					`Group ${groupId}: leave it out until ${id} is one of several checkpoints of this name`
				);
		}
	for (const [deploymentId, { modelId, upstream }] of Object.entries(graph.deployments)) {
		const { name, checkpoint } = modelIdParts(graph, modelId);
		const checkpoints = named.get(name) ?? [];
		const version = upstream?.modelVersion;
		if (checkpoint === unversioned && version !== undefined)
			throw new Error(
				`${deploymentId}: put it under the checkpoint that version ${version} runs, because ${modelId} is for offers that name none`
			);
		if (checkpoints.length < 2 || version !== undefined) continue;
		const called = checkpoints.filter((id) =>
			upstream?.model?.includes(modelIdParts(graph, id).checkpoint)
		);
		if (checkpoint === unversioned) {
			if (called.length === 0) continue;
			throw new Error(
				`${deploymentId}: put it under ${called[0]}, which its upstream model names, because ${modelId} is for offers that name no checkpoint`
			);
		}
		const undatedWeights = graph.models[modelId].weightsUrl?.includes(checkpoint) === false;
		if (called.length === 0 ? !undatedWeights : !called.includes(modelId)) {
			throw new Error(
				`${deploymentId}: the upstream model or its version must name the checkpoint, because ${modelId} is one of several of its name`
			);
		}
	}
}

/**
 * The unversioned model of a name stands for each of its checkpoints, because any of them can be the
 * one that runs. So it states nothing that one of them lacks, and nothing that only one has.
 */
function validateUnversioned(graph, modelId, checkpoints) {
	if (checkpoints.length < 2)
		throw new Error(
			`${modelId}: put its offers under ${checkpoints[0] ?? 'a model of this name'}, because a name that no other checkpoint has leaves nothing open`
		);
	const model = graph.models[modelId];
	const own = ['knowledgeCutoff', 'snapshot', 'succeeds', 'weightsUrl'].find(
		(field) => model[field] !== null
	);
	if (own) throw new Error(`${modelId}: leave out ${own}, which only a known checkpoint has`);
	const dates = checkpoints.map((id) => graph.models[id].releaseDate).sort();
	const first = dates.includes(null) ? null : dates[0];
	if (model.releaseDate !== first)
		throw new Error(
			`${modelId}: state the release date of the earliest checkpoint of its name, ${first ?? 'unknown'}`
		);
	const open = checkpoints.every((id) => graph.models[id].openWeights === true);
	if ((model.openWeights === true) !== open)
		throw new Error(
			`${modelId}: state openWeights ${open}, because ${open ? 'every checkpoint' : 'not every checkpoint'} of its name has open weights`
		);
	for (const id of checkpoints) {
		const checkpoint = graph.models[id];
		const more =
			['contextWindowTokens', 'maxInputTokens'].find((field) => model[field] > checkpoint[field]) ??
			['inputModalities', 'outputModalities', 'reasoningEfforts'].find((field) =>
				model[field].some((value) => !checkpoint[field].includes(value))
			) ??
			(model.reasoning === checkpoint.reasoning ? undefined : 'reasoning');
		if (more)
			throw new Error(
				`${modelId}: state only the ${more} that every checkpoint of its name has, because ${id} can be the one that runs`
			);
	}
}

// The weight format that ends a repository's name, which says how its files store the weights and
// names no other model.
const weightPrecision = /-(bf16|fp16|fp8|fp4|nvfp4|mxfp4|int8|int4)$/u;

/**
 * The names that hosts of open weights, and the gateways that list them, send for a model: its weights
 * repository's, also without the precision that ends it and without its author's name where the
 * model's ID leaves that out, as `nemotron-3-ultra-550b-a55b` for
 * `NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16`. Where the model's ID ends with its author, so do they.
 */
function weightsNames(modelId, { authorId, weightsUrl }, authors) {
	if (!weightsUrl) return [];
	const repository = new URL(weightsUrl).pathname.split('/').at(-1).toLowerCase();
	const weights = repository.replace(weightPrecision, '');
	const author = [authorId, ...(authors[authorId].aliases ?? [])].find(
		(name) => weights.startsWith(`${name}-`) && !modelId.startsWith(`${name}-`)
	);
	const end = modelId.endsWith(`-${authorId}`) ? `-${authorId}` : '';
	return [
		...new Set([repository, weights, author ? weights.slice(author.length + 1) : weights])
	].map((name) => name + end);
}

/** Whether a date is after another one, where both are known. */
function after(date, other) {
	return date !== null && other !== null && date > other;
}

function validDate(value) {
	if (typeof value !== 'string') return false;
	const parsed = new Date(`${value}T00:00:00.000Z`);
	return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function validateRetirementDate(owner, date) {
	if (date !== undefined && !validDate(date))
		throw new Error(`${owner}: retirementDate is invalid`);
}

function isPlainObject(value) {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// What a record states, in place of what it inherits: missing values inherit, objects merge
// recursively, and every present scalar, array, or null replaces the inherited value.
function mergeFacts(inherited, stated) {
	if (stated === undefined) return inherited;
	if (!isPlainObject(inherited) || !isPlainObject(stated)) return stated;
	const merged = { ...inherited };
	for (const [key, value] of Object.entries(stated)) {
		merged[key] = mergeFacts(inherited[key], value);
	}
	return merged;
}

/**
 * Where the weights of a model come from. `baseModelIds` lists every model that they were made from:
 * those that the source names, then those that these were made from, and so on. The authors and
 * countries are those of the model and of each of these, so a rule about them also holds for weights
 * that another author trained further. A model that the author used and does not name is `unknown` in
 * all three.
 */
function weightsOrigin(models, authors, modelId) {
	const from = new Set();
	const steps = [[modelId, [modelId]]];
	for (const [id, path] of steps)
		for (const baseId of models[id].baseModelIds ?? []) {
			from.add(baseId);
			if (baseId === 'unknown') continue;
			requireNode(models, baseId, `Model ${id}: baseModelIds`);
			if (path.includes(baseId))
				throw new Error(`Model ${id}: baseModelIds leads back to ${baseId}, so it forms a loop`);
			steps.push([baseId, [...path, baseId]]);
		}
	const authorIds = [modelId, ...from].map((id) => (id === 'unknown' ? id : models[id].authorId));
	const countries = authorIds.map((id) =>
		id === 'unknown' ? id : requireNode(authors, id, modelId).headquarteredCountry
	);
	return {
		baseModelIds: [...from],
		originAuthorIds: [...new Set(authorIds)].sort(),
		originCountries: [...new Set(countries)].sort()
	};
}

/**
 * The routes that an account option covers, in order: every route of the services that it names, and
 * the routes that it names alone. An option that changes no fact opens deployments, so it names
 * nothing and covers the routes of those that require it, but for the routes that another entry of
 * the option covers.
 */
function accountOptionRoutes({ providers, routes, deployments }, providerId, option) {
	const owner = `${providerId}.accountOptions.${option.id}`;
	const { services = {}, accountOptions } = providers[providerId];
	const own = Object.keys(routes).filter((id) => routes[id].providerId === providerId);
	const named = (entry) => [
		...own.filter((id) => entry.services?.includes(routes[id].service)),
		...(entry.routes ?? [])
	];
	const { dataHandling = {}, grants = [] } = option;
	if (Object.keys(dataHandling).length + grants.length === 0) {
		if (option.services ?? option.routes)
			throw new Error(
				`${owner}: changes no fact, so it covers the routes of the deployments that require it and names none`
			);
		const elsewhere = accountOptions.filter(({ id }) => id === option.id).flatMap(named);
		const opened = Object.values(deployments)
			.filter(({ requiredAccountOptions }) => requiredAccountOptions?.includes(option.id))
			.flatMap(({ routeIds }) => routeIds);
		const covered = own.filter((id) => opened.includes(id) && !elsewhere.includes(id));
		if (covered.length === 0)
			throw new Error(`${owner}: changes nothing and no deployment requires it`);
		return covered.sort();
	}
	const listsOnce = (ids = [], known) =>
		ids.every((id, index) => known.includes(id) && !(id <= ids[index - 1]));
	if (!listsOnce(option.services, Object.keys(services)))
		throw new Error(`${owner}: services must list services of ${providerId}, in order, once each`);
	if (!listsOnce(option.routes, own))
		throw new Error(`${owner}: routes must list routes of ${providerId}, in order, once each`);
	const covered = named(option);
	if (covered.length === 0)
		throw new Error(`${owner}: name the services or the routes that it covers`);
	const repeated = option.routes?.find((id) => option.services?.includes(routes[id].service));
	if (repeated)
		throw new Error(`${owner}: names the service of ${repeated}, so remove it from routes`);
	return covered.sort();
}

/**
 * The headquarters of an author or a provider, which are its company's. An author whose company no
 * source names has unknown headquarters; the schema refuses a provider without a company.
 */
function companyCountry(companies, kind, id, companyId) {
	if (companyId === 'unknown') return 'unknown';
	if (!Object.hasOwn(companies, companyId))
		throw new Error(`${kind} ${id}: companies does not list ${companyId}`);
	return companies[companyId].headquarteredCountry;
}

/** The authors, groups and models of a source graph, each with every fact that it can state. */
function normalizeModels(sourceGraph, companies) {
	const authors = Object.fromEntries(
		Object.entries(sourceGraph.authors).map(([id, author]) => [
			id,
			{
				...author,
				headquarteredCountry: companyCountry(companies, 'author', id, author.companyId),
				aliases: [...(author.aliases ?? [])]
			}
		])
	);
	// The models that name each model in `succeeds`, and those whose weights were made from it, which
	// no record states.
	const successors = new Map();
	const derived = new Map();
	const add = (map, key, id) => map.set(key, [...(map.get(key) ?? []), id]);
	const origins = new Map();
	for (const [id, { succeeds }] of Object.entries(sourceGraph.models)) {
		if (succeeds) add(successors, succeeds, id);
		const origin = weightsOrigin(sourceGraph.models, authors, id);
		origins.set(id, origin);
		for (const baseId of origin.baseModelIds) add(derived, baseId, id);
	}
	const groupKeys = new Set(Object.keys(sourceGraph.groups ?? {}).map(selectorKey));
	// A model's aliases are those that its file lists and the names of its weights. A name of the
	// weights that is a group's stays the group's, because the author has given it to several models.
	const modelAliases = (id, model) => [
		...(model.aliases ?? []),
		...weightsNames(id, model, sourceGraph.authors).filter(
			(name) => selectorKey(name) !== selectorKey(id) && !groupKeys.has(selectorKey(name))
		)
	];
	return {
		groups: Object.fromEntries(
			Object.entries(sourceGraph.groups ?? {}).map(([id, group]) => [
				id,
				{ ...group, parentIds: [...(group.parentIds ?? [])].sort() }
			])
		),
		authors,
		models: Object.fromEntries(
			Object.entries(sourceGraph.models).map(([id, model]) => [
				id,
				{
					...model,
					groupIds: [...(model.groupIds ?? [])].sort(),
					maxInputTokens: model.maxInputTokens ?? model.contextWindowTokens,
					releaseDate: model.releaseDate === 'unknown' ? null : model.releaseDate,
					aliases: modelAliases(id, model),
					capabilities: model.capabilities ?? {},
					knowledgeCutoff: model.knowledgeCutoff ?? null,
					reasoning: model.reasoning,
					reasoningEfforts: [...(model.reasoningEfforts ?? [])],
					reasoningEffortsByInterface: model.reasoningEffortsByInterface ?? {},
					reasoningEffortAliases: model.reasoningEffortAliases ?? {},
					reasoningMaxTokens: model.reasoningMaxTokens ?? null,
					reasoningDefault: model.reasoningDefault ?? null,
					sampling: model.sampling ?? {},
					promptCacheMinimumTokens: model.promptCacheMinimumTokens ?? null,
					...origins.get(id),
					derivedModelIds: [...(derived.get(id) ?? [])].sort(),
					refusalsRemoved: model.refusalsRemoved === true,
					reasonsPastOutputLimit: model.reasonsPastOutputLimit === true,
					inputLimits: model.inputLimits ?? {},
					minimumRetentionDays: model.minimumRetentionDays ?? null,
					accountOptions: model.accountOptions ?? {},
					snapshot: model.snapshot ?? null,
					succeeds: model.succeeds ?? null,
					successorIds: [...(successors.get(id) ?? [])].sort(),
					weightsUrl: model.weightsUrl ?? null
				}
			])
		)
	};
}

/**
 * The providers and routes of a source graph, each with every fact that it can state. The routes of
 * a provider's account options follow from its record and from what its deployments require, which
 * no date changes, so a provider keeps its record from the state `before` until its own changes.
 */
function normalizeProviders(sourceGraph, companies, before) {
	return {
		providers: Object.fromEntries(
			Object.entries(sourceGraph.providers).map(([id, provider]) => [
				id,
				provider === before?.source.providers[id]
					? before.providers[id]
					: {
							...provider,
							headquarteredCountry: companyCountry(companies, 'provider', id, provider.companyId),
							aliases: [...(provider.aliases ?? [])],
							accountOptions: (provider.accountOptions ?? []).map(({ services, ...option }) => ({
								...option,
								routes: accountOptionRoutes(sourceGraph, id, { services, ...option }),
								group: option.group ?? null,
								dataHandling: option.dataHandling ?? {},
								grants: option.grants ?? []
							}))
						}
			])
		),
		routes: Object.fromEntries(
			Object.entries(sourceGraph.routes).map(([id, route]) => [
				id,
				{
					...route,
					// Source states document formats only on routes that read some, and of data handling
					// only the guarantees that hold, the audits and the companies that content is shared
					// with.
					documentFormats: route.documentFormats ?? { extensions: [], mediaTypes: [] },
					inputLimits: route.inputLimits ?? {},
					dataHandling: {
						zeroDataRetention: false,
						endToEndEncrypted: false,
						tee: false,
						teeVerified: false,
						isolatedPromptCache: false,
						sharedWith: [],
						certifications: [],
						...route.dataHandling
					}
				}
			])
		)
	};
}

function requireNode(nodes, id, owner) {
	const node = nodes && Object.hasOwn(nodes, id) ? nodes[id] : undefined;
	if (!node) throw new Error(`${owner}: missing referenced node ${id}`);
	return node;
}

function validateCanonicalList(values, ranks, owner) {
	if (!Array.isArray(values) || values.length === 0) {
		throw new Error(`${owner} must not be empty`);
	}
	let previousRank = -1;
	for (const value of values) {
		const rank = ranks.get(value);
		if (rank === undefined || rank <= previousRank) {
			throw new Error(`${owner} must use canonical order without repeats`);
		}
		previousRank = rank;
	}
}

// The companies that a record shares requests with: each one that companies lists, or unknown,
// once, in order.
function validateSharedWith(owner, sharedWith, companies) {
	if (
		sharedWith.some(
			(company, index) =>
				!isCompany(companies, company) || (index > 0 && sharedWith[index - 1] >= company)
		)
	)
		throw new Error(
			`${owner}: sharedWith must list companies that companies lists, or unknown, in order, once each`
		);
}

// The audits that a record lists: each one that the closed list holds, once, in its order, with
// every audit that it includes.
function validateCertifications(owner, certifications) {
	if (certifications.length)
		validateCanonicalList(certifications, certificationRanks, `${owner}: certifications`);
	for (const id of certifications) {
		const included = certificationIncludes[id];
		if (included && !certifications.includes(included))
			throw new Error(`${owner}: certifications lists ${id}, which includes ${included}`);
	}
}

// What the agreement behind hipaa-eligible leaves out, which only a record that lists it states.
function validateHipaaExcludes(owner, { certifications, hipaaExcludes }) {
	if (hipaaExcludes === undefined) return;
	validateCanonicalList(hipaaExcludes, requestFeatureRanks, `${owner}: hipaaExcludes`);
	if (!certifications.includes('hipaa-eligible'))
		throw new Error(
			`${owner}: hipaaExcludes names what the agreement behind hipaa-eligible leaves out, and certifications does not list it`
		);
}

function isCompany(companies, id) {
	return id === 'unknown' || Object.hasOwn(companies, id);
}

function validateDataHandling(owner, value, places, companies) {
	validateSharedWith(owner, value.sharedWith, companies);
	validateCertifications(owner, value.certifications);
	if (
		!isLocation(places, value.processingLocation) ||
		(value.storageLocation !== 'none' && !isLocation(places, value.storageLocation))
	) {
		throw new Error(`${owner}: dataHandling names a place that locations does not list`);
	}
	if (value.teeVerified && !value.tee) {
		throw new Error(`${owner}: verified TEE handling requires TEE processing`);
	}
	// Encryption that ends at an ordinary operator's server does not keep content from it.
	if (value.endToEndEncrypted && !value.tee) {
		throw new Error(`${owner}: end-to-end encryption requires TEE processing`);
	}
	if (
		value.zeroDataRetention &&
		(value.storageLocation !== 'none' || value.retentionDays !== 0 || value.trainingUse !== false)
	) {
		throw new Error(`${owner}: zero data retention conflicts with data handling`);
	}
	// A provider keeps the content that it trains on.
	if (
		value.trainingUse === true &&
		(value.storageLocation === 'none' || value.retentionDays === 0)
	) {
		throw new Error(`${owner}: training use requires a retention and a storage location`);
	}
	// Content that a provider keeps is kept somewhere, which a record raised to its model's minimum
	// retention must then state.
	if (value.storageLocation === 'none' && value.retentionDays !== 0) {
		throw new Error(`${owner}: a retention requires a storage location`);
	}
}

// A record's data handling with the days that the model's developer requires, where the record keeps
// content for fewer. Content that is kept is kept somewhere, and ends zero data retention. An
// unknown retention stays unknown.
function withModelRetention(dataHandling, { minimumRetentionDays }) {
	const { retentionDays } = dataHandling;
	if (retentionDays === null || retentionDays >= (minimumRetentionDays ?? 0)) return dataHandling;
	return {
		...dataHandling,
		retentionDays: minimumRetentionDays,
		storageLocation:
			dataHandling.storageLocation === 'none' ? 'unknown' : dataHandling.storageLocation,
		zeroDataRetention: false
	};
}

// The certifications that an account option can grant, each to a record that lists the entry
// that it names. No record lists a granted one.
const grantedCertifications = { hipaa: 'hipaa-eligible' };

// A record's data handling for an account that holds an option: each fact that the option states
// replaces the record's. The company that runs the model receives every request, so a record of an
// option that shares with it does not name it.
function withAccountOption(dataHandling, option, hosting) {
	const { sharedWith = dataHandling.sharedWith, ...facts } = option.dataHandling;
	return { ...dataHandling, ...facts, sharedWith: sharedWith.filter((id) => id !== hosting) };
}

// Whether an option keeps content for fewer days than the model's developer requires. Some such
// options meet the requirement, as one that moves the content to the customer's own storage does,
// and others leave it in force, so the model says which. An unknown retention is no shorter one.
function isUnderModelRetention(model, option) {
	const { retentionDays = null } = option.dataHandling;
	return retentionDays !== null && retentionDays < (model.minimumRetentionDays ?? 0);
}

/**
 * The account options of a provider that reach a deployment's record on a route, by ID, in the
 * provider's order: those that cover the route, but one that the model or the deployment takes
 * away, one that states a fact which the deployment itself leaves unknown, as Microsoft's preview
 * terms leave retention, and one that changes nothing for the record, which then requires it not,
 * states its facts already and is eligible for no certification that it grants. `own` holds the
 * facts of `record` that the deployment states or its upstream fields decide.
 */
function reachingOptions(provider, routeId, model, deployment, hosting, record, own) {
	return provider.accountOptions
		.filter(
			(option) =>
				option.routes.includes(routeId) &&
				(model.accountOptions[option.id] ?? !isUnderModelRetention(model, option)) &&
				deployment.accountOptions?.[option.id] !== false &&
				!Object.keys(option.dataHandling).some((field) => [null, 'unknown'].includes(own[field])) &&
				(deployment.requiredAccountOptions?.includes(option.id) ||
					!same(withAccountOption(record, option, hosting), record) ||
					option.grants.some((id) => record.certifications.includes(grantedCertifications[id])))
		)
		.map((option) => option.id);
}

/**
 * Throws unless each account option of each provider leaves every record that it reaches valid. An
 * option that changes something else on another route has an entry for each. Two options that state
 * one fact of a record share a group, of which an account holds one at most, so no reader has to
 * decide between them.
 * An option changes the same facts on each route of a deployment, whose terms hold on all of them.
 * Each entry reaches a deployment on each of its routes, but in a dated state, where a period can
 * have ended it.
 */
function validateAccountOptions(graph, deployments, places, companies, dated) {
	// Providers share option IDs, and a policy or a credential names an option once for all of
	// them, so each spelling stands for one option ID.
	const spellings = new Map();
	const onRoute = new Map(Object.keys(graph.routes).map((routeId) => [routeId, []]));
	for (const entry of Object.entries(deployments))
		for (const routeId of Object.keys(entry[1].routes)) onRoute.get(routeId).push(entry);
	for (const [providerId, { accountOptions, companyId }] of Object.entries(graph.providers)) {
		for (const [index, option] of accountOptions.entries()) {
			const owner = `${providerId}.accountOptions.${option.id}`;
			const { certifications, sharedWith } = option.dataHandling;
			const spelling = spellings.get(selectorKey(option.id)) ?? option.id;
			if (spelling !== option.id)
				throw new Error(`${owner}: ${option.id} and ${spelling} read as one option`);
			spellings.set(selectorKey(option.id), option.id);
			for (const other of accountOptions.slice(0, index)) {
				if (other.id !== option.id) continue;
				if (other.name !== option.name || other.group !== option.group)
					throw new Error(`${owner}: its entries must have one name and one group`);
				if (option.routes.some((routeId) => other.routes.includes(routeId)))
					throw new Error(`${owner}: each route has one entry of the option`);
				if (same([other.dataHandling, other.grants], [option.dataHandling, option.grants]))
					throw new Error(`${owner}: two entries change the same, so list their routes in one`);
			}
			if (sharedWith?.includes(companyId))
				throw new Error(`${owner}: sharedWith names only companies other than the provider's`);
			if (
				option.grants.some(
					(id, at) => !Object.hasOwn(grantedCertifications, id) || id <= option.grants[at - 1]
				)
			)
				throw new Error(`${owner}: grants must list granted certifications, in order, once each`);
			for (const routeId of option.routes) {
				const records = onRoute
					.get(routeId)
					.filter(([, deployment]) => deployment.accountOptions.includes(option.id));
				if (records.length === 0 && !dated)
					throw new Error(`${owner}: reaches no deployment on ${routeId}`);
				for (const [deploymentId, { hosting, routes, dataHandling: record, ...held }] of records) {
					const where = `${owner} on ${deploymentId}`;
					const elsewhere = Object.keys(routes).find((other) => !option.routes.includes(other));
					if (elsewhere)
						throw new Error(
							`${where}: another entry of the option covers it on ${elsewhere}, so list both routes in one`
						);
					const rival = accountOptions
						.slice(0, index)
						.find(
							(other) =>
								other.routes.includes(routeId) &&
								held.accountOptions.includes(other.id) &&
								(other.group === null || other.group !== option.group) &&
								Object.keys(other.dataHandling).some((field) =>
									Object.hasOwn(option.dataHandling, field)
								)
						);
					if (rival)
						throw new Error(
							`${where}: states a fact that ${rival.id} also states, so give both one group`
						);
					validateDataHandling(
						where,
						withAccountOption(record, option, hosting),
						places,
						companies
					);
					if (certifications?.some((id) => !record.certifications.includes(id)))
						throw new Error(`${where}: an option only takes certifications away`);
					// An empty list says that the option ends the sharing.
					const dropped =
						sharedWith?.length && record.sharedWith.find((id) => !sharedWith.includes(id));
					if (dropped)
						throw new Error(`${where}: sharedWith leaves out ${dropped}, which the record names`);
				}
				for (const id of option.grants)
					if (
						!dated &&
						!records.some(([, { dataHandling }]) =>
							dataHandling.certifications.includes(grantedCertifications[id])
						)
					)
						throw new Error(
							`${owner}: no deployment on ${routeId} lists ${grantedCertifications[id]}`
						);
			}
		}
	}
}

// What a deployment states on who receives content, how long it is kept and whether it trains
// applies to one deployment, so one that forgets it would show fewer recipients or a shorter
// retention than its siblings.
const likeFields = ['retentionDays', 'sharedWith', 'trainingUse'];

/**
 * Throws unless the deployments of one model on one route that the same company runs agree on the
 * facts of likeFields, but for what their upstream fields decide.
 */
function rejectUnlikeSiblings(graph, servedDeployments) {
	const siblings = new Map();
	for (const [deploymentId, { deployment, hosting, served }] of servedDeployments)
		for (const [routeId, { dataHandling }] of Object.entries(served.routes)) {
			const route = graph.routes[routeId];
			const decided = selectedDataHandling(
				graph,
				route.providerId,
				hosting,
				deployment,
				withModelRetention(route.dataHandling, graph.models[deployment.modelId])
			);
			for (const field of likeFields) {
				if (Object.hasOwn(decided, field)) continue;
				const key = [deployment.modelId, routeId, hosting, field].join(' ');
				const first = siblings.get(key);
				if (first === undefined) siblings.set(key, { deploymentId, value: dataHandling[field] });
				else if (!same(first.value, dataHandling[field]))
					throw new Error(
						`${deploymentId} on ${routeId}: dataHandling.${field} differs from that of ${first.deploymentId}, the same model on the same route`
					);
			}
		}
}

function providerForDeployment(graph, deploymentId, deployment) {
	const providers = deployment.routeIds.map(
		(routeId) => requireNode(graph.routes, routeId, deploymentId).providerId
	);
	if (new Set(providers).size !== 1) {
		throw new Error(`${deploymentId}: all routes must belong to one provider`);
	}
	return providers[0];
}

// The limits of one request on a route: for each limit, the smallest that the route, the model or
// the deployment states, and null where none states one.
function narrowestInputLimits(...sources) {
	const smallest = (values) => {
		const stated = values.filter((value) => value !== undefined && value !== null);
		return stated.length > 0 ? Math.min(...stated) : null;
	};
	return {
		...Object.fromEntries(
			requestLimitFields.map((field) => [field, smallest(sources.map((source) => source[field]))])
		),
		...Object.fromEntries(
			Object.entries(inputLimitFields).map(([kind, fields]) => [
				kind,
				Object.fromEntries(
					fields.map((field) => [field, smallest(sources.map((source) => source[kind]?.[field]))])
				)
			])
		)
	};
}

// What a record keeps of the facts that its route states for every model on it: no tool result with
// images or documents that it cannot take, no limit on content that it cannot take, no parallel
// calls, custom tools, tool search, programs or async tools without functions and no tool choice
// without a tool.
function withoutUnusable(record, hostedTools) {
	const images = record.inputModalities.includes('image');
	const documents = record.documentFormats.mediaTypes.length > 0;
	const audio = record.inputModalities.includes('audio');
	const video = record.inputModalities.includes('video');
	const functions = record.capabilities.functionCalling;
	const none = (kind) => Object.fromEntries(inputLimitFields[kind].map((field) => [field, null]));
	return {
		...record,
		capabilities: {
			...record.capabilities,
			parallelFunctionCalling: record.capabilities.parallelFunctionCalling && functions,
			customTools: record.capabilities.customTools && functions,
			toolSearch: record.capabilities.toolSearch && functions,
			programmaticToolCalling: record.capabilities.programmaticToolCalling && functions,
			asyncTools: record.capabilities.asyncTools && functions,
			toolChoice: record.capabilities.toolChoice && (functions || hostedTools),
			toolChoiceNone: record.capabilities.toolChoiceNone && (functions || hostedTools),
			toolResultImages: record.capabilities.toolResultImages && images,
			toolResultDocuments: record.capabilities.toolResultDocuments && documents
		},
		inputLimits: {
			...record.inputLimits,
			...(!images && { images: none('images') }),
			...(!documents && { documents: none('documents') }),
			...(!audio && { audio: none('audio') }),
			...(!video && { video: none('video') })
		}
	};
}

// The facts of a record that withoutUnusable takes away.
function unusableFacts(record, hostedTools) {
	const usable = withoutUnusable(record, hostedTools);
	return [
		...capabilityNames
			.filter((name) => usable.capabilities[name] !== record.capabilities[name])
			.map((name) => `capabilities.${name}`),
		...Object.keys(inputLimitFields)
			.filter((kind) => !same(usable.inputLimits[kind], record.inputLimits[kind]))
			.map((kind) => `inputLimits.${kind}`)
	];
}

function validateInputLimits(owner, limits) {
	for (const [kind, value] of Object.entries(limits)) {
		if (requestLimitFields.includes(kind)) continue;
		if (!Object.hasOwn(inputLimitFields, kind) || Object.keys(value).length === 0) {
			throw new Error(`${owner}.inputLimits.${kind} states no limit`);
		}
		if (
			value.bytes !== undefined &&
			value.totalBytes !== undefined &&
			value.bytes > value.totalBytes
		) {
			throw new Error(`${owner}.inputLimits.${kind}: one file cannot exceed the total`);
		}
	}
}

function validateSamplingRemovals(owner, sampling) {
	for (const [name, value] of Object.entries(sampling ?? {})) {
		if (!samplingNames.includes(name) || value !== false) {
			throw new Error(`${owner}.sampling.${name} may only remove a sampling parameter`);
		}
	}
}

// What a model or deployment does without a reasoning control must be something that it can do:
// no reasoning only where reasoning is optional, an effort only from its own list, and enabled
// only where it reasons without one.
function validateReasoningDefault(owner, value, reasoning, efforts) {
	if (value === null) return;
	if (!reasoningDefaults.has(value)) throw new Error(`${owner}: invalid reasoningDefault`);
	if (reasoning === 'unsupported') {
		throw new Error(`${owner}: a model without reasoning has no reasoningDefault`);
	}
	if (value === 'none') {
		if (reasoning === 'required') {
			throw new Error(`${owner}: required reasoning cannot default to none`);
		}
		return;
	}
	if (value === 'enabled') {
		if (efforts.length > 0) {
			throw new Error(`${owner}: reasoningDefault names the effort where the model has efforts`);
		}
		return;
	}
	if (!efforts.includes(value)) {
		throw new Error(`${owner}: reasoningDefault ${value} is not one of its reasoning efforts`);
	}
}

// What a deployment serves: facts that hold on all its routes, its prices among them, and for
// each route the facts that combine the route with the model and deployment, such as the hosted
// tools that the route runs for it, with their call prices. Facts of the route alone, such as its
// interface, stay on the route. A capability needs the route, the model and the deployment.
function servedFacts(graph, model, deployment, hosting) {
	const window = deployment.contextWindowTokens ?? model.contextWindowTokens;
	const maxInputTokens = Math.min(deployment.maxInputTokens ?? model.maxInputTokens, window);
	const maxOutputTokens = deployment.maxOutputTokens ?? model.maxOutputTokens;
	const reasoningEfforts = deployment.reasoningEfforts ?? model.reasoningEfforts;
	const routes = {};
	for (const routeId of [...deployment.routeIds].sort()) {
		const route = graph.routes[routeId];
		// Every request on a route reaches the provider's API, converted or not, so a model's
		// shorter effort list for that API applies there.
		const interfaceEfforts = model.reasoningEffortsByInterface[route.interface];
		// What the deployment states replaces what its route and its model do, and where both of these
		// state a retention, the longer one holds.
		const inherited = withModelRetention(route.dataHandling, model);
		const own = mergeFacts(
			selectedDataHandling(graph, route.providerId, hosting, deployment, inherited),
			deployment.dataHandling
		);
		const dataHandling = mergeFacts(inherited, own);
		// Only Anthropic runs code execution for Claude, and only Anthropic runs a web tool's or the
		// MCP connector's versions after the basic one, so a deployment that another company hosts on
		// a route that both serve, as Azure does, offers no code execution and runs the first version
		// that the route lists.
		// Reviewed 2026-12-04: https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry
		// and https://docs.cloud.google.com/gemini/platform/models/partner-models/claude/web-search
		const versions = (offer) =>
			offer.versions && hosting !== 'anthropic' ? offer.versions.slice(0, 1) : offer.versions;
		const { completionWindow, deploymentType, inferenceGeo, modelFormat } = deployment.upstream;
		const runsTools =
			deployment.hostedTools !== false &&
			!(route.providerId === 'openai' && inferenceGeo && !OPENAI_TOOL_REGIONS.has(inferenceGeo));
		const forType = ({ deploymentTypes }) => deploymentTypes?.[deploymentType];
		const offers = Object.entries(route.hostedTools).filter(
			([tool, offer]) =>
				runsTools &&
				deployment.hostedTools?.[tool] !== false &&
				forType(offer) !== false &&
				!(tool === 'code_interpreter' && route.interface === 'messages' && hosting !== 'anthropic')
		);
		// What the upstream fields and the tools decide about a capability. A background request does
		// not stream. Azure serves the models of every author on one API, where only those of OpenAI's
		// format take custom tools (capture openai/custom-tools), and on Chat Completions only they do
		// not see an image in a tool message (capture openai/tool-result-attachments). Claude's programs
		// are the code of its code execution. Bedrock's runtime endpoint has no async tools in GovCloud.
		// Reviewed 2026-12-30:
		// https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools
		const lacks = {
			streaming: completionWindow !== undefined,
			customTools: modelFormat && modelFormat !== 'OpenAI',
			toolResultImages: route.interface === 'chat_completions' && modelFormat === 'OpenAI',
			programmaticToolCalling:
				route.interface === 'messages' && !offers.some(([tool]) => tool === 'code_interpreter'),
			asyncTools: routeId === 'aws-bedrock-runtime-messages' && inferenceGeo.startsWith('us-gov')
		};
		routes[routeId] = withoutUnusable(
			{
				accountOptions: reachingOptions(
					graph.providers[route.providerId],
					routeId,
					model,
					deployment,
					hosting,
					dataHandling,
					own
				),
				capabilities: Object.fromEntries(
					capabilityNames.map((name) => [
						name,
						route.capabilities[name] &&
							(model.capabilities[name] ?? !rareCapabilities.has(name)) &&
							deployment.capabilities?.[name] !== false &&
							!lacks[name]
					])
				),
				dataHandling: Object.fromEntries(
					dataHandlingFields.map((field) => [field, dataHandling[field]])
				),
				hipaaExcludes: dataHandling.certifications.includes('hipaa-eligible')
					? [...route.hipaaExcludes]
					: [],
				documentFormats: Object.fromEntries(
					['extensions', 'mediaTypes'].map((field) => [
						field,
						route.documentFormats[field].filter(
							(format) => deployment.documentFormats?.[field].includes(format) ?? true
						)
					])
				),
				hostedTools: Object.fromEntries(
					offers.map(([tool, offer]) => [
						tool,
						{
							...(offer.versions && { versions: versions(offer) }),
							// A deployment can state certifications of its own, so a tool keeps those of them
							// that its list names, and no certification covers a remote MCP server.
							dataHandling: toolFacts(
								tool === 'mcp' ? unknownDestination : offer.dataHandling,
								dataHandling.certifications
							),
							pricing: forType(offer)?.pricing ?? offer.pricing ?? {},
							...(offer.unreportedCharges && { unreportedCharges: true })
						}
					])
				),
				inputLimits: narrowestInputLimits(
					route.inputLimits,
					model.inputLimits,
					deployment.inputLimits ?? {}
				),
				inputModalities: (deployment.inputModalities ?? model.inputModalities).filter((modality) =>
					route.inputModalities.includes(modality)
				),
				sampling: Object.fromEntries(
					samplingNames.map((name) => [
						name,
						route.sampling[name] &&
							model.sampling[name] !== false &&
							deployment.sampling?.[name] !== false
					])
				),
				reasoningEfforts: reasoningEfforts.filter(
					(effort) => !interfaceEfforts || interfaceEfforts.includes(effort)
				)
			},
			offers.length > 0
		);
	}
	// A deployment whose routes cache no prompts has no shortest cached prompt.
	const cachesPrompts = Object.values(routes).some(
		(route) => route.capabilities.implicitPromptCaching || route.capabilities.explicitPromptCaching
	);
	return {
		// No turn fills more of the window than its input and output limits allow together.
		contextWindowTokens: Math.min(window, maxInputTokens + maxOutputTokens),
		maxInputTokens,
		maxOutputTokens,
		outputModalities: [...(deployment.outputModalities ?? model.outputModalities)],
		pricing: deployment.pricing,
		...(deployment.localPricing && { localPricing: deployment.localPricing }),
		promptCacheMinimumTokens: !cachesPrompts
			? null
			: deployment.promptCacheMinimumTokens === undefined
				? model.promptCacheMinimumTokens
				: deployment.promptCacheMinimumTokens,
		reasoning: deployment.reasoning ?? model.reasoning,
		reasoningDefault:
			deployment.reasoningDefault === undefined
				? model.reasoningDefault
				: deployment.reasoningDefault,
		reasoningMaxTokens:
			deployment.reasoningMaxTokens === undefined
				? model.reasoningMaxTokens
				: deployment.reasoningMaxTokens,
		routes
	};
}

/**
 * What a deployment serves, with its terms once: how a request's content is handled, what its
 * agreement leaves out, and which account options change that. One offer has one price and one set
 * of terms, whichever of its APIs a request uses, so its routes never differ in them.
 */
function withTerms(deploymentId, { routes, ...served }) {
	const [[firstId, { accountOptions, dataHandling, hipaaExcludes }], ...others] =
		Object.entries(routes);
	for (const [routeId, route] of others)
		for (const [field, value] of Object.entries({ accountOptions, dataHandling, hipaaExcludes }))
			if (!same(route[field], value))
				throw new Error(
					`${deploymentId}: ${firstId} and ${routeId} differ in ${field}, so state what holds on both or list one of them`
				);
	return {
		...served,
		accountOptions,
		dataHandling,
		...(hipaaExcludes.length > 0 && { hipaaExcludes }),
		routes: Object.fromEntries(
			Object.entries(routes).map(
				([
					routeId,
					{ accountOptions: _options, dataHandling: _handling, hipaaExcludes: _excludes, ...route }
				]) => [routeId, route]
			)
		)
	};
}

// The price of a hosted tool names only call meters of that tool.
function validateToolPricing(owner, tool, pricing) {
	for (const meter of Object.keys(pricing))
		if (!hostedToolMeters[tool].includes(meter))
			throw new Error(`${owner}: ${tool} has no call meter ${meter}`);
}

// A route's hosted tools, each with only its own call meters and places that locations lists. Each
// deployment of the route runs those that it does not take away.
function compileHostedTools(routeId, routeInterface, source, places, companies, certifications) {
	return Object.fromEntries(
		Object.entries(source ?? {}).map(([tool, offer]) => {
			const owner = `${routeId}.hostedTools.${tool}`;
			if (!Object.hasOwn(hostedToolMeters, tool)) throw new Error(`${owner}: unknown tool`);
			// Claude's API names a tool's version in its type and the MCP connector's version in the
			// anthropic-beta header, and its hostings run different versions, so each such offer lists
			// those that it runs, oldest first.
			const versionPrefix =
				routeInterface === 'messages' &&
				{
					web_search: 'web_search_',
					web_fetch: 'web_fetch_',
					code_interpreter: 'code_execution_',
					mcp: 'mcp-client-'
				}[tool];
			if (Boolean(versionPrefix) !== Boolean(offer.versions))
				throw new Error(
					`${owner}: ${versionPrefix ? 'list the versions that it runs' : "only Claude's tools list versions"}`
				);
			if (
				offer.versions?.some(
					(version, at) =>
						!version.startsWith(versionPrefix) || (at > 0 && version <= offer.versions[at - 1])
				)
			)
				throw new Error(`${owner}: list each of its versions once, oldest first`);
			validateToolPricing(owner, tool, offer.pricing ?? {});
			for (const [type, differs] of Object.entries(offer.deploymentTypes ?? {})) {
				if (differs === false) continue;
				validateToolPricing(`${owner}.deploymentTypes.${type}`, tool, differs.pricing);
				if (same(differs.pricing, offer.pricing))
					throw new Error(`${owner}.deploymentTypes.${type} repeats the price of the tool`);
			}
			if (tool === 'mcp' && offer.dataHandling)
				throw new Error(`${owner} states no dataHandling, because the request names its server`);
			const { processingLocation, storageLocation } = offer.dataHandling ?? {};
			for (const location of [processingLocation, storageLocation]) {
				if (location !== undefined && !isLocation(places, location)) {
					throw new Error(`${owner}: dataHandling names a place that locations does not list`);
				}
			}
			if (offer.dataHandling?.sharedWith)
				validateSharedWith(owner, offer.dataHandling.sharedWith, companies);
			const covering = offer.dataHandling?.certifications;
			if (covering) {
				if (covering.length > 0)
					validateCanonicalList(covering, certificationRanks, `${owner}.certifications`);
				if (covering.some((id) => !certifications.includes(id)))
					throw new Error(`${owner}: certifications names an entry that its route does not list`);
				if (covering.length === certifications.length)
					throw new Error(
						`${owner}: certifications lists every entry of its route, so leave it out`
					);
			}
			return [
				tool,
				{
					...(offer.versions && { versions: [...offer.versions] }),
					...(offer.pricing && { pricing: offer.pricing }),
					...(offer.deploymentTypes && { deploymentTypes: offer.deploymentTypes }),
					dataHandling: toolFacts(
						tool === 'mcp' ? unknownDestination : (offer.dataHandling ?? {}),
						certifications
					),
					...(offer.unreportedCharges && { unreportedCharges: true })
				}
			];
		})
	);
}

// A deployment may only narrow what its model and routes offer, except the output limit of one
// that another company than the model's author runs: the model's limit is the one of its
// author's API, and another company's server may take more, up to the context window, as Google's
// does for DeepSeek and for Muse Ember.
function validateServedFacts(
	graph,
	deploymentId,
	model,
	deployment,
	served,
	hosting,
	anthropicWire,
	places,
	companies
) {
	if (served.contextWindowTokens > model.contextWindowTokens) {
		throw new Error(`${deploymentId}: context limit may only narrow the model limit`);
	}
	if (
		served.maxOutputTokens > model.maxOutputTokens &&
		hosting !== 'unknown' &&
		hosting === graph.authors[model.authorId].companyId
	) {
		throw new Error(`${deploymentId}: output limit may only narrow the limit of its author's API`);
	}
	if (served.maxOutputTokens > served.contextWindowTokens) {
		throw new Error(`${deploymentId}: output limit must fit inside the context window`);
	}
	if (served.maxInputTokens > model.maxInputTokens) {
		throw new Error(`${deploymentId}: input limit may only narrow the model limit`);
	}
	for (const field of ['inputModalities', 'outputModalities']) {
		if (!deployment[field]) continue;
		validateCanonicalList(deployment[field], canonicalModalityRanks, `${deploymentId}: ${field}`);
		for (const modality of deployment[field]) {
			if (!model[field].includes(modality)) {
				throw new Error(`${deploymentId}.${field} may only remove a modality`);
			}
		}
	}
	for (const tool of Object.keys(deployment.hostedTools ?? {}))
		if (!Object.hasOwn(hostedToolMeters, tool))
			throw new Error(`${deploymentId}.hostedTools.${tool}: unknown tool`);
	// A tool that a route gains later would reach a deployment that only lists the others.
	const offered = deployment.routeIds.flatMap((routeId) =>
		Object.keys(graph.routes[routeId].hostedTools)
	);
	if (offered.length > 0 && offered.every((tool) => deployment.hostedTools?.[tool] === false))
		throw new Error(`${deploymentId}: write hostedTools: false, because it runs no hosted tool`);
	if (deployment.documentFormats) {
		const owner = deploymentId;
		validateDocumentFormats(deployment.documentFormats, owner);
		for (const [field, formats] of Object.entries(deployment.documentFormats)) {
			const read = deployment.routeIds.flatMap(
				(routeId) => graph.routes[routeId].documentFormats[field]
			);
			if (formats.some((format) => !read.includes(format))) {
				throw new Error(`${owner}.documentFormats.${field} may only remove a format`);
			}
		}
		for (const [routeId, route] of Object.entries(served.routes)) {
			validateDocumentFormats(route.documentFormats, `${deploymentId} on ${routeId}`);
		}
	}
	// A provider decides whether its deployment always reasons, never reasons or lets the request
	// choose, as a host's chat template can let a request turn off reasoning that the model's author
	// always uses. No provider gives reasoning to a model that has none.
	if (deployment.reasoning !== undefined && model.reasoning === 'unsupported') {
		throw new Error(`${deploymentId}.reasoning gives reasoning to a model without it`);
	}
	if (deployment.reasoning === model.reasoning) {
		throw new Error(`${deploymentId}.reasoning does not change what the deployment serves`);
	}
	if (
		served.reasoning === 'unsupported' &&
		((deployment.reasoningEfforts ?? model.reasoningEfforts).length > 0 ||
			served.reasoningMaxTokens !== null)
	) {
		throw new Error(`${deploymentId}: unsupported reasoning cannot expose controls`);
	}
	for (const [name, value] of Object.entries(deployment.capabilities ?? {})) {
		if (!capabilityNames.includes(name) || value !== false) {
			throw new Error(`${deploymentId}.capabilities.${name} may only remove a capability`);
		}
	}
	validateSamplingRemovals(deploymentId, deployment.sampling);
	validateInputLimits(deploymentId, deployment.inputLimits ?? {});
	validateReasoningDefault(
		deploymentId,
		served.reasoningDefault,
		served.reasoning,
		deployment.reasoningEfforts ?? model.reasoningEfforts
	);
	if (
		deployment.promptCacheMinimumTokens !== undefined &&
		served.promptCacheMinimumTokens === null &&
		deployment.promptCacheMinimumTokens !== null
	) {
		throw new Error(
			`${deploymentId}: a deployment that caches no prompts has no promptCacheMinimumTokens`
		);
	}
	if (deployment.reasoningEfforts) {
		let previousRank = -1;
		for (const effort of deployment.reasoningEfforts) {
			const rank = canonicalEffortRanks.get(effort);
			if (rank === undefined || rank <= previousRank) {
				throw new Error(
					`${deploymentId}: reasoning efforts must use canonical order without repeats`
				);
			}
			previousRank = rank;
			if (!model.reasoningEfforts.includes(effort)) {
				throw new Error(`${deploymentId}: reasoning effort ${effort} is absent from the model`);
			}
		}
	}
	// A route narrows the efforts to its interface's, and must keep one of a deployment that has
	// some; only [] on the deployment says that it takes none.
	if ((deployment.reasoningEfforts ?? model.reasoningEfforts).length > 0) {
		for (const [routeId, route] of Object.entries(served.routes)) {
			if (route.reasoningEfforts.length === 0) {
				throw new Error(`${deploymentId}: ${routeId} serves none of its reasoning efforts`);
			}
		}
	}
	const reasoningMaxTokens = served.reasoningMaxTokens;
	if (reasoningMaxTokens && deployment.reasoningMaxTokens) {
		if (!model.reasoningMaxTokens) {
			throw new Error(
				`${deploymentId}: cannot enable a model-unsupported manual reasoning token limit`
			);
		}
		if (reasoningMaxTokens.minimum < model.reasoningMaxTokens.minimum) {
			throw new Error(`${deploymentId}: cannot lower the model manual reasoning token minimum`);
		}
		if (reasoningMaxTokens.maximum > model.reasoningMaxTokens.maximum) {
			throw new Error(`${deploymentId}: cannot raise the model manual reasoning token maximum`);
		}
	}
	if (
		reasoningMaxTokens &&
		(!anthropicWire ||
			reasoningMaxTokens.minimum > reasoningMaxTokens.maximum ||
			reasoningMaxTokens.maximum >= served.maxOutputTokens)
	) {
		throw new Error(`${deploymentId}: invalid manual reasoning token limit`);
	}
	for (const [routeId, route] of Object.entries(served.routes)) {
		validateDataHandling(`${deploymentId} on ${routeId}`, route.dataHandling, places, companies);
		const { providerId } = graph.routes[routeId];
		for (const option of graph.providers[providerId].accountOptions)
			if (
				option.routes.includes(routeId) &&
				isUnderModelRetention(model, option) &&
				model.accountOptions[option.id] === undefined
			)
				throw new Error(
					`${deployment.modelId}.accountOptions must say whether ${option.id} of ${providerId}, which keeps content for ${option.dataHandling.retentionDays} days, reaches the model, whose developer requires ${model.minimumRetentionDays}`
				);
		for (const [tool, offer] of Object.entries(graph.routes[routeId].hostedTools)) {
			for (const meter of Object.keys(deployment.pricing ?? {})) {
				if (offer.pricing?.[meter]) {
					throw new Error(
						`${deploymentId}.pricing.${meter} repeats the ${tool} price of route ${routeId}`
					);
				}
			}
		}
		// OpenAI gives the model each page of a PDF as an image beside its text, so only a model that
		// takes images reads a PDF there (https://developers.openai.com/api/docs/guides/file-inputs).
		if (
			graph.routes[routeId].providerId === 'openai' &&
			route.documentFormats.mediaTypes.includes('application/pdf') &&
			!route.inputModalities.includes('image')
		)
			throw new Error(
				`${deploymentId} on ${routeId}: OpenAI reads a PDF only for a model that takes images`
			);
		// Only OpenAI's Responses API has cached searches, hosted shells and image generation. Claude's
		// wire also runs remote MCP and code, and Gemini's generateContent also runs file search and code.
		const geminiWire = graph.routes[routeId].interface === 'generate_content';
		for (const tool of ['web_search_cached', 'file_search', 'shell', 'image_generation']) {
			if (anthropicWire && route.hostedTools[tool]) {
				throw new Error(`${deploymentId} on ${routeId}: Claude's wire has no ${tool}`);
			}
		}
		for (const tool of ['web_search_cached', 'mcp', 'shell', 'image_generation']) {
			if (geminiWire && route.hostedTools[tool]) {
				throw new Error(`${deploymentId} on ${routeId}: Gemini's wire has no ${tool}`);
			}
		}
		for (const tool of ['enterprise_web_search', 'google_maps', 'vertex_ai_search']) {
			if (!geminiWire && route.hostedTools[tool]) {
				throw new Error(`${deploymentId} on ${routeId}: only Gemini's wire has ${tool}`);
			}
		}
		// Each wire charges a search on its own meters, and Azure on its own for OpenAI's wire, so an
		// offer must price exactly those, and no call bills at zero. Google bills no call of a file
		// search, only the tokens that it found.
		const azureWire = graph.routes[routeId].providerId === 'azure';
		const searchMeters = anthropicWire
			? anthropicWebSearchMeters
			: geminiWire
				? googleSearchMeters
				: azureWire
					? azureWebSearchMeters
					: openaiWebSearchMeters;
		for (const [tool, required] of [
			['web_search', searchMeters],
			['web_search_cached', azureWire ? azureWebSearchMeters : openaiCachedSearchMeters],
			['enterprise_web_search', googleEnterpriseSearchMeters],
			['google_maps', googleMapsMeters],
			['vertex_ai_search', googleDataStoreSearchMeters],
			['file_search', geminiWire ? [] : openaiFileSearchMeters]
		]) {
			const offer = route.hostedTools[tool];
			if (offer && !same(Object.keys(offer.pricing).sort(), [...required].sort())) {
				throw new Error(
					`${deploymentId} on ${routeId}: ${tool} ${required.length ? `needs exactly the meters ${required.join(', ')}` : 'bills no calls'}`
				);
			}
		}
	}
	const prices = served.pricing ?? served.localPricing?.pricing ?? {};
	if (Object.keys(prices).length === 0) return;
	// A cached token costs its own price, which the gateway requires of a route that caches, and a
	// deployment whose routes cache nothing has no cached token to price.
	const caches = Object.values(served.routes).some(
		(route) => route.capabilities.implicitPromptCaching || route.capabilities.explicitPromptCaching
	);
	if (caches !== Object.hasOwn(prices, 'cached_input_tokens')) {
		throw new Error(
			caches
				? `${deploymentId} caches prompts, so it prices cached_input_tokens`
				: `${deploymentId}.pricing.cached_input_tokens prices a cache that no route of it has`
		);
	}
	for (const [meter, rates] of Object.entries(prices)) {
		for (const rate of Object.keys(rates)) {
			const cutoff = /^per_1m_tokens_context_gt_([1-9][0-9]*)k$/.exec(rate)?.[1];
			if (cutoff && Number(cutoff) * 1000 >= served.maxInputTokens) {
				throw new Error(`${deploymentId}.pricing.${meter}.${rate} must be below the input limit`);
			}
		}
	}
}

// The facts that a deployment states in place of what its model, its routes and its upstream fields
// give it, and of these the ones that hold a fact for each key.
const inheritedFields = [
	'accountOptions',
	'capabilities',
	'contextWindowTokens',
	'dataHandling',
	'documentFormats',
	'hostedTools',
	'inputLimits',
	'inputModalities',
	'maxInputTokens',
	'maxOutputTokens',
	'outputModalities',
	'promptCacheMinimumTokens',
	'reasoning',
	'reasoningDefault',
	'reasoningEfforts',
	'reasoningMaxTokens',
	'sampling'
];
const keyedFields = new Set([
	'accountOptions',
	'capabilities',
	'dataHandling',
	'hostedTools',
	'sampling'
]);

/** The inherited facts that a deployment states, each as its path and its value. */
function statedFacts(deployment) {
	return inheritedFields.flatMap((field) => {
		const value = deployment[field];
		if (value === undefined) return [];
		if (keyedFields.has(field) && value !== false)
			return Object.entries(value).map(([key, fact]) => ({ path: [field, key], value: fact }));
		if (field !== 'inputLimits') return [{ path: [field], value }];
		return Object.entries(value).flatMap(([kind, limit]) =>
			requestLimitFields.includes(kind)
				? [{ path: [field, kind], value: limit }]
				: Object.entries(limit).map(([name, fact]) => ({ path: [field, kind, name], value: fact }))
		);
	});
}

/** Whether a deployment serves the same with the value at the path of its facts, or without one. */
function servesTheSame(graph, { deployment, hosting, served }, path, value) {
	const changed = { ...deployment };
	let target = changed;
	for (const key of path.slice(0, -1)) target = target[key] = { ...target[key] };
	if (value === undefined) delete target[path.at(-1)];
	else target[path.at(-1)] = value;
	return same(servedFacts(graph, graph.models[deployment.modelId], changed, hosting), served);
}

/**
 * Throws unless a file of deployments, which `deployments` lists with what each serves, states each
 * inherited fact once and for a reason: a fact changes what its deployment serves, so the source
 * never states a value that the model, a route or the upstream fields already set, and one that
 * holds for all of the deployments stands in shared, where it changes what at least one serves.
 */
function validateStatedFacts(graph, file, deployments) {
	const statements = new Map();
	for (const [id, { deployment }] of deployments)
		for (const { path, value } of statedFacts(deployment)) {
			const key = canonicalJson([path, value]);
			if (!statements.has(key)) statements.set(key, { path, value, ids: new Set() });
			statements.get(key).ids.add(id);
		}
	for (const { path, value, ids } of statements.values()) {
		const fact = path.join('.');
		const stating = deployments.filter(([id]) => ids.has(id));
		const others = deployments.filter(([id]) => !ids.has(id));
		const idle = stating.filter(([, record]) => servesTheSame(graph, record, path));
		if (deployments.length > 1 && others.length === 0) {
			if (idle.length === stating.length)
				throw new Error(`${file}: shared.${fact} does not change what a deployment serves`);
			continue;
		}
		if (idle.length > 0)
			throw new Error(`${idle[0][0]}.${fact} does not change what the deployment serves`);
		if (
			stating.length > 1 &&
			others.every(([, record]) => servesTheSame(graph, record, path, value))
		)
			throw new Error(
				`${file}: ${fact} of ${[...ids].join(' and ')} holds for every deployment, so state it once in shared`
			);
	}
}

// A model's serving values, such as its output limit and reasoning controls, are what its
// deployments serve unless they state their own, so each is one that a deployment keeps: a value
// that every deployment replaces would show on the model's page while no request could get it. Its
// window, its modalities and whether it reasons describe the model itself, which a provider can
// narrow, and what it lacks everywhere also holds for a route that offers it later.
function rejectUnservedModelFacts(graph, modelId, model, deployments) {
	const stated = {
		maxInputTokens: model.maxInputTokens !== model.contextWindowTokens,
		maxOutputTokens: true,
		reasoningEfforts: model.reasoningEfforts.length > 0,
		reasoningMaxTokens: model.reasoningMaxTokens !== null,
		reasoningDefault: model.reasoningDefault !== null
	};
	for (const [field, kept] of Object.entries(stated)) {
		if (kept && deployments.every(({ deployment }) => deployment[field] !== undefined))
			throw new Error(`${modelId}.${field} is replaced by each of its deployments`);
	}
	// A closed model's window, output and reasoning are what its author's own API serves, their only
	// source, so where the catalog lists the author's deployments, the widest of them states each. A
	// host of open weights can serve less than the model card states, as hosts serve 262,144 tokens
	// of Qwen's 1,010,000.
	const author = graph.authors[model.authorId].companyId;
	const own = deployments.filter(({ hosting }) => hosting === author);
	if (!model.openWeights && own.length > 0) {
		const widest = Math.max(...own.map(({ served }) => served.contextWindowTokens));
		if (widest !== model.contextWindowTokens)
			throw new Error(
				`${modelId}.contextWindowTokens is ${model.contextWindowTokens}, but its author's deployments serve at most ${widest}`
			);
		const outputs = new Set(own.flatMap(({ served }) => served.outputModalities));
		const unserved = model.outputModalities.filter((modality) => !outputs.has(modality));
		if (unserved.length > 0)
			throw new Error(
				`${modelId}.outputModalities lists ${unserved.join(', ')}, which none of its author's deployments serves`
			);
		if (!own.some(({ served }) => served.reasoning === model.reasoning))
			throw new Error(
				`${modelId}.reasoning is ${model.reasoning}, which none of its author's deployments serves`
			);
	}
	const changesNothing = (facts) =>
		deployments.every(({ deployment, hosting, served }) =>
			same(servedFacts(graph, { ...model, ...facts }, deployment, hosting), served)
		);
	if (model.promptCacheMinimumTokens !== null && changesNothing({ promptCacheMinimumTokens: null }))
		throw new Error(
			`${modelId}.promptCacheMinimumTokens is a minimum that none of its deployments keeps`
		);
	// The model says which account options reach it only where the option or its own retention would
	// otherwise decide the opposite, or where the build asks it to.
	for (const id of Object.keys(model.accountOptions)) {
		const { [id]: _answer, ...accountOptions } = model.accountOptions;
		const asked = deployments.some(({ deployment }) =>
			deployment.routeIds.some((routeId) =>
				graph.providers[graph.routes[routeId].providerId].accountOptions.some(
					(option) =>
						option.id === id &&
						option.routes.includes(routeId) &&
						isUnderModelRetention(model, option)
				)
			)
		);
		if (!asked && changesNothing({ accountOptions }))
			throw new Error(`${modelId}.accountOptions.${id} changes none of its deployments`);
	}
}

// A model states nothing that its own content and tools rule out already.
function rejectImpliedModelFacts(modelId, model) {
	const images = model.inputModalities.includes('image');
	const implied = [
		model.capabilities.functionCalling === false &&
			model.capabilities.parallelFunctionCalling === false &&
			'capabilities.parallelFunctionCalling',
		!images && model.capabilities.toolResultImages === false && 'capabilities.toolResultImages',
		!images && model.inputLimits.images && 'inputLimits.images',
		!model.inputModalities.includes('audio') && model.inputLimits.audio && 'inputLimits.audio',
		!model.inputModalities.includes('video') && model.inputLimits.video && 'inputLimits.video'
	].filter(Boolean);
	if (implied.length > 0)
		throw new Error(
			`${modelId}: ${implied.join(', ')} follows from its other facts, so leave it out`
		);
}

function validateDocumentFormats(value, owner) {
	if (!isPlainObject(value) || Object.keys(value).sort().join(',') !== 'extensions,mediaTypes') {
		throw new Error(`${owner}: documentFormats requires extensions and mediaTypes`);
	}
	for (const [field, pattern] of [
		['extensions', /^\.[a-z0-9][a-z0-9._+-]*$/],
		['mediaTypes', /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/]
	]) {
		const values = value[field];
		if (
			!Array.isArray(values) ||
			values.some(
				(entry, i) =>
					typeof entry !== 'string' || !pattern.test(entry) || (i > 0 && values[i - 1] >= entry)
			)
		) {
			throw new Error(`${owner}: documentFormats.${field} must be sorted, unique and lowercase`);
		}
	}
	if (value.mediaTypes.length === 0 && value.extensions.length !== 0) {
		throw new Error(`${owner}: documentFormats.extensions require documentFormats.mediaTypes`);
	}
}

/**
 * The catalog: the locations, the base graph, a schedule entry for each instant at which a period
 * starts or ends, and the period index.
 */
export function buildCatalog(source) {
	for (const [kind, nodes] of Object.entries(source.graph)) {
		for (const id of Object.keys(nodes)) validateNodeId(id, kind);
	}
	const locations = compileLocations(source.locations);
	const places = placeIndex(locations);
	const companies = source.companies;
	requireDistinctNames('company', companies);
	requireDistinctNames('location', locations);
	const { base, states, periods } = periodStates(source.graph);
	const compiled = compileGraph(base, places, companies);
	const schedule = [];
	const ofModel = Map.groupBy(Object.keys(base.deployments), (id) => base.deployments[id].modelId);
	// The state that each date brings forward. Copies of all deployments for every date would cost
	// more than what the dates change.
	const deployments = { ...compiled.graph.deployments };
	const sources = { ...base.deployments };
	const servedDeployments = new Map(compiled.servedDeployments);
	const stateOf = (part) => ({
		...part,
		source: { ...part.source, deployments: sources },
		graph: { ...part.graph, deployments },
		servedDeployments
	});
	let current = stateOf(compiled);
	for (const { start, changed: source } of states) {
		const part = reachedPart(current.source, source, ofModel);
		const next = compileGraph(part, places, companies, current);
		const changed = changedNodes(current.graph, next.graph);
		// A record has one answer for every date to whether Stogas serves it, because its part does. A
		// period that makes a price known or unknown would give it another.
		for (const [id, deployment] of Object.entries(changed.deployments ?? {}))
			if (STOGAS_MODES.some((mode) => deployment[mode] !== compiled.graph.deployments[id][mode]))
				throw new Error(`${id}: a period changes from ${start} on whether Stogas can serve it`);
		// A period can change a source fact that every record which reads it replaces.
		if (Object.keys(changed).length) schedule.push({ start, graph: changed });
		Object.assign(deployments, next.graph.deployments);
		Object.assign(sources, next.source.deployments);
		for (const [id, served] of next.servedDeployments) servedDeployments.set(id, served);
		current = stateOf(next);
	}
	const graphs = [compiled.graph, ...schedule.map(({ graph }) => graph)];
	requireNamedCompanies(companies, graphs);
	requireNamedPlaces(locations, graphs);
	return { locations, companies, graph: compiled.graph, schedule, periods };
}

function validateAliasCount(aliases, kind, id) {
	if (aliases.length > maxAliasesPerNode)
		throw new Error(`${kind} ${id}: select at most ${maxAliasesPerNode} aliases`);
}

/** Throws unless a name finds one of the records however it is spelled, as requests and pages do. */
function requireDistinctNames(kind, records) {
	const owners = new Map();
	for (const [id, { aliases = [] }] of Object.entries(records)) {
		validateAliasCount(aliases, kind, id);
		for (const name of [id, ...aliases]) {
			if (name.trim() !== name || name.includes('/'))
				throw new Error(`${kind} ${id}: name ${name} is not canonical`);
			const owner = owners.get(selectorKey(name));
			if (owner) throw new Error(`${kind} name ${name} belongs to both ${owner} and ${id}`);
			owners.set(selectorKey(name), id);
		}
	}
}

/**
 * Throws unless a record names each company, in the base graph or a dated state: as the company
 * of an author or a provider, as a hosting, or as one that requests are shared with. `graphs` are
 * the base graph and what each dated state changes.
 */
function requireNamedCompanies(companies, graphs) {
	const named = new Set();
	for (const graph of graphs) {
		const records = (kind) => Object.values(graph[kind] ?? {});
		for (const kind of ['authors', 'providers'])
			for (const { companyId } of records(kind)) named.add(companyId);
		for (const { accountOptions } of records('providers'))
			for (const { dataHandling } of accountOptions)
				for (const company of dataHandling.sharedWith ?? []) named.add(company);
		for (const { hostedTools } of records('routes'))
			for (const { dataHandling } of Object.values(hostedTools))
				for (const company of dataHandling.sharedWith ?? []) named.add(company);
		for (const { hosting, dataHandling } of records('deployments'))
			for (const company of [hosting, ...dataHandling.sharedWith]) named.add(company);
	}
	for (const id of Object.keys(companies))
		if (!named.has(id)) throw new Error(`Company ${id}: no record names it, so remove it`);
}

const PLACE_FIELDS = new Set(['accountLocations', 'processingLocation', 'storageLocation']);

/**
 * Throws unless a record names each subdivision, in the base graph or a dated state, as written or
 * as its upstream fields decide, and unless each cloud region's provider is a provider. The catalog
 * lists every country and every cloud region that a provider's region lists name, because a policy
 * can name one before a deployment runs there and must keep it after the last one leaves. ISO
 * 3166-2 has thousands of subdivisions, so the catalog lists only those that a data handling or
 * account location names. `graphs` are the base graph and what each dated state changes, which is
 * never which providers there are.
 */
function requireNamedPlaces(locations, graphs) {
	const named = new Set();
	const visit = (value) => {
		if (Array.isArray(value)) for (const item of value) visit(item);
		else if (value && typeof value === 'object')
			for (const [key, item] of Object.entries(value)) {
				if (PLACE_FIELDS.has(key)) for (const place of [item].flat()) named.add(place);
				else visit(item);
			}
	};
	for (const graph of graphs) visit(graph);
	for (const [id, { kind, provider }] of Object.entries(locations)) {
		if (kind === 'subdivision' && !named.has(id))
			throw new Error(`Location ${id}: no record names it, so remove it`);
		if (kind === CLOUD_REGION && !Object.hasOwn(graphs[0].providers, provider))
			throw new Error(`Location ${id}: ${provider} is not a provider`);
	}
}

const REGION_KINDS = ['continent', 'region', 'union'];
const CLOUD_REGION = 'cloud_region';
const COUNTRY_ID = /^[A-Z]{2}$/;
const SUBDIVISION_ID = /^[A-Z]{2}-/;

/**
 * The locations in order, each with the places that directly contain it. A continent, region or
 * union lists the countries that it covers, and the rest follows from those lists: a country lies
 * in each smallest region that lists it, a region in each smallest region that lists all of its
 * countries and more, and a subdivision in the country of its code. A place that no region holds
 * lies in world. Deriving the parents keeps each region's containment true of all its countries,
 * and not only of the countries that the catalog happens to list. A cloud region is one provider's
 * data center region, which names the country that it lies in, since nothing else says so.
 */
function compileLocations(source) {
	const entries = Object.entries(source ?? {}).sort(([left], [right]) =>
		left < right ? -1 : left > right ? 1 : 0
	);
	const regions = new Map();
	for (const [id, location] of entries) {
		if (!isPlaceId(id)) throw new Error(`Location ${JSON.stringify(id)} has an invalid ID`);
		// world, countries and subdivisions have IDs of their own form; other places are continents,
		// regions and unions, which only their kind tells apart.
		const { kind, countries } = location;
		if (Object.hasOwn(location, 'parentIds'))
			throw new Error(
				`Location ${id}: the places that contain it follow from the countries that regions list, so it lists no parentIds`
			);
		if ((kind === CLOUD_REGION) !== (location.provider !== undefined || location.in !== undefined))
			throw new Error(
				`Location ${id}: a cloud region names its provider and the country it lies in, and no other place does`
			);
		if (kind === CLOUD_REGION) {
			// The provider's ID starts the region's, so that two providers' regions never share one.
			if (!id.startsWith(`${location.provider}-`))
				throw new Error(
					`Location ${id}: a cloud region's ID is its provider's ID and then the provider's code for the region`
				);
			if (!COUNTRY_ID.test(location.in) || !Object.hasOwn(source, location.in))
				throw new Error(`Location ${id}: a cloud region lies in a country that locations lists`);
			if (countries !== undefined)
				throw new Error(
					`Location ${id}: a continent, region or union lists its countries, and no other place does`
				);
			continue;
		}
		const expected =
			id === WORLD
				? 'world'
				: COUNTRY_ID.test(id)
					? 'country'
					: SUBDIVISION_ID.test(id)
						? 'subdivision'
						: null;
		if (expected ? kind !== expected : !REGION_KINDS.includes(/** @type {string} */ (kind)))
			throw new Error(`Location ${id}: kind ${kind} does not fit its ID`);
		if ((expected === null) !== (countries !== undefined))
			throw new Error(
				`Location ${id}: a continent, region or union lists its countries, and no other place does`
			);
		if (countries === undefined) continue;
		if (
			!Array.isArray(countries) ||
			!countries.length ||
			countries.some(
				(country, index) =>
					!COUNTRY_ID.test(country) || (index > 0 && country <= countries[index - 1])
			)
		)
			throw new Error(`Location ${id}: countries must list ISO 3166-1 codes in order, once each`);
		// Every use of a country names a place, so a region lists no country that is not one.
		const unlisted = countries.find((country) => !Object.hasOwn(source, country));
		if (unlisted)
			throw new Error(`Location ${id}: lists ${unlisted}, which locations does not list`);
		regions.set(id, new Set(countries));
	}
	const holds = (outer, inner) => [...inner].every((country) => outer.has(country));
	const locations = {};
	for (const [id, location] of entries) {
		const own = regions.get(id);
		if (location.kind === CLOUD_REGION) {
			const { in: country, ...shown } = location;
			locations[id] = { ...shown, parentIds: [country] };
			continue;
		}
		let parentIds;
		if (id === WORLD) parentIds = [];
		else if (SUBDIVISION_ID.test(id)) parentIds = [id.slice(0, 2)];
		else {
			const holders = [...regions.keys()].filter(
				(other) =>
					other !== id && (own ? holds(regions.get(other), own) : regions.get(other).has(id))
			);
			for (const other of holders)
				if (own && holds(own, regions.get(other)))
					throw new Error(`Locations ${id} and ${other} list the same countries`);
			// Of the regions that hold the place, the smallest: those that hold none of the others.
			const smallest = holders.filter(
				(holder) =>
					!holders.some(
						(other) => other !== holder && holds(regions.get(holder), regions.get(other))
					)
			);
			parentIds = smallest.length ? smallest : [WORLD];
		}
		locations[id] = { ...location, parentIds };
	}
	return locations;
}

/** The files that a build writes: the root, and each file that it names by its SHA-512. */
export function catalogArtifacts(catalog) {
	const { root, parts, chains } = partitionCatalog(catalog);
	return {
		rootJson: canonicalJson(root),
		files: new Map([...parts, chains].map(({ json, sha512 }) => [`${sha512}.json`, json]))
	};
}

/**
 * The part of a dated state that a date's changes reach: every record but the deployments, and all
 * deployments of each model that changes or that a changed record serves, because the checks compare
 * a deployment with the others of its model. A kind without a change stays the same object.
 * `ofModel` holds the IDs of each model's deployments.
 */
function reachedPart(
	{ deployments, ...source },
	{ deployments: changed = {}, ...others },
	ofModel
) {
	const models = new Set([
		...Object.keys(others.models ?? {}),
		...Object.values(changed).map(({ modelId }) => modelId)
	]);
	const reaches = (routeId) =>
		others.routes?.[routeId] ?? others.providers?.[source.routes[routeId].providerId];
	if (others.routes ?? others.providers)
		for (const [modelId, ids] of ofModel)
			if (ids.some((id) => deployments[id].routeIds.some(reaches))) models.add(modelId);
	const reached = [...models].flatMap((id) => ofModel.get(id) ?? []);
	for (const [kind, nodes] of Object.entries(others)) source[kind] = { ...source[kind], ...nodes };
	return {
		...source,
		deployments: Object.fromEntries(reached.map((id) => [id, changed[id] ?? deployments[id]]))
	};
}

/** The nodes of a state that differ from the state before it. Periods never add or remove one. */
function changedNodes(before, after) {
	const changed = {};
	for (const [kind, nodes] of Object.entries(after)) {
		if (nodes === before[kind]) continue;
		for (const [id, node] of Object.entries(nodes))
			if (node !== before[kind][id] && !same(node, before[kind][id]))
				(changed[kind] ??= {})[id] = node;
	}
	return changed;
}

// The types of group that can hold a group of each type, and how many do at most.
const groupParents = {
	family: { holders: [], most: 0 },
	generation: { holders: ['family', 'generation'], most: 1 },
	line: { holders: ['family'], most: 1 },
	checkpoints: { holders: ['family', 'generation', 'line'], most: Infinity }
};

/** A record names the groups that hold it directly, so none that holds another one it names. */
function validateDirectGroups(owner, groups, groupIds) {
	for (const groupId of groupIds) {
		const outer = ancestorGroupIds(groups, [groupId]).find(
			(id) => id !== groupId && groupIds.includes(id)
		);
		if (outer) throw new Error(`${owner}: leave out the group ${outer}, which holds ${groupId}`);
	}
}

/**
 * A model's line: its name, or an alias, without the version number. A parameter count, such as
 * 27B or A3B, is a size and stays.
 */
function modelLine(name) {
	return name
		.split(/[\s-]+/)
		.flatMap((word) => {
			if (/^(\d+(\.\d+)*[bkt]|a\d+b)$/i.test(word)) return [word.toLowerCase()];
			const rest = word.replace(/\d+(\.\d+)*$/, '');
			return rest ? [rest.toLowerCase()] : [];
		})
		.join(' ');
}

/** Adds a name of a record to those of its kind, each of which finds one however it is spelled. */
function addSelector(names, kind, selector, id) {
	if (selector.trim() !== selector || selector.includes('/')) {
		throw new Error(`${kind} ${id}: selector ${selector} is not canonical`);
	}
	const owner = names.get(selectorKey(selector));
	if (owner) throw new Error(`${selector} selects both ${owner} and ${kind}:${id}`);
	names.set(selectorKey(selector), `${kind}:${id}`);
}

/**
 * The authors, groups and models of a source graph, once their names, versions and facts agree with
 * one another and with what its deployments call the models. They read no provider and no route.
 */
function compileModels(source, companies) {
	const graph = normalizeModels(source, companies);
	orderModelGroups(graph.groups);
	for (const [id, group] of Object.entries(graph.groups)) {
		requireNode(graph.authors, group.authorId, id);
		const { holders, most } = groupParents[group.type];
		if (group.parentIds.length > most)
			throw new Error(
				most === 0
					? `Group ${id}: a family has no parent`
					: `Group ${id}: a ${group.type} has one parent, and a model that belongs to two groups names both`
			);
		if (group.parentIds.length === 0 && most === 1)
			throw new Error(`Group ${id}: name the parent of the ${group.type}`);
		for (const parentId of group.parentIds) {
			const parent = graph.groups[parentId];
			if (parent.authorId !== group.authorId)
				throw new Error(`Group ${id}: parent ${parentId} belongs to another author`);
			if (!holders.includes(parent.type))
				throw new Error(
					`Group ${id}: the parent ${parentId} is of the type ${parent.type}, which holds no ${group.type}`
				);
		}
		validateDirectGroups(`Group ${id}`, graph.groups, group.parentIds);
	}
	for (const [id, model] of Object.entries(graph.models)) {
		requireNode(graph.authors, model.authorId, id);
		if (new Set(model.groupIds).size !== model.groupIds.length) {
			throw new Error(`Model ${id}: groupIds must be unique`);
		}
		for (const groupId of model.groupIds)
			if (requireNode(graph.groups, groupId, id).authorId !== model.authorId)
				throw new Error(`Model ${id}: group ${groupId} belongs to another author`);
		validateDirectGroups(`Model ${id}`, graph.groups, model.groupIds);
	}
	requireDistinctNames('author', graph.authors);
	const groupNames = new Map();
	for (const groupId of Object.keys(graph.groups))
		addSelector(groupNames, 'group', groupId, groupId);
	// A request that sends `auto` names no model, so no model takes that name.
	const names = new Map([['auto', 'any model']]);
	const lines = Map.groupBy(
		Object.entries(graph.models),
		([, { authorId, name }]) => `${authorId} ${modelLine(name)}`
	);
	const repositories = Map.groupBy(
		Object.entries(graph.models).flatMap(([modelId, model]) =>
			weightsNames(modelId, model, graph.authors).map((name) => ({ name, modelId }))
		),
		({ name }) => selectorKey(name)
	);
	const modelNames = new Map();
	for (const [modelId, model] of Object.entries(graph.models)) {
		validateAliasCount(model.aliases, 'model', modelId);
		if (
			!model.refusalsRemoved &&
			[modelId, model.name, ...model.aliases, model.weightsUrl ?? ''].some((name) =>
				saysRefusalsRemoved.test(name)
			)
		)
			throw new Error(
				`${modelId}: state refusalsRemoved, because its names say that its refusals were removed`
			);
		if (model.refusalsRemoved && model.baseModelIds.length === 0)
			throw new Error(
				`${modelId}: name the model that had the refusals in baseModelIds, or unknown if its author does not`
			);
		// Several publishers remove the refusals of one model and give their weights the same name.
		// An ID never changes what it names, so it says from the start whose weights it means.
		for (const selector of [modelId, ...model.aliases])
			if (saysRefusalsRemoved.test(selector) && !selector.endsWith(`-${model.authorId}`))
				throw new Error(
					`${modelId}: end ${selector} with -${model.authorId}, because other publishers give their weights without refusals this name`
				);
		const stated = source.models[modelId].baseModelIds ?? [];
		for (const [index, baseId] of stated.entries()) {
			if (stated.indexOf(baseId) !== index)
				throw new Error(`${modelId}: baseModelIds names ${baseId} twice`);
			if (baseId !== 'unknown' && after(graph.models[baseId].releaseDate, model.releaseDate))
				throw new Error(
					`${modelId}: ${baseId} was released later, so these weights were not made from it`
				);
		}
		const named = modelNames.get(model.name.toLowerCase());
		if (named)
			throw new Error(
				`${modelId}: ${named} is named ${model.name} too. Add to both names what sets them apart, the date of the checkpoint or the author's name in parentheses`
			);
		modelNames.set(model.name.toLowerCase(), modelId);
		if (model.maxInputTokens > model.contextWindowTokens) {
			throw new Error(`${modelId}: input limit must fit inside the context window`);
		}
		if (model.maxOutputTokens > model.contextWindowTokens) {
			throw new Error(`${modelId}: output limit must fit inside the context window`);
		}
		validateCanonicalList(
			model.inputModalities,
			canonicalModalityRanks,
			`${modelId}: inputModalities`
		);
		validateCanonicalList(
			model.outputModalities,
			canonicalModalityRanks,
			`${modelId}: outputModalities`
		);
		if (
			modelIdParts(graph, modelId).checkpoint !== unversioned &&
			(model.openWeights === true) !== (model.weightsUrl !== null)
		) {
			throw new Error(`${modelId}: state weightsUrl exactly when openWeights is true`);
		}
		if (model.succeeds === null) {
			// The author's names say what a model follows, so a later version of a line states it.
			const earlier = [model.name, ...model.aliases]
				.flatMap((name) => lines.get(`${model.authorId} ${modelLine(name)}`) ?? [])
				.find(([, other]) => after(model.releaseDate, other.releaseDate));
			if (earlier) {
				throw new Error(
					`${modelId}: state succeeds, because ${earlier[0]} is an earlier version of its line`
				);
			}
		} else {
			// A version follows an earlier one of its author, so the links form no loop. A version without
			// a release date stands between the dated ones around it.
			const line = [];
			for (let id = model.succeeds; id && !line.includes(id); id = graph.models[id]?.succeeds)
				line.push(id);
			const dated = line.map((id) => graph.models[id]?.releaseDate).find(Boolean) ?? null;
			if (
				graph.models[model.succeeds]?.authorId !== model.authorId ||
				line.includes(modelId) ||
				(dated !== null && model.releaseDate !== null && !after(model.releaseDate, dated))
			) {
				throw new Error(
					`${modelId}: succeeds must name a model of the same author that was released earlier`
				);
			}
		}
		for (const field of ['releaseDate', 'snapshot', 'knowledgeCutoff']) {
			if (model[field] !== null && !validDate(model[field])) {
				throw new Error(`${modelId}: ${field} is invalid`);
			}
		}
		for (const [name, value] of Object.entries(model.capabilities)) {
			if (!capabilityNames.includes(name) || value !== rareCapabilities.has(name)) {
				throw new Error(
					`${modelId}.capabilities.${name} may only ${rareCapabilities.has(name) ? 'add' : 'remove'} a capability`
				);
			}
		}
		validateSamplingRemovals(modelId, model.sampling);
		validateInputLimits(modelId, model.inputLimits);
		rejectImpliedModelFacts(modelId, model);
		if (!reasoningValues.has(model.reasoning)) {
			throw new Error(`${modelId}: invalid reasoning value`);
		}
		if (model.reasoningEfforts.length > 0) {
			validateCanonicalList(
				model.reasoningEfforts,
				canonicalEffortRanks,
				`${modelId}: reasoningEfforts`
			);
		}
		for (const [name, efforts] of Object.entries(model.reasoningEffortsByInterface)) {
			const owner = `${modelId}: reasoningEffortsByInterface.${name}`;
			validateCanonicalList(efforts, canonicalEffortRanks, owner);
			if (efforts.some((effort) => !model.reasoningEfforts.includes(effort))) {
				throw new Error(`${owner} must be a subset of reasoningEfforts`);
			}
			if (same(efforts, model.reasoningEfforts)) {
				throw new Error(`${owner} redundantly repeats reasoningEfforts`);
			}
		}
		for (const [alias, effort] of Object.entries(model.reasoningEffortAliases)) {
			const owner = `${modelId}: reasoningEffortAliases.${alias}`;
			if (!canonicalEffortRanks.has(alias) || model.reasoningEfforts.includes(alias)) {
				throw new Error(`${owner} must be an effort level that the model lacks`);
			}
			if (
				effort === 'none'
					? model.reasoning !== 'optional'
					: !model.reasoningEfforts.includes(effort)
			) {
				throw new Error(
					`${owner} must be one of the model's levels, or none where it can stop reasoning`
				);
			}
		}
		validateReasoningDefault(
			modelId,
			model.reasoningDefault,
			model.reasoning,
			model.reasoningEfforts
		);
		if (
			model.reasoning === 'unsupported' &&
			(model.reasoningEfforts.length > 0 || model.reasoningMaxTokens !== null)
		) {
			throw new Error(`${modelId}: unsupported reasoning cannot expose controls`);
		}
		if (model.reasoning === 'unsupported' && model.reasonsPastOutputLimit)
			throw new Error(`${modelId}: a model without reasoning cannot reason past an output limit`);
		if (
			model.reasoningMaxTokens &&
			(model.reasoningMaxTokens.minimum <= 0 ||
				model.reasoningMaxTokens.minimum > model.reasoningMaxTokens.maximum ||
				model.reasoningMaxTokens.maximum >= model.maxOutputTokens)
		) {
			throw new Error(`${modelId}: invalid manual reasoning token bounds`);
		}
		addSelector(names, 'model', modelId, modelId);
		const listed = source.models[modelId].aliases ?? [];
		const fromWeights = new Set(model.aliases.slice(listed.length).map(selectorKey));
		for (const alias of listed) {
			if (selectorKey(alias) === selectorKey(modelId)) {
				throw new Error(
					`${modelId}: remove alias ${alias}, because a request finds the ID in any case, with its words in any order and with dots, underscores or hyphens`
				);
			}
			if (fromWeights.has(selectorKey(alias))) {
				throw new Error(
					`${modelId}: remove alias ${alias}, because the build adds the names of the weights repository itself`
				);
			}
			// Clients send the name of a repository for the weights in it.
			const other = repositories
				.get(selectorKey(alias))
				?.find((named) => named.modelId !== modelId);
			if (other) {
				throw new Error(
					`${modelId}: alias ${alias} names the weights repository of ${other.modelId}`
				);
			}
			if (!isModelAlias(modelId, model, alias)) {
				throw new Error(
					`${modelId}: alias ${alias} must add or remove the snapshot date of the ID, or name the group whose ID begins the ID`
				);
			}
		}
		for (const alias of model.aliases) addSelector(names, 'model', alias, modelId);
	}
	validateCheckpoints({ ...graph, deployments: source.deployments });
	return graph;
}

/**
 * The compiled graph of a source graph, with what compiling a dated state after it reuses. Given
 * the state before it as `before`, the source holds all deployments of each model that the date's
 * changes reach, and no others (`reachedPart`). A record whose sources did not change keeps what it
 * compiled to.
 */
function compileGraph(source, places, companies, before) {
	const sameModels = ['authors', 'groups', 'models'].every(
		(kind) => source[kind] === before?.source[kind]
	);
	const named = sameModels ? before.named : compileModels(source, companies);
	const sourceGraph = { ...named, ...normalizeProviders(source, companies, before) };
	// Who runs the models of each route unless a deployment names another hosting. A deployment's
	// record states its hosting, so a route's record does not.
	const hostings = new Map();
	const graph = {
		...sourceGraph,
		deployments: source.deployments,
		routes: Object.fromEntries(
			Object.entries(sourceGraph.routes).map(([routeId, route]) => {
				const provider = requireNode(sourceGraph.providers, route.providerId, routeId);
				if (!providerInterfaces.has(route.interface))
					throw new Error(`${routeId}: interface must be a provider API`);
				validateCanonicalList(
					route.inputModalities,
					canonicalModalityRanks,
					`${routeId}: inputModalities`
				);
				validateDocumentFormats(route.documentFormats, routeId);
				validateRetirementDate(routeId, route.retirementDate);
				// A route retires on the date that its provider names for it or for itself.
				const retirementDate = earliest(
					route.retirementDate ?? null,
					provider.retirementDate ?? null
				);
				// A route offers each way of serving that its provider offers and it does not withdraw.
				// The gateway has no batch API, so a batch route offers none and states neither.
				for (const mode of STOGAS_MODES)
					if (route[mode] === false && (provider[mode] !== true || route.batch === true))
						throw new Error(`${routeId}: ${mode} is false already`);
				const modes = Object.fromEntries(
					STOGAS_MODES.map((mode) => [
						mode,
						provider[mode] === true && route[mode] !== false && route.batch !== true
					])
				);
				const { capabilities, sampling } = route;
				// A batch runs a file of requests as one job and returns none of them as a stream.
				if (route.batch === true && capabilities.streaming === true)
					throw new Error(`${routeId}: a batch route cannot stream`);
				// The statement is what the gateway requires of its own connections to the route.
				if (route.postQuantumTls === true && !STOGAS_MODES.some((mode) => modes[mode]))
					throw new Error(
						`${routeId}: postQuantumTls is stated for a route that Stogas does not serve`
					);
				validateInputLimits(routeId, route.inputLimits);
				const { dataHandling } = route;
				validateDataHandling(routeId, dataHandling, places, companies);
				validateHipaaExcludes(routeId, dataHandling);
				const hostedTools = compileHostedTools(
					routeId,
					route.interface,
					route.hostedTools,
					places,
					companies,
					dataHandling.certifications
				);
				// The provider's company runs the models of a route that names no other hosting.
				if (route.hosting === provider.companyId)
					throw new Error(`${routeId}.hosting redundantly repeats its provider's company`);
				if (route.hosting !== undefined && !isCompany(companies, route.hosting))
					throw new Error(`${routeId}: companies does not list the hosting ${route.hosting}`);
				hostings.set(routeId, route.hosting ?? provider.companyId);
				const record = {
					providerId: route.providerId,
					endpoint: route.endpoint ?? null,
					interface: route.interface,
					batch: route.batch === true,
					supportsCancellation: route.supportsCancellation === true,
					postQuantumTls: route.postQuantumTls === true,
					inputModalities: [...route.inputModalities],
					documentFormats: route.documentFormats,
					inputLimits: narrowestInputLimits(route.inputLimits),
					capabilities: Object.fromEntries(
						capabilityNames.map((name) => [name, capabilities[name] === true])
					),
					sampling: Object.fromEntries(
						samplingNames.map((name) => [name, sampling[name] === true])
					),
					dataHandling: Object.fromEntries(
						dataHandlingFields.map((field) => [field, dataHandling[field]])
					),
					hipaaExcludes: [...(dataHandling.hipaaExcludes ?? [])],
					hostedTools,
					retirementDate,
					...modes,
					...(route.note !== undefined && { note: route.note })
				};
				// A route states its facts for every model on it, so none that no model on it could use.
				const unusable = unusableFacts(record, Object.keys(hostedTools).length > 0);
				if (unusable.length > 0)
					throw new Error(
						`${routeId}: ${unusable.join(', ')} needs content or a tool that the route does not take`
					);
				return [routeId, record];
			})
		)
	};
	const deploymentNames = new Map();
	const deployments = {};
	const modelDeployments = new Map();
	// What each deployment serves, by ID, before its record takes its final form.
	const servedDeployments = new Map();
	// A deployment reads its own source, its model and its routes with their provider.
	const isUnchanged = (deploymentId, { modelId, routeIds }) =>
		before !== undefined &&
		[
			['deployments', deploymentId],
			['models', modelId],
			...routeIds.flatMap((routeId) => [
				['routes', routeId],
				['providers', graph.routes[routeId].providerId]
			])
		].every(([kind, id]) => source[kind][id] === before.source[kind][id]);

	requireDistinctNames('provider', graph.providers);
	for (const [id, { headquarteredCountry: country }] of Object.entries(companies))
		if (!COUNTRY_ID.test(country) || !places.within.has(country))
			throw new Error(`Company ${id}: headquarteredCountry is not a country that locations lists`);
	for (const [providerId, provider] of Object.entries(graph.providers)) {
		const accountLocations = provider.accountLocations ?? [];
		if (
			accountLocations.some(
				(location, index) => !places.within.has(location) || location <= accountLocations[index - 1]
			)
		)
			throw new Error(
				`${providerId}: accountLocations must list places that locations lists, in order, once each`
			);
		validateRetirementDate(providerId, provider.retirementDate);
	}

	const routeNames = new Map();
	for (const routeId of Object.keys(graph.routes))
		addSelector(routeNames, 'route', routeId, routeId);

	const addDeployment = (deploymentId, record, served) => {
		addSelector(deploymentNames, 'deployment', deploymentId, deploymentId);
		deployments[deploymentId] = record;
		servedDeployments.set(deploymentId, served);
		if (!modelDeployments.has(record.modelId)) modelDeployments.set(record.modelId, []);
		modelDeployments.get(record.modelId).push(served);
	};
	for (const [deploymentId, sourceDeployment] of Object.entries(graph.deployments)) {
		if (isUnchanged(deploymentId, sourceDeployment)) {
			addDeployment(
				deploymentId,
				before.graph.deployments[deploymentId],
				before.servedDeployments.get(deploymentId)
			);
			continue;
		}
		const deployment = { ...sourceDeployment, upstream: { ...sourceDeployment.upstream } };
		// Prices in another currency than US dollars stand apart, so that no reader compares or bills
		// them as dollars.
		const { currency, ...pricing } = deployment.pricing;
		if (currency !== undefined) deployment.localPricing = { currency, pricing };
		if (deployment.pricing === 'unknown' || deployment.localPricing) deployment.pricing = null;
		const model = requireNode(graph.models, deployment.modelId, deploymentId);
		const providerId = providerForDeployment(graph, deploymentId, deployment);
		// A deployment has one route for each provider API. Another route can accept the same client
		// API, and serves it only for the requests that the route of that API cannot.
		const interfaces = deployment.routeIds.map((routeId) => graph.routes[routeId].interface);
		if (new Set(interfaces).size !== interfaces.length) {
			throw new Error(`${deploymentId}: routes must have different interfaces`);
		}
		if (!deployment.upstream?.model) {
			throw new Error(`${deploymentId}: upstream model is required`);
		}
		// Its routes say who runs it unless it names its own hosting, which it must when they differ.
		const { companyId: providerCompany, unserved = {} } = graph.providers[providerId];
		const routeHostings = [...new Set(deployment.routeIds.map((routeId) => hostings.get(routeId)))];
		if (deployment.hosting === undefined && routeHostings.length > 1)
			throw new Error(`${deploymentId}: its routes name different hostings, so name its own`);
		if (routeHostings.length === 1 && deployment.hosting === routeHostings[0])
			throw new Error(`${deploymentId}.hosting redundantly repeats its route's hosting`);
		if (deployment.hosting !== undefined && !isCompany(companies, deployment.hosting))
			throw new Error(`${deploymentId}: companies does not list the hosting ${deployment.hosting}`);
		const hosting = deployment.hosting ?? routeHostings[0];
		validateRetirementDate(deploymentId, deployment.retirementDate);
		// A deployment retires on its own date, or once every route that serves it has retired.
		const routeDates = deployment.routeIds.map(
			(routeId) => graph.routes[routeId].retirementDate ?? null
		);
		const retirementDate = earliest(
			deployment.retirementDate ?? null,
			routeDates.includes(null)
				? null
				: routeDates.reduce((later, date) => (date > later ? date : later))
		);
		if (after(model.releaseDate, retirementDate)) {
			throw new Error(`${deploymentId}: retirementDate precedes model releaseDate`);
		}
		// A deployment's token prices hold on all of its routes, and a batch API bills its own, so a
		// batch deployment serves only batch routes and names no service tier.
		const batch = deployment.routeIds.map((routeId) => graph.routes[routeId].batch === true);
		if (new Set(batch).size > 1) {
			throw new Error(`${deploymentId}: split the batch routes from the others`);
		}
		const bedrock =
			providerId === 'aws' && hosting === providerCompany
				? bedrockPlace(deploymentId, deployment.upstream)
				: undefined;
		if (bedrock) deployment.upstream.inferenceGeo = bedrock.inferenceGeo;
		// Stogas serves a deployment in the same ways on every route, so the gateway loads whole
		// records, and a deployment withdraws only a way that its routes offer. It serves none that the
		// provider's record leaves out, and none without a price in US dollars, because it could not
		// say what a request costs.
		const leftOut = Object.entries(unserved).some(([field, values]) =>
			values.includes(deployment.upstream[field])
		);
		const modes = Object.fromEntries(
			STOGAS_MODES.map((mode) => {
				const offered = new Set(deployment.routeIds.map((routeId) => graph.routes[routeId][mode]));
				if (offered.size > 1)
					throw new Error(`${deploymentId}: split the routes that offer ${mode} from the others`);
				const [routes] = offered;
				const possible = routes && !leftOut && deployment.pricing !== null;
				if (deployment[mode] === false && !possible)
					throw new Error(`${deploymentId}: ${mode} is false already`);
				return [mode, possible && deployment[mode] !== false];
			})
		);
		// Stogas's own accounts hold no option that a provider grants by approval, so Stogas serves
		// such a deployment only with a customer's credential.
		if (deployment.requiredAccountOptions) modes.stogasManaged = false;
		if (batch[0] && deployment.upstream.serviceTier !== undefined) {
			throw new Error(`${deploymentId}: a batch deployment names no service tier`);
		}
		// Azure runs batch jobs only on its batch deployment types, which serve nothing else.
		if (providerId === 'azure' && batch[0] !== azureBatchType(deployment.upstream.deploymentType)) {
			throw new Error(`${deploymentId}: only an Azure batch deployment type serves batch routes`);
		}
		const selectorKeys = Object.keys(deployment.upstream).sort();
		const selectorKeysValid =
			(providerId === 'openai' &&
				selectorKeys.every((key) =>
					['completionWindow', 'inferenceGeo', 'model', 'reasoningMode', 'serviceTier'].includes(
						key
					)
				)) ||
			(providerId === 'anthropic' &&
				selectorKeys.every((key) => ['inferenceGeo', 'model', 'serviceTier'].includes(key))) ||
			(providerId === 'google-ai-studio' &&
				selectorKeys.every((key) => ['model', 'serviceTier'].includes(key))) ||
			(providerId === 'chutes' &&
				deployment.routeIds.every(
					(routeId) =>
						JSON.stringify(selectorKeys.filter((key) => key !== 'serviceTier')) ===
						JSON.stringify(chutesSelectorKeys(graph.routes[routeId].dataHandling.endToEndEncrypted))
				)) ||
			(providerId === 'azure' &&
				selectorKeys.includes('deploymentType') &&
				selectorKeys.includes('model') &&
				selectorKeys.includes('modelFormat') &&
				selectorKeys.includes('modelVersion') &&
				selectorKeys.every((key) =>
					[
						'deploymentType',
						'model',
						'modelFormat',
						'modelVersion',
						'reasoningMode',
						'serviceTier'
					].includes(key)
				)) ||
			// Anthropic takes no inference geography for models before Claude 4.6, only global and us
			// for the others, and Fast only where it runs the model itself. Google runs Gemini at its
			// Flex and Priority tiers on generateContent, and Claude at Fast on the Messages API.
			// Bedrock runs OpenAI's GPT models at Ultrafast.
			((providerId === 'aws' || providerId === 'google-cloud') &&
				(hosting === 'anthropic'
					? [undefined, 'global', 'us'].includes(deployment.upstream.inferenceGeo)
					: selectorKeys.includes('inferenceGeo') &&
						(deployment.upstream.serviceTier === undefined ||
							(hosting === 'google' &&
								(deployment.routeIds.join() === 'google-cloud-agent-platform-generate-content' ||
									(deployment.routeIds.join() === 'google-cloud-agent-platform-messages' &&
										deployment.upstream.serviceTier === 'fast'))) ||
							(hosting === 'amazon' &&
								deployment.routeIds.every((routeId) => routeId.endsWith('-openai-responses')) &&
								deployment.upstream.serviceTier === 'ultrafast'))) &&
				selectorKeys.every(
					(key) =>
						['inferenceGeo', 'model', 'serviceTier'].includes(key) ||
						// Only Bedrock runs a model in the Region of each request.
						(key === 'regions' && providerId === 'aws' && hosting === providerCompany)
				));
		if (!selectorKeysValid) {
			throw new Error(`${deploymentId}: upstream selector does not match provider ${providerId}`);
		}
		// Azure sells OpenAI tiers as request modes of one deployment, and Claude Fast as its own model.
		if (
			providerId === 'azure' &&
			deployment.upstream.serviceTier &&
			deployment.upstream.modelFormat !== 'OpenAI' &&
			!(
				deployment.upstream.modelFormat === 'Anthropic' &&
				deployment.upstream.serviceTier === 'fast'
			)
		) {
			throw new Error(
				`${deploymentId}: Azure offers service tiers only for OpenAI-format models and Claude Fast`
			);
		}
		// OpenAI runs a background request with a completion window only on the Responses API and at
		// Standard. Reviewed 2026-11-28: https://developers.openai.com/api/docs/guides/background
		if (
			deployment.upstream.completionWindow &&
			(deployment.upstream.serviceTier !== undefined ||
				deployment.routeIds.join() !== 'openai-responses')
		) {
			throw new Error(
				`${deploymentId}: a completion window belongs to a Standard deployment on openai-responses alone`
			);
		}
		// Source omits the standard tier; compiled deployments always name their tier.
		const upstream = {
			...deployment.upstream,
			serviceTier: deployment.upstream.serviceTier ?? 'standard'
		};
		// AWS and Google Cloud serve Claude through Anthropic's Messages API, and other models through
		// routes of their own: OpenAI's two formats on AWS, and on Google Cloud Gemini's own format,
		// OpenAI's format at one endpoint for the open models that Google runs, or the Responses API
		// of Meta for its models. OpenAI's GPT models have a Responses route of their own at both,
		// because the clouds run them with more of OpenAI's features than other models.
		const cloud = providerId === 'aws' || providerId === 'google-cloud';
		const otherModelRoutes = {
			aws: [
				'aws-bedrock-mantle-chat-completions',
				'aws-bedrock-mantle-openai-responses',
				'aws-bedrock-mantle-responses',
				'aws-bedrock-runtime-chat-completions',
				'aws-bedrock-runtime-openai-responses',
				'aws-bedrock-runtime-responses'
			],
			'google-cloud': [
				'google-cloud-agent-platform-chat-completions',
				'google-cloud-agent-platform-generate-content',
				'google-cloud-agent-platform-meta-responses',
				'google-cloud-agent-platform-openai-responses'
			]
		}[providerId];
		const anthropicWire =
			providerId === 'anthropic' ||
			(cloud && model.authorId === 'anthropic') ||
			(providerId === 'azure' && deployment.upstream.modelFormat === 'Anthropic');
		if (bedrock?.regions) upstream.regions = bedrock.regions;
		for (const routeId of cloud ? deployment.routeIds : []) {
			if (otherModelRoutes.includes(routeId) === anthropicWire) {
				throw new Error(`${deploymentId}: only models other than Claude use the ${routeId} route`);
			}
			// Bedrock's second endpoint has no inference profiles.
			if (routeId.startsWith('aws-bedrock-mantle-') && bedrock?.profile) {
				throw new Error(`${deploymentId}: name the Regions where ${routeId} runs the model`);
			}
			// Meta's Responses API sits under Meta's publisher path, which serves no other author.
			if (routeId === 'google-cloud-agent-platform-meta-responses' && model.authorId !== 'meta') {
				throw new Error(`${deploymentId}: only Meta's models use the ${routeId} route`);
			}
			// OpenAI's open models run beside those of other authors.
			const openaiGpt = model.authorId === 'openai' && !model.openWeights;
			if (routeId.endsWith('-openai-responses') !== openaiGpt) {
				throw new Error(
					openaiGpt
						? `${deploymentId}: OpenAI's GPT models do not use the ${routeId} route`
						: `${deploymentId}: only OpenAI's GPT models use the ${routeId} route`
				);
			}
			// The open models' endpoint takes the publisher and model in the body, as
			// openai/gpt-oss-120b-maas, while generateContent's URL and Meta's body name the model
			// alone.
			if (
				otherModelRoutes.includes(routeId) &&
				providerId === 'google-cloud' &&
				(routeId === 'google-cloud-agent-platform-chat-completions') !==
					deployment.upstream.model.includes('/')
			) {
				throw new Error(
					`${deploymentId}: name the model with its publisher exactly on the google-cloud-agent-platform-chat-completions route`
				);
			}
		}
		if (
			providerId === 'azure' &&
			deployment.routeIds.some(
				(routeId) => (routeId === 'azure-anthropic-messages') !== anthropicWire
			)
		) {
			throw new Error(
				`${deploymentId}: only Azure Anthropic-format models use the Azure Anthropic Messages route`
			);
		}
		if (
			deployment.upstream.reasoningMode &&
			deployment.routeIds.some((routeId) => graph.routes[routeId].interface !== 'responses')
		) {
			throw new Error(`${deploymentId}: fixed reasoning mode requires Responses routes`);
		}
		const served = servedFacts(graph, model, deployment, hosting);
		// A required option reaches the record on each of the deployment's routes, in the provider's
		// order, which no filter of servedFacts may undo.
		const required = deployment.requiredAccountOptions ?? [];
		for (const [routeId, route] of Object.entries(served.routes)) {
			if (
				!same(
					route.accountOptions.filter((id) => required.includes(id)),
					required
				)
			)
				throw new Error(
					`${deploymentId}.requiredAccountOptions must list options of its provider that cover ${routeId}, in the provider's order, once each`
				);
			// Every customer on Stogas's own account shares that account's prompt cache.
			if (modes.stogasManaged && route.dataHandling.isolatedPromptCache)
				throw new Error(
					`${deploymentId} on ${routeId}: Stogas's own account shares its prompt cache`
				);
			// The gateway sends no cap on hosted calls that the client left uncapped, a remote MCP server
			// decides how large each result is, and the model reads all that a program returns, so a hold
			// could not bound their cost there.
			if (modes.stogasManaged && Object.keys(route.hostedTools).length > 0)
				throw new Error(`${deploymentId} on ${routeId}: Stogas's own account runs no hosted tools`);
			if (modes.stogasManaged && route.capabilities.programmaticToolCalling)
				throw new Error(`${deploymentId} on ${routeId}: Stogas's own account runs no programs`);
		}
		validateServedFacts(
			graph,
			deploymentId,
			model,
			deployment,
			served,
			hosting,
			anthropicWire,
			places,
			companies
		);
		// Each Region that can call a deployment lies where it processes, so no call leaves that place
		// on its way in. The deployment's routes agree on the place.
		const { processingLocation } = served.routes[deployment.routeIds[0]].dataHandling;
		for (const region of upstream.regions ?? [])
			if (!places.within.get(`aws-${region}`)?.includes(processingLocation))
				throw new Error(
					`${deploymentId}: aws-${region}, a Region that can call it, does not lie in ${processingLocation}`
				);
		if (
			deployment.preview &&
			(providerId !== 'azure' || hosting !== graph.providers.azure.companyId)
		)
			throw new Error(
				`${deploymentId}.preview names Microsoft's terms for the models that it runs on Azure`
			);
		// Its upstream fields and preview status decide these facts, so it cannot restate or change them.
		for (const routeId of deployment.routeIds) {
			const inherited = withModelRetention(graph.routes[routeId].dataHandling, model);
			const decided = selectedDataHandling(graph, providerId, hosting, deployment, inherited);
			for (const field of Object.keys(decided))
				if (Object.hasOwn(deployment.dataHandling ?? {}, field))
					throw new Error(
						`${deploymentId}.dataHandling.${field} follows from its upstream fields or preview status`
					);
		}
		// The provider's company and the hosting receive every request, so sharedWith names neither.
		for (const [routeId, route] of Object.entries(served.routes))
			if (route.dataHandling.sharedWith.some((id) => id === providerCompany || id === hosting))
				throw new Error(
					`${deploymentId} on ${routeId}: sharedWith names only companies other than the provider's and the hosting`
				);
		// An audit covers the company that runs the service, so a deployment that a company other than
		// its route's runs states its own list. Claude on Azure stays Anthropic's service where Azure's
		// own systems run it, so the provider's company takes the list of the route.
		if (hosting !== providerCompany && deployment.dataHandling?.certifications === undefined)
			for (const routeId of deployment.routeIds)
				if (
					hosting !== hostings.get(routeId) &&
					graph.routes[routeId].dataHandling.certifications.length
				)
					throw new Error(
						`${deploymentId} on ${routeId}: state the certifications of ${hosting}, which runs it`
					);
		// The ID names the provider and model, then each fact that sets the deployment apart from the
		// provider's own standard one: the model's numbered Azure version, who runs it when not the
		// provider's company, its reasoning mode, its tier or batch API, its background completion
		// window, and the geography, region, Azure data zone or Azure geography where it runs. A dated
		// Azure version stands for the model's checkpoint, so two of one model would share an ID.
		const { completionWindow, deploymentType, modelVersion, reasoningMode, serviceTier } =
			deployment.upstream;
		const expectedId = [
			providerId,
			deployment.modelId,
			/^[1-9][0-9]{0,2}$/.test(modelVersion ?? '') && `v${modelVersion}`,
			hosting !== providerCompany && `${hosting}-hosted`,
			reasoningMode,
			serviceTier ?? (deploymentType === 'instant' ? 'instant' : batch[0] && 'batch'),
			completionWindow && `background-${completionWindow}`,
			upstream.inferenceGeo !== 'global' && upstream.inferenceGeo,
			azurePlace(deploymentType)
		]
			.filter(Boolean)
			.join('-');
		if (deploymentId !== expectedId) {
			throw new Error(`${deploymentId}: the deployment's facts name it ${expectedId}`);
		}

		addDeployment(
			deploymentId,
			{
				modelId: deployment.modelId,
				hosting,
				upstream,
				requiredAccountOptions: required,
				// Closed models do not disclose how their weights are stored.
				weightPrecision: deployment.weightPrecision ?? 'unknown',
				retirementDate,
				...modes,
				...withTerms(deploymentId, served)
			},
			{ deployment, hosting, served }
		);
	}

	for (const [modelId, served] of modelDeployments)
		rejectUnservedModelFacts(graph, modelId, graph.models[modelId], served);
	// A dated state checks the files of the deployments that it changes.
	const files = Map.groupBy(servedDeployments, ([id]) => {
		const { modelId, routes } = deployments[id];
		return deploymentsPath(graph.routes[Object.keys(routes)[0]].providerId, modelId);
	});
	for (const [file, records] of files)
		if (records.some(([id, record]) => before?.servedDeployments.get(id) !== record))
			validateStatedFacts(graph, file, records);
	validateAccountOptions(graph, deployments, places, companies, before !== undefined);
	// A value that no deployment has would say nothing. The deployments of an unchanged provider or
	// route have not changed the values that they have, and a dated state holds only some of them.
	const isUsed = (field, value, applies) =>
		[...servedDeployments.values()].some(
			({ deployment }) =>
				deployment.upstream[field] === value &&
				deployment.routeIds.some((routeId) => applies(graph.routes[routeId], routeId))
		);
	for (const [providerId, { unserved = {} }] of Object.entries(source.providers)) {
		if (source.providers[providerId] === before?.source.providers[providerId]) continue;
		const applies = (route) =>
			route.providerId === providerId && STOGAS_MODES.some((mode) => route[mode]);
		for (const [field, values] of Object.entries(unserved))
			for (const value of values)
				if (!isUsed(field, value, applies))
					throw new Error(`${providerId}.unserved.${field}: ${value} withdraws no deployment`);
	}
	for (const [routeId, { hostedTools }] of Object.entries(graph.routes)) {
		if (source.routes[routeId] === before?.source.routes[routeId]) continue;
		for (const [tool, { deploymentTypes = {} }] of Object.entries(hostedTools))
			for (const type of Object.keys(deploymentTypes))
				if (!isUsed('deploymentType', type, (_route, id) => id === routeId))
					throw new Error(
						`${routeId}.hostedTools.${tool}: no deployment on the route has the type ${type}`
					);
	}
	rejectUnlikeSiblings(graph, servedDeployments);

	// A requested tier moves a model selector to, and the gateway bills a Fast or Ultrafast request
	// that the provider ran at Standard at, the one deployment of the model on the same route that
	// matches its hosting and these upstream fields. The provider's model name can differ, as Azure's
	// Claude Fast does.
	const siblingFields = [
		'reasoningMode',
		'modelFormat',
		'modelVersion',
		'deploymentType',
		'inferenceGeo',
		'completionWindow'
	];
	const standards = new Map();
	for (const deployment of Object.values(deployments))
		if (deployment.upstream.serviceTier === 'standard') {
			if (!standards.has(deployment.modelId)) standards.set(deployment.modelId, []);
			standards.get(deployment.modelId).push(deployment);
		}
	for (const [deploymentId, fast] of Object.entries(deployments)) {
		const tier = { fast: 'Fast', ultrafast: 'Ultrafast' }[fast.upstream.serviceTier];
		if (!tier) continue;
		for (const routeId of Object.keys(fast.routes)) {
			// Two Standard deployments that match these fields would share an ID, so one at most does.
			const standard = standards
				.get(fast.modelId)
				?.find(
					(candidate) =>
						Object.hasOwn(candidate.routes, routeId) &&
						candidate.hosting === fast.hosting &&
						siblingFields.every(
							(field) =>
								JSON.stringify(candidate.upstream[field]) === JSON.stringify(fast.upstream[field])
						)
				);
			if (
				!standard ||
				(standard.retirementDate !== null &&
					(fast.retirementDate === null || standard.retirementDate < fast.retirementDate)) ||
				STOGAS_MODES.some((mode) => fast[mode] && !standard[mode])
			) {
				throw new Error(`${deploymentId}: ${tier} needs a Standard deployment on ${routeId}`);
			}
		}
	}

	// Routes and deployments carry resolved facts, so readers never combine records. A provider's
	// date, and whether Stogas serves it, are its routes' and deployments' already, and what a service
	// or a route states on data handling, or a tool on a deployment type, is on each deployment.
	const compiled = {
		...sourceGraph,
		providers: Object.fromEntries(
			Object.entries(graph.providers).map(([id, provider]) => {
				const {
					retirementDate: _routesDate,
					services: _routesServices,
					stogasByok: _routesByok,
					stogasManaged: _routesManaged,
					unserved: _deploymentsUnserved,
					...facts
				} = provider;
				return [id, facts];
			})
		),
		// Which account options reach a model is on the records that list them.
		models: sameModels
			? before.graph.models
			: Object.fromEntries(
					Object.entries(named.models).map(([id, { accountOptions: _reach, ...model }]) => [
						id,
						model
					])
				),
		routes: Object.fromEntries(
			Object.entries(graph.routes).map(
				([id, { dataHandling: _handling, hipaaExcludes: _excludes, hostedTools, ...route }]) => [
					id,
					{
						...route,
						hostedTools: Object.fromEntries(
							Object.entries(hostedTools).map(([tool, { deploymentTypes: _types, ...offer }]) => [
								tool,
								offer
							])
						)
					}
				]
			)
		),
		deployments
	};
	return {
		source,
		named,
		providers: sourceGraph.providers,
		graph: compiled,
		servedDeployments
	};
}

function writeIfChanged(path, content) {
	if (existsSync(path)) {
		const stats = lstatSync(path);
		if (!stats.isFile() || stats.isSymbolicLink())
			throw new Error(`${path} must be a regular artifact file`);
		if (readFileSync(path, 'utf8') === content) return;
	}
	const directory = mkdtempSync(`${path}.tmp-`);
	try {
		const temporary = join(directory, 'artifact');
		writeFileSync(temporary, content);
		renameSync(temporary, path);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

export async function main(argv = process.argv.slice(2)) {
	const args = new Set(argv);
	for (const arg of args) {
		if (!supportedArgs.has(arg)) throw new Error(`Unknown catalog build argument: ${arg}`);
	}
	if (args.has('--clean') && args.size > 1) {
		throw new Error('--clean cannot be combined with another catalog build argument');
	}
	if (args.has('--check') && args.has('--validate-only')) {
		throw new Error('--check and --validate-only cannot be combined');
	}

	// generated/ is tracked, so a clean removes only what a killed build left behind.
	if (args.has('--clean')) {
		rmSync(tempBuildRoot, { force: true, recursive: true });
		return;
	}

	if (existsSync(generatedRoot)) {
		const stats = lstatSync(generatedRoot);
		if (stats.isSymbolicLink() || !stats.isDirectory()) {
			throw new Error(`${relative(repositoryRoot, generatedRoot)} must be a regular directory`);
		}
	}

	const cueFiles = walkFiles(join(sourceRoot, 'cue'), (path) => path.endsWith('.cue')).map(rel);
	const sourcePaths = walkFiles(dataRoot, (path) => /\.ya?ml$/.test(path));
	for (const path of sourcePaths) sourceFile(relative(dataRoot, path));

	try {
		const cue = await resolveCueCommand();
		const { source, deploymentProviders } = sourceGraph(await readSourceFiles(cue, sourcePaths));
		const checkRecords = (name, records) => {
			const path = join(ensureTempBuildDir(), `${name}.json`);
			writeFileSync(path, JSON.stringify(records));
			return run([...cue, 'vet', '--concrete', ...cueFiles, rel(path)]);
		};
		const cueRuns = Math.min(4, availableParallelism());
		await runLimited(
			checkedParts(source, deploymentProviders).map(
				(records, index) => () => checkRecords(`records-${index}`, records)
			),
			cueRuns
		);
		// Each dated state must satisfy the same schema as the source. A state differs from the one
		// before it only in the records that its date changes, so CUE reads those alone.
		await runLimited(
			periodStates(source.graph).states.map(
				({ start, changed: { deployments = {}, ...changed } }, index) =>
					() =>
						checkRecords(`state-${index}`, {
							...changed,
							deploymentsByProvider: byProvider(Object.entries(deployments), deploymentProviders)
						}).catch((error) => {
							throw new Error(`The catalog state from ${start} is invalid\n${error.message}`);
						})
			),
			cueRuns
		);
		const { rootJson, files } = catalogArtifacts(buildCatalog(source));
		// Checks the root and every file that it names, alone and together.
		catalogFileList(rootJson);

		if (!args.has('--validate-only')) {
			const currentFiles = existsSync(partsRoot) ? readdirSync(partsRoot).sort() : [];
			// Files that no longer belong to the build, such as those of an older format.
			const strays = (existsSync(generatedRoot) ? readdirSync(generatedRoot) : []).filter(
				(name) => name !== CATALOG_ROOT && name !== CATALOG_PARTS_DIRECTORY
			);
			if (args.has('--check')) {
				const current = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
				if (
					strays.length ||
					current(rootPath) !== rootJson ||
					currentFiles.join('\n') !== [...files.keys()].sort().join('\n') ||
					currentFiles.some((name) => current(join(partsRoot, name)) !== files.get(name))
				) {
					throw new Error('Generated catalog artifacts are stale. Run `bun run build`.');
				}
			} else {
				// The root last, so it never names a file that is not there yet.
				mkdirSync(partsRoot, { recursive: true });
				for (const [name, json] of files) writeIfChanged(join(partsRoot, name), json);
				writeIfChanged(rootPath, rootJson);
				for (const name of currentFiles)
					if (!files.has(name)) rmSync(join(partsRoot, name), { force: true });
				for (const name of strays)
					rmSync(join(generatedRoot, name), { force: true, recursive: true });
			}
		}
	} finally {
		cleanupTempBuildDir();
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await main();
}
