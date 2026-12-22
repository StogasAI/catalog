import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	CATALOG_ROOT,
	catalogArtifact,
	catalogManifest,
	parseSequence,
	resolveDestructiveOutput,
	canonicalJson
} from './release-format.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const sequence = parseSequence(process.argv[2]);
const outputRoot = resolveDestructiveOutput(repositoryRoot, process.argv[3], {
	allowedRepositoryRoots: ['dist/catalog', 'release-proposal'],
	defaultRelative: 'release-proposal'
});
const manifest = catalogManifest(repositoryRoot, sequence);
const catalog = catalogArtifact(repositoryRoot);

rmSync(outputRoot, { recursive: true, force: true });
mkdirSync(outputRoot, { recursive: true });
writeFileSync(join(outputRoot, CATALOG_ROOT), catalog.bytes);
writeFileSync(join(outputRoot, 'catalog-release.json'), canonicalJson(manifest));
