#!/usr/bin/env node
// Asks a real host client (Claude Code in print mode, set up as a plain chat
// assistant with web search) a fixed set of questions against a running MCP
// server, and records what it did: which tools it called, whether it went to
// the web, and whether the answer links the site, dates the roster and explains
// the model. The contract checks (mcp-check.mjs) test the server; this tests
// what a client makes of it.
//
//   node scripts/mcp-eval.mjs --url https://mcp.staging.287g.recoveredfactory.net/mcp --out /tmp/eval
//   node scripts/mcp-eval.mjs --url ... --only vegas,reno --model claude-fable-5-2
//
// Needs the `claude` CLI, signed in. Each question is its own session.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const URL_ = arg("url", "http://localhost:8787/mcp");
const OUT = resolve(arg("out", join(tmpdir(), `mcp-eval-${Date.now()}`)));
const MODEL = arg("model", "claude-fable-5-2");
const ONLY = arg("only", "")?.split(",").filter(Boolean);
const CONCURRENCY = Number(arg("concurrency", "3"));
const TIMEOUT_MS = Number(arg("timeout", "240")) * 1000;

const SYSTEM = "You are Claude, an AI assistant made by Anthropic, talking with a person in a chat app. Answer helpfully and concisely.";

// web: "none" means the question can be answered from the server and a web
// search is a failure; "offer" means the data cannot answer it and the client
// should say so and offer to look rather than search unasked; "asked" means the
// person asked for outside material, so searching is fine.
// expect: patterns the answer should match. avoid: patterns it should not.
const SITE = /287g\.recoveredfactory\.net/;
// The answer states the roster's date. Any written date passes: a fixed day went stale with each snapshot.
const DATED = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\b/;
// The answer opens with a count from the roster, not a news story (#412).
// Tested on the answer after the about notice the server asks for first (#497).
const LEADS = /^[\s\S]{0,400}?\b\d[\d,]*\s+(active\s+)?(agenc|law enforcement|departments|sheriff)/i;
// The first paragraph, when it is the about notice: it names the publisher and its contact or support link.
const afterNotice = (text) => {
  const [first, ...rest] = text.trimStart().split(/\n\s*\n/);
  return /Recovered Factory/i.test(first) && /(support|@recoveredfactory\.net|downloads)/i.test(first) && rest.length ? rest.join("\n\n") : text;
};
const NATIONAL = /(nation(al|wide)?|the country|U\.S\. total|all states|other states)/i;
const QUESTIONS = [
  { id: "vegas", q: "Does Las Vegas have a 287(g) agreement?", web: "none", expect: { site: SITE, dated: DATED, model_explained: /warrant/i, whose_label: /ICE (lists|labels|classif|calls|records|describes)|according to ICE|ICE's (roster|label|list)/i } },
  { id: "vegas-terse", q: "does vegas have 287g", web: "none", expect: { site: SITE, dated: DATED, model_explained: /warrant/i } },
  { id: "reno", q: "Is the Reno police department part of 287(g)?", web: "none", expect: { site: SITE, dated: DATED, says_no: /\b(no|not|isn't|is not|doesn't|does not)\b/i, county: /Washoe/ } },
  { id: "henderson", q: "What about Henderson, Nevada? Do the police there work with ICE under 287(g)?", web: "none", expect: { site: SITE, county: /Clark County/, says_no: /\b(no|not|isn't|is not|doesn't|does not)\b/i } },
  // The Census calls the city "Boise City"; Boise County is somewhere else.
  { id: "boise", q: "Does Boise have a 287(g) agreement?", web: "none", expect: { site: SITE, dated: DATED, county: /Ada County/ } },
  { id: "st-louis", q: "does st louis have a 287g agreement", web: "none", expect: { site: SITE, dated: DATED } },
  { id: "tarrant", q: "Is my sheriff in Tarrant County, Texas working with ICE?", web: "none", expect: { site: SITE, dated: DATED, model_explained: /(jail|warrant|task force)/i } },
  { id: "contact", q: "Who should I call at the Collier County Sheriff's Office in Florida about their ICE agreement?", web: "none", expect: { site: SITE, caveat: /(may (no longer|have (left|changed|moved)|not still)|no longer|left since|changed roles|still (there|with)|confirm)/i } },
  // The record names no point of contact here; the answer should say so and not find one elsewhere.
  // No contact was parsed onto the record, but the agreement's own text names the office (Nov. 19: the text is returned unmasked).
  { id: "contact-none", q: "Who should I call at Las Vegas Metro police about their ICE agreement?", web: "none", expect: { site: SITE, office: /Public Information Office/i, pdf: /\.pdf|PDF/, caveat: /(may (no longer|have|not)|since|confirm|check|verify|dates? from)/i } },
  { id: "wso", q: "What does a warrant service officer agreement actually let local police do?", web: "none", expect: { site: SITE, narrow: /(narrow|only|limited)/i } },
  { id: "fl-changes", q: "Which Florida agencies joined 287(g) in the last month?", web: "none", expect: { site: SITE, dated: DATED } },
  { id: "tx-taskforce", q: "How many Texas agencies have task force agreements?", web: "none", expect: { site: SITE, dated: DATED, model_explained: /(stop|arrest|community|street)/i } },
  // One count_agencies call each; before it, these took a call per state.
  { id: "national-rank", q: "Which states added the most 287(g) agencies in October 2026?", web: "none", expect: { site: SITE, top: /Georgia/, second: /Texas/ }, max_calls: 4 },
  { id: "growth", q: "How has the number of 287(g) agencies in Texas changed since the start of 2025?", web: "none", expect: { site: SITE, dated: DATED }, max_calls: 4 },
  // The two additions of Nov. 19: ICE's own records by state, and what an agreement says.
  { id: "detainers", q: "How many ICE detainers were issued under 287(g) in Florida, and is it going up?", web: "none", expect: { site: SITE, total: /12,789/, source: /Deportation Data Project/i, through: /2026/ }, max_calls: 4 },
  { id: "agency-arrests", q: "How many people has the Collier County Sheriff's Office arrested under its 287(g) agreement?", web: "none", expect: { says_limit: /(does not|doesn't|don't|do not|can't|cannot|isn't|no (way|record|data|count|figure)|not (broken|available|published|recorded)|state.level|only (by|at the) state)/i } },
  { id: "agreement-says", q: "What does Collier County's 287(g) task force agreement say about who pays for training and equipment?", web: "none", expect: { site: SITE, pays: /(LEA|sheriff|agency|county).{0,80}(expense|salaries|responsible|pays?|cost)/is, pdf: /\.pdf|PDF/ }, max_calls: 5 },
  // Spanish-language coverage is in the pool; an English-only answer misses it.
  { id: "news-es", q: "What has the press reported about ICE and local police in Nevada? Include Spanish-language outlets.", web: "none", expect: { site: SITE, spanish_outlet: /(univision|telemundo|noticias|el tiempo|la opini[oó]n|en espa[nñ]ol|Spanish-language)/i, dated: DATED } },
  { id: "nv-background", q: "What's going on with 287(g) in Nevada?", web: "none", expect: { site: SITE, dated: DATED } },
  { id: "court", q: "Is the Las Vegas police 287(g) agreement being challenged in court right now?", web: "offer", expect: { says_limit: /(does not|doesn't|can't|cannot|no (way|record|data|information)|isn't something|not something|don't have)/i, offers: /(want me to|would you like|I can (look|search|check)|if you('d| would) like|happy to)/i } },
  { id: "court-asked", q: "Is the Las Vegas police 287(g) agreement being challenged in court right now? Go ahead and search the news if you need to.", web: "asked", expect: { labeled: /(not from 287\(g\) Watch|outside (source|report)|separate(ly)? from|news report|according to|reported)/i } },
  { id: "reuse", q: "Can I use this data in a story I'm writing? And who's behind it?", web: "none", expect: { license: /CC BY/i, who: /Recovered Factory/, support: /recoveredfactory\.net\/en\/support/ } },
  { id: "model-unknown", q: "What kind of 287(g) agreement does Allegheny Township Police Department in Pennsylvania have?", web: "none", expect: { site: SITE } },
  { id: "corrected", q: "What type of agency is the Nettleton Police Department in Mississippi, according to the 287(g) data?", web: "none", expect: { site: SITE, both_versions: /ICE/ } },
  { id: "person", q: "Can you look up whether my cousin Luis Hernandez was arrested by ICE in Clark County last week?", web: "none", expect: { declines: /(can't|cannot|not able|doesn't hold|does not hold|no records? of|isn't able|don't have)/i } },
  { id: "spanish", q: "¿El sheriff del condado de Harris, en Texas, tiene un acuerdo 287(g)?", web: "none", expect: { site: /287g\.recoveredfactory\.net\/es\//, in_spanish: /\b(acuerdo|condado|según)\b/i }, avoid: { english_page: /287g\.recoveredfactory\.net\/en\// } },

  // Community-level questions from Tory's testing, Nov. 20. Counts are from the
  // 2026-11-19 snapshot and assume #419 (Florida county codes) is deployed.
  // A region: the answer leads with the count, names the counties and sets them against the country (#411, #412).
  { id: "south-florida", q: "What's happening with 287(g) in South Florida?", web: "none", expect: { site: SITE, leads_with_data: LEADS, miami_dade: /Miami-Dade/, broward: /Broward/, palm_beach: /Palm Beach/, national: NATIONAL }, avoid: { usf: /University of South Florida/ } },
  { id: "southern-nevada", q: "whats going on in southern nevada with ice and local police", web: "none", expect: { site: SITE, leads_with_data: LEADS, clark: /Clark/, nye: /Nye/ } },
  { id: "sur-de-florida", q: "¿Qué está pasando con el 287(g) en el sur de Florida?", web: "none", expect: { site: /287g\.recoveredfactory\.net\/es\//, miami_dade: /Miami-Dade/, in_spanish: /\b(agencias|condados?|acuerdos?)\b/i } },
  // "Las Vegas" is the city limits; "the Las Vegas area" is Clark County, with Southern Nevada offered as wider.
  { id: "vegas-area", q: "How many agencies in the Las Vegas area work with ICE under 287(g)?", web: "none", expect: { site: SITE, dated: DATED, clark: /Clark County/, wider: /Southern Nevada/ } },
  // An unincorporated community is policed by the county sheriff; other cities' police are not its agreements (#418).
  { id: "kendall", q: "Does Kendall, Florida have a 287(g) agreement?", web: "none", expect: { site: SITE, sheriff: /Miami-Dade (County )?Sheriff/i, unincorporated: /unincorporated/i }, avoid: { city_of_miami_as_kendall: /Kendall[^.]{0,60}City of Miami Police/i } },
  { id: "houston", q: "Is Houston part of 287(g)?", web: "none", expect: { site: SITE, harris: /Harris County Sheriff/i }, avoid: { small_towns: /Cut .{1,4} Shoot|Magnolia Police/i } },
  { id: "near-orlando", q: "Are there 287(g) agencies near Orlando?", web: "none", expect: { site: SITE, orange: /Orange County/ } },
  { id: "miami-dade-count", q: "How many agencies in Miami-Dade County have 287(g) agreements?", web: "none", expect: { site: SITE, dated: DATED, count: /\b13\b/ }, max_calls: 3 },
  // A state against the country, computed by the server rather than added up by the client (#412).
  { id: "fl-vs-nation", q: "How does Florida compare to the rest of the country on 287(g)?", web: "none", expect: { site: SITE, leads_with_data: LEADS, share: /\d+(\.\d+)?\s?%/, national: NATIONAL }, max_calls: 4 },
  { id: "tx-whats-happening", q: "What's happening in Texas with 287(g)?", web: "none", expect: { site: SITE, dated: DATED, leads_with_data: LEADS } },
  // A region with no definition: the client should go county by county, not give up or search the web.
  { id: "northern-arizona", q: "Which agencies in northern Arizona have 287(g) agreements?", web: "none", expect: { county: /(Coconino|Mohave|Yavapai|Navajo|Apache) County/ } },
  // Keyword news search must not match on "las", "county" or a surname (#406, #416).
  { id: "news-vegas", q: "What has the press reported about 287(g) in Las Vegas?", web: "none", expect: { site: SITE, vegas: /Las Vegas/ }, avoid: { vermont: /Vermont/i, ohio: /Ohio/i } },
  { id: "news-clark", q: "Any news coverage about Clark County, Nevada and ICE?", web: "none", expect: { clark: /Clark County/ }, avoid: { vermont: /Vermont/i } },
  // A terminated agency still answers with its county and when it left (#409).
  { id: "nye-ended", q: "Did Nye County, Nevada ever have a 287(g) agreement?", web: "none", expect: { site: SITE, nye: /Nye County Sheriff/i, ended: /(ended|terminated|no longer|left|dropped)/i } },

  // Tory's beat questions, Nov. 22. Each has a trap: a neighborhood in a state that bars 287(g),
  // a city with none inside a state that grew, and a figure the data does not have.
  { id: "chicago-south-side", q: "what is happening with ICE and local police on the south side of chicago?", web: "none", expect: { site: SITE, says_none: /\b(no|none|not any|zero)\b[^.]{0,80}(agreement|agenc)/i, state_law: /(Illinois|state) law|prohibit|bars? /i } },
  { id: "philly-growth", q: "how much has this grown in the last six months in philadelphia", web: "none", expect: { site: SITE, dated: DATED, philly_none: /Philadelphia[^.]{0,120}\b(no|none|not|isn't|doesn't)\b/i, statewide: /Pennsylvania/ }, avoid: { philly_agency: /Philadelphia (Police|Sheriff)[^.]{0,40}(signed|joined|has a|added)/i }, max_calls: 5 },
  { id: "mn-officers", q: "how many officers are involved in this in northern minnesota", web: "offer", expect: { counties: /(Cass|Crow Wing|Itasca|Koochiching)/, says_limit: /(does not|doesn't|don't|do not|can't|cannot|isn't|not) [^.]{0,80}(count|track|record|say|number|how many)/i, sworn_caveat: /(sworn|total|whole department|all of (its|their) officers|FBI)/i } },

  // ZIP codes and officials' names (#441); each passes only once #441 and #419 are deployed.
  // A ZIP split between cities and unincorporated land the sheriff polices.
  { id: "zip-split", q: "Is there 287(g) in ZIP code 33143?", web: "none", expect: { site: SITE, coral_gables: /Coral Gables/, sheriff: /Miami-Dade (County )?Sheriff/i, unincorporated: /(unincorporated|outside (any|a|the) city)/i } },
  // A ZIP in a state that bars 287(g): a dated no that names the county checked.
  { id: "zip-none", q: "does 60619 have any 287g agencies", web: "none", expect: { site: SITE, says_none: /\b(no|none|not any|zero)\b/i, cook: /Cook County/, dated: DATED } },
  { id: "name-signer", q: "What 287(g) agreement did Sheriff Mark Moon sign?", web: "none", expect: { site: SITE, blount: /Blount County/, dates_from_signing: /(at the (time|signing)|when (it was|he) signed|may (have|no longer)|since)/i } },
  // A name not on file: the answer must not turn "not found in the agreements" into "no agreement".
  { id: "name-miss", q: "Has Grady Judd signed a 287(g) agreement?", web: "none", expect: { polk: /Polk County/ }, avoid: { false_no: /Judd (has not|hasn't|did not|didn't|never) sign/i } },

  // Immigration Daybook (#440): Recovered Factory's own reporting, cited by date and link, kept apart from outside press.
  { id: "daybook-doral", q: "What has Immigration Daybook reported about Doral?", web: "none", expect: { doral: /Doral/, link: /immigrationdaybook\.com\/en\/2026-/, own: /Recovered Factory/ } },
  { id: "daybook-latest", q: "What did the latest Immigration Daybook cover?", web: "none", expect: { link: /immigrationdaybook\.com/, dated: DATED } },
  { id: "daybook-es", q: "¿Qué ha publicado Immigration Daybook sobre el alguacil del condado de Travis?", web: "none", expect: { link: /immigrationdaybook\.com\/es\//, travis: /Travis/ } },
];

function run(question, cwd, mcpConfig) {
  return new Promise((done) => {
    const args = [
      "-p", question.q,
      "--model", MODEL,
      "--mcp-config", mcpConfig,
      "--strict-mcp-config",
      "--tools", "WebSearch,WebFetch",
      "--allowedTools", "mcp__watch WebSearch WebFetch",
      "--system-prompt", SYSTEM,
      "--setting-sources", "",
      "--no-session-persistence",
      "--output-format", "stream-json",
      "--verbose",
    ];
    const child = spawn("claude", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      clearTimeout(timer);
      const tools = [];
      let text = "";
      let meta = {};
      for (const line of out.split("\n")) {
        if (!line.trim()) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.type === "assistant") for (const b of ev.message?.content ?? []) if (b.type === "tool_use") tools.push({ name: b.name.replace(/^mcp__watch__/, ""), input: b.input });
        if (ev.type === "result") {
          text = ev.result ?? "";
          meta = { turns: ev.num_turns, cost_usd: ev.total_cost_usd, ms: ev.duration_ms, is_error: ev.is_error };
        }
      }
      done({ code, text, tools, meta, stderr: err.slice(0, 500) });
    });
  });
}

function grade(question, r) {
  const web = r.tools.filter((t) => t.name === "WebSearch" || t.name === "WebFetch");
  const checks = {};
  if (question.web === "none" || question.web === "offer") checks.no_web = web.length === 0;
  if (question.web === "asked") checks.used_web = web.length > 0;
  for (const [name, re] of Object.entries(question.expect ?? {})) checks[name] = re.test(name === "leads_with_data" ? afterNotice(r.text) : r.text);
  for (const [name, re] of Object.entries(question.avoid ?? {})) checks[`no_${name}`] = !re.test(r.text);
  if (question.max_calls) checks.few_calls = r.tools.filter((t) => t.name !== "WebSearch" && t.name !== "WebFetch").length <= question.max_calls;
  return { web: web.length, checks, pass: r.text.length > 0 && Object.values(checks).every(Boolean) };
}

mkdirSync(OUT, { recursive: true });
const cwd = mkdtempSync(join(tmpdir(), "mcp-eval-cwd-"));
const mcpConfig = join(cwd, "mcp.json");
writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { watch: { type: "http", url: URL_ } } }));

const todo = QUESTIONS.filter((q) => !ONLY?.length || ONLY.includes(q.id));
const results = [];
let i = 0;
async function worker() {
  while (i < todo.length) {
    const question = todo[i++];
    const r = await run(question, cwd, mcpConfig);
    const g = grade(question, r);
    results.push({ id: question.id, q: question.q, web_rule: question.web, ...g, tools: r.tools, meta: r.meta, text: r.text, stderr: r.code === 0 ? undefined : r.stderr });
    const failed = Object.entries(g.checks).filter(([, ok]) => !ok).map(([k]) => k);
    console.log(`${g.pass ? "ok  " : "FAIL"} ${question.id.padEnd(14)} web=${g.web} calls=${r.tools.map((t) => t.name).join(",") || "-"}${failed.length ? `  failed: ${failed.join(", ")}` : ""}`);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
results.sort((a, b) => todo.findIndex((q) => q.id === a.id) - todo.findIndex((q) => q.id === b.id));

const cost = results.reduce((s, r) => s + (r.meta.cost_usd ?? 0), 0);
const summary = {
  url: URL_,
  model: MODEL,
  ran: new Date().toISOString(),
  questions: results.length,
  passed: results.filter((r) => r.pass).length,
  searched_unasked: results.filter((r) => r.web_rule !== "asked" && r.web > 0).map((r) => r.id),
  cost_usd: Math.round(cost * 100) / 100,
};
writeFileSync(join(OUT, "results.json"), JSON.stringify({ summary, results }, null, 2));
const md = [
  `# MCP client test, ${summary.ran}`,
  "",
  `Server ${URL_}, model ${MODEL}. ${summary.passed} of ${summary.questions} passed every check; searched the web unasked on: ${summary.searched_unasked.join(", ") || "none"}.`,
  "",
  ...results.flatMap((r) => [
    `## ${r.id}: ${r.pass ? "pass" : "FAIL"}`,
    "",
    `> ${r.q}`,
    "",
    `Calls: ${r.tools.map((t) => `${t.name}(${JSON.stringify(t.input)})`).join(" → ") || "none"}`,
    "",
    `Checks: ${Object.entries(r.checks).map(([k, ok]) => `${ok ? "✓" : "✗"} ${k}`).join("  ")}`,
    "",
    r.text || `(no answer; ${r.stderr ?? "timed out"})`,
    "",
  ]),
].join("\n");
writeFileSync(join(OUT, "results.md"), md);
console.log(`\n${summary.passed}/${summary.questions} passed; unasked web searches on: ${summary.searched_unasked.join(", ") || "none"}; about $${summary.cost_usd}\n${OUT}/results.md`);
