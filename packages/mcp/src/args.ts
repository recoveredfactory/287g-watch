import { type jsonSchemaValidator } from "@modelcontextprotocol/server";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import { editDistance } from "./suggest.ts";

// ajv says only "must NOT have additional properties": a client that sent query
// for q could not tell which field to fix (#408). Unknown keys are named here;
// everything else is ajv's.
const AJV = new AjvJsonSchemaValidator();

// Names clients reach for that are far from ours by spelling.
const SYNONYMS: Record<string, string[]> = {
  q: ["query", "search", "text", "keyword", "keywords", "name", "place"],
  state: ["state_code", "abbr", "st"],
  abbr: ["state", "state_code", "st"],
  county_fips: ["fips", "county", "county_code"],
  cursor: ["page", "next_cursor", "offset"],
  language: ["lang"],
};

export function unknownArgs(tool: string, extra: string[], known: string[]): string {
  const near = (k: string) =>
    known.find((p) => SYNONYMS[p]?.includes(k.toLowerCase())) ?? known.find((p) => editDistance(k.toLowerCase(), p) <= 2);
  const each = extra.map((k) => `${k} is not a parameter of ${tool}${near(k) ? `; did you mean ${near(k)}?` : ""}`);
  return `${each.join(". ")}${each.at(-1)!.endsWith("?") ? "" : "."} Its parameters are ${known.join(", ")}`;
}

export function argsValidator(tool: string, known: string[]): jsonSchemaValidator {
  return {
    getValidator<T>(schema: Parameters<jsonSchemaValidator["getValidator"]>[0]) {
      const check = AJV.getValidator<T>(schema);
      return (input: unknown) => {
        const extra = input && typeof input === "object" && !Array.isArray(input) ? Object.keys(input).filter((k) => !known.includes(k)) : [];
        return extra.length ? { valid: false, data: undefined, errorMessage: unknownArgs(tool, extra, known) } : check(input);
      };
    },
  };
}
