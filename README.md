# blood-libsql

A pure Blood 0.0.26 client for Turso and self-hosted libSQL. Each call sends one [Hrana v2 HTTP pipeline](https://github.com/tursodatabase/libsql/blob/main/docs/HTTP_V2_SPEC.md) and closes its stream in the same POST.

- `execute` binds positional or named parameters and returns a `ResultSet`.
- `batch` runs an ordered transaction and returns one result per statement. A failed statement skips the remaining work and triggers rollback. The client also rolls back a failed commit.
- `sequence` runs a multi-statement SQL script. It stops at the first error. Include an explicit transaction in the script if the changes must commit together.

## Try it locally

On x86-64 Linux with [mise](https://mise.jdx.dev/), run these commands from the repository root.

```sh
mise trust
mise install
mise run check
mise run loopback
```

The first task fetches the pinned Blood packages, then checks, lints and runs the offline HTTP tests. The second downloads and verifies `sqld` 0.24.32, starts it on a random loopback port and runs the [example client](loopback/main.blood). It tests signed 64-bit limits, Unicode, binary data, a stale snapshot update and a duplicate key that must roll back an earlier write. It stops the server and deletes its temporary directory on exit. No database credentials are needed.

## Add it to a Blood package

Pin a reviewed commit by replacing `REV` with its full Git SHA. For a standalone app, add these dependencies and grants to `package.blood`. In a workspace, put the grants in `workspace.blood`.

```blood
Package {
    name: "app"
    deps: [
        Dep { name: "libsql", source: .Git { url: "https://github.com/samaluk/blood-libsql.git", rev: "REV" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
    ]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

Run `blood pkg lock` and commit the resulting lockfile. Blood’s `http` package requires the process capability. The client itself uses no FFI or subprocesses.

## Save a versioned snapshot

Pass a client into application code and supply `http.Client` at the entry point. This update returns `false` if the row is missing or another writer has changed its version.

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

Construct the client with `libsql.Client.new(url: url, auth_token: .Some(token))?`. The token is optional. The `timeout` option accepts an `http.ClientTimeout`. Use `http.DnsLookup` and `http.ClientFetch(http.ClientFetchConfig.default())` inside a `std.sys.Host` provider for HTTPS. A `libsql://` URL selects HTTPS. Cleartext HTTP is restricted to loopback and needs the explicit local transport settings shown in the example.

Use `.Named([("id", .Text("room"))])` for a placeholder such as `:id`. Results expose `columns`, `rows`, `affected_row_count`, `last_insert_rowid` and `replication_index`. Each row’s `values` preserve SQL NULL, signed integers, floats, text and blobs. A batch owns its transaction boundaries, so leave transaction commands out of its statements.

Blood 0.0.26 marks its [TLS implementation](https://github.com/anomalyco/blood/tree/v0.0.26/pkg/http) as early pre-alpha and unaudited. Follow upstream guidance and avoid production use.
