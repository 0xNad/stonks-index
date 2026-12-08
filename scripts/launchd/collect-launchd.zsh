#!/bin/zsh -f
set -eu
umask 077
# launchd starts the job with a 256-file soft limit. The output sync (openrsync
# with --compare-dest) ran out of descriptors after 249 changed files on round 3.
ulimit -n 10240 2>/dev/null || ulimit -n "$(ulimit -Hn)" 2>/dev/null || :

# launchd passes only the plist's HOME and PATH. Bun's os.userInfo() reads USER, and the privacy
# guard treats that name as a private identity, so an unset USER becomes the word "unknown".
export USER=${USER:-$(/usr/bin/id -un)}
project=$1
runtime=$2
if node_bin=$(/bin/zsh -f "$project/scripts/launchd/node-bin.zsh"); then
  export PATH="$node_bin:$PATH"
fi
export STONKS_RELEASE_SOURCE=${project:A}
[[ -f "$project/package.json" && -d "$project/data" && -d "$project/node_modules" ]]
mkdir -p "$runtime/app" "$runtime/data" "$runtime/baseline" "$runtime/export"

# Under launchd, macOS treats Bun as its own app for privacy permissions, and Bun has no access to
# removable volumes. The release's history scan runs Git from Bun, so it cannot read the project on
# the external drive (6 Dec: "Secret scan could not complete its input"). This shell can, so it keeps
# a mirror of the project's history on the internal disk for the scan. A failed mirror never blocks
# collection; the release then scans the project history in place.
history_mirror=$runtime/history.git
if { [[ -d $history_mirror ]] || {
      git clone --quiet --mirror --no-local "${project:A}" "$history_mirror.tmp.$$" 2>/dev/null &&
      /bin/mv "$history_mirror.tmp.$$" "$history_mirror"; }; } &&
  git -C "$history_mirror" fetch --quiet --prune "${project:A}" '+refs/*:refs/*' 2>/dev/null; then
  export STONKS_RELEASE_SOURCE=$history_mirror
else
  print -ru2 -- 'Stonks: history mirror failed. The release will scan the project history in place.'
fi

# Keep the last run's output on the internal disk until the X9 copy succeeds.
# Only export files changed by the runner. Leave other X9 files alone.
flush_output() {
  [[ -f "$runtime/pending" ]] || return 0
  /usr/bin/rsync -ac --delete --exclude='.*.tmp' --compare-dest="$runtime/baseline" \
    "$runtime/data/" "$runtime/export/"
  local -a unproven=()
  local answers name
  for answers in "$runtime/export/rounds/"*.answers.json(N); do
    name=${answers:t}
    if [[ ! -f "$runtime/data/proofs/${name%.answers.json}.json" ]]; then
      unproven+=(--exclude="/rounds/$name")
    fi
  done
  /usr/bin/rsync -rc --delay-updates --safe-links --exclude='/proofs/' "${unproven[@]}" \
    "$runtime/export/" "$project/data/"
  # The proof is the readiness marker for a round. Copy it after the answers.
  if [[ -d "$runtime/export/proofs" ]]; then
    /usr/bin/rsync -rc --delay-updates --safe-links "$runtime/export/proofs/" "$project/data/proofs/"
  fi
  /bin/rm "$runtime/pending"
}

flush_output
/usr/bin/rsync -a --delete --safe-links \
  --include='/package.json' --include='/tsconfig.json' --include='/bun.lock' \
  --include='/src/***' --include='/scripts/***' --include='/node_modules/***' \
  --exclude='*' "$project/" "$runtime/app/"
unset STONKS_RELEASE_SITE_UNAVAILABLE
if ! { [[ -d "$project/site" && -d "$project/design/fonts" ]] &&
  /usr/bin/rsync -a --delete --safe-links \
    --exclude='/site/'{.next/,.generated/,out/,next-env.d.ts,'*.tsbuildinfo'} \
    --exclude='/site/public/'{proof-files/,daily-cards/,badges/,feed.json,feed.xml,home.json,assets.json,minds.json,record.json,snapshot.json,visibility.json,token-details/,answer-text/,picks.csv,coverage.csv,llms.txt} \
    --include='/site/***' --include='/design/' --include='/design/fonts/***' \
    --exclude='*' "$project/" "$runtime/app/"; }; then
  print -ru2 -- 'Stonks: frontend sync failed. Collection will continue and release will fail preflight.'
  export STONKS_RELEASE_SITE_UNAVAILABLE=1
fi
/usr/bin/rsync -ac --delete --safe-links "$project/data/" "$runtime/baseline/"
/usr/bin/rsync -ac --delete --safe-links "$runtime/baseline/" "$runtime/data/"
# Empty the delta before computing it. compare-dest only omits matching files
# when the destination does not already contain them.
/usr/bin/rsync -r --delete --exclude='*' --delete-excluded "$runtime/baseline/" "$runtime/export/"
: > "$runtime/pending"

cd "$runtime/app"
export STONKS_DATA_DIR="$runtime/data"
runner_exit=0
/bin/sh scripts/collect-mini.sh || runner_exit=$?
flush_output
printf 'Stonks launchd output sync finished (runner exit %s)\n' "$runner_exit"
exit "$runner_exit"
