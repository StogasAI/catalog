import { describe, expect, test } from 'bun:test';
import { droppedNames, reviewDroppedNames } from '../source/scripts/published-names.mjs';

type Records = Record<string, { aliases?: string[]; accountOptions?: { id: string }[] }>;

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
		// Another spelling that a request's model field reads as the same name is the same name.
		expect(names(catalog(), renamed(['GPT-5_6-Sol', 'gpt-5-6']))).toEqual([]);
		expect(names(catalog(), renamed(['gpt-5.6']))).toEqual(['model gpt-5.6-sol']);
		expect(names(catalog(), renamed(['gpt-5.6-sol']))).toEqual(['model gpt-5.6']);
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
		const entry = { kind: 'route', name: 'openai-responses', lastRelease: 46, reason: 'Merged.' };
		expect(reviewDroppedNames(dropped, [entry], 46)).toEqual({ refused: [], unused: [] });
		expect(reviewDroppedNames(dropped, [entry], 47)).toEqual({ refused: dropped, unused: [entry] });
		expect(reviewDroppedNames([], [entry], 46)).toEqual({ refused: [], unused: [entry] });
	});
});
