import type { HomeRate, HomeSignal } from "./home";

type ModelPicks = { pickRate: HomeRate; majority?: boolean };

export function boardAgreementSegments(members: readonly ModelPicks[]): boolean[] {
  // Earlier home exports carry the measured pick rates without the majority flag.
  return members.filter(({ pickRate }) => pickRate.of > 0)
    .map(({ majority, pickRate }) => majority ?? (pickRate.count * 2 > pickRate.of));
}

export function boardAgreement(members: readonly ModelPicks[]) {
  const segments = boardAgreementSegments(members);
  const count = segments.filter(Boolean).length;
  const of = segments.length;
  return { count, of, label: `${count} of ${of} ${of === 1 ? "model" : "models"}` };
}

export function boardAgreementLabel(members: readonly ModelPicks[]): string {
  return boardAgreement(members).label;
}

type MajorityPick = { agreement: { count: number }; mindshare: number | null };

export function topMajorityPicks<T extends MajorityPick>(picks: readonly T[]): T[] {
  return picks.filter(({ agreement }) => agreement.count > 0)
    .sort((a, b) => b.agreement.count - a.agreement.count || (b.mindshare ?? -1) - (a.mindshare ?? -1))
    .slice(0, 3);
}

export const boardChangeLabels = {
  first: "New", rising: "Rising", falling: "Falling", dropped: "Dropped",
} as const satisfies Record<HomeSignal["kind"], string>;
export type BoardChangeLabel = typeof boardChangeLabels[HomeSignal["kind"]];
