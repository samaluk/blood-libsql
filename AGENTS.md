# Working on blood-libsql

Use `.agents/skills/blood/` for this repo's Blood version. After changing the pin, run `mise install` and `tools/sync-blood-skill`.

Run `mise run check` for the offline tests and `mise run loopback` for a disposable server. Blood 0.0.26 needs an unfrozen `blood pkg fetch` before frozen commands on a cold cache. Keep `package.lock` unchanged when testing.

Use synthetic data on an isolated loopback server. Never point a test, example or benchmark at a live database.

## Blood upgrades

Run `python3 .github/blood_review.py origin/main HEAD` after committing. For changed pins replace `.github/blood-review.toml` with top-level `sources` (GitHub release URLs for every intervening version and full-SHA comparisons or trees), `features`, `workarounds` and `proof`. Under each `[pins."name"]` use the reported `range` array, `decision` (adopt, skip or defer), `reason` and for deferrals a local `issue = "#123"`.

Pullfrog should verify that the sources cover the whole upgrade, check each decision against actual call sites and challenge missed simplifications or unsupported proof. On bot bumps, sync the skill and lock, port affected code, run verification and commit the review on the PR branch when possible. Otherwise report the exact remaining edits.
