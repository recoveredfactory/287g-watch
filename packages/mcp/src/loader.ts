// The one module that fetches data. Nothing is bundled and there is no bundled
// fallback: a failed first load fails the request, a failed re-check keeps the
// last good build. Serving stale data silently is what this design replaces.
import { createHash } from "node:crypto";
import { AGENCY_SLUG_REDIRECTS } from "shared/agencyRedirects";
import { makeResolveMoaUrl, type MoaDocuments } from "shared/moaResolve";
import { STATE_NAMES } from "shared/states";
import { decode as decodeInterstates, type RawDoc as InterstatesDoc } from "shared/interstates";
import { REQUIRED_AGENCY_FIELDS, type AgencyRecord, type AgencyStatus, type FetchedBrief, type McpData, type NewsBrief, type Provenance, type ProvenanceDataset, type AgreementText, type FetchedAgreementText, type FetchedPool, type FetchedInterstates, type NewsPool, type ZipLookup, type SheriffElections, type CurrentSheriffs, type IceRecordKind, type IceRecords, type StateMeta, type StateLaw } from "./types.ts";

export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export type DataSourceOptions = {
  // Where the site serves /data/dist, e.g. https://287g.recoveredfactory.net
  dataOrigin: string;
  fetch?: FetchLike;
  // How long a build is served before provenance.json is checked again.
  recheckMs?: number;
  now?: () => number;
};

export type DataSource = {
  load(): Promise<McpData>;
  // Resolves once any in-flight re-check has settled.
  settle(): Promise<void>;
};

const ROSTER_DATASETS = ["roster", "terminated", "pending"] as const;
const ICE_RECORD_DATASETS: IceRecordKind[] = ["detainers", "arrests"];
const STATUS_OF: Record<(typeof ROSTER_DATASETS)[number], AgencyStatus> = { roster: "active", terminated: "terminated", pending: "pending" };

import { DataError } from "./errors.ts";
export { DataError };

export function createDataSource(opts: DataSourceOptions): DataSource {
  const origin = opts.dataOrigin.replace(/\/+$/, "");
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const recheckMs = opts.recheckMs ?? 5 * 60_000;
  const now = opts.now ?? Date.now;

  let current: Promise<McpData> | null = null;
  let etag: string | null = null;
  let checkedAt = 0;
  let recheck: Promise<void> | null = null;

  const url = (file: string) => `${origin}/data/dist/${file}`;

  // The site is an external HTTP boundary: a connection failure or a non-JSON
  // body (a maintenance page) is a DataError like a bad status, not a crash.
  async function getText(file: string, headers?: Record<string, string>): Promise<{ status: number; etag: string | null; body: Uint8Array }> {
    try {
      const res = await doFetch(url(file), headers ? { headers } : undefined);
      const body = res.status === 304 ? new Uint8Array() : new Uint8Array(await res.arrayBuffer());
      return { status: res.status, etag: res.headers.get("etag"), body };
    } catch (e) {
      throw new DataError(`${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function parseJson<T>(body: Uint8Array, file: string): T {
    try {
      return JSON.parse(Buffer.from(body).toString("utf8")) as T;
    } catch {
      throw new DataError(`${file}: not JSON`);
    }
  }

  async function manifest(): Promise<{ provenance: Provenance; etag: string | null }> {
    const r = await getText("provenance.json");
    if (r.status !== 200) throw new DataError(`provenance.json: HTTP ${r.status} from ${origin}`);
    const p = parseJson<Provenance>(r.body, "provenance.json");
    for (const key of ["built", "commit", "site", "roster", "datasets"] as const) {
      if (!p[key]) throw new DataError(`provenance.json is missing ${key}`);
    }
    for (const name of [...ROSTER_DATASETS, "state_meta", "moa_documents"]) {
      if (!p.datasets[name]?.file || !p.datasets[name]?.sha256) throw new DataError(`provenance.json has no ${name} dataset`);
    }
    return { provenance: p, etag: r.etag };
  }

  async function dataset<T>(entry: ProvenanceDataset, name: string): Promise<T> {
    const r = await getText(entry.file);
    if (r.status !== 200) throw new DataError(`${name} (${entry.file}): HTTP ${r.status}`);
    const sha = createHash("sha256").update(r.body).digest("hex");
    if (sha !== entry.sha256) throw new DataError(`${name} (${entry.file}) does not match provenance.json (sha256 ${sha.slice(0, 12)} vs ${entry.sha256.slice(0, 12)}); the site may be mid-deploy`);
    return parseJson<T>(r.body, entry.file);
  }

  async function build(): Promise<McpData> {
    const { provenance, etag: tag } = await manifest();
    const [active, terminated, pending, stateMeta, moaDocuments] = await Promise.all([
      dataset<unknown[]>(provenance.datasets.roster, "roster"),
      dataset<unknown[]>(provenance.datasets.terminated, "terminated"),
      dataset<unknown[]>(provenance.datasets.pending, "pending"),
      dataset<StateMeta[]>(provenance.datasets.state_meta, "state_meta"),
      dataset<MoaDocuments>(provenance.datasets.moa_documents, "moa_documents"),
    ]);
    // Optional: a build without the file, or with one that fails its checksum, still answers, without state_law.
    const legislation = provenance.datasets.legislation
      ? await dataset<Record<string, StateLaw>>(provenance.datasets.legislation, "legislation").catch((e) => {
          console.error("mcp: state law not loaded:", e instanceof Error ? e.message : e);
          return undefined;
        })
      : undefined;
    const iceRecords: Partial<Record<IceRecordKind, IceRecords>> = {};
    for (const kind of ICE_RECORD_DATASETS) {
      const entry = provenance.datasets[kind];
      if (!entry) continue;
      const file = await dataset<IceRecords>(entry, kind).catch((e) => {
        console.error(`mcp: ${kind} counts not loaded:`, e instanceof Error ? e.message : e);
        return undefined;
      });
      if (file?.states && file.first_date && file.last_date) iceRecords[kind] = file;
    }
    const records = {
      active: active.map((row, i) => toAgencyRecord(row, "active", `roster[${i}]`)),
      terminated: terminated.map((row, i) => toAgencyRecord(row, "terminated", `terminated[${i}]`)),
      pending: pending.map((row, i) => toAgencyRecord(row, "pending", `pending[${i}]`)),
    };
    const bySlug = new Map<string, AgencyRecord>();
    for (const a of [...records.active, ...records.terminated, ...records.pending]) if (!bySlug.has(a.slug)) bySlug.set(a.slug, a);

    // Like the briefs: one small file per agreement, fetched when asked for and kept for the life of this build.
    const texts = new Map<string, Promise<FetchedAgreementText | null>>();
    const agreementText = provenance.datasets.agreement_text
      ? (pdfUrl: string) => {
          let p = texts.get(pdfUrl);
          if (!p) {
            const file = `moa_text/${createHash("sha1").update(pdfUrl).digest("hex")}.json`;
            const attempt = getText(file).then((r) => {
              // The site answers 403 for a file that is not in its bucket.
              if (r.status === 404 || r.status === 403) return null;
              if (r.status !== 200) throw new DataError(`${file}: HTTP ${r.status}`);
              return { text: parseJson<AgreementText>(r.body, file), file, sha256: createHash("sha256").update(r.body).digest("hex") };
            });
            attempt.catch(() => {
              if (texts.get(pdfUrl) === attempt) texts.delete(pdfUrl);
            });
            texts.set(pdfUrl, attempt);
            p = attempt;
          }
          return p;
        }
      : undefined;
    const pools = new Map<string, Promise<FetchedPool | null>>();
    const newsPool = provenance.datasets.news_pool
      ? (abbr: string) => {
          let p = pools.get(abbr);
          if (!p) {
            const file = `news_pool/${abbr}.json`;
            const attempt = getText(file).then((r) => {
              if (r.status === 404 || r.status === 403) return null;
              if (r.status !== 200) throw new DataError(`${file}: HTTP ${r.status}`);
              return { pool: parseJson<NewsPool>(r.body, file), file, sha256: createHash("sha256").update(r.body).digest("hex") };
            });
            attempt.catch(() => {
              if (pools.get(abbr) === attempt) pools.delete(abbr);
            });
            pools.set(abbr, attempt);
            p = attempt;
          }
          return p;
        }
      : undefined;
    // One file of about a megabyte, needed only by the interstate answers: fetched on first use, kept for this build.
    let interstatesFile: Promise<FetchedInterstates> | null = null;
    const interstatesEntry = provenance.datasets.interstates;
    const interstates = interstatesEntry
      ? () => {
          if (!interstatesFile) {
            const attempt = dataset<InterstatesDoc>(interstatesEntry, "interstates").then((raw) => ({ model: decodeInterstates(raw), file: interstatesEntry.file, sha256: interstatesEntry.sha256 }));
            attempt.catch(() => {
              if (interstatesFile === attempt) interstatesFile = null;
            });
            interstatesFile = attempt;
          }
          return interstatesFile;
        }
      : undefined;
    let sheriffsFetch: Promise<CurrentSheriffs | null> | undefined;
    const currentSheriffs = provenance.datasets.current_sheriffs
      ? () => {
          if (!sheriffsFetch) {
            const file = provenance.datasets.current_sheriffs!.file;
            const attempt = getText(file).then((r) => {
              if (r.status === 404 || r.status === 403) return null;
              if (r.status !== 200) throw new DataError(`${file}: HTTP ${r.status}`);
              return parseJson<CurrentSheriffs>(r.body, file);
            });
            attempt.catch(() => {
              if (sheriffsFetch === attempt) sheriffsFetch = undefined;
            });
            sheriffsFetch = attempt;
          }
          return sheriffsFetch;
        }
      : undefined;
    let electionsFetch: Promise<SheriffElections | null> | undefined;
    const elections = provenance.datasets.elections_2026
      ? () => {
          if (!electionsFetch) {
            const file = provenance.datasets.elections_2026!.file;
            const attempt = getText(file).then((r) => {
              if (r.status === 404 || r.status === 403) return null;
              if (r.status !== 200) throw new DataError(`${file}: HTTP ${r.status}`);
              return parseJson<SheriffElections>(r.body, file);
            });
            attempt.catch(() => {
              if (electionsFetch === attempt) electionsFetch = undefined;
            });
            electionsFetch = attempt;
          }
          return electionsFetch;
        }
      : undefined;
    let zipFetch: Promise<ZipLookup | null> | undefined;
    const zipLookup = provenance.datasets.zip_lookup
      ? () => {
          if (!zipFetch) {
            const file = provenance.datasets.zip_lookup!.file;
            const attempt = getText(file).then((r) => {
              if (r.status === 404 || r.status === 403) return null;
              if (r.status !== 200) throw new DataError(`${file}: HTTP ${r.status}`);
              return parseJson<ZipLookup>(r.body, file);
            });
            attempt.catch(() => {
              if (zipFetch === attempt) zipFetch = undefined;
            });
            zipFetch = attempt;
          }
          return zipFetch;
        }
      : undefined;
    const news = new Map<string, Promise<FetchedBrief | null>>();
    const historyStart = [...records.active, ...records.terminated, ...records.pending].flatMap((a) => (a.history ?? []).map((h) => h.date)).sort()[0] ?? null;
    etag = tag;
    return {
      ...records,
      bySlug,
      stateMeta: new Map(stateMeta.map((m) => [m.state, m])),
      stateNames: STATE_NAMES,
      provenance,
      redirects: AGENCY_SLUG_REDIRECTS,
      resolveMoaUrl: makeResolveMoaUrl(moaDocuments),
      news: (abbr) => {
        let p = news.get(abbr);
        if (!p) {
          const file = `news/${abbr}.json`;
          const attempt = getText(file).then((r) => {
            if (r.status === 404) return null;
            if (r.status !== 200) throw new DataError(`${file}: HTTP ${r.status}`);
            return { brief: parseJson<NewsBrief>(r.body, file), file, sha256: createHash("sha256").update(r.body).digest("hex") };
          });
          // Only a settled answer is kept; a failed fetch is retried on the next call.
          attempt.catch(() => {
            if (news.get(abbr) === attempt) news.delete(abbr);
          });
          news.set(abbr, attempt);
          p = attempt;
        }
        return p;
      },
      historyStart,
      legislation: legislation ? new Map(Object.entries(legislation)) : undefined,
      iceRecords: Object.keys(iceRecords).length ? iceRecords : undefined,
      agreementText,
      newsPool,
      interstates,
      zipLookup,
      elections,
      currentSheriffs,
    };
  }

  // Conditional GET on the manifest; rebuild when the site has deployed a new
  // build (`built` moves on every deploy) or any file this server reads changed.
  async function checkForNewData(): Promise<void> {
    const r = await getText("provenance.json", etag ? { "if-none-match": etag } : undefined);
    if (r.status === 304) return;
    if (r.status !== 200) throw new DataError(`provenance.json re-check: HTTP ${r.status}`);
    const fresh = parseJson<Provenance>(r.body, "provenance.json");
    const live = await current!;
    const consumed = [...ROSTER_DATASETS, "state_meta", "moa_documents", "legislation", ...ICE_RECORD_DATASETS, "agreement_text", "news_pool", "interstates", "zip_lookup", "elections_2026", "current_sheriffs"];
    const same = fresh.built === live.provenance.built && consumed.every((n) => fresh.datasets[n]?.sha256 === live.provenance.datasets[n]?.sha256);
    if (same) {
      etag = r.etag;
      return;
    }
    const next = build();
    await next;
    current = next;
  }

  return {
    // When a re-check is due it runs inside the request: on Lambda nothing runs
    // between invocations, so a background check would never finish. A 304 is
    // one small round trip; a rebuild happens only when the site deployed.
    async load() {
      if (!current) {
        checkedAt = now();
        const first = build();
        current = first;
        first.catch(() => {
          if (current === first) current = null;
        });
        return first;
      }
      if (!recheck && now() - checkedAt >= recheckMs) {
        checkedAt = now();
        recheck = checkForNewData()
          .catch((e) => console.error(`mcp: re-check of ${origin} failed, serving the last good build:`, e instanceof Error ? e.message : e))
          .finally(() => {
            recheck = null;
          });
      }
      if (recheck) await recheck;
      return current;
    },
    settle: async () => {
      await (recheck ?? Promise.resolve());
    },
  };
}

// A roster row arriving from the site is a boundary: the fields every tool
// relies on must be present, or the load fails and says which row.
export function toAgencyRecord(row: unknown, status: AgencyStatus, where: string): AgencyRecord {
  if (!row || typeof row !== "object") throw new DataError(`${where}: not an object`);
  const r = row as Record<string, unknown>;
  for (const f of REQUIRED_AGENCY_FIELDS) {
    if (r[f] === undefined || r[f] === null || r[f] === "") throw new DataError(`${where}: missing ${f}`);
  }
  if (!Array.isArray(r.models)) throw new DataError(`${where}: models is not a list`);
  // diff.ts dates a departure by this field; a departed row without it would vanish from the history.
  if (status === "terminated" && !r.terminated_date) throw new DataError(`${where}: terminated row without terminated_date`);
  const record = { ...(r as Omit<AgencyRecord, "status">), status };
  // "Unknown" is the pipeline's placeholder for rosters that had no type column, not a label ICE gave.
  if (!record.agency_type || record.agency_type === "Unknown") delete record.agency_type;
  if (!record.primary_model) delete record.primary_model;
  return record;
}
