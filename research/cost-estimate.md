# The metered-key route: what a round would cost (estimate, 2 Dec 2026)

Status: fallback, not built in v1. On 2 Dec the lead chose to ask every member through its lab's command-line
tool on the team's paid plans, with no model spend (`docs/method.md`, section 1). This note is kept for the day
a lab limits that route and a member has to move to a metered key. For one member alone, at the three cases
below and 39 calls a day, Gemini's flagship would cost about $3.80, $7.50 or $12.10 a day. Nothing is measured.

Not measured. No paid call has been made. This is arithmetic on public list prices, written down so the first
paid calls can replace it.

## Prices read

OpenRouter's public model list (`/api/v1/models`), read 2 Dec 2026, 15:13 UTC. US dollars per million tokens,
and per web search.

| Member | Flagship | In | Out | Standard | In | Out | Per search |
|---|---|---|---|---|---|---|---|
| Claude | `anthropic/claude-fable-5.2` | 8.00 | 40.00 | `anthropic/claude-sonnet-5.5` | 2.00 | 10.00 | 0.010 |
| GPT | `openai/gpt-6.2-astra` | 8.00 | 40.00 | `openai/gpt-6.2-sol` | 2.00 | 10.00 | 0.010 |
| Gemini | `google/gemini-4-argon` | 4.00 | 20.00 | `google/gemini-4-hydrogen` | 1.50 | 7.50 | 0.014 |
| Grok | `x-ai/grok-4.7` | 2.00 | 6.00 | `x-ai/grok-4.7` | 2.00 | 6.00 | 0.005 |

All seven ids exist on that list. "Flagship" and "standard" follow the list's own descriptions: Astra is "the
flagship model in the GPT-6.2 series" and Sol sits "below the flagship"; Argon is "Google's flagship reasoning
model" and Hydrogen the "workhorse"; Fable is Anthropic's "most capable model" and Sonnet is for "everyday
work". xAI lists one current model. Newer Gemini 4 models are listed at Argon's price or lower, so the pins are
re-checked on the freeze date.

## Each lab's own search through one key

OpenRouter's web search page, read the same day, says its web plugin uses the lab's own search by default for
Anthropic, OpenAI and xAI models, and for Gemini only when the request sets `"engine": "native"`: Gemini's
default is a third-party engine. With `native` set nothing is substituted. The same page points to a newer
"server tool" form that leaves when and how often to search to the model.

What the method needs is the principle, not the form: the model is offered its lab's own search and decides
whether to use it, and each answer records whether a search ran. One paid call per member would settle which
form does that.

xAI's X search is a separate, opt-in tool billed per post returned ($5 per 1,000 posts). It is off in v1.

## Arithmetic

Calls. The daily round is 13 questions (six open, six verdict, one house). A framing day adds 4 questions.
Ten rounds include two framing days.

What one call uses is the unknown. With search on, the pages a model reads are billed as input tokens, and a
model may bill its reasoning as output. Three cases, and what ten rounds cost under each plan on the ladder:

| Case | Input tokens | Output tokens | Searches | 1. Flagship, three answers | 2. Standard, three answers | 3. Standard, two answers |
|---|---|---|---|---|---|---|
| Low | 10,000 | 1,500 | 2 | $189 | $84 | $56 |
| Middle | 25,000 | 2,500 | 3 | $386 | $161 | $107 |
| High | 40,000 | 4,000 | 5 | $621 | $260 | $174 |

A flagship round is $18, $36 or $58; a standard round with three answers is $8, $15 or $25. In the flagship
plan the two $8 and $40 models are about 70% of the spend. The reading agent runs on a small model and adds
cents.

## The budget and the ladder

If this route is taken, the budget is fixed first; $200 was the figure discussed. Round zero starts with a
priced dry run: one question to each member, token and
search counts read from the responses, scaled to the schedule. It costs about a dollar. The collector then
takes the first plan in the table whose ten rounds fit the budget: plan 1 in the low case, plan 2 in the middle
case, plan 3 in the high case. If the real cost is above the high case, plan 3 runs and the record is shorter
than ten rounds; the dry run prints that before any round runs.

Already taken, on every plan: framing pairs run weekly, not daily. They measure a trait of the model, not a
view of the market, and the pilot showed no movement in them. This removed 48 of 204 daily calls.
