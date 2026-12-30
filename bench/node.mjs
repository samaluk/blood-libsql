import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { hrtime } from "node:process"
import { db } from "./client.mjs"

const read = { sql: "SELECT n FROM counters WHERE id=?", args: [0n] }

async function query() {
  assert.equal((await db.execute(read)).rows[0].n, 0n)
}

async function increment() {
  const tx = await db.transaction("deferred")
  try {
    const next = (await tx.execute(read)).rows[0].n + 1n
    const saved = await tx.execute({ sql: "UPDATE counters SET n=? WHERE id=0", args: [next] })
    assert.equal(saved.rowsAffected, 1)
    await tx.commit()
  } finally {
    tx.close()
  }
}

async function sample(warmup, count, run) {
  const times = []
  for (let i = 0; i < warmup + count; i++) {
    const start = hrtime.bigint()
    await run()
    if (i >= warmup) times.push(Number(hrtime.bigint() - start))
  }
  return times
}

try {
  if (process.argv[2] === "cold") {
    await query()
    console.log("ok")
  } else {
    assert.equal(process.argv[2], "warm")
    const upserts = Array.from({ length: 100 }, (_, i) => ({
      sql: "INSERT INTO counters VALUES (?,1) ON CONFLICT(id) DO UPDATE SET n=n+1",
      args: [BigInt(i + 1)],
    }))
    const times = {
      query: await sample(20, 100, query),
      batch: await sample(5, 20, async () => assert.equal((await db.batch(upserts)).length, 100)),
      transaction: await sample(5, 20, increment),
      peak_kib: Number(readFileSync("/proc/self/status", "utf8").match(/^VmHWM:\s+(\d+) kB$/m)[1]),
    }
    console.log(JSON.stringify(times))
  }
} finally {
  db.close()
}
