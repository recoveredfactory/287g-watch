# Who is the sheriff? Directories vs. Claude web search vs. official sources (Nov. 23, 2026)

Issue #468. Run after #454 put sheriffs from state directories into the MCP, when David asked whether a Claude web
search would be better, since "that data will forever be getting stale."

## Short answer

On the **name**, the directories held up: right on 27 of 30 random counties, with the other three being two legal-name
forms of the right person and one dispute. They were also current on most known changes (Pasco, Dent, Greene, Hancock MS). Their real weakness is
**status**: of 12 sheriffs who were appointed or interim, the directories marked one, and they had one stale name
(Davidson, TN, six days after the change). Claude web search, where it actually searched, caught the status in 10 of 12,
and was confidently wrong once (Carroll, KY, a 2017 name) when it couldn't find a current source. Official sources are
the slowest and often unreachable from a script.

So the directories are a sound base for **who**, never for **is sitting now**. What they need is what #466 added (as of
when, from what list, check it) plus targeted research where a change is likely, not a web search of every county.

## Method

- **Sample** (`sample.csv`): 42 counties in the 12 states `current_sheriffs.json` read on Nov. 23 (GA and AR were
  blocked that day). 30 drawn at random (seed 20261123, at least two per state, each with a sheriff's office on the
  287(g) roster) and 12 where the #454 review had already seen a change or a doubt. The 12 were found by web search, so
  they are reported apart: they flatter web search.
- **Directory:** the live `current_sheriffs.json`, read Nov. 23.
- **Claude web search** (`arm_websearch.csv`): a Claude agent asked "who is the sheriff today", any sources, a few
  searches per county, blind to the other arms. About 11 minutes and 125 tool calls for 42 counties.
- **Official sources** (`arm_official.csv`), the reference: county and sheriff's office sites, state election and
  appointment records, county minutes; news only as a lead, never as evidence. Blind to the other arms. About 46
  minutes, six researchers.
- **Grading** (`benchmark_results.csv`): each arm's name against the reference by person, read by hand for every
  mismatch.

**Caveat that shapes the web-search numbers.** The session's shared web-search budget ran out partway. The web-search
arm then fetched directories and county sites directly, so 16 of its 30 random-county answers came with no search at
all and are close to a directory read. All 12 known-change answers did search. The reference arm lost its news
checks for a while too and caught up afterwards.

## Results

| | Random 30 | Known-change 12 |
|---|---|---|
| Directory: right person | 27, plus 2 legal-name forms (Missouri's "Edward" for Danny Morrison; "Eddie Barton II" for Wayne Barton) | 10 |
| Directory: stale | 0 | 1: Davidson, TN (Daron Hall; Ruby Joyner since Nov. 17) |
| Directory: misspelled | 0 | 1: Cannon, TN ("Sharpe"; the county prints "Sharp") |
| Directory: disputed | 1: Ottawa, OK ("Interim Gary Graham" vs. David Dean in the 2024 state roster and web search; the sheriff's own site was unreachable, so the directory may be the newer one) | 0 |
| Web search: right person | 29 | 12 |
| Web search: wrong | 1: Carroll, KY ("Philip Marshall (unconfirmed)", 2017 audits; Fiscal Court minutes of Sept. 22, 2026 have Ryan Gosser). It did label it low confidence | 0 |

**Status (appointed or interim during the term), 12 counties:** directories marked it in 1 (Ottawa, the disputed one).
Web search marked it in 10; the two it missed (Brunswick, NC; Hamilton, TX) were among its no-search answers. Five of the
12 (Pasco, Dent, St. Louis city, Fentress, Rockingham) rest on news, because the reference arm found no reachable
official record of the appointment.

**Corrections to the #454 review.** The review said Wayne, WV's Eddie Bradshaw resigned and a McNeil was sworn in on
Sept. 1. Neither arm found that: the WV Secretary of State's 2025 list and the association both have Bradshaw. Treat
the review's claim as unconfirmed. The review was right that the directories don't mark interim sheriffs, and right
about Davidson.

**Official sources are not a free answer key either.** Several were unreachable from a script (Missouri Secretary of
State, St. Louis city, Greene County MO, Pasco's sheriff and county sites, Rockingham NC, Tennessee's and Oklahoma's
results sites, Kentucky's election board), and several that loaded were stale (Metro Nashville's sheriff page from 2021, an undated
Kentucky list, Oklahoma's 2024 roster).

## What it means for the MCP

1. Keep the directories as the base for names and name search. Wrong-person errors were rare. The errors that occurred
   (a six-day-old change, a spelling, a legal name) are what as of plus source plus "confirm it" (#466) guards against.
2. Directories don't carry status. Where status matters, it has to come from somewhere else: the vacancy, appointment and
   death stories in the news corpus, the 2026 results file, and county minutes. That's targeted research on dozens of
   counties, not a sweep of a thousand.
3. A Claude web search is good at recency and status, but it will produce a plausible old name when it can't find a
   current one. Any name it supplies needs a cited source and a date before it is stored. An uncited Claude answer is not
   a source.
4. Re-run this on a fresh sample in a few months, with the full web-search budget, to see how fast the directories
   drift.

## Files

- `sample.csv`: the 42 counties and the directory's answer.
- `arm_websearch.csv`, `arm_official.csv`: each arm's answers with sources, confidence and notes, as returned.
- `benchmark_results.csv`: the three side by side, with the grades and notes.
