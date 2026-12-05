#!/usr/bin/env bash
# Restart dsh-wsl and optionally resume the WSL Session that issued the restart.
set -euo pipefail

MODE="${1:-status}"
shift || true

SESSION_ID_ARG=""
PROMPT_ARG=""
DELAY=8
TIMEOUT=60
SERVICE="dsh-wsl.service"
PORT=3080
ACK=0
NO_CONTINUE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --session-id) SESSION_ID_ARG="${2:?}"; shift 2 ;;
    --prompt) PROMPT_ARG="${2:?}"; shift 2 ;;
    --delay) DELAY="${2:?}"; shift 2 ;;
    --timeout) TIMEOUT="${2:?}"; shift 2 ;;
    --service) SERVICE="${2:?}"; shift 2 ;;
    --port) PORT="${2:?}"; shift 2 ;;
    --acknowledge-session-loss) ACK=1; shift ;;
    --no-continue) NO_CONTINUE=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
PROFILE_DIR="${DSH_PROFILE_DIR:-$DSH_HOME/profiles/web}"
LOG_ROOT="${DSH_RESTART_LOG_ROOT:-$DSH_HOME/logs/restart-wsl}"
PASSWORD_FILE="${SUDO_PASSWORD_FILE:-$DSH_HOME/secrets/sudo-password}"
HANDOFF="$LOG_ROOT/pending-continuation.json"
RECEIPT="$LOG_ROOT/last-continuation.json"

sudo_cmd() {
  if sudo -n true 2>/dev/null; then
    sudo "$@"
  else
    if [[ ! -r "$PASSWORD_FILE" ]]; then
      echo "sudo requires a password, but $PASSWORD_FILE is not readable" >&2
      return 1
    fi
    sudo -S -p '' "$@" < "$PASSWORD_FILE"
  fi
}

latest_log() {
  find "$LOG_ROOT" -maxdepth 1 -type f -name 'restart-*.log' -printf '%T@ %p\n' 2>/dev/null \
    | sort -nr | head -1 | cut -d' ' -f2-
}

case "$MODE" in
  status)
    echo "service=$SERVICE"
    systemctl is-active "$SERVICE" || true
    systemctl show "$SERVICE" -p MainPID -p ActiveState -p SubState -p ExecMainStartTimestamp
    ss -ltnp 2>/dev/null | grep "127.0.0.1:$PORT" || true
    log="$(latest_log || true)"
    if [[ -n "$log" ]]; then echo "latest_log=$log"; tail -20 "$log"; fi
    ;;

  dry-run)
    echo "==== DryRun: no files will be written ===="
    echo "service=$SERVICE port=$PORT profile=$PROFILE_DIR"
    echo "would write handoff: $HANDOFF"
    echo "would start transient unit: dsh-wsl-restart-<timestamp>-<pid>"
    echo "worker: sleep ${DELAY}s -> systemctl restart $SERVICE -> wait up to ${TIMEOUT}s for 127.0.0.1:$PORT"
    if [[ $NO_CONTINUE -eq 1 ]]; then
      echo "continuation: disabled (--no-continue)"
    else
      sid="${SESSION_ID_ARG:-${DSH_SESSION_ID:-}}"
      echo "continuation session: ${sid:-<missing>}"
      echo "continuation prompt: ${PROMPT_ARG:-WSL dsh 已重启，请从上次中断处继续，并检查未完成的调度任务。}"
    fi
    ;;

  restart)
    if [[ -n "${DSH_SESSION_ID:-}" && $ACK -ne 1 ]]; then
      echo "refusing: restart will terminate the current WSL DSH Session; re-run with --acknowledge-session-loss" >&2
      exit 4
    fi
    if [[ -e "$HANDOFF" ]]; then
      echo "refusing: a pending continuation already exists: $HANDOFF" >&2
      exit 6
    fi

    mkdir -p "$LOG_ROOT"
    stamp="$(date +%Y%m%d-%H%M%S)"
    log="$LOG_ROOT/restart-$stamp.log"
    plan="$LOG_ROOT/plan-$stamp.json"
    worker="$LOG_ROOT/worker-$stamp-$$.sh"
    unit="dsh-wsl-restart-$stamp-$$"

    session_id="${SESSION_ID_ARG:-${DSH_SESSION_ID:-}}"
    task_id="${DSH_TASK_ID:-${DSH_ROOT_CALL_ID:-${DSH_CALL_ID:-}}}"
    prompt="${PROMPT_ARG:-WSL dsh 已重启，请从上次中断处继续，并检查未完成的调度任务。}"

    if [[ $NO_CONTINUE -eq 0 ]]; then
      if [[ -z "$session_id" ]]; then
        echo "refusing: no DSH_SESSION_ID/--session-id available; use --no-continue for a plain restart" >&2
        exit 7
      fi
      node -e 'const fs=require("fs");const [file,profile,session,prompt,taskId,rootCallId,pid]=process.argv.slice(1);fs.writeFileSync(file,JSON.stringify({version:1,createdAt:new Date().toISOString(),profileDir:profile,sessionId:session,prompt,taskId:taskId||null,rootCallId:rootCallId||null,sourcePid:Number(pid)},null,2)+"\n")' \
        "$HANDOFF" "$PROFILE_DIR" "$session_id" "$prompt" "$task_id" "${DSH_ROOT_CALL_ID:-}" "$$"
    fi

    node -e 'const fs=require("fs");const [file,service,port,delay,timeout,unit,worker]=process.argv.slice(1);fs.writeFileSync(file,JSON.stringify({service,port:Number(port),delaySeconds:Number(delay),timeoutSeconds:Number(timeout),unit,worker,createdAt:new Date().toISOString()},null,2)+"\n")' \
      "$plan" "$SERVICE" "$PORT" "$DELAY" "$TIMEOUT" "$unit" "$worker"

    cat > "$worker" <<EOF
#!/usr/bin/env bash
set -u
exec >>"$log" 2>&1
echo "[\$(date -Is)] PHASE=START unit=$unit worker=$$"
sleep "$DELAY"
echo "[\$(date -Is)] PHASE=RESTART service=$SERVICE"
systemctl restart "$SERVICE"
for i in \$(seq 1 "$TIMEOUT"); do
  if systemctl is-active --quiet "$SERVICE" && ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT"; then
    echo "[\$(date -Is)] RESULT=OK service=$SERVICE port=$PORT"
    exit 0
  fi
  sleep 1
done
echo "[\$(date -Is)] RESULT=FAIL service=$SERVICE port=$PORT"
exit 1
EOF
    chmod 700 "$worker"

    if ! sudo_cmd systemd-run --unit="$unit" --collect /bin/bash "$worker"; then
      rm -f "$HANDOFF"
      echo "failed to dispatch transient unit; handoff removed" >&2
      exit 5
    fi

    echo "dispatched unit=$unit"
    echo "log=$log"
    echo "plan=$plan"
    if [[ $NO_CONTINUE -eq 0 ]]; then
      echo "continuation=$HANDOFF session=$session_id"
    else
      echo "continuation=disabled"
    fi
    ;;

  verify)
    log="$(latest_log || true)"
    if [[ -z "$log" ]]; then
      echo "INCOMPLETE: no restart log found"
      exit 2
    fi
    echo "log=$log"
    tail -30 "$log"
    result="$(grep 'RESULT=' "$log" | tail -1 || true)"
    active="$(systemctl is-active "$SERVICE" || true)"
    port_ok=0
    if ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT"; then port_ok=1; fi
    pending_handoff_state="absent"
    if [[ -e "$HANDOFF" ]]; then pending_handoff_state="pending"; fi
    receipt_state="absent"
    if [[ -e "$RECEIPT" ]]; then receipt_state="present"; fi
    echo "result=$result active=$active port_ok=$port_ok pending_handoff=$pending_handoff_state receipt=$receipt_state"
    if [[ "$result" == *"RESULT=OK"* && "$active" == "active" && $port_ok -eq 1 ]]; then
      echo "PASS"
      exit 0
    fi
    echo "FAIL"
    exit 1
    ;;

  *)
    echo "usage: $0 status|dry-run|restart|verify [options]" >&2
    exit 2
    ;;
esac