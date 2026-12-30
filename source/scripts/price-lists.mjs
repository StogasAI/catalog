// Prices are decimal strings, so they multiply and compare exactly, as whole numbers of digits.

const decimalPattern = /^(0|[1-9]\d*)(?:\.(\d*[1-9]))?$/;
// A provider states a price rule as a percentage, so a longer factor is a coincidence, not a rule.
const factorPattern = /^(0|[1-9]\d*)(?:\.(\d{0,3}[1-9]))?$/;
const factorPlaces = 4;

/** Whether a deployment can state the text as its `priceMultiplier`: 0 and 1 are not factors. */
export function isPriceMultiplier(text) {
	return typeof text === 'string' && factorPattern.test(text) && text !== '0' && text !== '1';
}

/** The prices, each times the factor. What is no decimal stays as it is, for the schema to refuse. */
export function multipliedPrices(prices, factor) {
	if (isObject(prices))
		return Object.fromEntries(
			Object.entries(prices).map(([key, value]) => [key, multipliedPrices(value, factor)])
		);
	const [price, times] = [decimal(prices), decimal(factor)];
	return price && times
		? format(price.digits * times.digits, price.places + times.places)
		: structuredClone(prices);
}

/** The one factor that turns every price of `list` into that of `prices`, or null without one. */
export function priceFactor(prices, list) {
	const listed = new Map(leaves(list));
	const stated = leaves(prices);
	if (stated.length !== listed.size) return null;
	let factor = null;
	for (const [key, value] of stated) {
		const [price, base] = [decimal(value), decimal(listed.get(key))];
		// Two lists compare only in one currency.
		if (value === listed.get(key) && !price) continue;
		if (!price || !base) return null;
		// Nothing times any factor stays nothing.
		if (price.digits === 0n && base.digits === 0n) continue;
		const found = quotient(price, base);
		if (found === null || (factor !== null && factor !== found)) return null;
		factor = found;
	}
	return factor ?? '1';
}

function leaves(value, path = '') {
	return isObject(value)
		? Object.entries(value).flatMap(([key, inner]) => leaves(inner, `${path} ${key}`))
		: [[path, value]];
}

function decimal(text) {
	const match = typeof text === 'string' && decimalPattern.exec(text);
	return match
		? { digits: BigInt(match[1] + (match[2] ?? '')), places: match[2]?.length ?? 0 }
		: null;
}

function format(digits, places) {
	const text = digits.toString().padStart(places + 1, '0');
	const whole = text.slice(0, text.length - places);
	const part = text.slice(text.length - places).replace(/0+$/, '');
	return part ? `${whole}.${part}` : whole;
}

/** left / right as a factor that `isPriceMultiplier` takes, or 1, or null. */
function quotient(left, right) {
	if (left.digits === 0n || right.digits === 0n) return null;
	const dividend = left.digits * 10n ** BigInt(right.places + factorPlaces);
	const divisor = right.digits * 10n ** BigInt(left.places);
	return dividend % divisor === 0n ? format(dividend / divisor, factorPlaces) : null;
}

function isObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}
