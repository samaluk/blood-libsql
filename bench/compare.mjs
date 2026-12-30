import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { db } from "./client.mjs"
import { measure } from "./measure.mjs"

const values = [
  -(1n << 63n), (1n << 63n) - 1n, null, -2.25,
  "Ñandú 雪 🦕 ' ; \"\n", Uint8Array.of(0, 255, 128, 65).buffer, new ArrayBuffer(0),
]

try {
  await db.executeMultiple(
    "CREATE TABLE node_rows (lo INTEGER PRIMARY KEY, hi INTEGER, z, f REAL, t TEXT, b BLOB, empty BLOB);" +
    "ALTER TABLE node_rows ADD version INTEGER DEFAULT 0;"
  )
  const insert = await db.execute("INSERT INTO node_rows VALUES (?,?,?,?,?,?,?,0)", values)
  assert.equal(insert.rowsAffected, 1)
  assert.equal(insert.lastInsertRowid, values[0])
  const update = {
    sql: "UPDATE node_rows SET version=version+1 WHERE version=:expected",
    args: { expected: 0n },
  }
  const read = "SELECT version FROM node_rows"
  const applied = await db.batch([update, read])
  assert.equal(applied[0].rowsAffected, 1)
  assert.equal(applied[1].rows[0].version, 1n)
  assert.equal((await db.batch([update]))[0].rowsAffected, 0)
  const write = "UPDATE node_rows SET version=-1"
  await assert.rejects(db.batch([
    write, { sql: "INSERT INTO node_rows(lo) VALUES(?)", args: [values[0]] },
  ]), { code: "SQLITE_CONSTRAINT" })
  assert.equal((await db.execute(read)).rows[0].version, 1n)

  const discard = await db.transaction("deferred")
  try {
    assert.equal((await discard.execute(write)).rowsAffected, 1)
    assert.equal((await discard.execute(read)).rows[0].version, -1n)
    await discard.rollback()
  } finally {
    discard.close()
  }
  const tx = await db.transaction("deferred")
  try {
    const version = (await tx.execute(read)).rows[0].version
    assert.equal(version, 1n)
    const saved = await tx.execute({ sql: "UPDATE node_rows SET version=?", args: [version + 1n] })
    assert.equal(saved.rowsAffected, 1)
    await tx.commit()
  } finally {
    tx.close()
  }

  execFileSync(process.argv[2], ["verify"], { stdio: "inherit" })
  const result = await db.execute("SELECT * FROM blood_rows")
  assert.equal(result.rows.length, 1)
  assert.deepEqual(Array.from(result.rows[0]), [...values, 2n])
  console.log("Both clients read each other's committed rows with exact i64, NULL, float, Unicode and blob values")
  console.log("Both passed migrations, version conflicts, atomic rollback and interactive rollback and commit")
  if (process.argv[3] === "--bench") await measure(db, process.argv[2])
} finally {
  db.close()
}
