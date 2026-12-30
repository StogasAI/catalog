import { describe, expect, test } from 'bun:test';
import {
	isPriceMultiplier,
	multipliedPrices,
	priceFactor
} from '../source/scripts/price-lists.mjs';

const rates = (input: string, output: string) => ({
	input_tokens: { per_1m_tokens: input },
	output_tokens: { per_1m_tokens: output }
});

describe('price lists', () => {
	test.each([
		['0.5', '0.25', '0.125'],
		['1.1', '0.1', '0.11'],
		['0.55', '12.5', '6.875'],
		['2', '0.005', '0.01'],
		['1.25', '8', '10'],
		['0.0001', '0.0001', '0.00000001'],
		['2.2', '0', '0'],
		// Binary floating point has no exact form of these products.
		['1.1', '1.1', '1.21'],
		['1.1', '15.625', '17.1875'],
		['3', '123456789012345678901234567890.1', '370370367037037036703703703670.3']
	])('%s times %s is exactly %s', (factor, price, product) => {
		expect(multipliedPrices(rates(price, price), factor)).toEqual(rates(product, product));
	});

	test('leaves what is no price as it is, for the schema to refuse', () => {
		const malformed = { a: 'free', b: 5, c: null, d: '-1', e: '1.10', f: '01', g: ['2'], h: '' };
		const copy = multipliedPrices(malformed, '2');
		expect(copy).toEqual(malformed);
		expect(copy.g).not.toBe(malformed.g);
	});

	test.each([
		['the same prices', rates('1', '2'), rates('1', '2'), '1'],
		['one factor for every price', rates('1.1', '2.2'), rates('1', '2'), '1.1'],
		['a factor below one', rates('0.275', '1.1'), rates('0.5', '2'), '0.55'],
		['two factors', rates('1.1', '2.4'), rates('1', '2'), null],
		['a price that both lists give away', rates('0', '3'), rates('0', '2'), '1.5'],
		['a price that one list gives away', rates('0', '3'), rates('1', '2'), null],
		['nothing but free prices', rates('0', '0'), rates('0', '0'), '1'],
		['a factor without an end', rates('1', '1'), rates('3', '3'), null],
		['a factor of more than four places', rates('1.00001', '1.00001'), rates('1', '1'), null],
		['another meter', { ...rates('1', '2'), extra: { per_1k_calls: '1' } }, rates('1', '2'), null],
		[
			'another meter of the same number',
			{ input_tokens: { per_1m_tokens: '1' }, extra: { per_1k_calls: '1' } },
			rates('1', '2'),
			null
		],
		['what is no price', rates('free', '2'), rates('1', '2'), null],
		[
			'two lists in one other currency',
			{ currency: 'EUR', ...rates('1.1', '2.2') },
			{ currency: 'EUR', ...rates('1', '2') },
			'1.1'
		],
		['a list in another currency', { currency: 'EUR', ...rates('1', '2') }, rates('1', '2'), null]
	])('finds the factor of %s', (_name, prices, list, factor) => {
		expect(priceFactor(prices, list)).toBe(factor);
		if (factor !== null) expect(multipliedPrices(list, factor)).toEqual(prices);
	});

	test('a factor is a decimal of at most four places other than 0 and 1', () => {
		for (const factor of ['0.5', '1.1', '2', '10', '0.0001', '1.2345'])
			expect(isPriceMultiplier(factor)).toBe(true);
		for (const factor of [
			'0',
			'1',
			'1.0',
			'0.50',
			'.5',
			'2.',
			'1.23456',
			'-2',
			'+2',
			'1e3',
			'01',
			'',
			' 2',
			2,
			null,
			undefined,
			['2']
		])
			expect(isPriceMultiplier(factor)).toBe(false);
	});
});
