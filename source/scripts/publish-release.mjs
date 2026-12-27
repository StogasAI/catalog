import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { CATALOG_CHAINS_LIMIT, CATALOG_ROOT_LIMIT } from './catalog-files.mjs';
import { r2Store, s3Store } from './object-stores.mjs';
import {
	CATALOG_ROOT,
	catalogArtifact,
	catalogFileList,
	catalogManifest,
	parseCatalogReleaseEvidence,
	canonicalJsonValue,
	parseSequence,
	resolveDestructiveOutput,
	sha256,
	sha512
} from './release-format.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const action = process.argv[2];
const sequence = parseSequence(process.argv[3]);
const tag = `catalog-v${sequence}`;
const outputRoot = releaseOutputRoot(process.argv[4]);
const approvalPath = join(outputRoot, 'catalog-approval.json');
const r2Bucket = process.argv[5];
// `prepare` takes GitLab's build proof of the tag, because the draft release holds GitHub's, and
// `prepare-placeholder` what stands for each.
const proofPaths = process.argv.slice(6);
// The files of the draft release that GitHub's workflow makes.
const proposalFiles = [CATALOG_ROOT, 'catalog-release.json', 'github-attestation.jsonl'];
const publicationEnvironment = process.env.CATALOG_PUBLICATION_ENVIRONMENT?.trim();
if (publicationEnvironment !== 'staging' && publicationEnvironment !== 'prod') {
	throw new Error('CATALOG_PUBLICATION_ENVIRONMENT must be staging or prod.');
}
// The root or the file of chain hashes is the largest file.
const maxFileBytes = Math.max(CATALOG_ROOT_LIMIT, CATALOG_CHAINS_LIMIT);
// Uploads and readbacks at once; a large catalog has hundreds of parts.
const objectConcurrency = 8;

if (action === 'prepare') {
	await prepareRelease();
} else if (action === 'prepare-placeholder') {
	await preparePlaceholderRelease();
} else if (action === 'repair') {
	await repairRelease();
} else {
	throw new Error(
		'Use: publish-release.mjs <prepare|prepare-placeholder|repair> <sequence> <release-output-dir> <r2-bucket> [attestation...]'
	);
}

async function preparePlaceholderRelease() {
	requireCommands(['git']);
	if (publicationEnvironment !== 'staging') {
		throw new Error('Placeholder proofs are allowed only for staging.');
	}
	createRelease(...proofPaths);
	parseEnvelope(approvalPath);
	await publishImmutables(artifactPaths(outputRoot));
	console.log(`Prepared staging catalog ${sequence} with placeholder build proofs.`);
	console.log(`  approval ${approvalPath}`);
}

async function prepareRelease() {
	const [gitlabAttestationPath] = proofPaths;
	// The GitHub release keeps the file under this name.
	if (basename(gitlabAttestationPath ?? '') !== 'gitlab-attestation.jsonl') {
		throw new Error("prepare requires GitLab's build proof of the tag, gitlab-attestation.jsonl.");
	}
	requireCommands(['gh', 'git']);
	requireCleanTaggedSource();

	const workRoot = mkdtempSync(join(tmpdir(), `stogas-catalog-${sequence}-`));
	try {
		const proposalRoot = join(workRoot, 'github-proposal');
		const draft = downloadAndVerifyGitHubProposal(proposalRoot);
		verifyIndependentBuild(proposalRoot);

		createRelease(join(proposalRoot, 'github-attestation.jsonl'), gitlabAttestationPath);
		const envelope = parseEnvelope(approvalPath);
		const proposedManifest = parseJsonFile(join(proposalRoot, 'catalog-release.json'));
		if (canonicalJsonValue(envelope.document) !== canonicalJsonValue(proposedManifest)) {
			throw new Error('The Stogas manifest differs from the GitHub Actions manifest.');
		}
		await publishImmutables(artifactPaths(outputRoot));
		// A public release cannot change, so a repeated publication finds it as it was checked.
		if (publicationEnvironment === 'prod' && draft) {
			publishGitHubRelease(proposalRoot, gitlabAttestationPath);
		}
		console.log(`Prepared catalog ${sequence}.`);
		console.log(`  approval ${approvalPath}`);
	} finally {
		rmSync(workRoot, { force: true, recursive: true });
	}
}

/** Writes the release's files and its approval, which holds GitHub's proof and then GitLab's. */
function createRelease(...attestationPaths) {
	run(
		process.execPath,
		['source/scripts/create-release.mjs', String(sequence), outputRoot, ...attestationPaths],
		commandEnvironment(process.execPath)
	);
}

async function repairRelease() {
	parseEnvelope(approvalPath);
	await publishImmutables(artifactPaths(outputRoot));
	console.log(`Repaired catalog ${sequence} artifacts.`);
}

function requireCommands(commands) {
	for (const command of commands) {
		run(command, ['--version'], commandEnvironment(command), { stdout: 'ignore' });
	}
}

function releaseOutputRoot(value) {
	const releasesRoot = join(repositoryRoot, 'release');
	const candidate = resolveDestructiveOutput(repositoryRoot, value ?? `release/${tag}`, {
		allowedRepositoryRoots: ['release'],
		defaultRelative: `release/${tag}`
	});
	const pathFromRoot = relative(releasesRoot, candidate);
	if (
		!pathFromRoot ||
		pathFromRoot.startsWith('..') ||
		resolve(releasesRoot, pathFromRoot) !== candidate
	) {
		throw new Error('Catalog release output must be a child of the catalog release directory.');
	}
	return candidate;
}

function requireCleanTaggedSource() {
	if (output('git', ['status', '--porcelain']) !== '') {
		throw new Error('Catalog source must be committed and clean before publication.');
	}
	const head = output('git', ['rev-parse', 'HEAD']);
	const localTag = output('git', ['rev-list', '-n', '1', tag]);
	if (localTag !== head) throw new Error(`${tag} does not identify the checked-out commit.`);
	const remoteRows = output('git', [
		'ls-remote',
		'origin',
		`refs/tags/${tag}`,
		`refs/tags/${tag}^{}`
	])
		.split(/\r?\n/)
		.filter(Boolean);
	const peeled = remoteRows.find((row) => row.endsWith(`refs/tags/${tag}^{}`));
	const direct = remoteRows.find((row) => row.endsWith(`refs/tags/${tag}`));
	const remoteCommit = (peeled ?? direct)?.split(/\s+/)[0];
	if (remoteCommit !== head)
		throw new Error(`${tag} must be published at origin before publication.`);
}

function downloadAndVerifyGitHubProposal(proposalRoot) {
	const release = JSON.parse(
		output('gh', [
			'release',
			'view',
			tag,
			'--repo',
			'StogasAI/catalog',
			'--json',
			'isDraft,tagName'
		])
	);
	if (release.tagName !== tag || typeof release.isDraft !== 'boolean') {
		throw new Error(`GitHub release ${tag} is invalid.`);
	}
	mkdirSync(proposalRoot, { recursive: true });
	run('gh', ['release', 'download', tag, '--repo', 'StogasAI/catalog', '--dir', proposalRoot]);
	for (const name of proposalFiles) {
		if (!existsSync(join(proposalRoot, name))) {
			throw new Error(`GitHub release ${tag} is missing ${name}.`);
		}
	}
	for (const artifact of ['catalog-release.json', CATALOG_ROOT]) {
		run('gh', [
			'attestation',
			'verify',
			join(proposalRoot, artifact),
			'--repo',
			'StogasAI/catalog',
			'--bundle',
			join(proposalRoot, 'github-attestation.jsonl'),
			'--signer-workflow',
			'StogasAI/catalog/.github/workflows/catalog-release.yml',
			'--source-ref',
			`refs/tags/${tag}`,
			'--source-digest',
			output('git', ['rev-parse', 'HEAD']),
			'--deny-self-hosted-runners'
		]);
	}
	return release.isDraft;
}

function verifyIndependentBuild(proposalRoot) {
	const expectedManifest = catalogManifest(repositoryRoot, sequence);
	const proposedManifest = parseJsonFile(join(proposalRoot, 'catalog-release.json'));
	if (canonicalJsonValue(proposedManifest) !== canonicalJsonValue(expectedManifest)) {
		throw new Error('GitHub Actions and Stogas produced different catalog manifests.');
	}
	// The root names every other file by SHA-512, so equal roots mean equal files.
	const local = catalogArtifact(repositoryRoot);
	const github = readBoundedRegularFile(join(proposalRoot, CATALOG_ROOT));
	if (!local.equals(github)) {
		throw new Error(`GitHub Actions and Stogas produced different ${CATALOG_ROOT} bytes.`);
	}
}

function parseEnvelope(path) {
	const envelope = parseCatalogReleaseEvidence(parseJsonFile(path));
	if (
		envelope.document?.schema !== 'stogas.catalog.release.v1' ||
		envelope.document.sequence !== sequence
	) {
		throw new Error('Generated catalog release is invalid.');
	}
	return envelope;
}

function artifactPaths(root) {
	const directory = join(root, 'blobs', 'sha512');
	assertContainedDirectory(root, 'blobs/sha512');
	const entries = readdirSync(directory, { withFileTypes: true });
	const envelope = parseEnvelope(join(root, 'catalog-approval.json'));
	const blob = ({ sha512: digest, size }) => {
		const bytes = readContainedRegularFile(root, `blobs/sha512/${digest}.json`);
		if (bytes.byteLength !== size || sha512(bytes) !== digest)
			throw new Error('Catalog blob differs from its approved digest');
		return bytes;
	};
	const catalog = {
		sha512: envelope.document.artifacts[CATALOG_ROOT].sha512,
		size: envelope.document.artifacts[CATALOG_ROOT].size_bytes
	};
	const blobs = [catalog, ...catalogFileList(blob(catalog))];
	const expected = new Set(blobs.map((artifact) => `${artifact.sha512}.json`));
	if (
		entries.length !== expected.size ||
		entries.some((entry) => !entry.isFile() || !expected.has(entry.name))
	) {
		throw new Error(
			'Catalog release must contain exactly the root that its manifest names and the files that the root names.'
		);
	}
	for (const artifact of blobs) blob(artifact);
	return entries.map((entry) => join(directory, entry.name)).sort();
}

// A catalog becomes current only when Control lists its approval in signed evidence, so
// publication uploads just its content-addressed root and the files that the root names to both
// evidence origins. Each object that an origin already holds stays as it is.
async function publishImmutables(paths) {
	const stores = [s3Store({ locked: publicationEnvironment === 'prod' }), await r2Store(r2Bucket)];
	const queue = [...paths];
	await Promise.all(
		Array.from({ length: Math.min(objectConcurrency, queue.length) }, async () => {
			while (queue.length) await publishImmutable(queue.shift(), stores);
		})
	);
}

async function publishImmutable(path, stores) {
	const key = `catalog/${relative(outputRoot, path).replaceAll('\\', '/')}`;
	const bytes = readBoundedRegularFile(path);
	await Promise.all(
		stores.map(async (store) => {
			if (await holds(store, key, bytes)) return;
			await store.create(key, bytes);
			if (!(await holds(store, key, bytes)))
				throw new Error(`${store.name} does not hold ${key} after its upload.`);
		})
	);
}

/** Whether a store holds this file. Another one under its key ends the publication. */
async function holds(store, key, bytes) {
	const held = await store.get(key);
	if (held && !bytes.equals(held))
		throw new Error(`${store.name} holds another file as ${key}, which nothing may replace.`);
	return held !== null;
}

function publishGitHubRelease(proposalRoot, gitlabAttestationPath) {
	run('gh', [
		'release',
		'upload',
		tag,
		gitlabAttestationPath,
		'--repo',
		'StogasAI/catalog',
		'--clobber'
	]);
	// A draft can change until it is public and never after, so GitHub must hold exactly the
	// checked files now.
	const checked = [...proposalFiles.map((name) => join(proposalRoot, name)), gitlabAttestationPath]
		.map((path) => `${basename(path)} sha256:${sha256(readBoundedRegularFile(path))}`)
		.sort();
	const held = JSON.parse(
		output('gh', ['release', 'view', tag, '--repo', 'StogasAI/catalog', '--json', 'assets'])
	)
		.assets.map((asset) => `${asset.name} ${asset.digest}`)
		.sort();
	if (held.join('\n') !== checked.join('\n')) {
		throw new Error(`GitHub's draft of ${tag} does not hold exactly the checked files.`);
	}
	run('gh', ['release', 'edit', tag, '--repo', 'StogasAI/catalog', '--draft=false']);
}

function parseJsonFile(path) {
	return JSON.parse(readBoundedRegularFile(path).toString('utf8'));
}

function readBoundedRegularFile(path) {
	const stats = lstatSync(path);
	if (stats.isSymbolicLink() || !stats.isFile() || stats.size > maxFileBytes) {
		throw new Error(`${basename(path)} must be a bounded regular file.`);
	}
	return readFileSync(path);
}

function readContainedRegularFile(root, relativePath) {
	const segments = relativePath.split('/');
	let cursor = root;
	for (const [index, segment] of segments.entries()) {
		cursor = join(cursor, segment);
		const stats = lstatSync(cursor);
		if (stats.isSymbolicLink()) throw new Error('Release path must not contain symbolic links.');
		if (index < segments.length - 1 && !stats.isDirectory()) {
			throw new Error('Release path contains a non-directory parent.');
		}
		if (index === segments.length - 1 && (!stats.isFile() || stats.size > maxFileBytes)) {
			throw new Error('Release file is not a bounded regular file.');
		}
	}
	return readFileSync(cursor);
}

function assertContainedDirectory(root, relativePath) {
	let cursor = resolve(root);
	for (const segment of relativePath.split('/')) {
		cursor = join(cursor, segment);
		const stats = lstatSync(cursor);
		if (stats.isSymbolicLink() || !stats.isDirectory()) {
			throw new Error('Release path must contain only regular directories.');
		}
	}
}

function output(command, args) {
	return run(command, args, undefined, { capture: true }).trim();
}

function run(command, args, env, options = {}) {
	const result = spawn(command, args, { ...options, env: env ?? commandEnvironment(command) });
	return result.stdout;
}

function spawn(command, args, options = {}) {
	const result = spawnSync(command, args, {
		cwd: repositoryRoot,
		encoding: 'utf8',
		env: options.env ?? process.env,
		maxBuffer: 8 * 1024 * 1024,
		stdio: options.capture
			? ['ignore', 'pipe', 'inherit']
			: ['ignore', options.stdout ?? 'inherit', 'inherit']
	});
	if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
	if (result.signal) throw new Error(`${command} was terminated by ${result.signal}.`);
	if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}.`);
	return { status: result.status ?? 1, stdout: result.stdout ?? '' };
}

function commandEnvironment(command) {
	const environment = { ...process.env };
	for (const name of [
		'AWS_ACCESS_KEY_ID',
		'AWS_BUCKET',
		'AWS_REGION',
		'AWS_SECRET_ACCESS_KEY',
		'CLOUDFLARE_ACCOUNT_ID',
		'CLOUDFLARE_API_TOKEN'
	]) {
		delete environment[name];
	}
	if (command !== 'gh') {
		delete environment.GH_TOKEN;
		delete environment.GITHUB_TOKEN;
	}
	return environment;
}
