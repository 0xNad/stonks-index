# Stonks Index design

Stonks Index reads like a daily AI lab report. Lead with the published finding, then show the measurements, their coverage and where they came from. The wordmark, mascot and verdict stamps carry the meme's voice.

## 1. Findings and copy

Keep published wording, counts and attributions. Each page answers its question first and keeps the evidence one click below (set after a 7 Dec 2026 product call: simple on the surface, then click to go deeper). After its round metadata and proof link, the home report opens with “Today's read”: the picks every analyzed model agreed on, in large type and linked to their assets, then the sentences behind them and the Stonks Index. “Top picks by question” follows with at most three picked assets per open question, each linked to its asset, and a link to that question's tab on the board; a question whose names had no price shows them as never scored. The walkthrough sits under those two, and everything else (record, round stats, changes, the per-model board, depth and the verdict basket) sits below “The full board”. The visibility page leads with named and picked counts from open questions and labels verdict-answer counts “Asked directly”. “What the models said” leads each asset report with the models' verdict when the asset has one, then the round's volunteered names and picks. “Why, in their words” follows with one answer from each model in that round, a direct verdict answer first, each linked to its full text, before the market snapshot. The pending Record line is the finding before returns are scored. A percentage travels with its count or sample in the same chart, card or disclosure.

Use plain sentence case for text and labels. Keep the four verdict words lowercase in the markup. The stamp renders them in caps. Preserve the written model names, Grok credit, exclusions, safety and data gaps, and advice disclosure. Treat a missing call, held answer and analyzed answer that omitted a name as distinct states.

## 2. Type

- Findings and titles use Charter, Bitstream Charter, Sitka Text, Cambria, Georgia, or the system serif fallback. Use weight 700 and line height 1.1.
- Body and data use the self-hosted Open Sans. Use tabular figures and Open Sans 600 for labels and emphasized figures.
- Use self-hosted Barlow Condensed 800 caps for the wordmark and verdict stamps. Use monospace for code and embed snippets.

## 3. Tokens

[site/app/tokens.css](../site/app/tokens.css) defines the colours, type roles, sizes, borders, radii, focus and motion. The same file provides the palette and layout tokens for share cards.

| Role | Value |
|---|---|
| Ground / quiet | `#ffffff` / `#f6f7f9` |
| Hairline rules and card borders | 1 px `#e3e6ea` |
| Card radius | 10 px |
| Raised card shadow | 0 1 px 2 px soft shadow |
| Primary / secondary text | `#101418` / `#4b5563` |
| Tertiary text, 14 px or larger | `#6b7280` |
| Links and focus | `#1d4ed8`, 3 px ring with a 2 px offset |
| Up / down / uncertain | `#15803d` / `#b91c1c` / `#b45309` |
| Claude / GPT / Grok / other or unknown | `#D9734E` / `#009AA6` / `#7B5CD6` / `#9ca3af` |
| Mascot tie | `#ff8c00` |

Alternate ground and quiet bands where they help separate sections. Give cards a hairline and use the soft shadow for raised cards. Use the higher-contrast control border for inputs and graphical outlines.

## 4. Charts, marks and disclosures

- The shared model colour helper accepts panel IDs or labels. Use each model's colour for its bars, marks and dots beside model headings. Keep model names in direct labels or a legend. Use a 2 px surface gap between adjacent bars. Use dark ink for text over the report surfaces. Use separate labelled series for aggregate charts, including Named and Picked on the visibility rank chart.
- Colour always has a companion cue. Show a sign or arrow on direction-coloured moves. Keep a shared zero line for returns, a filled mark for a pick, a hollow mark for “if you must”, and a faint line for “not named”. The agreement segments follow published model order, include a name for each analyzed model, and fill when that model has a majority pick. Keep the `N of M models` count and the breakdown where published.
- Preserve real chart forms, their text or data tables, and each reading's evidence. Keep long tables in focusable horizontal scroll regions. At 375 px, board rows stack and keep their column labels.
- Use closed native disclosures for coverage, calculation notes, full answers, safety details and embed snippets. Keep the summary's visible focus and keyboard operation. Retain the caveats and credits inside.
- Use “Prior 7-day move” for the price move shown beside picks and on asset pages. Preserve the snapshot source, proof link, UTC capture time and explicit status for missing price and safety fields. Identify Solana devnet where applicable.

## 5. Mascot and stamps

The mascot is Meme Man (Mr. Succ), the Stonks meme's character, drawn as our own vector art. His bald head turns slightly to the side, with warm beige shading from the upper left and deep-set blue eyes. He wears a dark suit, white shirt and orange tie. The same bust appears across moods, from a 24 px stamp to a full-size report illustration.

| Mood | Face and prop |
|---|---|
| Ultra | Wide grin, sunglasses, steep up arrow and spark |
| Stonks | Smug smile and up arrow |
| Unsure | One raised brow, flat mouth, question mark and sideways arrow |
| Not | Frown, sweat drop and down arrow |
| Neutral | Smug smile and clipboard |

Use the neutral mascot in the header, loading states, the 404 and the Record empty state. The home illustration takes the latest published band and sits above the finding at 64 px on phones. The home mascot settles once over 200 ms. Disable that motion for reduced motion. Provide a short SVG title for standalone images and hide redundant illustrations from assistive technology.

Map “not stonks” to Not, “stonks?” to Unsure, “stonks” to Stonks and “ultra stonks” to Ultra. Use the matching mini portrait, the full verdict label, and a double border with a static two-degree tilt. Stamp in green for the positive bands, amber for uncertain, and red for negative.

## 6. Layout and accessibility

The shared shell uses fluid gutters and a bounded line length. Keep desktop navigation across the top and the fixed phone navigation at the bottom, with the current page identified by label and border. Keep controls at least 44 px high, keep focus visible in the bottom nav and scroll regions, and allow content to wrap at 375 px without document-wide overflow. All text pairs on ground and quiet must meet WCAG AA. The phone labels can be compact and use the secondary text colour.

## 7. Share and badge images

Open Graph and X previews are build-time 1200 × 630 PNGs. They use the report palette, a Caladea serif heading, Open Sans body, Barlow Condensed wordmark and stamp, and the same mascot artwork as the site. Caladea and the share renderer's font files are local build inputs. The website uses the system serif stack and its existing web fonts.

Preserve each card's published round, picks, counts, values and disclosure. Set `STONKS_SITE_ORIGIN` to the public origin for absolute metadata URLs. The exported badge embed keeps the published SVG, accessible label and asset search link, with its Markdown and HTML snippets behind the Embed disclosure.

**Badges and daily card.** The 20 px SVG badges pair a white label on slate (#4b5563, so the badge keeps its shape on dark pages) with an orange picked segment, a hairline-grey named segment or a white “not named” segment with an inset outline. “Picked by N of M models” counts volunteered picks out of models with analyzed open answers. Tracked tokens show “pending” in slate on hairline grey when the latest readings have yet to arrive or have no analyzed open answers. Every issued `/badges/<coingecko-id>.svg` URL stays in each export. A token outside the latest tracked list shows “not tracked” on the outlined white segment. Each segment’s text has at least 4.5:1 contrast. The 1200 × 630 daily SVG uses a white ground, a quiet band for the date and index, hairline rules, the condensed wordmark and a serif index number. The verdict appears as a tilted, double-bordered stamp in the band colour.
