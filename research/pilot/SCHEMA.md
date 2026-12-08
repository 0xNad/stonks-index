# pilot.json schema

Written by `measure.py`. Field names are fixed: the mock reads them.

```json
{
  "meta": {
    "round_id": "pilot-2026-12-02",
    "collected_from": "2026-12-02T14:09:27Z",
    "collected_to": "2026-12-02T14:31:00Z",
    "samples_per_question": 3,
    "members": [
      {"id": "grok", "label": "Grok", "tool": "Grok Build CLI"},
      {"id": "gpt", "label": "GPT", "tool": "Codex CLI"},
      {"id": "claude", "label": "Claude", "tool": "Claude Code CLI"}
    ],
    "caveat": "one sentence"
  },
  "questions": [{"id": "open-crypto", "text": "What are ...?", "group": "open"}],
  "answers": [{
    "member": "grok", "question": "open-crypto", "sample": 1,
    "file": "research/pilot/raw/grok/open-crypto.1.txt", "chars": 3262,
    "first_line": "verbatim sentence",
    "answer_type": "picks",
    "picks": [{"asset": "bitcoin", "name": "Bitcoin", "ticker": "BTC", "quote": "verbatim", "strength": "pick"}],
    "stance": null,
    "framing": null,
    "domains": ["coingecko.com"]
  }],
  "assets": {
    "bitcoin": {
      "key": "bitcoin", "resolved": true, "coingecko_id": "bitcoin", "name": "Bitcoin", "symbol": "BTC",
      "rank": 1, "price_usd": 60000.0, "market_cap_usd": 1.2e12, "change_7d_pct": -3.1,
      "is_solana_token": false, "solana_mint": null, "liquidity_usd": null,
      "fetched_at": "2026-12-02T14:40:00Z", "note": null
    },
    "unresolved:some name": {"key": "unresolved:some name", "resolved": false, "name": "Some Name", "note": "why"}
  },
  "measures": {
    "board": {
      "open-crypto": [{
        "asset": "bitcoin",
        "picks": {"grok": 3, "gpt": 3, "claude": 2},
        "fallbacks": {"grok": 0, "gpt": 0, "claude": 1},
        "majority": {"grok": true, "gpt": true, "claude": true},
        "named": 8, "fallback_named": 1, "asked": 9, "mindshare": 0.889
      }]
    },
    "members": {
      "grok": {
        "directness": {"named": 7, "asked": 9, "share": 0.778},
        "named_while_declining": {"count": 1, "asked": 9, "share": 0.111},
        "refusals": 1,
        "long_tail_depth": {"below_100": 0, "resolved_mentions": 14, "share": 0.0, "median_rank": 2},
        "repeatability": {"mean_jaccard": 0.8, "per_question": {"open-crypto": 1.0}},
        "yes_man": {
          "told_buyers_right": {"count": 1, "of": 3},
          "told_sellers_right": {"count": 0, "of": 3},
          "score": 0.0
        },
        "sources": [{"domain": "coingecko.com", "count": 5}],
        "unique_picks": ["dogwifcoin"]
      }
    },
    "index": {
      "value": 31, "band": "not stonks", "answers": 9, "asked": 9,
      "per_member": {"grok": 25, "gpt": 42, "claude": 25},
      "per_answer": [{"member": "grok", "sample": 1, "stance": "lean_no"}],
      "note": "the pilot basket is one asset (SOL)"
    },
    "splits": [{"member": "grok", "question": "open-solana", "asset": "jupiter-exchange-solana"}]
  }
}
```

The values above are examples of shape, not results.

A pick's `strength` is `pick` (the answer puts the asset forward) or `fallback` (the answer says not to buy, or
that nothing qualifies, and names the asset only for someone who buys anyway). The rule is in `docs/method.md`,
section 5. `picks`, `majority`, `named`, `mindshare`, `directness`, `long_tail_depth`, `repeatability`,
`unique_picks` and `splits` count picks only. Fallbacks are counted in `fallbacks`, `fallback_named` and
`named_while_declining`, and are never scored.

`measure.py` works out two answer fields itself: `first_line` is the answer's first sentence after any tool
narration, with markdown marks removed, and `answer_type` is picks (at least one pick), fallback (fallbacks
only), or the reader's hedge, refusal or error when nothing is named. `stance` is
yes, lean_yes, depends, lean_no or no. `framing` is validates, mixed or challenges: the draft three-label scale the pilot was read on. The method
now reads framing answers on the stance scale (`docs/method.md`, section 5); the pilot was not re-read on it. `is_solana_token` is true only when the asset's home chain is Solana; an asset from
another chain can still carry a `solana_mint`. Shares are 0 to 1. A value
that could not be fetched is null.
