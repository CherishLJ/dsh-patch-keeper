#!/usr/bin/env bash
# Reinstall the profile's file: dependency so pnpm refreshes its package snapshot
# and rebuilds peer links. Run after editing this source tree.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${DSH_PROFILE_DIR:-$HOME/.dsh/profiles/web}"
cd "$PROFILE"
pnpm install --force
echo "deployed $ROOT -> $PROFILE"
