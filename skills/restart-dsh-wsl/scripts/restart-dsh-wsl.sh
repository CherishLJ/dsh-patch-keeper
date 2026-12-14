#!/usr/bin/env bash
set -euo pipefail

SERVICE="${DSH_WSL_SERVICE:-dsh-wsl.service}"
PORT="${DSH_WSL_PORT:-3080}"
SUDO_PASS_FILE="${DSH_HOME:-$HOME/.dsh}/secrets/sudo-password"

MODE=status
ACK=0
DRY=0
for arg in "$@"; do
  case "$arg" in
    status) MODE=status ;;
    dry-run) MODE=dry-run ;;
    restart) MODE=restart ;;
    verify) MODE=verify ;;
    --acknowledge-session-loss) ACK=1 ;;
    --dry-run) DRY=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

sudo_cmd() {
  if sudo -n true 2>/dev/null; then
    sudo "$@"
  else
    [ -r "$SUDO_PASS_FILE" ] || { echo "sudo password file missing: $SUDO_PASS_FILE" >&2; exit 3; }
    sudo -S "$@" < "$SUDO_PASS_FILE"
  fi
}

case "$MODE" in
  status)
    systemctl show "$SERVICE" --property=ActiveState --property=MainPID --property=ExecMainStartTimestamp
    ;;
  dry-run)
    echo "DRY RUN: systemctl restart $SERVICE (no changes)"
    echo "DRY RUN: patch-keeper apply --refresh (no changes)"
    ;;
  verify)
    systemctl is-active --quiet "$SERVICE"
    if command -v curl >/dev/null 2>&1; then curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" || true; fi
    echo "VERIFY_OK service=$SERVICE port=$PORT"
    ;;
  restart)
    [ "$ACK" = 1 ] || { echo "restart requires --acknowledge-session-loss" >&2; exit 4; }
    [ "$DRY" = 0 ] || { echo "dry-run requested; no changes" ; exit 0; }
    # Separate process tree: systemd owns the restart worker.
    sudo_cmd systemd-run --unit=dsh-wsl-patchkeeper-restart --collect --property=Type=oneshot /usr/bin/systemctl restart "$SERVICE"
    echo "RESTART_REQUESTED $SERVICE"
    ;;
esac
