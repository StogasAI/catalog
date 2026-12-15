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
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from './canonical-json.mjs';
import { STOGAS_MODES } from './catalog-files.mjs';
import { earliest, partitionCatalog } from './catalog-parts.mjs';
import { CATALOG_PARTS_DIRECTORY, CATALOG_ROOT, catalogFileList } from './release-format.mjs';
import { WORLD, isLocation, isPlaceId, placeIndex } from './locations.mjs';
import { ancestorGroupIds, orderModelGroups } from './model-groups.mjs';
import { periodStates } from './periods.mjs';
import { resolvedCatalogChains } from './resolved-chains.mjs';
import { selectorKey } from './selectors.mjs';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const repositoryRoot = join(sourceRoot, '..');
const generatedRoot = join(repositoryRoot, 'generated');
const rootPath = join(generatedRoot, CATALOG_ROOT);
const partsRoot = join(generatedRoot, CATALOG_PARTS_DIRECTORY);
const tempBuildRoot = join(sourceRoot, '.tmp-catalog-build');
const cueVersion = 'v0.16.1';
const toolCacheDir = join(resolveToolCacheRoot(), 'cue', cueVersion);
const cachedCue = join(toolCacheDir, process.platform === 'win32' ? 'cue.exe' : 'cue');
const canonicalEffortOrder = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const canonicalEffortRanks = new Map(canonicalEffortOrder.map((effort, index) => [effort, index]));
const canonicalModalityOrder = ['text', 'image', 'audio', 'video'];
const canonicalModalityRanks = new Map(
	canonicalModalityOrder.map((modality, index) => [modality, index])
);
const canonicalInterfaceRanks = new Map(
	['chat_completions', 'responses', 'messages'].map((value, index) => [value, index])
);
// The APIs that a provider serves at a route: the client APIs, and Gemini's own.
const providerInterfaces = new Set([...canonicalInterfaceRanks.keys(), 'generate_content']);
const reasoningValues = new Set(['unsupported', 'optional', 'required']);
const capabilityNames = [
	'streaming',
	'functionCalling',
	'parallelFunctionCalling',
	'implicitPromptCaching',
	'explicitPromptCaching',
	'structuredOutputs',
	'systemMessages',
	'toolChoice',
	'toolChoiceNone',
	'toolResultImages',
	'toolResultDocuments'
];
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
// Hosted tools in canonical order, and the call meters that each may charge. Content that a tool
// adds to the context bills as input tokens, so only the searches that also charge for each call
// have call meters. OpenAI bills the containers that code interpreter and hosted shells run in by
// session, which no request measures, and image generation by the image model's tokens, whose
// cached part no reply reports. Anthropic charges nothing for the code execution that a web search
// or web fetch of February 2026 or later calls. Google bills each query of Grounding with Google
// Maps, and no reply counts them. It bills each request that Gemini grounds with a data store.
const hostedToolIds = [
	'web_search',
	'web_fetch',
	'mcp',
	'file_search',
	'code_interpreter',
	'shell',
	'image_generation',
	'enterprise_web_search',
	'google_maps',
	'vertex_ai_search'
];
const hostedToolRanks = new Map(hostedToolIds.map((value, index) => [value, index]));
const anthropicWebSearchMeters = ['anthropic_web_search_calls'];
const googleSearchMeters = ['google_search_calls'];
const googleEnterpriseSearchMeters = ['google_enterprise_web_search_calls'];
const googleDataStoreSearchMeters = ['google_vertex_ai_search_calls'];
const openaiWebSearchMeters = [
	'openai_responses_web_search_calls',
	'openai_responses_web_search_preview_calls',
	'openai_responses_web_search_preview_non_reasoning_calls'
];
const openaiFileSearchMeters = ['openai_responses_file_search_calls'];
const hostedToolMeters = {
	web_search: [...anthropicWebSearchMeters, ...googleSearchMeters, ...openaiWebSearchMeters],
	web_fetch: [],
	mcp: [],
	file_search: openaiFileSearchMeters,
	code_interpreter: [],
	shell: [],
	image_generation: [],
	enterprise_web_search: googleEnterpriseSearchMeters,
	google_maps: [],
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
		...structuredClone(facts),
		...(kept && kept.length < certifications.length && { certifications: kept })
	};
}
const maxAliasesPerNode = 8;
// Chutes selects an instance of an end-to-end encrypted route by the GPU count that the encrypted
// transport attests, and its other routes take none.
function chutesSelectorKeys(endToEndEncrypted) {
	return endToEndEncrypted ? ['chuteId', 'gpuCount', 'model'] : ['chuteId', 'model'];
}
const nodeIdPattern = /^[a-z0-9][a-z0-9._-]*$/;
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

function fileOwnedNodeSource(path) {
	if (!/\.ya?ml$/.test(path)) return null;
	const content = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
	const body = content.replace(/^---[ \t]*(?:\r?\n|$)/, '');
	const match = /^(authors|deployments|groups|models|providers|routes):\s*$/m.exec(body);
	if (!match) return null;
	const id = basename(path).replace(/\.ya?ml$/, '');
	validateNodeId(id, rel(path));
	if (match[1] !== 'deployments') return { type: match[1], id };
	// The provider directory names the deployment's provider, which CUE checks its upstream
	// against.
	const provider = /(?:^|\/)providers\/([^/]+)\/deployments\/[^/]+$/.exec(rel(path))?.[1];
	if (!provider) throw new Error(`${rel(path)}: deployments live in providers/<id>/deployments`);
	return { type: match[1], id, provider };
}

function validateNodeId(id, owner) {
	// unknown is the value of a fact that no source states, so no node takes it as its ID.
	if (!nodeIdPattern.test(id) || id === 'unknown') {
		throw new Error(`${owner}: invalid node ID ${JSON.stringify(id)}`);
	}
}

function fileOwnedNodeBody(path, source) {
	const content = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
	const body = content.replace(/^---[ \t]*(?:\r?\n|$)/, '').trimEnd();
	const lines = body.split(/\r?\n/);
	const firstContentIndex = lines.findIndex((line) => line.trim() && !line.trim().startsWith('#'));
	if (firstContentIndex === -1 || lines[firstContentIndex].trim() !== `${source.type}:`) {
		throw new Error(`${rel(path)} must start with its ${source.type} container`);
	}
	const nested = lines.slice(firstContentIndex + 1);
	for (const line of nested) {
		if (line.trim() && !line.startsWith('  ')) {
			throw new Error(`${rel(path)} has content outside its ${source.type} container`);
		}
	}
	const nodeBody = nested.map((line) => (line.startsWith('  ') ? line.slice(2) : line)).join('\n');
	const firstNodeLine = nodeBody.split(/\r?\n/).find((line) => line.trim());
	if (firstNodeLine?.trim() === `${source.id}:`) {
		throw new Error(`${rel(path)} must not repeat its path-owned node ID`);
	}
	return nodeBody;
}

// CUE's memory grows with the records that one run reads, about 330 KB for each deployment, so
// it reads deployments in batches of this many.
const CUE_DEPLOYMENT_BATCH = 1000;

// The geography of each AWS commercial Region that a Bedrock deployment can list: the Regions whose
// inference profiles keep inference in their geography, which the gateway also uses only there.
// Opt-in Regions and those that add their own country to a profile, such as London, are left out.
const AWS_REGION_GEOGRAPHY = {
	'ap-northeast-1': 'jp',
	'ap-northeast-3': 'jp',
	'ap-south-1': 'in',
	'ap-southeast-2': 'au',
	'ca-central-1': 'ca',
	'eu-central-1': 'eu',
	'eu-north-1': 'eu',
	'eu-west-1': 'eu',
	'eu-west-3': 'eu',
	'us-east-1': 'us',
	'us-east-2': 'us',
	'us-west-1': 'us',
	'us-west-2': 'us'
};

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

// Where Microsoft keeps processing and storage for an Azure deployment that it runs, by the place
// that ends the deployment type: a Data Zone, as us in data_zone_batch_us and us-gov in
// data_zone_standard_us_gov, or the Azure geography of a regional Standard deployment, as au in
// regional_standard_au.
const AZURE_PLACE_LOCATIONS = { apac: 'apac', au: 'AU', eu: 'europe', us: 'US', 'us-gov': 'US' };

/**
 * The data handling that a deployment's upstream fields and preview status decide, which its record
 * takes without stating it: an inference geography says where inference runs, an OpenAI data
 * residency region also stores there, an Azure Data Zone that Microsoft runs keeps processing and
 * storage in its zone, Microsoft's preview terms, which cover Instant, Flex and the models that
 * Azure lists as previews, let it process and store data in any country and drop its commitments
 * on retention, training and audits, Google's terms for its Flex tier, a preview, drop its
 * commitments on storage, retention and audits, and only some Azure model formats keep prompt
 * caches apart.
 */
function selectedDataHandling(graph, providerId, hosting, { upstream, preview }) {
	const selected = {};
	// Anthropic runs a request that names no geography anywhere in the world.
	const geo = upstream.inferenceGeo ?? (providerId === 'anthropic' ? 'global' : undefined);
	if (providerId === 'openai') {
		if (geo === undefined) return selected;
		selected.processingLocation = OPENAI_RESIDENCY_LOCATIONS[geo];
		selected.storageLocation = OPENAI_RESIDENCY_LOCATIONS[geo];
		return selected;
	}
	if (geo !== undefined)
		selected.processingLocation =
			providerId === 'google-cloud' && Object.hasOwn(GOOGLE_REGION_PROCESSING, geo)
				? GOOGLE_REGION_PROCESSING[geo]
				: INFERENCE_GEO_PROCESSING[geo];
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
	const place = azurePlace(upstream.deploymentType);
	if (place && hosting === graph.providers.azure.companyId) {
		if (!Object.hasOwn(AZURE_PLACE_LOCATIONS, place))
			throw new Error(`Azure place ${place} has no location`);
		selected.processingLocation = AZURE_PLACE_LOCATIONS[place];
		selected.storageLocation = AZURE_PLACE_LOCATIONS[place];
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

/**
 * The file-owned records as YAML for CUE: the first file holds every record but deployments, and
 * each further file holds a batch of deployments under their providers.
 */
function writeFileOwnedNodeSources(sources) {
	const grouped = new Map();
	for (const source of sources) {
		const entries = grouped.get(source.type) ?? [];
		if (entries.some((entry) => entry.id === source.id)) {
			throw new Error(`${source.type}.${source.id} is owned by more than one source file`);
		}
		entries.push(source);
		grouped.set(source.type, entries);
	}
	const nodes = (entries, indent) =>
		entries
			.sort((left, right) => left.id.localeCompare(right.id))
			.flatMap((source) => [
				`${indent}${JSON.stringify(source.id)}:`,
				...fileOwnedNodeBody(source.path, source)
					.split(/\r?\n/)
					.map((line) => (line.trim() ? `${indent}  ${line}` : line))
			]);
	const files = [];
	const write = (lines) => {
		const path = join(ensureTempBuildDir(), `file-owned-nodes-${files.length}.yaml`);
		writeFileSync(path, `${lines.join('\n').trimEnd()}\n`);
		files.push(path);
	};
	write(
		[...grouped.entries()]
			.filter(([type]) => type !== 'deployments')
			.sort(([left], [right]) => left.localeCompare(right))
			.flatMap(([type, entries]) => [`${type}:`, ...nodes(entries, '  ')])
	);
	// Batches split providers, since no CUE constraint relates two deployments.
	const deployments = (grouped.get('deployments') ?? []).sort(
		(left, right) => left.provider.localeCompare(right.provider) || left.id.localeCompare(right.id)
	);
	for (let start = 0; start < deployments.length; start += CUE_DEPLOYMENT_BATCH)
		write([
			'deploymentsByProvider:',
			...[
				...Map.groupBy(
					deployments.slice(start, start + CUE_DEPLOYMENT_BATCH),
					(source) => source.provider
				)
			].flatMap(([provider, owned]) => [`  ${JSON.stringify(provider)}:`, ...nodes(owned, '    ')])
		]);
	return files;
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

/**
 * The exported source with its deployments in one map, and the provider whose directory holds
 * each deployment. Each deployment's routes must belong to that provider.
 */
function withDeployments(exported) {
	const { deploymentsByProvider = {}, ...graph } = exported.graph;
	const deploymentProviders = new Map();
	const deployments = [];
	for (const [providerId, owned] of Object.entries(deploymentsByProvider))
		for (const [id, deployment] of Object.entries(owned)) {
			for (const routeId of deployment.routeIds) {
				const owner = graph.routes[routeId]?.providerId;
				if (owner && owner !== providerId)
					throw new Error(`${id}: route ${routeId} belongs to ${owner}, not ${providerId}`);
			}
			deployments.push([id, deployment]);
			deploymentProviders.set(id, providerId);
		}
	// In the order that one map of them had.
	graph.deployments = Object.fromEntries(
		deployments.sort(([left], [right]) => left.localeCompare(right))
	);
	return { source: { ...exported, graph }, deploymentProviders };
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

function same(left, right) {
	return canonicalJson(left) === canonicalJson(right);
}

/**
 * Whether an alias is another name that clients send for the model, compared as requests match
 * IDs. It moves one word of the ID, other than the first, to the other side of the version beside
 * it, as gateways that write Claude models version first send them (`claude-4.5-opus`). It can be
 * the name of the model's weights repository, which the hosts of open weights and the gateways
 * that list them send, as OpenRouter and Vercel send `gemma-4-31b-it`, often without the author's
 * name that begins it or the precision that ends it (`nemotron-3-ultra-550b-a55b` for
 * `NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16`). Where the author's API serves the name as this model,
 * it can also add or remove the snapshot date as the last part (`gpt-5.5`), or be the model's
 * group whose ID begins the model's (`gpt-5.6` for `gpt-5.6-sol`).
 */
function isModelAlias(modelId, model, alias, authorNames) {
	const id = selectorKey(modelId);
	const name = selectorKey(alias);
	if (versionSwaps(id.split('-')).includes(name)) return true;
	if (weightsNames(model, authorNames).includes(name)) return true;
	if (model.snapshot !== null) {
		for (const date of [model.snapshot, model.snapshot.replaceAll('-', '')])
			if (name === `${id}-${date}` || id === `${name}-${date}`) return true;
	}
	return model.groupIds.some(
		(groupId) => selectorKey(groupId) === name && id.startsWith(`${name}-`)
	);
}

// The weight formats that end a repository's name, which name how its files store the weights and
// not another model.
const weightPrecisions = new Set(['bf16', 'fp16', 'fp8', 'fp4', 'nvfp4', 'mxfp4', 'int8', 'int4']);

/** The names of a model's weights repository, with and without its author's name and precision. */
function weightsNames(model, authorNames) {
	if (!model.weightsUrl) return [];
	const repository = selectorKey(new URL(model.weightsUrl).pathname.split('/').at(-1));
	const parts = repository.split('-');
	const names = [];
	for (const end of weightPrecisions.has(parts.at(-1)) ? [parts.length, -1] : [parts.length])
		for (const start of authorNames.has(parts[0]) ? [0, 1] : [0])
			names.push(parts.slice(start, end).join('-'));
	return names;
}

/** The spellings of an ID's parts with one word, other than the first, moved across the version beside it. */
function versionSwaps(parts) {
	const version = (part) => /\d/u.test(part);
	const swaps = [];
	for (let start = 1; start < parts.length; start++) {
		if (!version(parts[start]) || version(parts[start - 1])) continue;
		let end = start;
		while (end < parts.length && version(parts[end])) end++;
		const run = parts.slice(start, end);
		if (start > 1)
			swaps.push(
				[...parts.slice(0, start - 1), ...run, parts[start - 1], ...parts.slice(end)].join('-')
			);
		if (end < parts.length)
			swaps.push([...parts.slice(0, start), parts[end], ...run, ...parts.slice(end + 1)].join('-'));
	}
	return swaps;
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

// Missing values inherit, objects merge recursively, and every present scalar,
// array, or null replaces the inherited value.
function mergeFacts(base, override) {
	if (override === undefined) return structuredClone(base);
	if (!isPlainObject(base) || !isPlainObject(override)) return structuredClone(override);
	const merged = structuredClone(base);
	for (const [key, value] of Object.entries(override)) {
		merged[key] = mergeFacts(base[key], value);
	}
	return merged;
}

function rejectRedundantOverride(base, override, owner) {
	// A fact that the base does not state has nothing to repeat.
	if (override === undefined || base === undefined) return;
	if (!isPlainObject(base) || !isPlainObject(override)) {
		if (same(base, override)) throw new Error(`${owner} redundantly repeats its inherited value`);
		return;
	}
	for (const [key, value] of Object.entries(override)) {
		rejectRedundantOverride(base[key], value, `${owner}.${key}`);
	}
}

/**
 * A record's own note as the list that compiled records hold, where each note names the record
 * that states it. A route record also holds its provider's notes, a group and a model those of
 * their author and groups, and a deployment record those of its routes and its model.
 */
function ownNotes(kind, id, text) {
	return text === undefined ? [] : [{ kind, id, text }];
}

function normalizeSourceGraph(sourceGraph, companies) {
	// An author and a provider take their headquarters from their company. An author whose company
	// no source names has unknown headquarters; the schema refuses a provider without a company.
	const headquarteredCountry = (kind, id, companyId) => {
		if (companyId === 'unknown') return 'unknown';
		if (!Object.hasOwn(companies, companyId))
			throw new Error(`${kind} ${id}: companies does not list ${companyId}`);
		return companies[companyId].headquarteredCountry;
	};
	return {
		groups: Object.fromEntries(
			Object.entries(sourceGraph.groups ?? {}).map(([id, group]) => [
				id,
				{
					...group,
					parentIds: [...(group.parentIds ?? [])].sort(),
					notes: ownNotes('group', id, group.notes)
				}
			])
		),
		authors: Object.fromEntries(
			Object.entries(sourceGraph.authors).map(([id, author]) => [
				id,
				{
					...author,
					headquarteredCountry: headquarteredCountry('author', id, author.companyId),
					aliases: [...(author.aliases ?? [])],
					notes: ownNotes('author', id, author.notes)
				}
			])
		),
		models: Object.fromEntries(
			Object.entries(sourceGraph.models).map(([id, model]) => [
				id,
				{
					...model,
					groupIds: [...(model.groupIds ?? [])].sort(),
					maxInputTokens: model.maxInputTokens ?? model.contextWindowTokens,
					aliases: [...(model.aliases ?? [])],
					capabilities: model.capabilities ?? {},
					knowledgeCutoff: model.knowledgeCutoff ?? null,
					notes: ownNotes('model', id, model.notes),
					reasoning: model.reasoning,
					reasoningEfforts: [...(model.reasoningEfforts ?? [])],
					reasoningEffortsByInterface: model.reasoningEffortsByInterface ?? {},
					reasoningMaxTokens: model.reasoningMaxTokens ?? null,
					reasoningDefault: model.reasoningDefault ?? null,
					sampling: model.sampling ?? {},
					promptCacheMinimumTokens: model.promptCacheMinimumTokens ?? null,
					refusalsRemoved: model.refusalsRemoved ?? false,
					inputLimits: model.inputLimits ?? {},
					minimumRetentionDays: model.minimumRetentionDays ?? null,
					snapshot: model.snapshot ?? null,
					succeeds: model.succeeds ?? null,
					// The models that name this one in `succeeds`, which no record states.
					successorIds: Object.entries(sourceGraph.models)
						.filter(([, other]) => other.succeeds === id)
						.map(([otherId]) => otherId)
						.sort(),
					weightsUrl: model.weightsUrl ?? null
				}
			])
		),
		providers: Object.fromEntries(
			Object.entries(sourceGraph.providers).map(([id, provider]) => [
				id,
				{
					...provider,
					headquarteredCountry: headquarteredCountry('provider', id, provider.companyId),
					aliases: [...(provider.aliases ?? [])],
					accountOptions: (provider.accountOptions ?? []).map((option) => ({
						...option,
						group: option.group ?? null,
						dataHandling: option.dataHandling ?? {},
						grants: option.grants ?? []
					})),
					// Source states only the guarantees that a provider gives and the companies that it
					// shares requests with.
					dataHandling: {
						zeroDataRetention: false,
						tee: false,
						teeVerified: false,
						isolatedPromptCache: false,
						sharedWith: [],
						certifications: [],
						...provider.dataHandling
					},
					notes: ownNotes('provider', id, provider.notes)
				}
			])
		),
		routes: Object.fromEntries(
			Object.entries(sourceGraph.routes).map(([id, route]) => [
				id,
				{
					...route,
					// Source states document formats only on routes that read some, and end-to-end
					// encryption only on routes that have it.
					documentFormats: route.documentFormats ?? { extensions: [], mediaTypes: [] },
					inputLimits: route.inputLimits ?? {},
					dataHandling: { endToEndEncrypted: false, ...route.dataHandling }
				}
			])
		),
		deployments: sourceGraph.deployments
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

// The certifications that an account option can grant, each to a record that lists the entry
// that it names. No record lists a granted one.
const grantedCertifications = { hipaa: 'hipaa-eligible' };

/**
 * Throws unless each account option of each provider covers routes of the provider, changes a
 * fact, and leaves every record that it reaches valid. Two options that an account can hold
 * together set no fact twice on one route, so their order decides nothing.
 */
function validateAccountOptions(graph, deployments, places, companies) {
	// Providers share option IDs, and a policy or a credential names an option once for all of
	// them, so each spelling stands for one option ID.
	const sharedOptions = new Map();
	for (const [providerId, { accountOptions }] of Object.entries(graph.providers)) {
		for (const [index, option] of accountOptions.entries()) {
			const owner = `${providerId}.accountOptions.${option.id}`;
			const effect = option.dataHandling;
			const changes = [...Object.keys(effect), ...option.grants];
			if (
				accountOptions.findIndex(({ id }) => selectorKey(id) === selectorKey(option.id)) !== index
			)
				throw new Error(`${owner}: another option has this ID`);
			const shared = sharedOptions.get(selectorKey(option.id));
			if (shared !== undefined && shared !== option.id)
				throw new Error(`${owner}: ${option.id} names ${shared} at another provider`);
			sharedOptions.set(selectorKey(option.id), option.id);
			if (
				option.routes.some(
					(routeId, at) =>
						graph.routes[routeId]?.providerId !== providerId || routeId <= option.routes[at - 1]
				)
			)
				throw new Error(`${owner}: routes must list routes of ${providerId}, in order, once each`);
			// An option that changes no fact opens deployments that require it.
			if (
				changes.length === 0 &&
				!Object.values(deployments).some((deployment) =>
					option.routes.some(
						(routeId) =>
							Object.hasOwn(deployment.routes, routeId) &&
							deployment.requiredAccountOptions.includes(option.id)
					)
				)
			)
				throw new Error(`${owner}: changes nothing and no deployment requires it`);
			if (
				option.grants.some(
					(id, at) => !Object.hasOwn(grantedCertifications, id) || id <= option.grants[at - 1]
				)
			)
				throw new Error(`${owner}: grants must list granted certifications, in order, once each`);
			for (const other of accountOptions.slice(0, index)) {
				const together = option.group === null || option.group !== other.group;
				const set = [...Object.keys(other.dataHandling), ...other.grants];
				if (
					together &&
					option.routes.some((routeId) => other.routes.includes(routeId)) &&
					changes.some((change) => set.includes(change))
				)
					throw new Error(
						`${owner}: changes what ${other.id} changes on a shared route, so give both one group`
					);
			}
			// The provider's company receives every request already. A hosting does too, so an option
			// that shares with one company adds nothing where that company runs the model, as Anthropic
			// runs Mythos for Google Cloud.
			if ((effect.sharedWith ?? []).includes(graph.providers[providerId].companyId))
				throw new Error(`${owner}: sharedWith names only companies other than the provider's`);
			for (const routeId of option.routes) {
				const records = Object.entries(deployments).filter(([, deployment]) =>
					deployment.routes[routeId]?.accountOptions.includes(option.id)
				);
				if (records.length === 0) throw new Error(`${owner}: reaches no deployment on ${routeId}`);
				for (const [deploymentId, deployment] of records)
					validateDataHandling(
						`${owner} on ${deploymentId}`,
						withAccountOption(deployment.routes[routeId].dataHandling, effect, deployment.hosting),
						places,
						companies
					);
				for (const id of option.grants)
					if (
						!records.some(([, deployment]) =>
							deployment.routes[routeId].dataHandling.certifications.includes(
								grantedCertifications[id]
							)
						)
					)
						throw new Error(
							`${owner}: no deployment on ${routeId} lists ${grantedCertifications[id]}`
						);
			}
		}
	}
}

// A record's data handling for an account that holds an option: each fact that the option sets
// replaces the record's, and the companies that it shares content with join the record's, but for
// the hosting, which receives every request.
function withAccountOption(dataHandling, { sharedWith = [], ...set }, hosting) {
	return {
		...dataHandling,
		...set,
		sharedWith: [
			...new Set([...dataHandling.sharedWith, ...sharedWith.filter((id) => id !== hosting)])
		].sort()
	};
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
// calls without functions and no tool choice without a tool.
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
// interfaces, stay on the route. A capability needs the route, the model and the deployment.
function servedFacts(graph, model, deployment, hosting) {
	const overrides = deployment.overrides ?? {};
	const contextWindowTokens = overrides.contextWindowTokens ?? model.contextWindowTokens;
	const reasoningEfforts = overrides.reasoningEfforts ?? model.reasoningEfforts;
	const routes = {};
	const required = deployment.requiredAccountOptions ?? [];
	for (const routeId of [...deployment.routeIds].sort()) {
		const route = graph.routes[routeId];
		// Every request on a route reaches the provider's API, converted or not, so a model's
		// shorter effort list for that API applies there.
		const interfaceEfforts = model.reasoningEffortsByInterface[route.interface];
		const selected = selectedDataHandling(graph, route.providerId, hosting, deployment);
		const dataHandling = mergeFacts(
			mergeFacts(route.dataHandling, selected),
			overrides.dataHandling ?? {}
		);
		// The model's developer can require a retention wherever the model runs, which replaces a
		// shorter one. An unknown retention stays unknown.
		if (
			dataHandling.retentionDays !== null &&
			dataHandling.retentionDays < model.minimumRetentionDays
		)
			dataHandling.retentionDays = model.minimumRetentionDays;
		// An option under that retention stays off the record whole, which would also hide a company
		// that it shares content with or a use for training. Such an option states two arrangements.
		for (const option of graph.providers[route.providerId].accountOptions) {
			if (
				option.routes.includes(routeId) &&
				!option.coversRequiredRetention &&
				option.dataHandling.retentionDays < model.minimumRetentionDays &&
				(option.dataHandling.sharedWith?.length || option.dataHandling.trainingUse)
			) {
				throw new Error(
					`${route.providerId}: account option ${option.id} sets a retention under the ${model.minimumRetentionDays} days that a model on ${routeId} requires and also shares content or allows training; state the two in separate options`
				);
			}
		}
		// Only Anthropic runs code execution for Claude, and only Anthropic runs a web tool's or the
		// MCP connector's versions after the basic one, so a deployment that another company hosts on
		// a route that both serve, as Azure does, offers no code execution and runs the first version
		// that the route lists.
		// Reviewed 2026-12-04: https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry
		// and https://docs.cloud.google.com/gemini/platform/models/partner-models/claude/web-search
		const versions = (offer) =>
			offer.versions && hosting !== 'anthropic' ? offer.versions.slice(0, 1) : offer.versions;
		const offers = route.hostedTools.filter(
			(offer) =>
				overrides.hostedTools?.[offer.tool] !== false &&
				!(
					offer.tool === 'code_interpreter' &&
					route.interface === 'messages' &&
					hosting !== 'anthropic'
				)
		);
		routes[routeId] = withoutUnusable(
			{
				// The provider's account options that reach this record: those that cover its route,
				// that the deployment does not remove, that set no fact which the record leaves unknown,
				// as Microsoft's preview terms leave retention, whose retention is not under its model's
				// minimum unless they cover required retention, and that the deployment requires or that
				// change the record, by a fact that differs or a certification that it is eligible for.
				accountOptions: graph.providers[route.providerId].accountOptions
					.filter(
						(option) =>
							option.routes.includes(routeId) &&
							overrides.accountOptions?.[option.id] !== false &&
							!Object.keys(option.dataHandling).some((field) => dataHandling[field] === null) &&
							(option.coversRequiredRetention ||
								!(option.dataHandling.retentionDays < model.minimumRetentionDays)) &&
							(required.includes(option.id) ||
								!same(
									withAccountOption(dataHandling, option.dataHandling, hosting),
									dataHandling
								) ||
								option.grants.some((id) =>
									dataHandling.certifications.includes(grantedCertifications[id])
								))
					)
					.map((option) => option.id),
				capabilities: Object.fromEntries(
					capabilityNames.map((name) => [
						name,
						route.capabilities[name] &&
							model.capabilities[name] !== false &&
							overrides.capabilities?.[name] !== false
					])
				),
				dataHandling: Object.fromEntries(
					dataHandlingFields.map((field) => [field, dataHandling[field]])
				),
				documentFormats: Object.fromEntries(
					['extensions', 'mediaTypes'].map((field) => [
						field,
						route.documentFormats[field].filter(
							(format) => overrides.documentFormats?.[field].includes(format) ?? true
						)
					])
				),
				hostedTools: Object.fromEntries(
					offers.map((offer) => [
						offer.tool,
						{
							...(offer.versions && { versions: versions(offer) }),
							// A deployment can state certifications of its own, so a tool keeps those of them
							// that its list names, and no certification covers a remote MCP server.
							dataHandling: toolFacts(
								offer.tool === 'mcp' ? unknownDestination : offer.dataHandling,
								dataHandling.certifications
							),
							pricing: structuredClone(offer.pricing ?? {})
						}
					])
				),
				inputLimits: narrowestInputLimits(
					route.inputLimits,
					model.inputLimits,
					overrides.inputLimits ?? {}
				),
				inputModalities: (overrides.inputModalities ?? model.inputModalities).filter((modality) =>
					route.inputModalities.includes(modality)
				),
				sampling: Object.fromEntries(
					samplingNames.map((name) => [
						name,
						route.sampling[name] &&
							model.sampling[name] !== false &&
							overrides.sampling?.[name] !== false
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
		contextWindowTokens,
		maxInputTokens: Math.min(overrides.maxInputTokens ?? model.maxInputTokens, contextWindowTokens),
		maxOutputTokens: overrides.maxOutputTokens ?? model.maxOutputTokens,
		outputModalities: [...(overrides.outputModalities ?? model.outputModalities)],
		pricing: structuredClone(deployment.pricing),
		promptCacheMinimumTokens: !cachesPrompts
			? null
			: overrides.promptCacheMinimumTokens === undefined
				? model.promptCacheMinimumTokens
				: overrides.promptCacheMinimumTokens,
		reasoning: overrides.reasoning ?? model.reasoning,
		reasoningDefault:
			overrides.reasoningDefault === undefined
				? model.reasoningDefault
				: overrides.reasoningDefault,
		reasoningMaxTokens:
			overrides.reasoningMaxTokens === undefined
				? model.reasoningMaxTokens
				: overrides.reasoningMaxTokens,
		routes
	};
}

// A route's hosted tools in canonical order, each tool once, with only its own call meters and
// places that locations lists. Each deployment of the route runs those that its overrides keep.
function compileHostedTools(routeId, routeInterface, source, places, companies, certifications) {
	const offers = (source ?? []).map((offer, index) => {
		const owner = `${routeId}.hostedTools[${index}]`;
		if (!hostedToolRanks.has(offer.tool)) throw new Error(`${owner}: unknown tool ${offer.tool}`);
		// Claude's API names a web tool's version in its type and the MCP connector's version in the
		// anthropic-beta header, and its hostings run different versions, so each such offer lists
		// those that it runs, oldest first.
		const versionPrefix =
			routeInterface === 'messages' &&
			{ web_search: 'web_search_', web_fetch: 'web_fetch_', mcp: 'mcp-client-' }[offer.tool];
		if (Boolean(versionPrefix) !== Boolean(offer.versions))
			throw new Error(
				`${owner}: ${versionPrefix ? 'list the versions that it runs' : 'only a Claude web tool or MCP connector lists versions'}`
			);
		if (
			offer.versions?.some(
				(version, at) =>
					!version.startsWith(versionPrefix) || (at > 0 && version <= offer.versions[at - 1])
			)
		)
			throw new Error(`${owner}: list each version of ${offer.tool} once, oldest first`);
		for (const meter of Object.keys(offer.pricing ?? {})) {
			if (!hostedToolMeters[offer.tool].includes(meter)) {
				throw new Error(`${owner}: ${offer.tool} has no call meter ${meter}`);
			}
		}
		if (offer.tool === 'mcp' && offer.dataHandling)
			throw new Error(`${owner}: mcp states no dataHandling, because the request names its server`);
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
				throw new Error(`${owner}: certifications lists every entry of its route, so leave it out`);
		}
		return {
			tool: offer.tool,
			...(offer.versions && { versions: [...offer.versions] }),
			...(offer.pricing && { pricing: structuredClone(offer.pricing) }),
			dataHandling: toolFacts(
				offer.tool === 'mcp' ? unknownDestination : (offer.dataHandling ?? {}),
				certifications
			)
		};
	});
	offers.sort((left, right) => hostedToolRanks.get(left.tool) - hostedToolRanks.get(right.tool));
	if (new Set(offers.map((offer) => offer.tool)).size !== offers.length) {
		throw new Error(`${routeId}: each hosted tool has one offer`);
	}
	return offers;
}

// Overrides may only narrow what the model and routes offer, except the output limit of a
// deployment that another company than the model's author runs: the model's limit is the one of its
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
	const overrides = deployment.overrides ?? {};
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
		if (!overrides[field]) continue;
		validateCanonicalList(overrides[field], canonicalModalityRanks, `${deploymentId}: ${field}`);
		for (const modality of overrides[field]) {
			if (!model[field].includes(modality)) {
				throw new Error(`${deploymentId}.overrides.${field} may only remove a modality`);
			}
		}
	}
	for (const [tool, value] of Object.entries(overrides.hostedTools ?? {})) {
		if (!hostedToolRanks.has(tool) || value !== false) {
			throw new Error(`${deploymentId}.overrides.hostedTools.${tool} may only remove a tool`);
		}
	}
	if (overrides.documentFormats) {
		const owner = `${deploymentId}.overrides`;
		validateDocumentFormats(overrides.documentFormats, owner);
		for (const [field, formats] of Object.entries(overrides.documentFormats)) {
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
	if (overrides.reasoning !== undefined && model.reasoning === 'unsupported') {
		throw new Error(`${deploymentId}.overrides.reasoning gives reasoning to a model without it`);
	}
	if (overrides.reasoning === model.reasoning) {
		throw new Error(
			`${deploymentId}.overrides.reasoning does not change what the deployment serves`
		);
	}
	if (
		served.reasoning === 'unsupported' &&
		((overrides.reasoningEfforts ?? model.reasoningEfforts).length > 0 ||
			served.reasoningMaxTokens !== null)
	) {
		throw new Error(`${deploymentId}: unsupported reasoning cannot expose controls`);
	}
	for (const [name, value] of Object.entries(overrides.capabilities ?? {})) {
		if (!capabilityNames.includes(name) || value !== false) {
			throw new Error(
				`${deploymentId}.overrides.capabilities.${name} may only remove a capability`
			);
		}
	}
	validateSamplingRemovals(`${deploymentId}.overrides`, overrides.sampling);
	validateInputLimits(`${deploymentId}.overrides`, overrides.inputLimits ?? {});
	validateReasoningDefault(
		deploymentId,
		served.reasoningDefault,
		served.reasoning,
		overrides.reasoningEfforts ?? model.reasoningEfforts
	);
	if (
		overrides.promptCacheMinimumTokens !== undefined &&
		served.promptCacheMinimumTokens === null &&
		overrides.promptCacheMinimumTokens !== null
	) {
		throw new Error(
			`${deploymentId}: a deployment that caches no prompts has no promptCacheMinimumTokens`
		);
	}
	if (overrides.reasoningEfforts) {
		let previousRank = -1;
		for (const effort of overrides.reasoningEfforts) {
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
	// some; only an override of [] says that a deployment takes none.
	if ((overrides.reasoningEfforts ?? model.reasoningEfforts).length > 0) {
		for (const [routeId, route] of Object.entries(served.routes)) {
			if (route.reasoningEfforts.length === 0) {
				throw new Error(`${deploymentId}: ${routeId} serves none of its reasoning efforts`);
			}
		}
	}
	const reasoningMaxTokens = served.reasoningMaxTokens;
	if (reasoningMaxTokens && overrides.reasoningMaxTokens) {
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
		for (const offer of graph.routes[routeId].hostedTools) {
			for (const meter of Object.keys(deployment.pricing)) {
				if (offer.pricing?.[meter]) {
					throw new Error(
						`${deploymentId}.pricing.${meter} repeats the ${offer.tool} price of route ${routeId}`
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
		// Only OpenAI's own Responses API runs file search, hosted shells and image generation. Claude's
		// wire also runs remote MCP and code, and Gemini's generateContent also runs code. Claude's
		// code offer is Anthropic's code execution, which the gateway runs only for a web search or
		// web fetch that lets code call it (dynamic filtering).
		const geminiWire = graph.routes[routeId].interface === 'generate_content';
		for (const tool of ['file_search', 'shell', 'image_generation']) {
			if (anthropicWire && route.hostedTools[tool]) {
				throw new Error(`${deploymentId} on ${routeId}: Claude's wire has no ${tool}`);
			}
		}
		for (const tool of ['mcp', 'file_search', 'shell', 'image_generation']) {
			if (geminiWire && route.hostedTools[tool]) {
				throw new Error(`${deploymentId} on ${routeId}: Gemini's wire has no ${tool}`);
			}
		}
		for (const tool of ['enterprise_web_search', 'google_maps', 'vertex_ai_search']) {
			if (!geminiWire && route.hostedTools[tool]) {
				throw new Error(`${deploymentId} on ${routeId}: only Gemini's wire has ${tool}`);
			}
		}
		// Each wire charges a search on its own meters, so an offer must price exactly those, and no
		// call bills at zero.
		const searchMeters = anthropicWire
			? anthropicWebSearchMeters
			: geminiWire
				? googleSearchMeters
				: openaiWebSearchMeters;
		for (const [tool, required] of [
			['web_search', searchMeters],
			['enterprise_web_search', googleEnterpriseSearchMeters],
			['vertex_ai_search', googleDataStoreSearchMeters],
			['file_search', openaiFileSearchMeters]
		]) {
			const offer = route.hostedTools[tool];
			if (offer && !same(Object.keys(offer.pricing).sort(), [...required].sort())) {
				throw new Error(
					`${deploymentId} on ${routeId}: ${tool} needs exactly the meters ${required.join(', ')}`
				);
			}
		}
	}
	// A cached token costs its own price, which the gateway requires of a route that caches, and a
	// deployment whose routes cache nothing has no cached token to price.
	const caches = Object.values(served.routes).some(
		(route) => route.capabilities.implicitPromptCaching || route.capabilities.explicitPromptCaching
	);
	if (caches !== Object.hasOwn(served.pricing, 'cached_input_tokens')) {
		throw new Error(
			caches
				? `${deploymentId} caches prompts, so it prices cached_input_tokens`
				: `${deploymentId}.pricing.cached_input_tokens prices a cache that no route of it has`
		);
	}
	for (const [meter, rates] of Object.entries(served.pricing)) {
		for (const rate of Object.keys(rates)) {
			const cutoff = /^per_mill_context_gt_([1-9][0-9]*)k$/.exec(rate)?.[1];
			if (cutoff && Number(cutoff) * 1000 >= served.maxInputTokens) {
				throw new Error(`${deploymentId}.pricing.${meter}.${rate} must be below the input limit`);
			}
		}
	}
}

// Every override must change a fact that the deployment serves on at least one route, so the
// source never states a value that the model, a route or its upstream fields already set.
function rejectMaskedOverrides(graph, deploymentId, model, deployment, served, hosting) {
	const overrides = deployment.overrides ?? {};
	const paths = Object.entries(overrides).flatMap(([key, value]) =>
		['accountOptions', 'capabilities', 'dataHandling', 'hostedTools', 'sampling'].includes(key)
			? Object.keys(value).map((name) => [key, name])
			: key === 'inputLimits'
				? Object.entries(value).flatMap(([kind, limit]) =>
						requestLimitFields.includes(kind)
							? [[key, kind]]
							: Object.keys(limit).map((field) => [key, kind, field])
					)
				: [[key]]
	);
	for (const path of paths) {
		const without = structuredClone(deployment);
		let target = without.overrides;
		for (const key of path.slice(0, -1)) target = target[key];
		delete target[path.at(-1)];
		if (same(servedFacts(graph, model, without, hosting), served)) {
			throw new Error(
				`${deploymentId}.overrides.${path.join('.')} does not change what the deployment serves`
			);
		}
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
		if (kept && deployments.every(({ deployment }) => deployment.overrides?.[field] !== undefined))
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
	if (
		model.promptCacheMinimumTokens !== null &&
		deployments.every(({ deployment, hosting, served }) =>
			same(
				servedFacts(graph, { ...model, promptCacheMinimumTokens: null }, deployment, hosting),
				served
			)
		)
	)
		throw new Error(
			`${modelId}.promptCacheMinimumTokens is a minimum that none of its deployments keeps`
		);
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
	const { base, states, periods } = periodStates(source.graph);
	const graph = compileGraph(base, places, companies);
	const schedule = [];
	const graphs = [graph];
	for (const state of states) {
		const compiled = compileGraph(state.graph, places, companies);
		graphs.push(compiled);
		addScheduleEntry(schedule, state.start, graph, compiled);
	}
	requireNamedCompanies(companies, graphs);
	requireNamedPlaces(locations, graphs);
	return { locations, companies, graph, schedule, periods };
}

/**
 * Throws unless a record names each company, in the base graph or a dated state: as the company
 * of an author or a provider, as a hosting, or as one that requests are shared with.
 */
function requireNamedCompanies(companies, graphs) {
	const named = new Set();
	for (const graph of graphs) {
		for (const kind of ['authors', 'providers'])
			for (const { companyId } of Object.values(graph[kind])) named.add(companyId);
		for (const { accountOptions } of Object.values(graph.providers))
			for (const { dataHandling } of accountOptions)
				for (const company of dataHandling.sharedWith ?? []) named.add(company);
		for (const { hostedTools } of Object.values(graph.routes))
			for (const { dataHandling } of hostedTools)
				for (const company of dataHandling.sharedWith ?? []) named.add(company);
		for (const { hosting, routes } of Object.values(graph.deployments)) {
			named.add(hosting);
			for (const { dataHandling } of Object.values(routes))
				for (const company of dataHandling.sharedWith) named.add(company);
		}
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
 * account location names.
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
		if (kind === CLOUD_REGION && !graphs.some((graph) => Object.hasOwn(graph.providers, provider)))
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

/** The files that a build writes: the root, and each part that it names by its SHA-256. */
export function catalogFiles(catalog) {
	const { root, parts } = partitionCatalog(catalog);
	return {
		rootJson: canonicalJson(root),
		parts: new Map(parts.map(({ json, sha256 }) => [`${sha256}.json`, json]))
	};
}

// An entry lists every node that differs from the base graph, so a reader needs only the
// base and the latest entry that has started. Periods cannot add or remove nodes.
function addScheduleEntry(schedule, start, base, state) {
	const graph = {};
	for (const [kind, nodes] of Object.entries(state)) {
		if (!same(Object.keys(nodes).sort(), Object.keys(base[kind]).sort())) {
			throw new Error(`The ${kind} at ${start} differ from the base graph`);
		}
		for (const [id, node] of Object.entries(nodes)) {
			if (!same(node, base[kind][id])) (graph[kind] ??= {})[id] = node;
		}
	}
	if (!same(graph, schedule.at(-1)?.graph ?? {})) schedule.push({ start, graph });
}

function compileGraph(source, places, companies) {
	const sourceGraph = normalizeSourceGraph(source, companies);
	orderModelGroups(sourceGraph.groups);
	for (const [id, group] of Object.entries(sourceGraph.groups)) {
		requireNode(sourceGraph.authors, group.authorId, id);
		for (const parentId of group.parentIds) {
			if (sourceGraph.groups[parentId].authorId !== group.authorId) {
				throw new Error(`Group ${id}: parent ${parentId} belongs to another author`);
			}
		}
	}
	for (const [id, model] of Object.entries(sourceGraph.models)) {
		requireNode(sourceGraph.authors, model.authorId, id);
		if (new Set(model.groupIds).size !== model.groupIds.length) {
			throw new Error(`Model ${id}: groupIds must be unique`);
		}
		for (const groupId of model.groupIds) {
			if (requireNode(sourceGraph.groups, groupId, id).authorId !== model.authorId) {
				throw new Error(`Model ${id}: group ${groupId} belongs to another author`);
			}
		}
	}
	// A group and a model also list the notes of their author and of each group above them, top
	// down, as a deployment lists its model's, so the page of every record that a note applies to
	// shows it. A group that two paths reach adds its note once.
	const inheritedNotes = (authorId, groupIds, own) => [
		...sourceGraph.authors[authorId].notes,
		...ancestorGroupIds(sourceGraph.groups, groupIds).flatMap((groupId) =>
			sourceGraph.groups[groupId].notes.filter(
				(note) => note.kind === 'group' && note.id === groupId
			)
		),
		...own
	];
	const groupNotes = Object.values(sourceGraph.groups).map((group) => [
		group,
		inheritedNotes(group.authorId, group.parentIds, group.notes)
	]);
	for (const [group, notes] of groupNotes) group.notes = notes;
	for (const model of Object.values(sourceGraph.models))
		model.notes = inheritedNotes(model.authorId, model.groupIds, model.notes);
	// Who runs the models of each route unless a deployment names another hosting. A deployment's
	// record states its hosting, so a route's record does not.
	const hostings = new Map();
	const graph = {
		...sourceGraph,
		routes: Object.fromEntries(
			Object.entries(sourceGraph.routes).map(([routeId, route]) => {
				const provider = requireNode(sourceGraph.providers, route.providerId, routeId);
				if (!providerInterfaces.has(route.interface))
					throw new Error(`${routeId}: interface must be a provider API`);
				// A route takes requests of its own API whenever clients can call that API.
				if (
					canonicalInterfaceRanks.has(route.interface) &&
					!route.acceptedInterfaces.includes(route.interface)
				)
					throw new Error(`${routeId}: acceptedInterfaces must list ${route.interface}`);
				validateCanonicalList(
					route.acceptedInterfaces,
					canonicalInterfaceRanks,
					`${routeId}: acceptedInterfaces`
				);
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
				rejectRedundantOverride(
					provider.dataHandling,
					route.dataHandling,
					`${routeId}.dataHandling`
				);
				const dataHandling = mergeFacts(provider.dataHandling, route.dataHandling);
				for (const field of dataHandlingFields) {
					if (!(field in dataHandling)) {
						throw new Error(`${routeId}: dataHandling.${field} is unresolved`);
					}
				}
				validateDataHandling(routeId, dataHandling, places, companies);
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
					acceptedInterfaces: [...route.acceptedInterfaces],
					batch: route.batch === true,
					supportsCancellation: route.supportsCancellation === true,
					postQuantumTls: route.postQuantumTls === true,
					inputModalities: [...route.inputModalities],
					documentFormats: structuredClone(route.documentFormats),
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
					hostedTools,
					retirementDate,
					...modes,
					notes: [...provider.notes, ...ownNotes('route', routeId, route.notes)]
				};
				// A route states its facts for every model on it, so none that no model on it could use.
				const unusable = unusableFacts(record, hostedTools.length > 0);
				if (unusable.length > 0)
					throw new Error(
						`${routeId}: ${unusable.join(', ')} needs content or a tool that the route does not take`
					);
				return [routeId, record];
			})
		)
	};
	const selectors = new Map();
	const groupSelectors = new Map();
	const deployments = {};
	const modelDeployments = new Map();

	function validateQualifierAliases(nodes, kind) {
		const qualifiers = new Map();
		for (const [id, node] of Object.entries(nodes)) {
			validateAliasCount(node.aliases, kind, id);
			for (const qualifier of [id, ...node.aliases]) {
				if (qualifier.trim() !== qualifier || qualifier.includes('/')) {
					throw new Error(`${kind} ${id}: qualifier ${qualifier} is not canonical`);
				}
				const owner = qualifiers.get(selectorKey(qualifier));
				if (owner) {
					throw new Error(`${kind} qualifier ${qualifier} belongs to both ${owner} and ${id}`);
				}
				qualifiers.set(selectorKey(qualifier), id);
			}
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

	function validateAliasCount(aliases, kind, id) {
		if (aliases.length > maxAliasesPerNode) {
			throw new Error(`${kind} ${id}: select at most ${maxAliasesPerNode} aliases`);
		}
	}

	// An ID alone names a model, by its ID or an alias, or a deployment, and `group:` names a
	// group, so each of the two namespaces holds one owner for each spelling that a request matches.
	function addSelector(namespace, selector, kind, id) {
		if (selector.trim() !== selector || selector.includes('/')) {
			throw new Error(`${kind} ${id}: selector ${selector} is not canonical`);
		}
		const owner = namespace.get(selectorKey(selector));
		if (owner) throw new Error(`${selector} selects both ${owner} and ${kind}:${id}`);
		namespace.set(selectorKey(selector), `${kind}:${id}`);
	}

	validateQualifierAliases(graph.authors, 'author');
	validateQualifierAliases(graph.providers, 'provider');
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
		validateDataHandling(providerId, provider.dataHandling, places, companies);
		validateRetirementDate(providerId, provider.retirementDate);
	}

	for (const [modelId, model] of Object.entries(graph.models)) {
		validateAliasCount(model.aliases, 'model', modelId);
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
		if (!validDate(model.releaseDate)) throw new Error(`${modelId}: releaseDate is invalid`);
		if ((model.openWeights === true) !== (model.weightsUrl !== null)) {
			throw new Error(`${modelId}: state weightsUrl exactly when openWeights is true`);
		}
		if (model.succeeds === null) {
			// The author's names say what a model follows, so a later version of a line states it.
			const lines = new Set([model.name, ...model.aliases].map(modelLine));
			const earlier = Object.entries(graph.models).find(
				([, other]) =>
					other.authorId === model.authorId &&
					other.releaseDate < model.releaseDate &&
					lines.has(modelLine(other.name))
			);
			if (earlier) {
				throw new Error(
					`${modelId}: state succeeds, because ${earlier[0]} is an earlier version of its line`
				);
			}
		} else {
			const earlier = graph.models[model.succeeds];
			// A version follows an earlier one of its author, so the links form no loop.
			if (
				!earlier ||
				earlier.authorId !== model.authorId ||
				!(earlier.releaseDate < model.releaseDate)
			) {
				throw new Error(
					`${modelId}: succeeds must name a model of the same author that was released earlier`
				);
			}
		}
		for (const field of ['snapshot', 'knowledgeCutoff']) {
			if (model[field] !== null && !validDate(model[field])) {
				throw new Error(`${modelId}: ${field} is invalid`);
			}
		}
		for (const [name, value] of Object.entries(model.capabilities)) {
			if (!capabilityNames.includes(name) || value !== false) {
				throw new Error(`${modelId}.capabilities.${name} may only remove a capability`);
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
		if (
			model.reasoningMaxTokens &&
			(model.reasoningMaxTokens.minimum <= 0 ||
				model.reasoningMaxTokens.minimum > model.reasoningMaxTokens.maximum ||
				model.reasoningMaxTokens.maximum >= model.maxOutputTokens)
		) {
			throw new Error(`${modelId}: invalid manual reasoning token bounds`);
		}
		addSelector(selectors, modelId, 'model', modelId);
		for (const alias of model.aliases) {
			if (selectorKey(alias) === selectorKey(modelId)) {
				throw new Error(
					`${modelId}: alias ${alias} only respells the ID, which requests match with case ignored and dots and underscores read as hyphens`
				);
			}
			const authorNames = new Set(
				[model.authorId, ...(graph.authors[model.authorId].aliases ?? [])].map(selectorKey)
			);
			if (!isModelAlias(modelId, model, alias, authorNames)) {
				throw new Error(
					`${modelId}: alias ${alias} must move one word of the ID across its version, name its weights repository, add or remove its snapshot date, or name its group whose ID begins the ID`
				);
			}
			addSelector(selectors, alias, 'model', modelId);
		}
	}
	for (const groupId of Object.keys(graph.groups)) {
		addSelector(groupSelectors, groupId, 'group', groupId);
	}
	// Policies and `route:` selectors match a route ID as requests match model IDs.
	const routeSelectors = new Map();
	for (const routeId of Object.keys(graph.routes)) {
		addSelector(routeSelectors, routeId, 'route', routeId);
	}

	for (const [deploymentId, sourceDeployment] of Object.entries(graph.deployments)) {
		const deployment = structuredClone(sourceDeployment);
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
		const providerCompany = graph.providers[providerId].companyId;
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
		if (retirementDate !== null && retirementDate < model.releaseDate) {
			throw new Error(`${deploymentId}: retirementDate precedes model releaseDate`);
		}
		// A deployment's token prices hold on all of its routes, and a batch API bills its own, so a
		// batch deployment serves only batch routes and names no service tier.
		const batch = deployment.routeIds.map((routeId) => graph.routes[routeId].batch === true);
		if (new Set(batch).size > 1) {
			throw new Error(`${deploymentId}: split the batch routes from the others`);
		}
		// Stogas serves a deployment in the same ways on every route, so the gateway loads whole
		// records, and a deployment withdraws only a way that its routes offer.
		const modes = Object.fromEntries(
			STOGAS_MODES.map((mode) => {
				const offered = new Set(deployment.routeIds.map((routeId) => graph.routes[routeId][mode]));
				if (offered.size > 1)
					throw new Error(`${deploymentId}: split the routes that offer ${mode} from the others`);
				const [routes] = offered;
				if (deployment[mode] === false && !routes)
					throw new Error(`${deploymentId}: ${mode} is false already`);
				return [mode, routes && deployment[mode] !== false];
			})
		);
		// Stogas's own accounts hold no option that a provider grants by approval, so Stogas serves
		// such a deployment only with a customer's credential.
		if (deployment.requiredAccountOptions) modes.stogasManaged = false;
		// Routes of one provider repeat its notes, so each note shows once, in route order.
		const notes = [
			...new Map(
				deployment.routeIds
					.flatMap((routeId) => graph.routes[routeId].notes)
					.map((note) => [`${note.kind}:${note.id}`, note])
			).values(),
			...model.notes,
			...ownNotes('deployment', deploymentId, deployment.notes)
		];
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
			(providerId === 'chutes' &&
				deployment.routeIds.every(
					(routeId) =>
						JSON.stringify(selectorKeys) ===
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
			((providerId === 'aws' || providerId === 'google-cloud') &&
				(hosting === 'anthropic'
					? [undefined, 'global', 'us'].includes(deployment.upstream.inferenceGeo)
					: selectorKeys.includes('inferenceGeo') &&
						(deployment.upstream.serviceTier === undefined ||
							(hosting === 'google' &&
								(deployment.routeIds.join() === 'google-cloud-agent-platform-generate-content' ||
									(deployment.routeIds.join() === 'google-cloud-agent-platform-messages' &&
										deployment.upstream.serviceTier === 'fast'))))) &&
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
		// OpenAI runs a background request with a completion window only on the Responses API, at
		// Standard and without a stream, and the gateway sends no background request. Reviewed
		// 2026-11-28: https://developers.openai.com/api/docs/guides/background
		if (
			deployment.upstream.completionWindow &&
			(deployment.upstream.serviceTier !== undefined ||
				deployment.routeIds.join() !== 'openai-responses' ||
				deployment.overrides?.capabilities?.streaming !== false ||
				STOGAS_MODES.some((mode) => modes[mode]))
		) {
			throw new Error(
				`${deploymentId}: a completion window is an unserved Standard deployment on openai-responses that does not stream`
			);
		}
		// Source omits the standard tier; compiled deployments always name their tier.
		const upstream = {
			...deployment.upstream,
			serviceTier: deployment.upstream.serviceTier ?? 'standard'
		};
		// AWS and Google Cloud serve Claude through Anthropic's Messages API, and other models through
		// routes of their own: OpenAI's format on AWS, and on Google Cloud Gemini's own format,
		// OpenAI's format at one endpoint for the open models that Google runs, or the Responses API
		// of Meta or OpenAI for that company's models.
		const cloud = providerId === 'aws' || providerId === 'google-cloud';
		const otherModelRoutes = {
			aws: ['aws-bedrock-chat-completions'],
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
		// Bedrock serves a model through inference profiles, whose IDs name the geography and then
		// the model, whose own ID starts with anthropic for Claude, or in the Region of each request,
		// by the model's own ID, at the prices of the Regions that the deployment lists.
		const { inferenceGeo, model: upstreamModel, regions } = deployment.upstream;
		if (providerId === 'aws' && hosting === providerCompany && regions === undefined) {
			if (!upstreamModel.startsWith(`${inferenceGeo}.${anthropicWire ? 'anthropic.' : ''}`)) {
				throw new Error(`${deploymentId}: name the ${inferenceGeo} inference profile of the model`);
			}
		} else if (regions !== undefined) {
			if (upstreamModel.startsWith(`${inferenceGeo}.`)) {
				throw new Error(
					`${deploymentId}: a model that runs in its Region names no inference profile`
				);
			}
			if (regions.some((region, index) => index > 0 && regions[index - 1] >= region)) {
				throw new Error(`${deploymentId}: list each Region once, in order`);
			}
			const outside = regions.find((region) => AWS_REGION_GEOGRAPHY[region] !== inferenceGeo);
			if (outside) {
				throw new Error(
					`${deploymentId}: ${outside} is not a Region of the ${inferenceGeo} geography`
				);
			}
		}
		for (const routeId of cloud ? deployment.routeIds : []) {
			if (otherModelRoutes.includes(routeId) === anthropicWire) {
				throw new Error(`${deploymentId}: only models other than Claude use the ${routeId} route`);
			}
			// Meta's Responses API sits under Meta's publisher path, which serves no other author.
			if (routeId === 'google-cloud-agent-platform-meta-responses' && model.authorId !== 'meta') {
				throw new Error(`${deploymentId}: only Meta's models use the ${routeId} route`);
			}
			// OpenAI's Responses API sits under OpenAI's publisher path in the same way. Google runs
			// OpenAI's open models at the endpoint of the open models instead.
			if (
				routeId === 'google-cloud-agent-platform-openai-responses' &&
				(model.authorId !== 'openai' || model.openWeights)
			) {
				throw new Error(`${deploymentId}: only OpenAI's GPT models use the ${routeId} route`);
			}
			// The open models' endpoint takes the publisher and model in the body, as
			// openai/gpt-oss-120b-maas, while generateContent's URL and Meta's body name the model
			// alone.
			if (
				otherModelRoutes.includes(routeId) &&
				providerId === 'google-cloud' &&
				(routeId === 'google-cloud-agent-platform-chat-completions') !== upstreamModel.includes('/')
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
		modelDeployments.set(deployment.modelId, [
			...(modelDeployments.get(deployment.modelId) ?? []),
			{ deployment, hosting, served }
		]);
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
			// The gateway sends no cap on hosted calls that the client left uncapped, and a remote MCP
			// server decides how large each result is, so a hold could not bound their cost there.
			if (modes.stogasManaged && Object.keys(route.hostedTools).length > 0)
				throw new Error(`${deploymentId} on ${routeId}: Stogas's own account runs no hosted tools`);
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
		rejectMaskedOverrides(graph, deploymentId, model, deployment, served, hosting);
		if (
			deployment.preview &&
			(providerId !== 'azure' || hosting !== graph.providers.azure.companyId)
		)
			throw new Error(
				`${deploymentId}.preview names Microsoft's terms for the models that it runs on Azure`
			);
		// Its upstream fields and preview status decide these facts, so an override cannot restate or
		// change them.
		for (const field of Object.keys(selectedDataHandling(graph, providerId, hosting, deployment)))
			if (Object.hasOwn(deployment.overrides?.dataHandling ?? {}, field))
				throw new Error(
					`${deploymentId}.overrides.dataHandling.${field} follows from its upstream fields or preview status`
				);
		// The provider's company and the hosting receive every request, so sharedWith names neither.
		for (const [routeId, route] of Object.entries(served.routes))
			if (route.dataHandling.sharedWith.some((id) => id === providerCompany || id === hosting))
				throw new Error(
					`${deploymentId} on ${routeId}: sharedWith names only companies other than the provider's and the hosting`
				);
		// An audit covers the company that runs the service, so a deployment that another company runs
		// cannot take the list of its provider.
		if (
			hosting !== providerCompany &&
			graph.providers[providerId].dataHandling.certifications.length
		)
			for (const routeId of deployment.routeIds)
				if (
					sourceGraph.routes[routeId].dataHandling.certifications === undefined &&
					deployment.overrides?.dataHandling?.certifications === undefined
				)
					throw new Error(
						`${deploymentId} on ${routeId}: state the certifications of ${hosting}, which runs it`
					);
		// The ID names the provider and model, then each fact that sets the deployment apart from the
		// provider's own standard one: who runs it when not the provider's company, its reasoning
		// mode, its tier or batch API, its background completion window, and the geography, Azure
		// data zone or Azure geography where it runs.
		const { completionWindow, deploymentType, reasoningMode, serviceTier } = deployment.upstream;
		const expectedId = [
			providerId,
			deployment.modelId,
			hosting !== providerCompany && `${hosting}-hosted`,
			reasoningMode,
			serviceTier ?? (deploymentType === 'instant' ? 'instant' : batch[0] && 'batch'),
			completionWindow && `background-${completionWindow}`,
			inferenceGeo !== 'global' && inferenceGeo,
			azurePlace(deploymentType)
		]
			.filter(Boolean)
			.join('-');
		if (deploymentId !== expectedId) {
			throw new Error(`${deploymentId}: the deployment's facts name it ${expectedId}`);
		}

		addSelector(selectors, deploymentId, 'deployment', deploymentId);

		deployments[deploymentId] = {
			modelId: deployment.modelId,
			hosting,
			upstream,
			requiredAccountOptions: required,
			// Closed models do not disclose how their weights are stored.
			weightPrecision: deployment.weightPrecision ?? 'unknown',
			retirementDate,
			...modes,
			notes,
			...served
		};
	}

	for (const [modelId, served] of modelDeployments)
		rejectUnservedModelFacts(graph, modelId, graph.models[modelId], served);
	validateAccountOptions(graph, deployments, places, companies);

	// A requested tier moves a model selector to, and the gateway bills a Fast request that the
	// provider ran at Standard at, the one deployment of the model on the same route that matches
	// its hosting and these upstream fields. The provider's model name can differ, as Azure's Claude
	// Fast does.
	const siblingFields = [
		'reasoningMode',
		'modelFormat',
		'modelVersion',
		'deploymentType',
		'inferenceGeo',
		'completionWindow'
	];
	for (const [deploymentId, fast] of Object.entries(deployments)) {
		if (fast.upstream.serviceTier !== 'fast') continue;
		for (const routeId of Object.keys(fast.routes)) {
			// Two Standard deployments that match these fields would share an ID, so one at most does.
			const standard = Object.values(deployments).find(
				(candidate) =>
					candidate.upstream.serviceTier === 'standard' &&
					candidate.modelId === fast.modelId &&
					Object.hasOwn(candidate.routes, routeId) &&
					candidate.hosting === fast.hosting &&
					siblingFields.every((field) => candidate.upstream[field] === fast.upstream[field])
			);
			if (
				!standard ||
				(standard.retirementDate !== null &&
					(fast.retirementDate === null || standard.retirementDate < fast.retirementDate)) ||
				STOGAS_MODES.some((mode) => fast[mode] && !standard[mode])
			) {
				throw new Error(`${deploymentId}: Fast needs a Standard deployment on ${routeId}`);
			}
		}
	}

	// Routes and deployments carry resolved facts, so readers never combine records, and each
	// route record names the hash of its chain. A provider's date, and whether Stogas serves it,
	// are its routes' already.
	const compiled = {
		...sourceGraph,
		providers: Object.fromEntries(
			Object.entries(graph.providers).map(([id, provider]) => {
				const {
					dataHandling: _dataDefaults,
					retirementDate: _routesDate,
					stogasByok: _routesByok,
					stogasManaged: _routesManaged,
					accountOptions,
					...facts
				} = provider;
				// Whether an option covers required retention decides only which records it reaches,
				// and those records list it already.
				return [
					id,
					{
						...facts,
						accountOptions: accountOptions.map(
							({ coversRequiredRetention: _reach, ...option }) => option
						)
					}
				];
			})
		),
		routes: graph.routes,
		deployments
	};
	// A record states every fact, even an empty one, so that a missing field is an error. Notes
	// are not facts: a record without one leaves the field out.
	for (const kind of ['authors', 'groups', 'models', 'providers', 'routes', 'deployments']) {
		compiled[kind] = Object.fromEntries(
			Object.entries(compiled[kind]).map(([id, { notes, ...facts }]) => [
				id,
				notes.length > 0 ? { ...facts, notes } : facts
			])
		);
	}
	for (const { deploymentId, routeId, hash } of resolvedCatalogChains(compiled)) {
		compiled.deployments[deploymentId].routes[routeId].chainHash = hash;
	}
	return compiled;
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
	const allDataFiles = walkFiles(
		join(sourceRoot, 'data'),
		(path) => path.endsWith('.yaml') || path.endsWith('.yml')
	);
	const fileOwnedSources = allDataFiles
		.map((path) => ({ path, source: fileOwnedNodeSource(path) }))
		.filter(({ source }) => source)
		.map(({ path, source }) => ({ ...source, path }));
	const fileOwnedPaths = new Set(fileOwnedSources.map((source) => source.path));
	const dataFiles = allDataFiles.filter((path) => !fileOwnedPaths.has(path)).map(rel);

	try {
		const [records, ...deploymentBatches] = writeFileOwnedNodeSources(fileOwnedSources);
		const cue = await resolveCueCommand();
		const exportSource = (files) =>
			run([...cue, 'export', ...files, '-e', 'compiledSource', '--out', 'json']);
		const cueRuns = Math.min(4, availableParallelism());
		const [exported, ...batches] = await runLimited(
			[[...dataFiles, rel(records)], ...deploymentBatches.map((batch) => [rel(batch)])].map(
				(files) => async () => JSON.parse(await exportSource([...cueFiles, ...files]))
			),
			cueRuns
		);
		const { source, deploymentProviders } = withDeployments({
			...exported,
			graph: {
				...exported.graph,
				deploymentsByProvider: batches.reduce((merged, { graph }) => {
					for (const [provider, deployments] of Object.entries(graph.deploymentsByProvider))
						Object.assign((merged[provider] ??= {}), deployments);
					return merged;
				}, {})
			}
		});
		// Each dated state must satisfy the same schema as the source. A state differs from the
		// source only in the records that its periods change, so CUE reads those alone.
		const { base, states } = periodStates(source.graph);
		await runLimited(
			states.map((state, index) => () => {
				const changed = {};
				for (const [kind, nodes] of Object.entries(state.graph))
					for (const [id, node] of Object.entries(nodes)) {
						if (node === base[kind][id]) continue;
						const records =
							kind === 'deployments'
								? ((changed.deploymentsByProvider ??= {})[deploymentProviders.get(id)] ??= {})
								: (changed[kind] ??= {});
						records[id] = node;
					}
				const statePath = join(ensureTempBuildDir(), `state-${index}.json`);
				writeFileSync(statePath, JSON.stringify(changed));
				return exportSource([...cueFiles, rel(statePath)]).catch((error) => {
					throw new Error(`The catalog state from ${state.start} is invalid\n${error.message}`);
				});
			}),
			cueRuns
		);
		const { rootJson, parts } = catalogFiles(buildCatalog(source));
		// Checks the root and every part that it names, alone and together.
		catalogFileList(rootJson);

		if (!args.has('--validate-only')) {
			const currentParts = existsSync(partsRoot) ? readdirSync(partsRoot).sort() : [];
			// Files that no longer belong to the build, such as those of an older format.
			const strays = (existsSync(generatedRoot) ? readdirSync(generatedRoot) : []).filter(
				(name) => name !== CATALOG_ROOT && name !== CATALOG_PARTS_DIRECTORY
			);
			if (args.has('--check')) {
				const current = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null);
				if (
					strays.length ||
					current(rootPath) !== rootJson ||
					currentParts.join('\n') !== [...parts.keys()].sort().join('\n') ||
					currentParts.some((name) => current(join(partsRoot, name)) !== parts.get(name))
				) {
					throw new Error('Generated catalog artifacts are stale. Run `bun run build`.');
				}
			} else {
				// Parts first, so a root never names a part that is not there yet.
				mkdirSync(partsRoot, { recursive: true });
				for (const [name, json] of parts) writeIfChanged(join(partsRoot, name), json);
				writeIfChanged(rootPath, rootJson);
				for (const name of currentParts)
					if (!parts.has(name)) rmSync(join(partsRoot, name), { force: true });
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
