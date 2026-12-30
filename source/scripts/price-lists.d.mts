/** Whether a deployment can state the text as its `priceMultiplier`: 0 and 1 are not factors. */
export function isPriceMultiplier(text: unknown): text is string;

/** The prices, each times the factor. What is no decimal stays as it is, for the schema to refuse. */
export function multipliedPrices<Prices>(prices: Prices, factor: string): Prices;

/** The one factor that turns every price of `list` into that of `prices`, or null without one. */
export function priceFactor(prices: unknown, list: unknown): string | null;
