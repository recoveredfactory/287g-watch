/**
 * Agency URLs that no longer exist, and where they went.
 *
 * Upstream spelled six Texas sheriff's offices with a curly apostrophe in one
 * row and a straight one in another. The pipeline keyed agencies on the raw
 * name, so each became two records, and the slug generator — which strips both
 * apostrophes — silently de-collided the twin as `…-tx-1` (#240). Deduping
 * removed the twins; the surviving record keeps the canonical slug.
 *
 * These URLs were in the sitemap, so they are indexable and possibly linked.
 * Send them to the record that absorbed them rather than 404.
 *
 * A migration list, not a mechanism: entries stay until the old URLs age out of
 * the index. New entries come from the pipeline's slug collision warning or from
 * folds it logs when merging one agency's rows into another (#442).
 */
export const AGENCY_SLUG_REDIRECTS: Record<string, string> = {
  "calhoun-county-sheriffs-office-tx-1": "calhoun-county-sheriffs-office-tx",
  "galveston-county-sheriffs-office-tx-1": "galveston-county-sheriffs-office-tx",
  "goliad-county-sheriffs-office-tx-1": "goliad-county-sheriffs-office-tx",
  "grayson-county-sheriffs-office-tx-1": "grayson-county-sheriffs-office-tx",
  "lavaca-county-sheriffs-office-tx-1": "lavaca-county-sheriffs-office-tx",
  "wharton-county-sheriffs-office-tx-1": "wharton-county-sheriffs-office-tx",
  // Rows #442 folds into the agency they stand for: renames ICE relabeled, a row it filed under the wrong state,
  // and a garbled 2024-12-10 row ("Waria-labelon" for Walton).
  "crow-wing-county-sheriffs-office-ma": "crow-wing-county-sheriffs-office-mn",
  "florida-department-of-agriculture-fl": "office-of-agricultural-law-enforcement-fl",
  "florida-department-of-environmental-protection-fl": "florida-department-of-environmental-protection-division-of-law-enforcement-fl",
  "florida-department-of-financial-services-fl": "florida-department-of-financial-services-criminal-investigation-division-fl",
  "freedom-county-sheriffs-office-mn": "freeborn-county-sheriffs-office-mn",
  "tennessee-state-constable-4th-district-tn": "polk-county-constable-district-4-tn",
  "waria-labelon-county-sheriffs-office-fl": "walton-county-sheriffs-office-fl",
};
