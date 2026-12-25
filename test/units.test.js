// Run: node --test test/
const test = require("node:test")
const assert = require("node:assert/strict")
const vm = require("node:vm")
const fs = require("node:fs")
const path = require("node:path")

const ctx = vm.createContext({})
vm.runInContext(
  fs.readFileSync(path.join(__dirname, "../lib/units.js"), "utf8"),
  ctx,
)
const U = ctx.PriceTrackerUnits

const close = (a, b, msg) =>
  assert.ok(
    Math.abs(a - b) < 1e-9,
    `${msg ?? ""} expected ${b}, got ${a}`,
  )

test("unit prices from the request", () => {
  let u = U.parseUnitPrice("12c/oz")
  close(u.amount, 0.12)
  assert.equal(u.unit, "oz")
  assert.equal(u.dim, "weight")

  u = U.parseUnitPrice("$123.11/lb")
  close(u.amount, 123.11)
  assert.equal(u.unit, "lb")
  close(u.base, 123.11 / 16)

  u = U.parseUnitPrice(".9 ¢/fl oz")
  close(u.amount, 0.009)
  assert.equal(u.unit, "fl oz")
  assert.equal(u.dim, "volume")
})

test("other spellings", () => {
  const cases = [
    ["12.5 ¢/oz", 0.125, "oz"],
    ["12.5¢/oz", 0.125, "oz"],
    ["$0.25/oz", 0.25, "oz"],
    ["$.9/oz", 0.9, "oz"],
    ["12 cents per oz", 0.12, "oz"],
    ["12 cent per ounce", 0.12, "oz"],
    ["$4.99 per lb", 4.99, "lb"],
    ["$4.99 / LB.", 4.99, "lb"],
    ["12¢/fl. oz.", 0.12, "fl oz"],
    ["$0.31/Fl Oz", 0.31, "fl oz"],
    ["$1,234.50/kg", 1234.5, "kg"],
    ["$3.50 / gal", 3.5, "gal"],
    ["$0.99/liter", 0.99, "l"],
    ["$0.17/ct", 0.17, "ct"],
    ["$1.99/each", 1.99, "ea"],
    ["99.9¢ / sheet", 0.999, "sheet"],
    ["$0.05/sq ft", 0.05, "sq ft"],
    ["(21.6 ¢/oz)", 0.216, "oz"],
    ["Great Value Milk $4.98 31.1 ¢/fl oz Pickup", 0.311, "fl oz"],
  ]
  for (const [text, amount, unit] of cases) {
    const u = U.parseUnitPrice(text)
    assert.ok(u, `no match for "${text}"`)
    close(u.amount, amount, text)
    assert.equal(u.unit, unit, text)
  }
})

test("quantity in the denominator", () => {
  const u = U.parseUnitPrice("$2.50 / 100 g")
  close(u.amount, 2.5)
  close(u.qty, 100)
  assert.equal(u.unit, "g")
  close(u.base, 2.5 / (100 * 0.0352739619))
  assert.equal(U.fmtUnit(u, "$"), "$2.50/100 g")
})

test("same price in different units normalises to the same base", () => {
  const a = U.parseUnitPrice("12c/oz"),
    b = U.parseUnitPrice("$1.92/lb"),
    c = U.parseUnitPrice("$0.12/oz")
  close(a.base, b.base)
  close(a.base, c.base)
  const d = U.parseUnitPrice("$3.84/gal"),
    e = U.parseUnitPrice("3¢/fl oz")
  close(d.base, e.base)
})

test("things that are not unit prices", () => {
  for (const t of [
    "$5.99",
    "12 oz",
    "3 for $10",
    "$25/mo",
    "Pack of 12",
    "12ct",
    "was $5.98",
    "$0/oz",
    "12 c oz",
  ])
    assert.equal(U.parseUnitPrice(t), null, t)
})

test("stripMatch removes only the unit price", () => {
  const text = "current price $4.98 31.1 ¢/fl oz"
  const u = U.parseUnitPrice(text)
  close(U.parsePrice(U.stripMatch(text, u)).value, 4.98)
})

test("parsePrice", () => {
  const p = (t) => U.parsePrice(t)?.value ?? null
  assert.equal(p("current price $4.98"), 4.98)
  assert.equal(p("Was $5.98 Now $4.98"), 4.98)
  assert.equal(p("Save $2.00 $4.98"), 4.98)
  assert.equal(p("$2 off $9.99"), 9.99)
  assert.equal(p("$4.98 - $6.98"), 4.98)
  assert.equal(p("$1,234.56"), 1234.56)
  assert.equal(p("99¢"), 0.99)
  assert.equal(p("£3.20"), 3.2)
  assert.equal(p("no price here"), null)
  assert.equal(p("$0.00"), null)
  assert.equal(U.parsePrice("£3.20").cur, "£")
})

test("formatting and change", () => {
  assert.equal(U.money(1234.5, "$"), "$1,234.50")
  assert.equal(U.unitAmount(0.125, "$"), "12.5¢")
  assert.equal(U.unitAmount(0.009, "$"), "0.9¢")
  assert.equal(U.unitAmount(0.12, "$"), "12¢")
  assert.equal(U.unitAmount(2.5, "$"), "$2.50")
  const c = U.change(5, 4.5)
  assert.equal(c.dir, -1)
  close(c.diff, -0.5)
  close(c.pct, -10)
  assert.equal(U.change(4.98, 4.98).dir, 0)
})

test("package size from a title", () => {
  const cases = [
    ["Great Value Juice 8 fl oz", 8, "volume"],
    ["Flour 5 lb", 80, "weight"],
    ["Ground Beef 1 lb 4 oz", 20, "weight"],
    ["Cheese 1/2 lb", 8, "weight"],
  ]
  for (const [title, total, dim] of cases) {
    const s = U.parseTitleSize(title)
    assert.ok(s, `no size for "${title}"`)
    close(s.total, total, title)
    assert.equal(s.dim, dim, title)
  }
  for (const t of ["Samsung 990 M.2 SSD 2TB", "5G Router 2.5G LAN", "Shelf holds up to 300 lbs", "USB Hub"])
    assert.equal(U.parseTitleSize(t), null, t)
})

test("titles with a quantifier are not used", () => {
  for (const t of [
    "Juice 6 Pack 8 oz",
    "Juice, 8 fl oz, 6-Pack",
    "Soda 12 x 12 fl oz",
    "Water 24/16.9 fl oz",
    "Soda 6/12 fl oz Cans, 6 ct",
    "Water 6/16.9 fl oz",
    "Soda 6/12 fl oz",
    "Batteries Pack of 12",
    "Paper Towels 6 Rolls 300 sq ft",
    "Trash Bags, 13 Gallon, 80 Count",
    "Snack Twin Pack 10 oz",
  ])
    assert.equal(U.parseTitleSize(t), null, t)
})

test("title units are a flagged fallback", () => {
  const size = U.parseTitleSize("Juice 48 oz")
  const made = U.resolveUnit(size, 4.8, null)
  close(made.base, 0.1)
  assert.equal(made.fromTitle, true)
  const page = U.parseUnitPrice("60¢/oz")
  assert.equal(U.resolveUnit(size, 4.8, page), page)
})

test("bare numbers are not unit prices", () => {
  assert.equal(U.parseUnitPrice("6/8 oz"), null)
})

test("a value that rounds to the old one keeps the old one", () => {
  const run = (a, b) => {
    const h = U.resolveHistory("Thing", [
      { t: 1, price: 1, unit: U.parseUnitPrice(a) },
      { t: 2, price: 1, unit: U.parseUnitPrice(b) },
    ])
    return h[1].unit === h[0].unit
  }
  assert.ok(run("9.2¢/oz", "9.19¢/oz"))
  assert.ok(run("22.9¢/oz", "22.87¢/oz"))
  assert.ok(run("$2.00/lb", "$1.99/lb"))
  assert.ok(!run("$2.00/lb", "$1.43/lb"))
  assert.ok(run("10¢/oz", "10.4¢/oz"))
  assert.ok(!run("9.19¢/oz", "9.2¢/oz"))
})
