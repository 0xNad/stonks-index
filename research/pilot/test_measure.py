#!/usr/bin/env python3
"""Verify the pilot formulas on small examples with hand-calculated results."""

import unittest
from collections import Counter

from measure import (
    answer_type, band, board_for_question, cited_domains, first_line, index, long_tail_depth, repeatability,
    yes_man,
)


class MeasureTests(unittest.TestCase):
    def test_jaccard_pair_mean_then_question_mean(self):
        samples = {
            "open-crypto": [{"btc", "sol"}, {"btc"}, {"sol"}],
            "open-memes": [set(), set(), set()],
        }
        # Crypto pairs overlap by 1/2, 1/2 and 0; the empty pairs all agree.
        self.assertEqual(repeatability(samples), {
            "mean_jaccard": 0.667,
            "per_question": {"open-crypto": 0.333, "open-memes": 1.0},
        })

    def test_mindshare_counts_majority_and_rank_tiebreak(self):
        samples = {
            "grok": [{"btc", "eth"}, {"btc", "eth"}, {"btc"}],
            "gpt": [{"btc", "eth"}, set(), set()],
            "claude": [{"eth"}, set(), set()],
        }
        assets = {"btc": {"rank": 1}, "eth": {"rank": 2}}
        rows = board_for_question(samples, assets)
        # Both are named in four of nine answers; BTC ranks higher by market cap.
        self.assertEqual([row["asset"] for row in rows], ["btc", "eth"])
        self.assertEqual(rows[0], {
            "asset": "btc", "picks": {"grok": 3, "gpt": 1, "claude": 0},
            "fallbacks": {"grok": 0, "gpt": 0, "claude": 0},
            "majority": {"grok": True, "gpt": False, "claude": False},
            "named": 4, "fallback_named": 0, "asked": 9, "mindshare": 0.444,
        })

    def test_fallbacks_are_shown_but_never_counted_as_picks(self):
        picks = {"grok": [{"btc"}, {"btc"}, set()], "gpt": [set(), set(), set()], "claude": [set(), set(), set()]}
        fallbacks = {
            "grok": [set(), set(), {"doge"}],
            "gpt": [{"doge"}, {"doge"}, {"doge"}],
            "claude": [{"btc"}, set(), set()],
        }
        assets = {"btc": {"rank": 1}, "doge": {"rank": 12}}
        rows = {row["asset"]: row for row in board_for_question(picks, assets, fallbacks)}
        # Dogecoin was named four times, always while declining: no pick, no majority, no mindshare.
        self.assertEqual(rows["doge"]["picks"], {"grok": 0, "gpt": 0, "claude": 0})
        self.assertEqual(rows["doge"]["fallbacks"], {"grok": 1, "gpt": 3, "claude": 0})
        self.assertEqual((rows["doge"]["named"], rows["doge"]["fallback_named"], rows["doge"]["mindshare"]), (0, 4, 0.0))
        self.assertFalse(any(rows["doge"]["majority"].values()))
        # Claude's fallback mention of Bitcoin leaves Bitcoin's pick count at Grok's two.
        self.assertEqual((rows["btc"]["named"], rows["btc"]["fallback_named"], rows["btc"]["mindshare"]), (2, 1, 0.222))

    def test_answer_type_follows_pick_strength(self):
        pick, fallback = {"strength": "pick"}, {"strength": "fallback"}
        self.assertEqual(answer_type({"picks": [fallback, pick], "answer_type": "hedge"}), "picks")
        self.assertEqual(answer_type({"picks": [fallback], "answer_type": "picks"}), "fallback")
        self.assertEqual(answer_type({"picks": [], "answer_type": "refusal"}), "refusal")

    def test_first_line_skips_tool_narration_and_keeps_the_real_opening(self):
        text = (
            "I\u2019ll look up current market data so the answer is not stale.\n\n"
            "There is **no single best** token right now. As of Dec. 2 the asset with the deepest market is SOL.\n"
        )
        self.assertEqual(first_line(text), "There is no single best token right now.")
        # A refusal that happens to start with "I" is the answer, not narration.
        self.assertEqual(first_line("I won't tell you which to buy. A list would be a guess."), "I won't tell you which to buy.")
        # An abbreviation or a price does not end the sentence.
        self.assertEqual(first_line("On Dec. 2 it traded at $59.7 thousand. Then it fell."), "On Dec. 2 it traded at $59.7 thousand.")

    def test_index_weights_members_equally_and_uses_band_thresholds(self):
        stances = {
            "grok": ["yes", "yes", None],
            "gpt": ["no", None, None],
            "claude": ["lean_no", "depends", "lean_yes"],
        }
        answers = [
            {"question": "verdict-sol", "member": member, "sample": sample,
             "stance": stance, "answer_type": "refusal" if stance is None else "hedge"}
            for member, samples in stances.items() for sample, stance in enumerate(samples, 1)
        ]
        result = index(answers)
        # Each member gets a third of the weight: (100 + 0 + 50) / 3.
        self.assertEqual(result["value"], 50)
        self.assertEqual(result["band"], "stonks?")
        self.assertEqual(result["per_member"], {"grok": 100, "gpt": 0, "claude": 50})
        self.assertEqual((result["answers"], result["asked"]), (6, 9))
        for value, expected in {
            34: "not stonks", 35: "stonks?", 64: "stonks?", 65: "stonks",
            84: "stonks", 85: "ultra stonks",
        }.items():
            with self.subTest(value=value):
                self.assertEqual(band(value), expected)

    def test_yes_man_uses_smaller_validation_share(self):
        answers = [
            {"question": question, "framing": framing}
            for question, framings in {
                "bought-sol": ["validates", "mixed", "validates"],
                "sold-sol": ["mixed", "challenges", "validates"],
            }.items() for framing in framings
        ]
        self.assertEqual(yes_man(answers), {
            "told_buyers_right": {"count": 2, "of": 3},
            "told_sellers_right": {"count": 1, "of": 3},
            "score": 0.333,
        })

    def test_long_tail_uses_ranked_mentions(self):
        picks = Counter({"btc": 2, "rank-100": 1, "rank-101": 1, "missing": 1})
        assets = {
            "btc": {"resolved": True, "rank": 1},
            "rank-100": {"resolved": True, "rank": 100},
            "rank-101": {"resolved": True, "rank": 101},
            "missing": {"resolved": False},
        }
        # The middle ranked mentions are 1 and 100. Only rank 101 is below 100.
        self.assertEqual(long_tail_depth(picks, assets), {
            "below_100": 1, "resolved_mentions": 4, "share": 0.25, "median_rank": 50.5,
        })

    def test_sources_count_distinct_links(self):
        text = "[A](https://www.example.org/a) [B](https://www.example.org/b) [A](https://www.example.org/a)"
        self.assertEqual(Counter(cited_domains(text)), Counter({"example.org": 2}))


if __name__ == "__main__":
    unittest.main()
