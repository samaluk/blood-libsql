# blood-libsql

A pure Blood 0.0.28 client for Turso and self-hosted libSQL over the [Hrana v2 HTTP pipeline](https://github.com/tursodatabase/libsql/blob/main/docs/HTTP_V2_SPEC.md). The library uses Blood’s HTTP client, JSON codec and base64 encoder. It has no FFI, subprocesses or JavaScript dependencies.

| When you need to… | Use | HTTP requests |
| --- | --- | --- |
| Bind parameters and read a result | `db.execute` | One |
| Commit an ordered set of statements together | `db.batch` | One, including transaction control |
| Run a trusted SQL script | `db.sequence` | One |
| Compute the next write from a query result | `db.begin` | One to begin, one per statement, one to finish |

Blood 0.0.28 marks its [TLS implementation](https://github.com/anomalyco/blood/tree/v0.0.28/pkg/tls) as early pre-alpha and unaudited. Follow upstream guidance and avoid production use.

## Try it locally

From this checkout on x86-64 Linux with [mise](https://mise.jdx.dev/), run the following commands. The loopback runner also uses `curl`, `tar`, `xz`, `sha256sum` and `ss`.

```sh
mise trust
mise install
mise run check
mise run loopback
```

The first task fetches locked packages, then checks, lints and runs offline tests with an in-memory HTTP provider. The second verifies the SHA-256 of the pinned `sqld` 0.24.32 archive and runs the [example app](loopback/main.blood) against a fresh database on a random loopback port. It checks value round trips, optimistic writes, rollback and isolation between connections. It stops the server and removes its data on exit. No database credentials are needed.

## Add the client to an app

For a standalone app, put this in `package.blood` and replace `REV` with a reviewed full Git commit SHA. In a workspace, put the grants in `workspace.blood`. The upstream `http` package requires the process capability.

```blood
Package {
    name: "app"
    entry: "app.main"
    deps: [
        Dep { name: "libsql", source: .Git { url: "https://github.com/samaluk/blood-libsql.git", rev: "REV" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "tls", source: .Blood, caps: [.Fs] }
    ]
    grants: [
        Grant { via: ["http", "schedule"], source: .Blood, caps: [.Clock] }
        Grant { via: ["http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
    ]
}
```

Put the next three Blood blocks together in `main.blood`. The entry point below only connects to the disposable local server.

### Save a versioned snapshot

When the expected version is known, one atomic batch is enough. The function returns `false` if the row is missing or another writer has changed its version. A SQL error skips subsequent statements and rolls back the batch. A failed commit also triggers rollback.

```blood
namespace app

pub fn save(db: libsql.Client, id: str, expected: i64, snapshot: str) -> bool
    needs { http.Client } fails { libsql.Error } {
    let results = db.batch([.{
        sql: "UPDATE rooms SET snapshot=?, version=version+1 WHERE id=? AND version=?",
        args: .Positional([.Text(snapshot.clone()), .Text(id.clone()), .Integer(expected)]),
    }])?
    results[0].affected_row_count == 1
}
```

### Read, compute and write in a transaction

Use a transaction when application code has to see a result before choosing the next statement. Blood requires you to close each linear transaction handle. Register `defer tx.close()?` immediately so an early return or local error rolls back unfinished work. After `commit` or `rollback`, closing releases the handle locally.

```blood
pub fn advance(db: libsql.Client, id: str, limit: i64) -> bool
    needs { http.Client } fails { libsql.Error } {
    let tx = db.begin()?
    defer tx.close()?
    let current = tx.execute(
        sql: "SELECT version FROM rooms WHERE id=:id",
        args: .Named([("id", .Text(id.clone()))]),
    )?
    if current.rows.is_empty() { return false }
    let version = current.rows[0].int(current.column_index("version")?)?
    if version >= limit { return false }
    let saved = tx.execute(
        sql: "UPDATE rooms SET version=? WHERE id=?",
        args: .Positional([.Integer(version + 1), .Text(id.clone())]),
    )?
    if saved.affected_row_count != 1 { return false }
    tx.commit()?
    true
}
```

### Provide HTTP at the entry point

```blood
pub fn main() fails { libsql.Error, std.Malformed, std.Overflow } {
    provide {
        std.sys.Host, http.DnsLookup, tls.Disabled,
        http.ClientFetch(http.ClientFetchConfig { allow_http: true, allow_private_ips: true }),
    } {
        let port = std.num.parse_u16(std.sys.Env.var("BLOOD_LIBSQL_PORT") ?? "")?
        let db = libsql.Client.new(url: "http://127.0.0.1:$port")?
        db.sequence(r#"
            CREATE TABLE rooms (id TEXT PRIMARY KEY, version INTEGER, snapshot TEXT);
            INSERT INTO rooms VALUES ('room', 0, '');
        "#)?
        assert save(db, "room", 0, "first")?
        assert !save(db, "room", 0, "stale")?
        assert advance(db, "room", 2)?
        assert !advance(db, "room", 2)?
        let result = db.execute(sql: "SELECT snapshot FROM rooms")?
        std.sys.Stdio.eprintln(result.rows[0].text(0)?)
    }
}
```

Run these commands from the app directory with Blood 0.0.28 on your path. Substitute the path to your checkout. The example prints `first`. Commit `package.lock` with your app.

```sh
blood pkg lock
blood pkg fetch
/path/to/blood-libsql/tools/with-sqld blood --frozen run app.main
```

### Choose a TLS provider

The library only needs `http.Client`. The app supplies the transport. The example and benchmark use `tls.Disabled` for loopback HTTP and need no TLS archives.

For HTTPS with Blood’s AWS-LC provider, keep the direct `tls` dependency and add this entry to the app’s `deps` before locking and fetching again.

```blood
Dep { name: "tls.awslc", source: .Blood, caps: [.Fs, .Random], allow_ffi: true }
```

Replace `tls.Disabled` with `tls.awslc.Sys, tls.awslc.Live` and use `http.ClientFetch(http.ClientFetchConfig.default())`. This opts the app into the provider’s native archives. Use an HTTPS or `libsql://` URL. Certificate failures surface as `libsql.Error.Transport` with an `http.RequestError.Tls` cause.

## Using the API

- **Connections** — `libsql://` selects HTTPS. Use `libsql.Client.new(url: url, auth_token: .Some(token), timeout: .{ total_ms: 5000 })?` for bearer authentication and a per-request timeout. Omit either option to use the default. Cleartext HTTP is restricted to loopback.
- **Values** — Bind `.Null`, `.Integer(i64)`, `.Float(f64)`, `.Text(str)` or `.Blob(Vec<u8>)`. Integers travel as signed decimal strings and blobs as base64. A statement takes positional arguments or named pairs. Bind data separately from SQL.
- **Results** — `ResultSet` exposes `columns`, `rows`, `affected_row_count`, `last_insert_rowid` and `replication_index`. A batch returns one result per input in order. `column_index(name)` matches names exactly and rejects missing or ambiguous names. Resolve it once before iterating over rows.
- **Rows** — `row.int(i)`, `row.float(i)`, `row.text(i)` and `row.blob(i)` check zero-based indices and types. Text and blob views borrow from the row. Use `.to_owned()` or `.to_vec()` to keep them longer. `opt_int`, `opt_float`, `opt_text` and `opt_blob` return `.None` only for SQL NULL. Missing columns and mismatched types still fail.
- **Boundaries** — `batch` and `Transaction` manage their own transaction commands. Keep those commands out of individual statements. `sequence` stops on the first error. Include explicit transaction commands in a script if its changes must commit together.

### Stream routing and failures

Each transaction keeps its current baton and the last `base_url` returned by the server. The client’s original endpoint stays unchanged. A route may change paths within the original origin. For cross-origin routing, list the exact HTTPS origins you trust to receive the token and baton in `trusted_origins`, for example `["https://worker.example"]`.

A failed statement ends the transaction. If the server supplies a usable baton, the client attempts rollback and close while preserving the original error. Each baton is consumed before sending the request. A timeout can leave the outcome of a commit unknown. Check durable state before retrying a write.

`libsql.Error` distinguishes transport, HTTP, authentication, malformed protocol and Hrana errors. `.Sql` keeps the optional server code and message. `.BatonExpired`, `.InvalidBaton`, `.UntrustedOrigin` and `.TransactionClosed` identify stream failures. Start a new transaction after checking the failure.

## Loopback benchmark

This run used a shared Intel Core i7-8700K host with Debian 13 x86-64 (two logical CPUs), Blood 0.0.28 (`--release`, generic CPU), Node 24.24.0 and `@libsql/client/http` 0.18.0 in bigint mode. Both clients spoke Hrana v2 over HTTP to the same local `sqld` 0.24.32. The results exclude TLS and network latency to a remote database. Timings vary with host load.

| Metric | Blood | @libsql/client |
| --- | ---: | ---: |
| Cold start to first row | 2.992 ms | 132.977 ms |
| Single query | 0.665 ms | 1.795 ms |
| 100-row atomic batch | 2.865 ms | 4.404 ms |
| Interactive transaction | 1.867 ms | 4.990 ms |
| Peak RSS | 2.85 MiB | 102.47 MiB |
| Executable | 1.04 MiB | 121.07 MiB |

The [harness](bench/measure.mjs) alternates client order and runs one operation at a time. All latencies are medians.

- **Cold start** runs 12 fresh processes per client, timed from launch until the parent receives confirmation of the first decoded row. The server is already running.
- **Warm operations** use six fresh processes per client. Each discards 20 queries, five batches and five transactions as warmup. The table pools 600 parameterized primary-key reads, 120 atomic batches of 100 upserts and 120 deferred read-increment-write transactions per client. The harness verifies all 101 counters after every run.
- **Peak RSS** is the largest Linux `VmHWM` across each client’s six warm processes. It excludes the server and benchmark coordinator.
- **Executable size** compares the compiled Blood driver containing the client with the Node runtime. JavaScript files, installed packages and shared libraries are excluded. An app that already ships Node can reuse its runtime.

### Reproduce

After installing the root toolchain, run these commands from the checkout. Only the [comparison harness](bench/) needs Node.

```sh
cd bench
mise trust
mise install
mise exec -- npm ci --omit=optional --ignore-scripts --no-audit --no-fund
mise exec -- npm run bench
```

Use `mise exec -- npm test` for the cross-check alone. Both commands build the Blood driver and start a disposable loopback server. Before timing, each client reads the other’s committed values, including both signed 64-bit limits, NULL, floats, Unicode, empty blobs and binary data. Both must handle stale versions, roll back a duplicate-key batch, discard an interactive write and commit a read-compute-write transaction.
