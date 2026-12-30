import { describe, expect, test } from 'bun:test';
import { droppedNames, reviewDroppedNames } from '../source/scripts/published-names.mjs';

type Records = Record<
	string,
	{ aliases?: string[]; accountOptions?: { id: string }[]; modelId?: string }
>;

function catalog(records: Partial<Record<string, Records>> = {}, companies: string[] = ['openai']) {
	return {
		companies: Object.fromEntries(companies.map((id) => [id, {}])),
		locations: { US: {} },
		summaries: {
			authors: { openai: { aliases: [] } },
			providers: { openai: { aliases: [], accountOptions: [{ id: 'zero-data-retention' }] } },
			routes: { 'openai-responses': {} },
			models: { 'gpt-5.6-sol': { aliases: ['gpt-5.6'] } },
			groups: { 'gpt-5.6': {} },
			deployments: { 'openai-gpt-5.6-sol': {} },
			...records
		}
	};
}

const names = (previous: unknown, current: unknown) =>
	droppedNames(previous, current).map(({ kind, name }) => `${kind} ${name}`);

describe('published names', () => {
	test('a rename keeps the earlier ID and its aliases as aliases', () => {
		const renamed = (aliases: string[]) => catalog({ models: { 'gpt-5.6-solar': { aliases } } });
		expect(names(catalog(), renamed(['gpt-5.6-sol', 'gpt-5.6']))).toEqual([]);
		// An alias keeps finding its record in any spelling.
		expect(names(catalog(), renamed(['sol-gpt-5.6', 'GPT-5_6']))).toEqual([]);
		expect(names(catalog(), renamed(['gpt-5.6']))).toEqual(['model gpt-5.6-sol']);
		expect(names(catalog(), renamed(['gpt-5.6-sol']))).toEqual(['model gpt-5.6']);
	});

	test('an alias that only repeats another name of its record can go', () => {
		const before = catalog({
			models: { 'claude-opus-4-5': { aliases: ['claude-4.5-opus', 'claude-opus-4-5-20251101'] } }
		});
		const after = (aliases: string[]) => catalog({ models: { 'claude-opus-4-5': { aliases } } });
		expect(names(before, after(['claude-opus-4-5-20251101']))).toEqual([]);
		expect(names(before, after(['claude-4.5-opus']))).toEqual(['model claude-opus-4-5-20251101']);
	});

	test('an ID keeps its spelling', () => {
		expect(
			droppedNames(
				catalog(),
				catalog({
					models: { 'gpt-sol-5.6': { aliases: ['gpt-5.6'] } },
					routes: { openai_responses: {} }
				})
			)
		).toEqual([
			{
				kind: 'route',
				name: 'openai-responses',
				problem:
					'this route is now openai_responses. An ID keeps its spelling, because the logs of requests hold it.'
			},
			{
				kind: 'model',
				name: 'gpt-5.6-sol',
				problem:
					'this model is now gpt-sol-5.6. An ID keeps its spelling, because the logs of requests hold it.'
			}
		]);
	});

	test('an alias stays with its record', () => {
		const moved = catalog({
			models: { 'gpt-5.6-sol': { aliases: [] }, 'gpt-5.6-luna': { aliases: ['gpt-5.6'] } }
		});
		expect(droppedNames(catalog(), moved)).toEqual([
			{
				kind: 'model',
				name: 'gpt-5.6',
				problem:
					'this alias of gpt-5.6-sol now names gpt-5.6-luna, where gpt-5.6-sol is gpt-5.6-sol.'
			}
		]);
	});

	test('a name keeps its own record', () => {
		const two = { models: { 'gpt-5.6-sol': { aliases: ['gpt-5.6'] }, 'gpt-6': { aliases: [] } } };
		// One record cannot take over the name of another one that the release had.
		const merged = catalog({ models: { 'gpt-6': { aliases: ['gpt-5.6-sol', 'gpt-5.6'] } } });
		expect(droppedNames(catalog(two), merged)).toEqual([
			{
				kind: 'model',
				name: 'gpt-5.6-sol',
				problem:
					'this model is now an alias of gpt-6, which was another model. A name keeps its own record.'
			}
		]);
		// A record that moves to another author, provider or model is another record.
		const parents = (modelId: string) =>
			catalog({ deployments: { 'openai-gpt-5.6-sol': { modelId } } });
		expect(names(parents('gpt-5.6-sol'), parents('gpt-5.6-sol'))).toEqual([]);
		expect(names(parents('gpt-5.6-sol'), parents('gpt-6'))).toEqual([
			'deployment openai-gpt-5.6-sol'
		]);
	});

	test('a record without aliases keeps its ID', () => {
		const current = catalog(
			{
				providers: { openai: { aliases: [], accountOptions: [{ id: 'no-retention' }] } },
				routes: { 'openai-responses-api': {} },
				groups: {},
				deployments: {}
			},
			[]
		);
		expect(names(catalog(), current)).toEqual([
			'route openai-responses',
			'group gpt-5.6',
			'deployment openai-gpt-5.6-sol',
			'accountOption openai/zero-data-retention',
			'company openai'
		]);
	});

	test('a renamed provider keeps its account options', () => {
		const current = catalog({
			providers: { 'openai-platform': { aliases: ['openai'], accountOptions: [] } }
		});
		expect(names(catalog(), current)).toEqual(['accountOption openai/zero-data-retention']);
	});

	test('the reviewed list covers a name only after the release that it names', () => {
		const dropped = droppedNames(catalog(), catalog({ routes: {} }));
		const entry = {
			kind: 'route',
			name: 'openai-responses',
			lastRelease: 46,
			reason: 'Merged into the Chat Completions route.'
		};
		expect(reviewDroppedNames(dropped, [entry], 46)).toEqual({ refused: [], unused: [] });
		expect(reviewDroppedNames(dropped, [entry], 47)).toEqual({ refused: dropped, unused: [entry] });
		expect(reviewDroppedNames([], [entry], 46)).toEqual({ refused: [], unused: [entry] });
		for (const broken of [
			{ ...entry, reason: '' },
			{ ...entry, kind: 'tool' },
			{ ...entry, lastRelease: Number.NaN },
			{ ...entry, approvedBy: 'me' }
		]) {
			expect(() => reviewDroppedNames(dropped, [broken], 46)).toThrow('source/dropped-names.json');
		}
	});
});
