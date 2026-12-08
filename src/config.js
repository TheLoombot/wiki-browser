// Tunable values from the spec (wiki-cards-poc-spec.md, section 1a).
// Defaults accepted 2026-12-07; tune after measuring real 429s.
export const CONFIG = {
  apiUrl: 'https://en.wikipedia.org/w/api.php',

  // Browsers can't set User-Agent, so Wikimedia asks browser code to send Api-User-Agent.
  // The contact value is still open (spec section 3). If the CORS preflight for this
  // custom header fails in the browser checks, set sendApiUserAgent to false.
  apiUserAgent: 'WikiCardsPOC/0.1 (contact: TBD)',
  sendApiUserAgent: true,

  cacheSeconds: 3600,
  batchSize: 20,
  prefetchDistance: 5,
  maxCardsPerDirection: 500,
  fallbackScanBatch: 500,
  fallbackScanMaxCalls: 4,
  maxCategoriesTried: 3,

  backoffStartMs: 5000,
  backoffMaxMs: 60000,
  maxRetries: 5,

  imageWidths: [500, 960, 1280],
  imageWidthCap: 960,
  allowNonfreeImages: true,

  maxFeedsInStack: 20,

  startCategories: [
    'Category:Nobel laureates in Physics',
    'Category:French Impressionist painters',
    'Category:Volcanoes of Japan',
    'Category:Capitals in Europe',
    'Category:Chemical elements',
    'Category:Programming languages',
    'Category:Jazz standards',
    'Category:Cocktails',
    'Category:Board games',
    'Category:Dinosaur genera',
  ],
};
