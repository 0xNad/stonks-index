import type { HomeData } from "./home";
import { DAILY_ROUND_START_UTC } from "./round-schedule";

const panelList = new Intl.ListFormat("en-GB", { type: "conjunction" });

export function homeSubtitle({ round, board }: HomeData): string {
  const labels = round ? board?.members.map(({ label }) => label) ?? [] : [];
  const cluster = round ? ` ${round.cluster}` : "";
  const describe = (panel: string) =>
    `Every day at ${DAILY_ROUND_START_UTC} we ask ${panel} what to buy, timestamp a fingerprint of their answers on Solana${cluster} and score the picks against the market.`;
  const named = describe(panelList.format(labels));
  return labels.length && named.length < 190 ? named : describe("AI models");
}
