import { expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repository = join(import.meta.dir, '..');

// The README is the first thing a reader copies, and nothing else imports the package by its name.
test('the README example reads prices from the checked-in catalog', async () => {
	const examples = [
		...readFileSync(join(repository, 'README.md'), 'utf8').matchAll(/```js\n([\s\S]*?)```/g)
	];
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
