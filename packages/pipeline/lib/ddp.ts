import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";

const BASE = "https://media.githubusercontent.com/media/deportationdata/ice/main/data";

export async function readParquet<T>(name: string, columns: string[]): Promise<T[]> {
  const url = `${BASE}/${name}.parquet`;
  console.log(`Downloading ${url} ...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${name}: HTTP ${res.status}`);
  const file = await res.arrayBuffer();
  console.log(`Downloaded ${(file.byteLength / 1024 / 1024).toFixed(1)} MB, parsing...`);
  const rows = (await parquetReadObjects({ file, columns, compressors })) as T[];
  const missing = columns.filter((c) => !rows.length || !(c in (rows[0] as object)));
  if (missing.length) throw new Error(`${name}: no rows or missing columns [${missing.join(", ")}]; upstream schema changed?`);
  return rows;
}

const STATE_ABBR: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA",
  COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", FLORIDA: "FL", GEORGIA: "GA",
  HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA",
  KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD",
  MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS",
  MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV",
  "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
  "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK",
  OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC",
  "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT",
  VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV",
  WISCONSIN: "WI", WYOMING: "WY", "DISTRICT OF COLUMBIA": "DC",
};

// DDP state fields arrive all-caps ("NEW JERSEY"); null for the rows ICE left
// blank and for territories we don't publish pages for.
export const stateAbbr = (raw: string | null): string | null =>
  raw ? STATE_ABBR[raw.toUpperCase().trim()] ?? null : null;

export const titleCase = (raw: string | null): string =>
  raw
    ? raw.toLowerCase().split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
    : "Unknown";

export const yearOf = (d: Date | null): string => (d ? String(d.getUTCFullYear()) : "unknown");
export const monthOf = (d: Date | null): string => (d ? d.toISOString().slice(0, 7) : "unknown");

// DDP's codebook calls both fields 287(g) indicators and never reconciles them.
// The program field alone misses most of the 2025-26 expansion: ICE often files a
// 287(g) apprehension under CAP or another program. So a record counts if either
// field says 287(g), the same rule in both tables.
export const is287g = (program: string | null, method: string | null): boolean =>
  /287\s*g/i.test(program ?? "") || method === "287(g) Program";

// The first and last dates in the counted rows. DDP releases end mid-month, so the
// pages need the exact cut to mark the partial years and the partial last month.
export function dateSpan(dates: (Date | null)[]): { first_date: string; last_date: string } {
  const ms = dates.filter((d): d is Date => d !== null).map((d) => d.getTime());
  if (!ms.length) throw new Error("no dated rows");
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { first_date: iso(Math.min(...ms)), last_date: iso(Math.max(...ms)) };
}

export function bump(map: Record<string, number>, key: string, by = 1): void {
  map[key] = (map[key] ?? 0) + by;
}
