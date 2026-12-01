// Regions people ask about, each a fixed list of counties that an answer names, so
// the person can widen or narrow it. "Las Vegas" is the city, "Las Vegas area" the
// metro area (Clark County), "Southern Nevada" the wider region.
import table from "./data/places.json" with { type: "json" };
import { placeKey } from "./places.ts";

export type Region = { name: string; state: string; counties: string[]; aliases: string[] };

export const REGIONS: Region[] = [
  { name: "South Florida", state: "FL", counties: ["12086", "12011", "12099", "12087"], aliases: ["south florida", "sur de florida", "sur de la florida", "sofla"] },
  { name: "Southwest Florida", state: "FL", counties: ["12071", "12021", "12015", "12051", "12043"], aliases: ["southwest florida", "swfl", "suroeste de florida"] },
  { name: "Florida Keys", state: "FL", counties: ["12087"], aliases: ["florida keys", "the keys", "cayos de florida"] },
  { name: "Treasure Coast", state: "FL", counties: ["12061", "12111", "12085"], aliases: ["treasure coast"] },
  { name: "Space Coast", state: "FL", counties: ["12009"], aliases: ["space coast"] },
  { name: "Tampa Bay", state: "FL", counties: ["12057", "12103", "12101", "12053"], aliases: ["tampa bay", "tampa bay area", "bahia de tampa"] },
  { name: "Central Florida", state: "FL", counties: ["12095", "12097", "12117", "12069"], aliases: ["central florida", "centro de florida", "orlando area", "greater orlando"] },
  { name: "Northeast Florida", state: "FL", counties: ["12031", "12019", "12109", "12089", "12003"], aliases: ["northeast florida", "first coast", "jacksonville area", "greater jacksonville"] },
  { name: "Inland Empire", state: "CA", counties: ["06065", "06071"], aliases: ["inland empire"] },
  { name: "Southern Nevada", state: "NV", counties: ["32003", "32023", "32017", "32009"], aliases: ["southern nevada", "south nevada", "sur de nevada"] },
  { name: "Las Vegas metro area", state: "NV", counties: ["32003"], aliases: ["las vegas area", "las vegas metro", "las vegas metro area", "las vegas valley", "greater las vegas", "area de las vegas"] },
  { name: "Northern Nevada", state: "NV", counties: ["32031", "32510", "32005", "32019", "32029"], aliases: ["northern nevada", "north nevada", "norte de nevada"] },
  { name: "Reno metro area", state: "NV", counties: ["32031", "32029"], aliases: ["reno area", "reno metro", "reno metro area", "greater reno", "reno sparks", "truckee meadows"] },
  { name: "Rio Grande Valley", state: "TX", counties: ["48061", "48215", "48427", "48489"], aliases: ["rio grande valley", "rgv", "valle del rio grande"] },
  { name: "Dallas-Fort Worth", state: "TX", counties: ["48085", "48113", "48121", "48139", "48231", "48257", "48397", "48251", "48367", "48439", "48497"], aliases: ["dallas fort worth", "dfw", "metroplex", "north texas"] },
  { name: "Greater Houston", state: "TX", counties: ["48201", "48157", "48339", "48039", "48167", "48291", "48473", "48071", "48015"], aliases: ["greater houston", "houston area", "houston metro"] },
];

const COUNTIES = table.counties as Record<string, { n: string; s: string }>;
export const countyName = (fips: string): string => COUNTIES[fips]?.n ?? fips;
export const countyState = (fips: string): string | undefined => (COUNTIES as Record<string, { n: string; s?: string }>)[fips]?.s;

// "Las Vegas" stays the city; "Las Vegas area" is the region.
const regionKey = (s: string) => placeKey(s).replace(/^the /, "").replace(/ region$/, "");
export function findRegion(q: string): Region | undefined {
  const key = regionKey(q);
  return REGIONS.find((r) => r.aliases.some((a) => regionKey(a) === key));
}

// "northern Arizona", "este de Texas": a region by direction that has no definition here.
const DIRECTION = /^(north|south|east|west|central|northern|southern|eastern|western|northeast|northwest|southeast|southwest|northeastern|northwestern|southeastern|southwestern|upstate|downstate|norte|sur|este|oeste|centro)( de)?( la)? (.+)$/;
export function directionState(q: string, stateNames: Record<string, string>): string | undefined {
  const m = placeKey(q).match(DIRECTION);
  return m ? Object.keys(stateNames).find((s) => placeKey(stateNames[s]) === m[4]) : undefined;
}

// Regions in the same state that share a county: the ways to widen or narrow one.
export const related = (r: Region): Region[] => REGIONS.filter((x) => x !== r && x.state === r.state && x.counties.some((c) => r.counties.includes(c)));
