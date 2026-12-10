import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const repository = join(import.meta.dir, '..');

// An install from GitHub packs only the package's `files`, so every module that its exports name,
// and every module that those import, must be among them.
test('the package holds the generated catalog and every module that it exports', () => {
	const [pack] = JSON.parse(
		execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
			cwd: repository,
			encoding: 'utf8',
			maxBuffer: 16 * 1024 * 1024
		})
	) as { files: { path: string }[] }[];
	const packed = new Set(pack!.files.map((file) => file.path));
	const { exports } = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8')) as {
		exports: Record<string, string>;
	};
	// The viewer is the editor's TypeScript, which the dashboard builds from this checkout.
	const modules = Object.entries(exports)
		.filter(([name]) => !name.startsWith('./viewer'))
		.map(([, target]) => normalize(target));
	const seen = new Set<string>();
	while (modules.length) {
		const module = modules.pop()!;
		if (seen.has(module)) continue;
		seen.add(module);
		expect(packed).toContain(module);
		expect(packed).toContain(module.replace(/\.mjs$/, '.d.mts'));
		for (const [, imported] of readFileSync(join(repository, module), 'utf8').matchAll(
			/from '(\.[^']+)'/g
		))
			modules.push(join(dirname(module), imported!));
	}
	const root = JSON.parse(readFileSync(join(repository, 'generated/catalog.json'), 'utf8')) as {
		parts: { sha256: string }[];
	};
	expect(packed).toContain('generated/catalog.json');
	for (const { sha256 } of root.parts)
		expect(packed).toContain(`generated/catalog.parts/${sha256}.json`);
	expect(
		[...packed].filter(
			(path) => !/^(generated|source\/scripts)\/|^[A-Z]+\.md$|^package\.json$|^LICENSE$/.test(path)
		)
	).toEqual([]);
	expect([...packed].some((path) => path.startsWith('source/data/'))).toBe(false);
});
