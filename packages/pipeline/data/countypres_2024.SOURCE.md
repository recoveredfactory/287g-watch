# countypres_2024.csv

The 2024 rows of the MIT Election Data and Science Lab's county-level presidential returns, unchanged.

- **Dataset:** MIT Election Data and Science Lab, "County Presidential Election Returns 2000-2024",
  Harvard Dataverse, https://doi.org/10.7910/DVN/VOQCHQ
- **License:** CC0 1.0 (public domain dedication)
- **Downloaded:** 2026-10-07. Dataverse asks for a name and email before it serves the file, so the zip
  (`dataverse_files.zip`, sha256 `b0d40cd72dd644ed137963842c383b1a8f966ef54407631af599226e239ed19b`) was
  downloaded by hand. The `version` column reads 20260225; the data guide inside is dated 2025-07-12.
- **Original:** `countypres_2000-2024.csv`, 10,222,208 bytes, sha256
  `9299583148f5f8264baf50b5d929c260699c46d915909b13ea3c3850918946f8`, MD5
  `bd6661282936006b4ef4f5ee71418f3e` (the checksum Dataverse publishes for the file).
- **This file:** the header and every row whose year is 2024, in the original order and bytes:
  21,534 rows, sha256 `7bb77b89ced2b744bc093758e4602e8546b3e00ed87e8e503a4b1d3dcedb1649`. Rebuild it with
  `awk -F, 'NR==1 || $3==2024' countypres_2000-2024.csv`.

Counties report either a `TOTAL` row set or one unlabelled set, and some also report partial slices
(early, absentee, provisional). `lib/elections.ts` takes the `TOTAL` rows when there are any, and adds up
the rows of a candidate when a state splits them (North Carolina does, with a blank mode).
