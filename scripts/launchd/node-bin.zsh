#!/bin/zsh -f
set -eu

has_node() {
  [[ -n "$1" && -f "$1/node" && -x "$1/node" && -f "$1/npx" && -x "$1/npx" ]]
}

if (( ${+STONKS_NODE_BIN} )); then
  if has_node "$STONKS_NODE_BIN"; then
    print -r -- "${STONKS_NODE_BIN:A}"
    exit 0
  fi
else
  for node in "$(command -v node || :)" "$HOME/.local/bin/node" /opt/homebrew/bin/node /usr/local/bin/node; do
    if [[ -e "$node" ]]; then
      binary=${node:A}
      if has_node "${binary:h}"; then
        print -r -- "${binary:h}"
        exit 0
      fi
    fi
  done
fi

print -ru2 -- 'Stonks: node and npx were not found in the same Node bin directory. Set STONKS_NODE_BIN for release.'
exit 1
