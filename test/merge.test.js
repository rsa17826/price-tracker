// Run: node --test test/merge.test.js
const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const fs = require("node:fs")
const path = require("node:path")

const ctx = vm.createContext({ URL })
vm.runInContext(
  fs.readFileSync(path.join(__dirname, "../lib/merge.js"), "utf8"),
  ctx,
)
const M = ctx.PriceTrackerMerge

const unit = {
  amount: 0.028,
  qty: 1,
  unit: "fl oz",
  dim: "volume",
  size: 1,
  base: 0.028,
  raw: "2.8 ¢/fl oz",
}
const item = (over = {}) => ({
  id: "item:walmart.com|1",
  site: "walmart.com",
  key: "1",
  title: "Milk",
  url: "https://www.walmart.com/ip/1",
  image: null,
  cur: "$",
  firstSeen: 1000,
  lastSeen: 3000,
  history: [
    { t: 1000, price: 3, unit },
    { t: 3000, price: 3.5, unit: null },
  ],
  ...over,
})
const plain = (o) => JSON.parse(JSON.stringify(o)) // vm contexts have their own Array/Object prototypes

test("valid export passes", () =>
  M.validateExport([
    item(),
    item({ id: "item:walmart.com|2", key: "2" }),
  ]))

test("invalid files throw with a pointer to the problem", () => {
  const bad = [
    ["not an array", { a: 1 }, /expected the JSON array/],
    ["empty", [], /no items/],
    [
      "id mismatch",
      [item({ id: "item:walmart.com|9" })],
      /item 0\.id/,
    ],
    ["duplicate", [item(), item()], /duplicate id/],
    [
      "bad url",
      [item({ url: "javascript:alert(1)" })],
      /item 0\.url.*http/,
    ],
    [
      "bad image",
      [item({ image: "data:image/png;base64,AA" })],
      /item 0\.image/,
    ],
    ["no history", [item({ history: [] })], /history/],
    [
      "bad price",
      [item({ history: [{ t: 5, price: "x", unit: null }] })],
      /history\[0\]\.price/,
    ],
    [
      "missing unit",
      [item({ history: [{ t: 5, price: 1 }] })],
      /history\[0\]\.unit.*missing/,
    ],
    [
      "bad unit",
      [
        item({
          history: [{ t: 5, price: 1, unit: { ...unit, base: 0 } }],
        }),
      ],
      /unit\.base/,
    ],
    [
      "bad timestamp",
      [item({ history: [{ t: "yesterday", price: 1, unit: null }] })],
      /history\[0\]\.t/,
    ],
  ]
  for (const [name, data, re] of bad)
    assert.throws(() => M.validateExport(data), re, name)
})

test("histories are unioned, sorted and deduped by timestamp", () => {
  const a = item()
  const b = item({
    firstSeen: 500,
    lastSeen: 2000,
    history: [
      { t: 500, price: 2.9, unit },
      { t: 1000, price: 3, unit },
      { t: 2000, price: 3.2, unit },
    ],
  })
  const m = plain(M.mergeItem(a, b, 100))
  assert.deepEqual(
    m.history.map((p) => p.t),
    [500, 1000, 2000, 3000],
  )
  assert.equal(m.firstSeen, 500)
  assert.equal(m.lastSeen, 3000)
})

test("merging is idempotent and order-independent", () => {
  const a = item()
  const b = item({
    lastSeen: 2000,
    history: [{ t: 2000, price: 3.2, unit }],
  })
  assert.deepEqual(plain(M.mergeItem(a, a, 100)), plain(a))
  const ab = plain(M.mergeItem(a, b, 100)),
    ba = plain(M.mergeItem(b, a, 100))
  assert.deepEqual(ab, ba)
  assert.deepEqual(plain(M.mergeItem(ab, b, 100)), ab)
})

test("most recently seen copy supplies title / url / image", () => {
  const old = item({
    title: "Old",
    lastSeen: 1000,
    image: "https://x/old.png",
  })
  const recent = item({ title: "New", lastSeen: 9000, image: null })
  const m = M.mergeItem(old, recent, 100)
  assert.equal(m.title, "New")
  assert.equal(
    m.image,
    "https://x/old.png",
    "null image does not erase a known one",
  )
})

test("history is capped to the newest points", () => {
  const hist = (n) =>
    Array.from({ length: n }, (_, i) => ({
      t: 1000 + i,
      price: 1,
      unit: null,
    }))
  const m = M.mergeItem(
    item({ history: hist(5) }),
    item({ history: hist(8) }),
    6,
  )
  assert.equal(m.history.length, 6)
  assert.equal(m.history.at(-1).t, 1007)
})

test("different items refuse to merge", () => {
  assert.throws(
    () =>
      M.mergeItem(
        item(),
        item({ id: "item:walmart.com|2", key: "2" }),
        10,
      ),
    /different items/,
  )
})
