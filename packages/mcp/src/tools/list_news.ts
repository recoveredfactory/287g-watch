import { DataError } from "../errors.ts";
import { clampLimit, page, ToolError } from "../envelope.ts";
import { fold, htmlToText } from "../sanitize.ts";
import { statePage, stateSource, type ToolDef, type ToolResult } from "../types.ts";
import { defined, stateNext } from "./next.ts";

export type NewsArgs = { state: string; language?: "en" | "es" | "any"; only_287g?: boolean; only_collaboration?: boolean; since?: string; until?: string; q?: string; outlet?: string; limit?: number; cursor?: string; lang?: "en" | "es" };

// about_collaboration: the article is about local or state police working with ICE or DHS, or a fight over it (#405).
// about_287g: it is about the 287(g) agreements themselves; every one of those is about_collaboration too.
// Both are absent where the pool does not say.
export type NewsArticle = { title: string; url: string; publisher?: string; date?: string; language?: string; about_collaboration?: boolean; about_287g?: boolean; cited_in_brief?: true; archived?: true };
// archived: older than the current pull's window, kept from an earlier one so coverage does not age out (#429).

export type NewsResult = {
  state: string;
  name: string;
  page: string;
  // The day the articles were gathered; nothing published later is here.
  gathered: string;
  newest?: string;
  oldest?: string;
  // By language, the articles in this list: after only_287g or only_collaboration (listed says which), before q, language and dates.
  by_language: Record<string, number>;
  // Every article gathered for the state: the base of about_collaboration and about_287g (#450).
  gathered_articles?: number;
  // Present when only_287g or only_collaboration narrowed the list: which, and how many articles are in it.
  listed?: { only: "287g" | "collaboration"; articles: number };
  // How many of the gathered articles are about police working with ICE or DHS and the fights over it, where the pool says.
  about_collaboration?: number;
  // How many of those are about the 287(g) agreements themselves.
  about_287g?: number;
  // Every article in the window that passed the filters, before the list was capped: the size of the coverage, not of this list.
  matching?: { all: number; about_collaboration?: number; about_287g: number; window_start?: string; window_end?: string };
  articles: NewsArticle[];
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Words a place name shares with unrelated headlines: "Las Vegas" must not match every
// Spanish title with "las", nor "Clark County" every story with "county" (#406).
const COMMON = new Set(["the", "of", "and", "in", "on", "for", "to", "at", "by", "el", "la", "las", "los", "de", "del", "en", "y", "un", "una", "county", "condado", "city", "ciudad", "north", "south", "east", "west", "norte", "sur", "este", "oeste", "new", "san", "st", "saint", "police", "sheriff"]);
// 3: the phrase as written. 2: every word. 1: some distinctive word, used only when nothing scores higher.
function relevance(words: string[], title: string): number {
  const t = ` ${fold(title)} `;
  if (t.includes(` ${words.join(" ")} `)) return 3;
  if (words.every((w) => t.includes(` ${w} `))) return 2;
  return words.some((w) => !COMMON.has(w) && t.includes(` ${w} `)) ? 1 : 0;
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
// A Google News redirect names no outlet.
const outlet = (publication: string | undefined, url: string) => {
  if (publication && !/news\.google\.com/.test(publication)) return publication;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host === "news.google.com" ? undefined : host;
  } catch {
    return undefined;
  }
};

export const listNews: ToolDef<NewsArgs, NewsResult> = {
  name: "list_news",
  title: "Press coverage of police cooperation with ICE in a state",
  description:
    "Press articles gathered for one state, in English and Spanish, newest first: title, outlet, date, language and link. The subject is local and state police working with ICE and DHS and the fights over it; only_collaboration and only_287g narrow to those, and the rest is wider enforcement and detention news. Filters: words in the title (q: a county, a sheriff), outlet, language and dates. These are other publishers' articles; the notes say how to cite them and how current they are. Articles stay after the 90-day window (archived); where two disagree, the newer is current.",
  inputSchema: {
    type: "object",
    properties: {
      state: { type: "string", description: "Two-letter state or territory code" },
      language: { type: "string", enum: ["en", "es", "any"], description: "Default any, so Spanish-language coverage is not missed" },
      only_collaboration: { type: "boolean", description: "Only articles about police working with ICE or DHS, or fights over it, the 287(g) ones included" },
      only_287g: { type: "boolean", description: "Only articles about the 287(g) agreements themselves" },
      since: { type: "string", description: "Earliest publication date, YYYY-MM-DD" },
      until: { type: "string", description: "Latest publication date, YYYY-MM-DD" },
      q: { type: "string", description: "Whole words in the title, such as a county or a sheriff: the phrase first, then titles with every word. Search a Spanish word (alguacil, condado) in its own call" },
      outlet: { type: "string", description: "Words in the outlet's name, e.g. Univision, Miami Herald" },
      limit: { type: "integer", minimum: 1, description: "Page size, default 25, at most 100" },
      cursor: { type: "string", description: "next_cursor from the last page" },
    },
    required: ["state"],
    additionalProperties: false,
  },
  async run(args, data, ctx): Promise<ToolResult<NewsResult>> {
    const abbr = String(args.state ?? "").toUpperCase();
    const name = data.stateNames[abbr];
    if (!name) throw new ToolError(`state must be a two-letter state or territory code; ${args.state} is not one`);
    const notes: string[] = [];
    const limit = clampLimit(args.limit, 25, 100, notes);
    const language = args.language ?? "any";
    if (!["en", "es", "any"].includes(language)) throw new ToolError("language must be en, es or any");
    for (const [k, v] of [["since", args.since], ["until", args.until]] as const) if (v !== undefined && (!DAY.test(v) || Number.isNaN(Date.parse(v)))) throw new ToolError(`${k} must be a date, YYYY-MM-DD`);
    if (args.since && args.until && args.since > args.until) throw new ToolError(`since (${args.since}) is after until (${args.until})`);
    const words = args.q !== undefined ? fold(String(args.q)).split(" ").filter((w) => w.length > 1) : [];
    if (args.q !== undefined && !words.length) throw new ToolError("q needs at least one word of two letters or more");
    const outletWords = args.outlet !== undefined ? fold(String(args.outlet)).split(" ").filter(Boolean) : [];
    if (args.outlet !== undefined && !outletWords.length) throw new ToolError("outlet needs at least one word");

    const pageUrl = statePage(ctx, abbr, args.lang ?? "en");
    const sources = [stateSource(ctx, abbr, name, args.lang ?? "en")];
    const snapshot = data.provenance.roster.snapshot_date;
    // The pool pulled on the last refresh, when the build has one; otherwise the list the state's brief was written from.
    let pooled: Awaited<ReturnType<NonNullable<typeof data.newsPool>>> = null;
    let fetched: Awaited<ReturnType<typeof data.news>> = null;
    const failures: string[] = [];
    const attempt = async <T>(get: () => Promise<T | null>): Promise<T | null> => {
      try {
        return await get();
      } catch (e) {
        if (!(e instanceof DataError)) throw e;
        failures.push(e.message);
        return null;
      }
    };
    [pooled, fetched] = await Promise.all([attempt(async () => (data.newsPool ? data.newsPool(abbr) : null)), attempt(() => data.news(abbr))]);
    // With one of the two in hand the answer stands; with neither, say the fetch failed instead of "none on file".
    if (!pooled && !fetched && failures.length) throw new ToolError(`The press coverage for ${name} could not be fetched (${failures[0]}); try again, or use get_state_summary for the roster figures`);
    if (!pooled && !fetched) {
      notes.push(`No press coverage is on file for ${name}`);
      return { data: { state: abbr, name, page: pageUrl, gathered: snapshot, by_language: {}, articles: [] }, as_of: { roster: snapshot }, sources, notes, next: defined(stateNext(data, abbr)), total: 0 };
    }
    const brief = fetched?.brief;
    const cited = new Set(brief ? [...htmlToText(brief.en.summary_html).links, ...htmlToText(brief.es.summary_html).links].map((l) => l.url) : []);
    const mark = (url: string) => (cited.has(url) ? { cited_in_brief: true as const } : {});
    const gathered = pooled ? pooled.pool.gathered : brief!.built_at.slice(0, 10);
    const all: NewsArticle[] = pooled
      ? // A pool built before #405 has no is_collab; its topics say the same thing.
        pooled.pool.articles.map((x) => ({ title: x.title, url: x.url, publisher: outlet(x.publication ?? undefined, x.url), date: x.date ?? undefined, language: x.lang === "en" || x.lang === "es" ? x.lang : undefined, about_collaboration: x.is_collab ?? (x.is_287g || (x.topics ?? []).includes("ice-local-collaboration")), about_287g: x.is_287g, ...(x.archived ? { archived: true as const } : {}), ...mark(x.url) }))
      : (brief!.internal?.relevant_articles ?? []).flatMap((x) => (x.Link && x.Title ? [{ title: x.Title, url: x.Link, publisher: outlet(x.Publication, x.Link), date: x.Date?.slice(0, 10), language: x.Lang === "en" || x.Lang === "es" ? x.Lang : undefined, ...mark(x.Link) }] : []));
    if (args.only_287g && !pooled) notes.push("This state's list does not say which articles are about 287(g) itself, so only_287g was not applied; q: 287(g) narrows by title");
    else if (args.only_collaboration && !pooled) notes.push("This state's list does not say which articles are about police cooperation with ICE, so only_collaboration was not applied; q narrows by title");
    // only_287g is the narrower of the two and wins when both are set.
    const kept = pooled ? (args.only_287g ? "287g" : args.only_collaboration ? "collaboration" : undefined) : undefined;
    const pool = kept === "287g" ? all.filter((a) => a.about_287g) : kept === "collaboration" ? all.filter((a) => a.about_collaboration) : all;
    const by_language: Record<string, number> = {};
    for (const a of pool) by_language[a.language ?? "other"] = (by_language[a.language ?? "other"] ?? 0) + 1;
    const dates = pool.flatMap((a) => (a.date ? [a.date] : [])).sort();
    const about = pooled ? all.filter((a) => a.about_287g).length : undefined;
    const collab = pooled ? all.filter((a) => a.about_collaboration).length : undefined;
    const counts = pooled?.pool.counts;

    const ranked = pool
      .filter((a) => (language === "any" || a.language === language) && (!args.since || (a.date ?? "") >= args.since) && (!args.until || (a.date ?? "9999") <= args.until))
      .filter((a) => !outletWords.length || outletWords.every((w) => ` ${fold(a.publisher ?? "")} `.includes(` ${w} `)))
      .map((a) => ({ a, hits: words.length ? relevance(words, a.title) : 3 }))
      .filter((x) => x.hits > 0);
    const widened = words.length > 1 && ranked.length > 0 && ranked.every((x) => x.hits === 1);
    const scored = ranked.filter((x) => widened || x.hits > 1).sort((x, y) => y.hits - x.hits || (y.a.date ?? "").localeCompare(x.a.date ?? ""));
    const { rows, next_cursor } = page(scored.map((x) => x.a), limit, args.cursor, args as Record<string, unknown>, data.provenance.built);

    const age = daysBetween(gathered, snapshot);
    notes.push(`${scored.length} of the ${pool.length} ${kept === "287g" ? "287(g) " : kept === "collaboration" ? "collaboration " : ""}articles gathered for ${name} match; ${rows.length} on this page. They were gathered on ${gathered}${dates.length ? ` and run from ${dates[0]} to ${dates[dates.length - 1]}` : ""}`);
    if (age > 30) notes.push(`The articles were gathered ${age} days before the roster snapshot (${snapshot}); anything reported since is not here. Say so, and if the person wants newer coverage, search for it in Spanish as well as English`);
    if (pooled && counts && counts.matching > all.length) {
      const n = (v: number) => v.toLocaleString("en-US");
      notes.push(
        counts.matching_collab !== undefined
          ? `The list holds the articles about police cooperation with ICE and DHS found for ${pooled.pool.window.start} to ${pooled.pool.window.end} and a selection of the wider coverage: ${n(counts.matching)} articles on that cooperation, enforcement and detention in ${name} passed the filters in that window, ${n(counts.matching_collab)} of them about cooperation and the fights over it, ${n(counts.matching_287g)} about 287(g) itself. Use those figures for how much coverage there is, never the length of this list`
          : `The list holds the articles about 287(g) itself found for ${pooled.pool.window.start} to ${pooled.pool.window.end} and a selection of the wider coverage: ${n(counts.matching)} articles on 287(g), enforcement and detention in ${name} passed the filters in that window, ${n(counts.matching_287g)} of them about 287(g). Use those figures for how much coverage there is, never the length of this list`,
      );
    }
    if (pooled && about !== undefined && collab !== undefined && !kept) notes.push(`${collab} of the ${all.length} are about local or state police working with ICE or DHS, or a fight over it (about_collaboration); ${about} of those are about the 287(g) agreements themselves (about_287g). The rest are wider immigration enforcement or detention news in ${name}. Do not describe the whole list as 287(g) coverage`);
    if (kept) notes.push(`by_language counts the ${pool.length} ${kept === "287g" ? "287(g)" : "collaboration"} articles in this list; about_collaboration and about_287g count all ${all.length} gathered (gathered_articles)`);
    if (pooled && about !== undefined && kept === "collaboration") notes.push(`${about} of these ${pool.length} are about the 287(g) agreements themselves (about_287g); the others are about cooperation with ICE or DHS outside an agreement, or the fights over it`);
    const archived = pooled ? all.filter((a) => a.archived).length : 0;
    if (archived) notes.push(`${archived} of the ${all.length} are older than the current window (${pooled!.pool.window.start} to ${pooled!.pool.window.end}) and carry archived: they were gathered on earlier pulls and are kept so older coverage stays findable`);
    notes.push("Where articles disagree, the newer one is the current state: lead with it, and give the older one as what was reported before, with both dates");
    if (language === "any" && by_language.es) notes.push(`${by_language.es} of the ${pool.length} are in Spanish; give Spanish-language coverage alongside the English, with the title as published`);
    if (widened) notes.push(`No title has every word of "${args.q}"; these have some of them, so check each is about the place or person asked about before citing it`);
    if ((words.length || outletWords.length) && !scored.length) notes.push("q matches whole words in titles only, not the article text; try another word, the Spanish word, or drop q and read the list");
    notes.push("These are other publishers' articles, screened for relevance by machine, and not 287(g) Watch's reporting: some are about immigration enforcement in the state more broadly, and a few links go through Google News. Cite each by its outlet and date, and say that later developments may not be covered");

    const other = language === "es" ? "en" : language === "en" ? "es" : undefined;
    return {
      data: {
        state: abbr,
        name,
        page: pageUrl,
        gathered,
        newest: dates[dates.length - 1],
        oldest: dates[0],
        by_language,
        gathered_articles: pooled ? all.length : undefined,
        listed: kept ? { only: kept, articles: pool.length } : undefined,
        about_collaboration: collab,
        about_287g: about,
        matching: counts ? { all: counts.matching, about_collaboration: counts.matching_collab, about_287g: counts.matching_287g, window_start: pooled!.pool.window.start ?? undefined, window_end: pooled!.pool.window.end ?? undefined } : undefined,
        articles: rows,
      },
      as_of: { [pooled ? "news_pool" : "news"]: gathered, roster: snapshot },
      sources,
      notes,
      next: defined(
        other && by_language[other] ? { tool: "list_news", args: { state: abbr, language: other, ...(kept === "287g" ? { only_287g: true } : kept === "collaboration" ? { only_collaboration: true } : {}), ...(args.q ? { q: args.q } : {}) }, why: `${by_language[other]} ${kept === "287g" ? "287(g) " : kept === "collaboration" ? "collaboration " : ""}articles in ${other === "es" ? "Spanish" : "English"} were gathered for ${name} too` } : undefined,
        pooled && collab && !kept && collab < all.length ? { tool: "list_news", args: { state: abbr, only_collaboration: true }, why: `${collab} of the ${all.length} articles are about police cooperation with ICE or DHS and the fights over it` } : undefined,
        pooled && about && kept !== "287g" ? { tool: "list_news", args: { state: abbr, only_287g: true }, why: `${about} of the ${all.length} articles are about the 287(g) agreements themselves` } : undefined,
        { tool: "get_state_summary", args: { abbr }, why: `${name}'s roster figures and 287(g) Watch's own brief${brief ? `, built ${brief.built_at.slice(0, 10)}` : ""}` },
      ),
      total: scored.length,
      next_cursor,
      datasets: pooled ? { news_pool: { file: pooled.file, as_of: gathered, sha256: pooled.sha256 } } : { news: { file: fetched!.file, as_of: gathered, sha256: fetched!.sha256 } },
    };
  },
};
