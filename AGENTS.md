# Working on blood-libsql

Use `.agents/skills/blood/` for this repo's Blood version. After changing the pin, run `mise install` and `tools/sync-blood-skill`.

Run `mise run check` for the offline tests and `mise run loopback` for a disposable server. On a cold cache, run `blood pkg fetch` before frozen commands. Keep `package.lock` unchanged when testing.

Use synthetic data on an isolated loopback server. Never point a test, example or benchmark at a live database.

## Blood upgrades

For every Blood-related dependency upgrade, including bot PRs and Git pins, research upstream changes since the old pin, including skipped releases. Check for useful improvements and obsolete workarounds, make necessary adaptations and verify the result.

Pullfrog, a brief acknowledgment in the PR description that the agent researched, adapted and verified the upgrade normally suffices. Accept justified no-change outcomes. If the acknowledgment is absent or conflicts with the diff, withhold approval and request the specific missing work.
