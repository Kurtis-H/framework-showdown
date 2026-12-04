# Why the Android jobs failed now and then, and what fixed it

*4 December 2026.* Both Android jobs (Appium and Maestro) sometimes failed one run in three, which failed the job (the plan must pass 80% of runs). It happened 5 times between 27 November and 4 December.

## The evidence

| Source | Runs | What it showed |
|---|---:|---|
| CI history since 28 November | 142 plan runs | 3 failures that weren't real breakage, about 2% of runs; with 3 runs per job and two jobs, about 1 workflow run in 8 went red |
| Experiment round 1, before the fixes | 72 | Appium 39 of 40, Maestro 30 of 32 |
| Experiment rounds 2 and 3, after the fixes | 90 | Appium 58 of 60, Maestro 30 of 30 |

The experiment ([`.github/workflows/emulator-experiment.yml`](../.github/workflows/emulator-experiment.yml)) runs the plan under four setups, and every run prints a `diag:` line ([`scripts/ci/diag-run.sh`](../scripts/ci/diag-run.sh)): the runner's peak load, frames the app skipped, ANRs, and whether the emulator was still connected.

## What it wasn't: an overloaded runner

The first guess was CPU starvation: the emulator gets all 4 of the runner's cores while Postgres, the API, the test tool and the software GPU run beside it. Round 1 tested that by adding CPU load (stress-ng) and by giving the emulator 3 or 2 cores. **Load didn't predict failures**: the setup with the most added load passed 16 of 16 (peak load 9.4 and 10.8 on 4 cores), all three loaded setups together passed 46 of 48, and the only failures were the same tap race seen at ordinary load (below). Changing the emulator's cores wasn't the fix, so it stays as it was.

## What it was: three races in the tests

1. **Appium typed the API key twice.** The sign-in helper typed the key, read the masked field back, and if it read 0 characters it typed again. The read-back can lag behind the typing, so the first attempt often read 0 even though the key was there, and the retry made it 20 characters for a 10-character key. Sign-in then failed ("Sign out still not displayed"). Found in a failed run's log: `field shows 0 characters (attempt 1)`, then `20 characters (attempt 2)`. **Fix:** each attempt starts from an empty field and waits up to 5 s for the read-back to settle before judging it.
2. **Appium scrolled the previous screen.** After tapping "Sign in", the helper looked for "Use an API key instead" at once and swiped while the old screen was still showing, so the option was never found. **Fix:** wait for the sign-in screen first; each scroll check waits briefly instead of looking once.
3. **Maestro tapped a moving list.** It scrolled until the event row was just visible and tapped straight away, while the list was still coasting, and the tap could land between rows ("Choose your seats" never showed). **Fix:** scroll the row to the middle of the screen (`centerElement`) and wait for the list to stop before tapping.

One older failure (30 November) was the emulator itself dropping off adb mid-run (`device 'emulator-5554' not found`). The `diag:` line now records that (`device=missing`), so it can be told apart from a test failure.

## What's left, and how it's watched

Appium still failed 2 of 60 runs after the fixes: after a tap in the sign-in flow, the next screen never appeared. Those runs predate the capture below, so the cause isn't known yet. Every failed scenario now records the device's state at that moment:

- Appium (`afterTest` in [`wdio.conf.ts`](../mobile/appium/wdio.conf.ts)): the app in front, every label on screen, and a screenshot in `results/`.
- Maestro: its own log of the failed flow's last commands, with the element each step found.
- Both: the `diag:` line for every run in the Showdown workflow.

**The plan if it recurs:** read the `diag: at failure` line. If the app isn't in front, look at why it left (a crash or a stray back press), using logcat in the run's artifacts. If it's in front and still on the old screen, the tap didn't register, so wait for the tapped element to be enabled and stable before tapping. If it's on the new screen, the wait is too short for a slow frame. Only if failures stay above about 2% of runs with no single cause: run 5 times instead of 3, so one flaky run is reported in RESULTS.md but doesn't fail the job on its own.

## Rerun the experiment

Actions → *Emulator stability experiment* → Run workflow (default 8 runs per setup). Each job's summary has one line, such as:

```
EXPERIMENT maestro load: 8/8 runs passed, median skipped frames 0.0, max 0, devices lost 0, max load 10.84
```
