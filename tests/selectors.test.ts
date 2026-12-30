import { describe, expect, test } from 'bun:test';
import { searchKey, selectorKey } from '../source/scripts/selectors.mjs';
import { catalog } from './generated-catalog';

describe('names', () => {
	test.each([
		[
			'claude-opus-4-5',
			['Claude_Opus_4.5', 'claude-4.5-opus', 'opus-4.5-claude', 'CLAUDE-OPUS4.5']
		],
		['qwen3-32b', ['qwen-3-32b', 'Qwen3_32B', 'QWEN.3.32B']],
		['gpt-5.5-2026-04-23', ['GPT5.5-2026_04_23', '5.5-gpt-2026-04-23']],
		['gemma-4-26b-a4b-it', ['gemma-it-4-26b-a4b', 'Gemma-4-26B-A4B-IT']],
		['zero-data-retention', ['data_retention.zero']]
	])('%s has other spellings', (id, spellings) => {
		for (const name of spellings) expect(selectorKey(name)).toBe(selectorKey(id));
	});

	test.each([
		// Numbers keep their order and what separates them.
		['gpt-5.4', 'gpt-4.5'],
		['gpt-5.5', 'gpt-55'],
		['mixtral-8x7b', 'mixtral-7x8b'],
		// A letter after a number belongs to it, and one before a number stands for itself.
		['o4-mini', '4o-mini'],
		['gemma-4-31b', 'gemma-4-31-b'],
		// Each word and each number counts.
		['claude-opus-4-5', 'claude-opus-4'],
		['claude-opus-4-5', 'opus-4-5'],
		['gpt-oss-120b', 'gptoss-120b'],
		['gpt-5', 'gpt-5-gpt'],
		// Only a dot, an underscore and a hyphen separate the parts of a name.
		['gpt-5.6-sol', 'gpt 5.6 sol'],
		['gpt-5.6-sol', 'gpt-5.6-sol@latest']
	])('%s and %s are two names', (one, other) => {
		expect(selectorKey(one)).not.toBe(selectorKey(other));
	});

	test('finds each record of the catalog by its words in any order, in capitals and with underscores', () => {
		const { authors, providers, routes, groups, models, deployments } = catalog.graph;
		for (const records of [authors, providers, routes, groups, models, deployments]) {
			const owners = new Map<string, string>();
			for (const [id, { aliases = [] }] of Object.entries(records))
				for (const name of [id, ...aliases]) {
					expect(owners.has(selectorKey(name))).toBe(false);
					owners.set(selectorKey(name), id);
				}
			for (const [id, { aliases = [] }] of Object.entries(records))
				for (const name of [id, ...aliases]) {
					const parts = name.toUpperCase().split(/[-._]/u);
					const words = parts.filter((part) => /^[A-Z]+$/u.test(part)).reverse();
					const rest = parts.filter((part) => !/^[A-Z]+$/u.test(part));
					expect(owners.get(selectorKey([...rest, ...words].join('_')))).toBe(id);
					expect(owners.get(selectorKey([...words, ...rest].join('.')))).toBe(id);
				}
		}
	});

	test('searches text by its characters in order, without case and with one kind of separator', () => {
		expect(searchKey('Claude Opus 4.5 claude_opus')).toBe('claude opus 4-5 claude-opus');
	});
});
