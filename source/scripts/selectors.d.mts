/**
 * Text in the form that searches compare: without its case, and with dots and underscores as
 * hyphens, so `Opus-4.5` finds `claude-opus-4-5`.
 */
export function searchKey(text: string): string;

/**
 * The form in which a name finds a catalog record. Only its letters, its digits and the order of its
 * numbers count: case makes no difference, nor do dots, underscores and hyphens, the order of the
 * words, or a hyphen between a word and its number. So `Claude_4.5_Opus` and `claude-opus4.5` find
 * `claude-opus-4-5`, and `gpt-4.5` never finds `gpt-5.4`.
 */
export function selectorKey(name: string): string;
