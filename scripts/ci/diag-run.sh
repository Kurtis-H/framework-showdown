#!/usr/bin/env bash
# Run the test plan once on the emulator (scripts/ci/run.sh) and report how the
# machine coped while it ran: one "diag:" line per run, more on a failure.
#
#   max_load1        the runner's highest 1-minute load average during the run
#   skipped_frames   frames Android says the app's main thread missed (Choreographer)
#   worst_skip       the most frames missed at once
#   anr              "app not responding" events
#   device           whether adb still sees the emulator afterwards
#
# The exit code is run.sh's, so scripts/measure.py judges the run as before.
set -uo pipefail
fw="$1"
here="$(cd "$(dirname "$0")" && pwd)"
loads="$(mktemp)"

adb logcat -c >/dev/null 2>&1 || true
( while sleep 2; do cut -d' ' -f1 /proc/loadavg; done ) > "$loads" &
sampler=$!

bash "$here/run.sh" "$fw"
code=$?

kill "$sampler" 2>/dev/null || true
max_load=$(sort -n "$loads" | tail -1)
rm -f "$loads"
log=$(adb logcat -d 2>/dev/null | grep -E 'Choreographer|ANR in|FATAL EXCEPTION' || true)
read -r skipped worst < <(grep -o 'Skipped [0-9]* frames' <<<"$log" | awk '{s+=$2; if ($2>m) m=$2} END {print s+0, m+0}')
anr=$(grep -c 'ANR in' <<<"$log" || true)
device=$(adb get-state 2>/dev/null || echo missing)
echo "diag: framework=$fw exit=$code max_load1=${max_load:-?} skipped_frames=$skipped worst_skip=$worst anr=$anr device=$device"
if [ "$code" -ne 0 ]; then
  echo "diag: focused window: $(adb shell dumpsys window 2>/dev/null | grep -m1 mCurrentFocus | tr -s ' ')"
  echo "diag: last warnings from the device:"
  grep -E 'ANR in|FATAL|Skipped [0-9]{2,} frames' <<<"$log" | tail -10 | sed 's/^/diag:   /'
fi
exit "$code"
