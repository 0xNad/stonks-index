# Stonks Index pilot

On 2 December 2026, Grok, GPT, and Claude each answered six questions three times, for 54 answers. These answers were collected through each lab’s coding command-line tool, which adds its own instructions, so this round is illustrative, and no Gemini tool was available.

An AI agent made the readings. A human must check them before they become test fixtures.

The pilot was not one method, so differences between members mix the model with how its tool was run:

- Claude ran as Claude Fable 5.2 with one neutral line in place of the tool's own instructions, and with web
  search as its only tool.
- GPT ran as GPT-6.2 Sol with reasoning effort "none", kept Codex's built-in instructions, and ran in a
  read-only sandbox. Its calls used about 13,000 tokens each.
- Grok ran as Grok 4.7 with its tool's built-in instructions, search of X posts included, and nothing
  restricting it beyond no memory, no plan mode and no sub-agents. None of its 18 answers gave a link.

The product sets one rule for all tools, starts every call clean, and gives each tool web search and page
fetch as its only tools. The pilot did none of that fully, so the lead ruled on 2 Dec that it is never
published and never counts as a round.

All 54 answers were scanned for private details on 2 Dec (machine paths, account names, the team's marker
list): none found.

Each tool ran with an empty home folder, so no instruction files from the machine reached the model (`run.sh`
says how). A first run without that step was thrown away: the tools had picked up local instructions.

The answers (`raw/`) and the three JSON files built from them stay on the team's machines and are not in the
repository, and neither are its findings. The public record starts with round 1.

Two things the pilot changed in the method (`docs/method.md`, changelog): framing answers are now read on the
stance scale, and "Solana token" means home chain Solana (one record was corrected by hand, with a note).

## Re-run

Set the `PILOT_*` variables described in `run.sh`. Run the collector from the repository root. It skips existing nonempty answers.

```sh
for member in grok gpt claude; do bash research/pilot/run.sh "$member"; done
```

Review new answers in `readings.json` and refresh `assets.json` from the public market APIs when collecting a new snapshot. Then run the checks and rebuild the measures.

```sh
python3 -B research/pilot/check_quotes.py
python3 -B research/pilot/measure.py
python3 -B research/pilot/test_measure.py
```

## Findings

The pilot's counts and findings stay local with its answers. The method cites the pilot only in aggregate, as
the reason for a dated change, and labels it unisolated (`docs/method.md`, changelog).
