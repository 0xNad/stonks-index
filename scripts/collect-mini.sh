#!/bin/sh
set -eu

cd "$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)" || exit 1
export TZ=UTC STONKS_LIVE=1
# Keyless CoinGecko until the team key is saved at ~/.config/coingecko/key (3 Dec 2026).
[ -f "$HOME/.config/coingecko/key" ] || export STONKS_COINGECKO_TIER="${STONKS_COINGECKO_TIER:-public}"
attempt=1
while :; do
  status=0
  bun run --silent collect -- --scheduled || status=$?
  if [ "$status" -eq 0 ] || [ "$attempt" -eq 3 ]; then
    break
  fi
  sleep "${STONKS_COLLECT_RETRY_SECONDS:-180}"
  attempt=$((attempt + 1))
done

enrich() {
  bun run --silent "$@" || printf 'Daily enrichment failed (%s, exit %s). Continuing with available data.\n' "$1" "$?" >&2
}
enrich read -- --pending
enrich score
enrich coverage
bun run --silent publish || status=$?
# Collection and publication still gate release. Release checks the export's proofs and privacy.
if [ "$status" -eq 0 ]; then
  bun run --silent release -- --scheduled || status=$?
fi
exit "$status"
