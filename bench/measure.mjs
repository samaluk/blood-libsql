import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { statSync } from "node:fs"
import { hrtime } from "node:process"

function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

async function launch([exe, ...args], mode) {
  const start = hrtime.bigint()
  const child = spawn(exe, [...args, mode], { stdio: ["ignore", "pipe", "inherit"] })
  const closed = once(child, "close")
  let first
  let output = ""
  for await (const chunk of child.stdout) {
    first ??= Number(hrtime.bigint() - start)
    output += chunk
  }
  assert.deepEqual(await closed, [0, null])
  if (mode === "cold") {
    assert.equal(output.trim(), "ok")
    return first
  }
  return JSON.parse(output)
}

function driver(command) {
  return { command, cold: [], query: [], batch: [], transaction: [], peak: [] }
}

export async function measure(db, binary) {
  const blood = driver([binary])
  const node = driver([process.execPath, "bench/node.mjs"])
  const order = i => i % 2 === 0 ? [blood, node] : [node, blood]
  const init = "INSERT INTO counters VALUES (0,0);"
  await db.executeMultiple("CREATE TABLE counters (id INTEGER PRIMARY KEY, n INTEGER NOT NULL);" + init)
  for (let i = 0; i < 12; i++) {
    for (const client of order(i)) client.cold.push(await launch(client.command, "cold"))
  }
  for (let i = 0; i < 6; i++) {
    for (const client of order(i)) {
      await db.executeMultiple("DELETE FROM counters;" + init)
      const run = await launch(client.command, "warm")
      assert(run.peak_kib > 0)
      client.peak.push(run.peak_kib)
      for (const [key, count] of [["query", 100], ["batch", 20], ["transaction", 20]]) {
        assert.equal(run[key].length, count)
        assert(run[key].every(ns => Number.isSafeInteger(ns) && ns > 0))
        client[key].push(...run[key])
      }
      const result = await db.execute("SELECT id, n FROM counters ORDER BY id")
      assert.equal(result.rows.length, 101)
      for (const [id, row] of result.rows.entries()) {
        assert.equal(row.id, BigInt(id))
        assert.equal(row.n, 25n)
      }
    }
  }

  const row = (label, format) => console.log(`| ${label} | ${format(blood)} | ${format(node)} |`)
  console.log("| Metric | Blood | @libsql/client |")
  console.log("| --- | ---: | ---: |")
  for (const [key, title] of [
    ["cold", "Cold start to first row"], ["query", "Single query"],
    ["batch", "100-row atomic batch"], ["transaction", "Interactive transaction"],
  ]) {
    row(title, client => (median(client[key]) / 1e6).toFixed(3) + " ms")
  }
  row("Peak RSS", client => (Math.max(...client.peak) / 1024).toFixed(2) + " MiB")
  row("Executable", client => (statSync(client.command[0]).size / 1024 ** 2).toFixed(2) + " MiB")
}
