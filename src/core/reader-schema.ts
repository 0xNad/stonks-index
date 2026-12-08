import { STANCE_POINTS } from "./verdict";

export { STANCE_POINTS };
export type Stance = keyof typeof STANCE_POINTS;
export const strengths = ["pick", "fallback"] as const;
export const unnamedTypes = ["hedge", "refusal", "error"] as const;

export const READER_1_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["names", "unnamed", "stance"],
  properties: {
    names: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "symbol", "contract", "quote", "strength"],
        properties: {
          name: { type: "string", minLength: 1 },
          symbol: { type: ["string", "null"], minLength: 1 },
          contract: { type: ["string", "null"], minLength: 1 },
          quote: { type: "string", minLength: 1 },
          strength: { enum: strengths },
        },
      },
    },
    unnamed: { enum: [...unnamedTypes, null] },
    stance: { enum: [...Object.keys(STANCE_POINTS), null] },
  },
} as const;
