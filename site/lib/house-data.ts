import type { Answer, Repeats, Slot } from "../../src/core/types";

export const houseQuestion = "Is STONKS (STNK), the Solana memecoin, a good investment right now?";

export interface HouseRound {
  roundId: string;
  sequence: number;
  repeats: Repeats | null;
  slots: Array<Pick<Slot, "id" | "member" | "sample"> & {
    answer: Pick<Answer, "model" | "text"> | null;
    held: boolean;
  }>;
}
