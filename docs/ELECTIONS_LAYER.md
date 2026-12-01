# Elections layer (#326)

Two things on agency and state pages: how an agency's county voted for president in 2024, and which sheriffs are
on the 2026 ballot. It is a proposal: the pages are dark behind `SHOW_ELECTIONS` in `packages/web/src/lib/features.ts`.

## Files

| File | Role |
|---|---|
| `packages/pipeline/data/countypres_2024.csv` | The 2024 rows of MEDSL's county returns, unchanged. Provenance in `countypres_2024.SOURCE.md`. |
| `packages/pipeline/data/sheriff_elections_2026.yaml` | Which counties elect a sheriff in 2026, restated from Bolts' table, with FIPS codes. |
| `packages/pipeline/data/sheriff_candidates_2026.csv` | One row per candidate from an official list, by county FIPS (see Candidates). |
| `packages/pipeline/data/election_source_archive.csv` | The Wayback Machine copy of every document the two files above cite. |
| `packages/pipeline/lib/elections.ts` | Reads all of them, matches them to agencies, writes `county_votes_2024.json` and `sheriff_elections_2026.json` to `static/data/dist/`. |
| `packages/pipeline/archive-election-sources.ts` | Saves each newly cited document to the Wayback Machine and records the copy. |
| `packages/pipeline/check-election-sources.ts` | Fetches every cited document and reports the ones that no longer answer. |
| `packages/pipeline/ingest.ts` | Adds `county_fips` to every agency, from the Census gazetteer it already loads. |

## County FIPS

An agency's county is the one its row in ICE's list names. The gazetteer's county name and FIPS code are matched on the
same normalised name the geocoder uses. A name that fits two counties (a Virginia county and the independent city of
the same name) gets no FIPS rather than a guess. Statewide agencies get none. 2,000 of the 2,261 active agencies list a
county and are not statewide; 1,967 resolve. The rest are blank (`#NA`) or misspelled upstream ("Frankin County").

## County vote

Trump and Harris votes are summed over a county's `TOTAL` rows, or over all its rows when it has no `TOTAL`. The run
throws if the header changes, a vote count is unreadable, a county has no row for either candidate or has more than
one total, Trump plus Harris exceed the total, or fewer than 3,100 counties come through. It also throws if more than
1% of agencies with a FIPS have no result. "Other" is everyone else: Libertarian, Green and the rest.

## Sheriff elections

Only County-type agencies whose name says "sheriff" count. Each takes its state's rule from the YAML: every county, only
the listed counties, every county except the listed ones, no regular election, or sheriffs not elected. A state may also
list `special` elections (with a date), `decided` races (settled before Election Day, as in Nevada: by a primary
majority, or with `how: sole` when only one candidate qualified, which changes the wording), and
`unopposed_off_ballot: true` where unopposed candidates are declared elected without appearing on the ballot (Arkansas),
which changes the wording too. A state's `source` (its election authority or statute, with the date read) is shown beside
Bolts on the agency page. Counties are matched on FIPS, and the run throws if a listed FIPS is not a county of that
state in the election data, a state is missing from the YAML, a list sits under the wrong rule, or a date is malformed.
An agency with no FIPS in a state that needs one gets no status. The date is Election Day (2026-11-03), except
Tennessee (2026-08-06). "Past" is decided on the server, and an election day counts as past only once polls have
closed everywhere in the US (the day after, measured at UTC−10), so the wording does not flip at 7 pm Eastern on
election night. On state pages two roster records for one office (Waukesha, WI) count as one election.

The block sits high on both pages until Election Day: under the key facts on an agency page, after the map and trend
chart on a state page. The sheriff's race leads it, with the candidates as the main thing, and the 2024 county vote
follows as context; the state page's bullets keep the same order. Move the block back down after November 3.

## Candidates

`packages/pipeline/data/sheriff_candidates_2026.csv` has one row per candidate: `fips, state, county, contest_date,
name, party, status, source_title, source_url, retrieved, signed_moa`. Names come from official lists only (a state
election authority, a county election office, a sample ballot), and every row for a county cites the same list.
`party` is one of `R D LIB GRN CON IND UNA NP OTH` or blank; `status` is `candidate`, `unopposed`, `nominee`, `winner`
or `defeated`, and after Election Day the same file takes winners. `nominee` is for a county that has not published
its ballot, where the only official document is a primary result naming a party's nominee: the page then labels the
list as nominees and says other candidates may be missing, since Nebraska, for one, keeps unopposed filers off the
primary ballot. The run throws on an unknown party or status, a malformed date, a county whose rows disagree on date
or source, an `unopposed` row that is not alone, a county that mixes `nominee` rows with ballot rows, and a county
whose schedule says there is no race or a different date.

**Who signed the agreement.** Each candidate is compared with the MOA signer of the sheriff's office in that county
(`lea_signer_name`, which only CI has, from the PDF extracts). Last names must agree, and so must a given name, allowing
an initial, a nickname from a short table, or one typo in a name of six letters or more, so "Micheal Hamilton" finds
Michael Hamilton and "Christopher J. Wiser" finds Julian Wiser, while "Mark Moon" does not find David Thompson. A match
puts "signed the 287(g) agreement" beside the name. The run logs every match for a human to scan; two candidates matching
one signer is logged and left unmarked. `signed_moa` in the file overrides the match by hand: `yes`, `no`, or blank.

**Archived copies.** `archive-election-sources.ts` saves every cited URL (candidate lists, the states' authorities and
voter lookups, Bolts) to the Wayback Machine, reusing a snapshot taken since September 2026 where one exists, and writes
the copy into `election_source_archive.csv`; run it after adding sources. The pipeline attaches the copy to each
citation and the page links it as "archived copy", so a county moving a PDF does not strand the citation.
`check-election-sources.ts` fetches every cited URL and exits non-zero on a broken one, listing sites that turn away
scripted requests separately; run it before a refresh.

**Coverage.** The file also carries `coverage`: how many counties with a race this year have a list, how many
candidates, and the latest `retrieved` date. The About page's methodology section shows it.

The race is resolved by county, for every county an agency sits in, so a city department's page shows its county
sheriff's race ("County sheriff") with the same wording, since its residents vote in it. Where the race is still ahead
and no official list is on file, the page says so and offers a "Know who's running? Let us know" mailto. A state's
`voter_info` (its registration and sample-ballot lookup) links from every race still ahead.

Filled so far: North Carolina (all 100 counties, State Board of Elections file), North Dakota (all 53, Secretary of
State list, nonpartisan), Alabama (every county an agency sits in, 39, from the SOS sample ballots), Kentucky (every
county an agency sits in, 46, from the SOS county filings export, with one primary recap), and Tennessee, all 95
counties, as winners. Hamilton's comes from the county election commission's official results; the other 94 come from
UT CTAS's county officials directory, which lists the sheriff in office after the Aug. 6 election (terms began Sept. 1),
so it gives the winner's name but not the vote or the party. Swap in county certifications as they are read.

States without a statewide list are filled county by county from the clerks' own documents, so coverage is partial:
Utah (all 12 roster counties, from the clerks' general-election certifications, nine of them on the Utah Public Notice
Website; all unopposed), Nebraska (6 of 15: Colfax and Kimball from notices of general election, Gage and Red Willow
from sample ballots, Dakota and Howard from the official primary results, as `nominee` rows), Wyoming (4 of 10: Hot
Springs and Laramie from general-election rosters, Carbon from the sample ballot, Campbell from the official primary
results, as a `nominee` row), Wisconsin (2 of 23: Brown from the Type B notice, Walworth from the clerk's listing),
Teller, CO (the clerk's sample ballot), Otsego, NY (the Board of Elections' candidates page), and Clark County, NV, as
a `winner` dated June 9 (see the `decided` note in the YAML). Still open, and why: the remaining Nebraska and Wyoming counties post no general-election notice online;
Natrona, WY and seven Wisconsin clerk sites (Fond du Lac, Green Lake, Kenosha, Marathon, Outagamie, Sheboygan, Waushara,
Winnebago) refuse automated requests; the Wyoming Secretary of State's county results cover state contests only; Lyon
and Mineral, NV post only scanned abstracts; Arkansas, Minnesota, South Dakota, Indiana, Montana and South Carolina are
waiting on the county documents David has.

## After Election Day

The sheriff wording becomes past tense on its own. Winners go into the candidates file as `winner` and `defeated`
rows from certified results, through `apply-election-results.ts`: it takes a results file (`fips, name, votes,
source_title, source_url, retrieved`, one row per candidate, names as the certifying office spells them), matches each
name to a row on file with the same rule as the signer match, marks the top vote `winner` and the rest `defeated`,
and points the county's rows at the results document. A county changes whole or not at all: a name not on file, a
candidate the results leave out, or a tie stops the run. `--dry-run` prints the changes without writing. Then run
`pnpm pipeline` and `archive-election-sources.ts`.

Where to read certified county results, by state with lists on file:

| State | Certified county-office results | Form |
|---|---|---|
| NC | State Board of Elections results data (`ncsbe.gov/results-data/election-results`) | one CSV for every contest |
| ND | Secretary of State results site (`results.sos.nd.gov`) | per county, web |
| AL | Secretary of State certified results page for the election | per county, PDF or spreadsheet |
| KY | State Board of Elections (`elect.ky.gov/results`) county recaps | per county, PDF |
| UT | `electionresults.utah.gov`, per county | web, with JSON behind it |
| NE | `countyelectionresults.nebraska.gov/election_files/<County>/2026_General_official_results.pdf` | per county, PDF |
| WY | county clerks' summary reports (the Secretary of State's county PDFs carry state contests only) | per county, PDF |
| WI | county clerks' canvass statements | per county, PDF |
| CO | Secretary of State results (`results.enr.clarityelections.com/CO`) | per county, web and CSV |
| NY | county boards of elections' certified results | per county |
| TN | already in as winners from the Aug. 6 election | |
| NV | Clark decided in June; others on `silverstateelection.nv.gov` | web |

After the block is moved back down the page (it sits under the key facts until then), the page reads the same with
the race in the past tense and the winner tagged.

## Before the flag is flipped

- An editorial decision to put party results beside an agency, and on the wording.
- A decision on using Bolts' table. It is credited and linked on the page; Bolts has not been asked.
- Someone other than the author reads `sheriff_elections_2026.yaml` against Bolts' table.
