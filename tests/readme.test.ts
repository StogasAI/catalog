import { expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readGeneratedCatalog } from '../source/scripts/generated-catalog.mjs';

const repository = join(import.meta.dir, '..');
const readme = () => readFileSync(join(repository, 'README.md'), 'utf8');

// The README is the first thing a reader copies, and nothing else imports the package by its name.
test('the README example reads prices from the checked-in catalog', async () => {
	const examples = [...readme().matchAll(/```js\n([\s\S]*?)```/g)];
	expect(examples).toHaveLength(1);
	const directory = join(repository, 'test-results');
	mkdirSync(directory, { recursive: true });
	const file = join(directory, 'readme-example.mjs');
	writeFileSync(file, examples[0]![1]!);

	const run = Bun.spawn([process.execPath, file], {
		cwd: repository,
		stdout: 'pipe',
		stderr: 'pipe'
	});
	const [output, errors, code] = await Promise.all([
		new Response(run.stdout).text(),
		new Response(run.stderr).text(),
		run.exited
	]);
	expect({ code, errors }).toEqual({ code: 0, errors: '' });
	const lines = output.trim().split('\n');
	expect(lines.length).toBeGreaterThan(0);
	for (const line of lines) expect(line).toMatch(/^[a-z0-9-]+ \d+(\.\d+)? \d+(\.\d+)?$/);
});

// Other languages read the root and its parts, here from the checkout instead of over HTTPS.
test('the README Python example reads every part that the root names', async () => {
	const examples = [...readme().matchAll(/```python\n([\s\S]*?)```/g)];
	expect(examples).toHaveLength(1);
	const source = examples[0]![1]!;
	const remote = 'https://raw.githubusercontent.com/StogasAI/catalog/main/generated';
	expect(source).toContain(remote);
	const directory = join(repository, 'test-results');
	mkdirSync(directory, { recursive: true });
	const file = join(directory, 'readme-example.py');
	const local = pathToFileURL(join(repository, 'generated')).href;
	writeFileSync(file, `${source.replace(remote, local)}\nprint(len(deployments))\n`);

	const run = Bun.spawn(['python3', '-I', file], { stdout: 'pipe', stderr: 'pipe' });
	const [output, errors, code] = await Promise.all([
		new Response(run.stdout).text(),
		new Response(run.stderr).text(),
		run.exited
	]);
	expect({ code, errors }).toEqual({ code: 0, errors: '' });
	const { catalog } = readGeneratedCatalog({ unserved: true });
	expect(Number(output.trim())).toBe(Object.keys(catalog.graph.deployments).length);
});
