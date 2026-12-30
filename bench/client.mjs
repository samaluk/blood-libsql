import assert from "node:assert/strict"
import { createClient } from "@libsql/client/http"

const port = process.env.BLOOD_LIBSQL_PORT
assert.match(port, /^[0-9]{1,5}$/)
assert(Number(port) > 0 && Number(port) <= 65535)
const url = "http://127.0.0.1:" + port

export const db = createClient({
  url,
  intMode: "bigint",
  fetch(request) {
    assert.equal(request.url, url + "/v2/pipeline")
    assert.equal(request.method, "POST")
    return fetch(request, { redirect: "error" })
  },
})
