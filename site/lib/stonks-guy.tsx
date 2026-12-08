import { useId } from "react";

export type StonksMood = "ultra" | "stonks" | "unsure" | "not" | "neutral";

export function verdictMood(band: string | null | undefined): StonksMood {
  switch (band) {
    case "ultra stonks": return "ultra";
    case "stonks": return "stonks";
    case "stonks?": return "unsure";
    case "not stonks": return "not";
    default: return "neutral";
  }
}

export function stampInk(mood: StonksMood) {
  switch (mood) {
    case "not": return "down";
    case "unsure": return "amber";
    case "neutral": return "ink";
    default: return "up";
  }
}

const titles: Record<StonksMood, string> = {
  ultra: "Meme Man grinning in sunglasses",
  stonks: "Meme Man, the Stonks guy, with a smug smile",
  unsure: "Meme Man with a raised brow and flat mouth",
  not: "Meme Man frowning with a drop of sweat",
  neutral: "Meme Man smiling smugly and holding a clipboard",
};

const arrows = {
  ultra: "M77 33 81 25 84 27 94 13m-8 1 8-1v8",
  stonks: "M77 41l4-6 5 1 8-11m-8 1 8-1v8",
  unsure: "M77 41h17m-6-6 6 6-6 6",
  not: "m77 29 5 6 4-1 8 10m-8 0h8v-8",
};

type Props = { mood: StonksMood; size: number | string; decorative?: boolean; className?: string };
type ArtworkProps = Props & { id: string; token?: (name: string) => string };

export function StonksGuy(props: Props) {
  const id = useId();
  return stonksArtwork({ ...props, id: `stonks-${id.replace(/[^\w-]/g, "")}` });
}

// The static share renderer can call the same artwork with literal colours and its own ID.
export function stonksArtwork({
  mood, size, decorative = false, className, id, token = name => `var(--${name})`,
}: ArtworkProps) {
  const ink = token("ink");
  const white = token("ground");
  const light = token("skin-light");
  const mid = token("skin-mid");
  const shade = token("skin-shade");
  const depth = token("skin-depth");
  const iris = token("eye");
  const sizeProps = typeof size === "number" ? { width: size, height: size } : { style: { width: size, height: size } };

  return <svg xmlns="http://www.w3.org/2000/svg" {...sizeProps} viewBox="0 0 100 100"
    className={className} data-mood={mood} focusable="false"
    aria-hidden={decorative || undefined} role={decorative ? undefined : "img"}
    aria-labelledby={decorative ? undefined : `${id}-title`}>
    {!decorative && <title id={`${id}-title`}>{titles[mood]}</title>}
    <defs>
      <radialGradient id={id} cx="33%" cy="23%" r="79%">
        <stop offset="0%" stopColor={light} />
        <stop offset="56%" stopColor={mid} />
        <stop offset="100%" stopColor={shade} />
      </radialGradient>
      <radialGradient id={`${id}-face`} cx="55%" cy="50%" r="56%">
        <stop offset="0%" stopColor={light} />
        <stop offset="44%" stopColor={mid} />
        <stop offset="100%" stopColor={mid} stopOpacity="0" />
      </radialGradient>
    </defs>
    <g stroke={ink} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
      <path d="M7 95c2-13 9-22 23-25l11-3h17l14 3c15 4 22 13 23 25z" fill={token("suit")} />
      <path d="m31 70 10-5h18l10 5-7 12-12 13-13-13z" fill={white} />
      <path d="m46 75 4-3 4 3-2 5 4 9-6 6-6-6 4-9z" fill={token("tie")} />
      <path d="m31 70-5 9 10 1-3 5 11 10m25-25 5 9-10 1 3 5-11 10" fill="none" />
      <path d="M27 37c-7-5-8 7-2 11l4 1" fill={mid} stroke={shade} />
      <path d="M25 42C19 27 25 10 39 5c10-4 24-2 30 7 4 6 4 12 4 17
        0 6 1 11-1 18l-3 8c-2 7-6 12-12 13-4 1-7-1-11-3-1 3 0 6 2 8
        -7 4-16 3-22-1 4-8 5-15 2-23z" fill={`url(#${id})`} stroke={shade} />
      <path d="M60 14c8 2 10 9 10 15 0 6 3 11 1 17l-3 9c-2 6-6 11-11 11
        -5 0-9-3-14-8-6-5-8-11-6-17 1-5 6-8 7-13 3-9 10-15 16-14Z"
        fill={`url(#${id}-face)`} stroke="none" />
      {mood !== "ultra" && <g stroke="none">
        <path d={mood === "unsure" ? "M42 29c3-10 13-13 18-5-6-3-12 0-18 5Z"
          : "M43 32c3-8 13-11 18-3-6-4-12-2-18 3Z"}
          fill={light} fillOpacity={mood === "unsure" ? 1 : .65} />
        <path d="M63 30c2-6 6-7 9-2-3-2-6-1-9 2Z" fill={light} fillOpacity=".65" />
        <path d="M43 34c3-6 13-8 17-2 1 4-3 7-8 7-4 0-8-2-9-5Z
          M63 34c2-6 8-7 10-2 1 4-1 7-5 7-3 0-5-2-5-5Z" fill={depth} />
        <path d="M46 35c4-3 10-4 13-1-2 4-9 5-13 1Z
          M65 35c2-3 5-4 7-1 0 4-5 5-7 1Z" fill={token("eye-white")} />
        <ellipse cx="54" cy="34.7" rx="2.8" ry="2.5" fill={iris} />
        <ellipse cx="68.5" cy="34.8" rx="2.2" ry="2.4" fill={iris} />
        <path d="M54.8 34.7h.1m14.1 0h.1" stroke={ink} strokeWidth="2.5" />
      </g>}
      <path d="M62 30c1 6 3 10 6 15 2 3-2 5-5 5-3 0-6-1-7-3l3-3
        c2-4 2-9 3-14Z" fill={light} fillOpacity=".7" stroke="none" />
      <path d="M62 32c1 5 4 10 6 13 1 2-1 4-4 4" fill="none" stroke={shade} />
      <path d="M60 47q2-1 4 0" fill="none" stroke={depth} />
      {mood === "ultra" ? <>
        <path d="m27 34 15-1m0-3h17v6l-3 5H46l-4-4zm22 0h10v6l-2 4h-5l-3-4zm-5 3h5" fill={ink} />
        <path d="M48 54q9 3 20-1c-4 10-15 12-20 1Z" fill={white} stroke={depth} />
      </> : <>
        <path d="M52 56q7 2 14-1-4 7-11 5Z" fill={shade} stroke="none" />
        <path d={mood === "unsure" ? "M51 56h15" : mood === "not" ? "M51 57q7-6 15-1"
          : "M51 55q8 4 16-2"} fill="none" stroke={depth} />
      </>}
      {mood !== "neutral" && <path d={arrows[mood]} fill="none" stroke={token(stampInk(mood))} strokeWidth="3" />}
      {mood === "ultra" && <path d="M79 9v8m-4-4h8" stroke={token("amber")} />}
      {mood === "unsure" && <path d="M83 24c-1-5 8-5 7 0 0 2-4 3-4 5m0 4h.3" fill="none" />}
      {mood === "not" && <path d="M77 46q7 8 1 10-5 0-1-10Z" fill={token("clipboard")} />}
      {mood === "neutral" && <>
        <path d="M63 74h21v21H63z" fill={token("clipboard")} />
        <path d="M69 72h9v5h-9z" fill={white} />
        <path d="M68 82h11m-11 5h8" />
        <path d="M63 87c-5 0-5 7 0 7h3v-6z" fill={token("skin-shade")} />
      </>}
    </g>
  </svg>;
}

export function VerdictStamp({ band }: { band: string }) {
  const mood = verdictMood(band);
  return <span className="verdict-stamp" data-mood={mood}>
    <StonksGuy mood={mood} size="var(--character-stamp)" decorative />
    {band}
  </span>;
}
