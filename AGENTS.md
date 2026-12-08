# Stonks Index

- 2026-12-02 — When an instruction file and existing code disagree, follow code conventions and report the mismatch. Part A of [the pre-build brief](docs/pre-build-brief.md) governs project requirements. See [the spec](docs/spec.md), [method](docs/method.md), [architecture](docs/architecture.md) and [fixed design tokens](docs/design.md#3-tokens).
- 2026-12-02 — Run `bun install --frozen-lockfile`, `bun run build`, `bun test` and `bun run lint`. Use `bun run dev` for offline watch mode and `bun run demo` for the offline collector rehearsal until the static site lands.
- 2026-12-02 — Only the mini runs live adapters and holds runner credentials and the pilot. Use offline adapters for development. Keep the UTC slate prospective and verify a finalized memo before downstream work.
- 2026-12-02 — Enable the staged secret scan with `git config core.hooksPath .githooks` (use worktree scope in shared clones). Run `bun run release-check -- <browser-export-directory>` before release. Import boundaries are enforced by `bun run lint`. No remote or push without lead approval.
- 2026-12-02 — Start handoff receipts with DEVIATIONS and UNVERIFIED. Include exact build, test and lint commands, exit status, revision and evidence.
