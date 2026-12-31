# Working on blood-libsql

Use `.agents/skills/blood/` for this repo's Blood version. After changing the pin, run `mise install` and `tools/sync-blood-skill`.

Run `mise run check` for the offline tests and `mise run loopback` for a disposable server. Blood 0.0.26 needs an unfrozen `blood pkg fetch` before frozen commands on a cold cache. Keep `package.lock` unchanged when testing.

Use synthetic data on an isolated loopback server. Never point a test, example or benchmark at a live database.
