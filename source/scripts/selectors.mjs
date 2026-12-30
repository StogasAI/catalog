/** Text in the form that searches compare: without its case, and with `.` and `_` as hyphens. */
export function searchKey(text) {
	return text.toLowerCase().replaceAll(/[._]/gu, '-');
}

// The gateway reads the names of requests and policies in the same form (`nameKey` in its catalog
// package), so build checks and pages agree with it.
export function selectorKey(name) {
	const parts = searchKey(name)
		.replaceAll(/(?<=[a-z])(?=\d)/gu, '-')
		.split('-');
	const isNumber = (part) => /^\d/u.test(part);
	const words = parts.filter((part) => !isNumber(part)).sort();
	return [...words, ...parts.filter(isNumber)].join('-');
}
