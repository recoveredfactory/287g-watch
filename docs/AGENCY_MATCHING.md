# Matching ICE detainers and arrests to 287(g) agencies: what worked and what didn't

We tried to attach ICE detainer and arrest records from the
[Deportation Data Project](https://deportationdata.org) (DDP) to individual
287(g) agencies. It mostly doesn't work, and the reasons are in the data, not
the matcher. This page records what we tried, what the data can and can't say,
and what we shipped instead, so the next person starts here.

Everything below was measured with
[`packages/pipeline/scratch/ddp-analysis.ts`](../packages/pipeline/scratch/ddp-analysis.ts)
(`pnpm -F pipeline exec tsx scratch/ddp-analysis.ts [section]`), against the
DDP files as of October 2026. Numbers will drift as DDP publishes new releases.

## The short version

- **A detainer is addressed to a jail, and an arrest names no agency.** ICE's
  detainer table records the facility it asked to hold someone. It does not
  record who arrested them. A Florida arrest booked into a sheriff's jail may
  have been made by a city police department or the highway patrol.
- **State is the level the data supports.** Both tables carry a state field
  (12 of 21,913 detainers and 100 of 52,722 arrests have none after
  de-duplication). Counting by state covers about 99.9% of rows. Matching by
  agency name covered 68% of detainers and 1.8% of arrests.
- **Agency level only works for jails, through a table we write by hand.**
  Jail names and agency names differ too much to match by machine. A reviewed
  facility-to-agency table covers about 93% of detainers with 81 rows.
- **A detainer count measures the jail, not the agency's arrests.** It is
  everyone held there, whoever arrested them.

## What we shipped

- State pages: detainers and arrests counted from each table's state field,
  with duplicates removed, plus a monthly trend. Built by
  `build-detainer-stats.ts` and `build-arrest-stats.ts`.
- Agency pages: detainers only, only for jails listed in
  [`data/jail_agency_crosswalk.yaml`](../packages/pipeline/data/jail_agency_crosswalk.yaml),
  worded as the jail's count. Rows count only once `confirmed: true`.
  After changing the crosswalk, run the Data refresh workflow with
  `build_ice_stats` (otherwise the live copy is carried forward until Sunday).
- No agency-level arrests. No success stories (still behind
  `SHOW_SUCCESS_STORIES`).

## Findings, by question

### What can the data support, and at what level?

| Level | Source field | Coverage | What we can say |
|---|---|---|---|
| State | `facility_state` (detainers), `apprehension_state_filled_in` (arrests) | ~99.9% | How many 287(g)-tagged detainers/arrests happened in the state, and the trend, whoever made the arrest |
| County | none | n/a | Only by inferring a county from a facility name and the roster `county` field; regional jails span counties |
| Facility | `detention_facility`, `detention_facility_code` | 420 distinct 287(g) facilities | Detainers sent to that jail |
| Agency | none | n/a | Only "the agency that runs this jail", through the crosswalk |

DDP's own FAQ agrees: the state variable is "accurate, but sometimes missing";
the landmark is "inconsistently used".

### How the PR's state totals compared with the state field

The first version summed matched agencies. The state field says much more:

| State | Detainers (matched / raw) | Arrests (matched / raw) |
|---|---|---|
| FL | 3,977 / 6,485 | 230 / 17,874 |
| TX | 2,317 / 2,578 | 38 / 9,199 |
| AZ | 330 / 1,931 | 4 / 240 |
| MA | 3 / 444 | 0 / 89 |
| GA | 2,599 / 2,836 | 2 / 2,820 |
| PA | 0 / 0 | 0 / 1,352 |

Pennsylvania had no detainers and 1,352 arrests under the 287(g) tag, so a
reader there got nothing from the agency-matched version.

### Connecting a jail to the agency that runs it

- 420 facilities appear on 287(g) detainers. The top 36 cover 90% of rows, the
  top 74 cover 95% and the top 241 cover 99%, so a hand-built table is a
  bounded job.
- The name matcher found 181 agencies. 13,246 of its 15,492 matched detainers
  went to county sheriffs with a jail-model agreement, 1,326 to a state
  department of corrections, and 4 to municipal task-force agencies. It could
  only ever find agencies that run jails.
- The biggest miss: `DUVAL/JACKSONVILLE JAIL`, 2,286 detainers, matched
  nothing. The nearest roster name, Jacksonville Sheriff's Office, is too far
  by edit distance (0.33). It is the cleanest jail-model case, and it needs a
  human to link it.
- A county link (extract the county from the facility name, look up roster
  agencies in that county) resolved 63 of the top 120 facilities (15,041
  rows). It agreed with the name matcher on 50 and disagreed on none, and
  found 13 the name matcher missed (Horry County SC, 1,041 rows; Henderson
  County NC, 327). It cannot handle 31 facilities with no county in the name
  (state prisons, Duval, federal facilities) and is ambiguous where a county
  has a sheriff plus constables or a district attorney (7 facilities). 49 roster
  ORIs are shared by more than one agency, which no name or ORI can resolve.
- Treat the county link as a candidate generator, not a decision.

### What types of agency get matched, and which don't?

In Florida, 27 of 289 roster agencies get any detainer: 6 of 9 county
jail-model agencies, 21 of 59 county task-force agencies (52 detainers
between them), and none of the 197 municipal and 14 state task-force
agencies. Task-force and municipal agencies don't run jails, so a facility
name can't reach them.

### If the highway patrol arrests someone and books them into a county jail

The arrest table names a place, not a department. Of the 980 arrests the
matcher attached to an agency, 586 (60%) were matched from a landmark that is
a jail or detention center, so they were credited to the county sheriff
whether or not it made the arrest. 201 arrest landmarks mention a state
police or patrol (all West Virginia State Police detachments); none matched an
agency, because the detachment name carries a town. Detainers never name a
patrol: no detainer facility did.

### Do detainers predate the agency's agreement?

Only 68 of 15,492 matched detainers (0.4%) are dated before the matched
agency's `signed_date`, mostly agencies that signed recently. The matches are
consistent with real 287(g) jails, so the problem is attribution, not that
the matcher found non-participants.

### What counts as 287(g)? The filters disagree

| Table | Filter used | Alternative | Overlap |
|---|---|---|---|
| Detainers | `tod_final_program` ("287G Program" 20,866 + "287g Task Force" 1,756) | `apprehension_method` = "287(g) Program" (22,293) | 11,631 in both; 10,991 tod-only; 10,662 method-only |
| Arrests | `apprehension_method` = "287(g) Program" (53,219) | `final_program` is a 287(g) program (14,716) | 14,010 in both; 39,209 method-only; 706 final-only |

DDP's FAQ says the apprehension-method values "287(g) Program" and "CAP
State/Local Incarceration" indicate formal collaboration, so we use that
field for arrests. The two definitions diverge sharply from August 2025:

| Florida, per month | detainers (`tod_final_program`) | detainers (`apprehension_method`) | arrests (`apprehension_method`) | arrests (`final_program`) |
|---|---|---|---|---|
| 2025-07 | 165 | 164 | 244 | 137 |
| 2025-09 | 194 | 715 | 1,006 | 179 |
| 2025-12 | 167 | 683 | 1,215 | 148 |
| 2026-03 | 162 | 678 | 1,102 | 122 |
| 2026-06 | 147 | 933 | 1,651 | 137 |

Arrests tagged by method but not by final program are mostly handled under
other ICE programs (the Criminal Alien Program, Fugitive Operations); 27,560
of the 39,209 are from 2026. We read the method field as "how the person was
arrested" and the final program as "which ICE program handled the case", but
the codebook does not say so, so this is our inference. Under either field
Florida in 2025-26 reads very differently, and the pages say which field they
count.

**What the pages count (November 2026):** a record is 287(g) if *either* field
says so, in both tables (`is287g()` in `lib/ddp.ts`). That's one rule for both
tables, so the pages can state it in a sentence, and it keeps the expansion the
program field misses. Counting detainers by program alone, Florida's fell from
1,980 in 2025 to 1,168 in 2026 while its arrests rose; counting by either field,
they rose from 4,383 to 5,113. Totals after `duplicate_drop_row`: 31,370
detainers and 53,418 arrests. The method-only jump could partly be an ICE coding
change, but the program-tagged counts keep rising too, so it isn't a straight
swap from one field to the other.

### `duplicate_drop_row`

DDP flags likely duplicates without dropping them: for arrests, rows within 24
hours of each other for the same person; for detainers, the same person and
request date at the same facility. 709 of 22,622 detainers (3.1%) and 497 of
53,219 arrests (0.9%) are flagged, up to 7.5% of Texas detainers. The first
version of the PR never read the column. The builders now remove flagged rows.

### Can the two tables be joined?

Both tables carry an anonymized `unique_identifier`. 51.2% of 287(g) arrests
and 75.4% of 287(g) detainers have an identifier that appears in the other
table, and 97.5% of joined pairs agree on state. So a person-level join exists.
It would still not name the arresting agency, and it links individuals'
records, so we did not pursue it; the pages use aggregates only.

### Other DDP tables

There is no `encounters-latest.parquet` in the DDP `data/` folder today (the
URL returns 404), though DDP's code builds an encounters table and the ICE
release includes encounters. `detention-stays-latest` (130 MB) and
`detention-stints-latest` (286 MB) exist and were not opened.

## How the first version failed

- Treating a facility name as an agency name, so jail bookings were credited
  to sheriffs, and arrests were credited to whoever ran the booking jail.
- Name collisions: stripping "county", "police" and "city" as filler made
  "Benton County Sheriff's Office" and "Benton Police Department" identical, so
  both were rejected as ties and coverage slid from 63% to 58% as city police
  departments joined 287(g).
- Wrong matches that looked right: "Horry County Police Department" credited
  to Horry County Sheriff, "Clayton County Jail" credited to Claxton Police
  Department, Stewart Detention Center (a federal ICE facility) credited to
  Stewart County Sheriff.
- Apostrophes ("Sheriff's" split into "Sheriff" and "s") took coverage from 63%
  to 7% when broken; title-casing turned "NEW JERSEY" into "New jersey";
  a bare Florida sub-office code, "STUART", matched "Stuart Police Department"
  and would have credited 770 arrests to the wrong agency.
- Every check on this approach measured the match rate. The better question
  is whether the claim being made is one the data supports.

## What to try next

- Grow the crosswalk to the top 100 facilities and have each row checked
  against the sheriff's own site. The draft lists the facilities it could not
  resolve.
- Sheriffs are elected, so a jail-level detainer trend pairs with election
  results. That needs no crosswalk beyond the roster's sheriff's offices.
- County-level views via the crosswalk, with the caveat about regional jails
  (issue #259 covers jurisdiction polygons).
- The unopened DDP tables, especially detention stays.
- A state panel that sets the DDP counts beside the roster (agencies, model
  mix, new signings), as the PromptQL thread suggests. The state page already
  shows the roster side; the DDP counts sit below it.

## Comparison with the PromptQL thread

PromptQL's answer, asked for the same join levels, reached the same place:

| Level | PromptQL | This experiment |
|---|---|---|
| State x period | Strong and publishable | Shipped: ~99.9% of rows |
| County | Exploratory only; fields and meanings don't line up | No county field; only facility name plus roster county, and regional jails span counties |
| Agency | No clean join; do not present one without a manually validated crosswalk, labeled provisional | Name matching failed; shipped a reviewed jail crosswalk for jails only |
| ORI | Doesn't identify agencies: MOA holders share an ORI and many have none | 49 roster ORIs are shared by more than one agency; used only to propose crosswalk rows |

It adds three points:

- **The 287(g) arrest tag is a floor.** Jail-based activity is often coded
  under other programs. Checked: Florida arrests have 17,874 rows coded
  "287(g) Program" and another 14,555 coded "CAP Local Incarceration". The
  state arrest copy now says so.
- **Don't substitute the ICE area of responsibility for state.** Areas span
  states. We use the state field. Note that DDP's `apprehension_state_filled_in`
  is partly derived by DDP from landmark and area when the state is missing.
- **Keep the grains straight.** Counts are activity in a place, not proof that
  287(g) agencies caused it, and not person- or agency-level attribution.

PromptQL also mentions an `arresting_agency` field that is "often simply ICE".
It is not in the two tables we read (`detainers-latest`, `arrests-latest`), so
we could not check it; it may belong to another DDP table.
