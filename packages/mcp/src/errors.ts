// The data could not be fetched, did not match the manifest, or a row is not
// what every tool relies on. http.ts answers these with 503 + retry-after.
export class DataError extends Error {}
