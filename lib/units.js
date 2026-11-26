// Price + unit-price parsing and formatting.
// Loaded by the content scripts, the popup and the node tests (via vm), so it only
// assigns to globalThis and has no other dependencies.
globalThis.PriceTrackerUnits = (() => {
  // 123.11  .9  1,234.50  12
  const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)`

  // label  = canonical unit shown in the UI
  // dim    = what it measures (only same-dim unit prices are comparable)
  // factor = how many base units 1 label is. Bases: weight=oz, volume=fl oz, count=ct,
  //          area=sq ft, length=ft; every other dim is its own base.
  // names  = every spelling the regex should accept
  const UNITS = [
    {
      label: "oz",
      dim: "weight",
      factor: 1,
      names: [/oz\.?/, /ounces?/],
    },
    {
      label: "lb",
      dim: "weight",
      factor: 16,
      names: [/lbs?\.?/, /pounds?/],
    },
    {
      label: "g",
      dim: "weight",
      factor: 0.0352739619,
      names: [/g/, /grams?/],
    },
    {
      label: "kg",
      dim: "weight",
      factor: 35.2739619,
      names: [/kg/, /kilograms?/],
    },
    {
      label: "mg",
      dim: "weight",
      factor: 0.0000352739619,
      names: [/mg/],
    },

    {
      label: "fl oz",
      dim: "volume",
      factor: 1,
      names: [/fl\.?\s*oz\.?/, /fluid\s+ounces?/],
    },
    {
      label: "gal",
      dim: "volume",
      factor: 128,
      names: [/gal\.?/, /gallons?/],
    },
    {
      label: "qt",
      dim: "volume",
      factor: 32,
      names: [/qts?\.?/, /quarts?/],
    },
    {
      label: "pt",
      dim: "volume",
      factor: 16,
      names: [/pts?\.?/, /pints?/],
    },
    { label: "cup", dim: "volume", factor: 8, names: [/cups?/] },
    {
      label: "l",
      dim: "volume",
      factor: 33.8140227,
      names: [/l/, /liters?/, /litres?/, /ltr/],
    },
    {
      label: "ml",
      dim: "volume",
      factor: 0.0338140227,
      names: [/ml/, /milliliters?/, /millilitres?/],
    },

    {
      label: "ct",
      dim: "count",
      factor: 1,
      names: [/ct\.?/, /count/],
    },
    {
      label: "ea",
      dim: "count",
      factor: 1,
      names: [/each/, /ea\.?/],
    },
    {
      label: "pc",
      dim: "count",
      factor: 1,
      names: [/pcs?\.?/, /pieces?/],
    },
    { label: "unit", dim: "count", factor: 1, names: [/units?/] },
    {
      label: "doz",
      dim: "count",
      factor: 12,
      names: [/doz\.?/, /dozen/],
    },

    { label: "sheet", dim: "sheet", factor: 1, names: [/sheets?/] },
    { label: "roll", dim: "roll", factor: 1, names: [/rolls?/] },
    { label: "load", dim: "load", factor: 1, names: [/loads?/] },
    {
      label: "serving",
      dim: "serving",
      factor: 1,
      names: [/servings?/],
    },
    {
      label: "pack",
      dim: "pack",
      factor: 1,
      names: [/packs?/, /pk\.?/],
    },
    { label: "bag", dim: "bag", factor: 1, names: [/bags?/] },
    { label: "can", dim: "can", factor: 1, names: [/cans?/] },
    {
      label: "bottle",
      dim: "bottle",
      factor: 1,
      names: [/bottles?/],
    },
    { label: "pair", dim: "pair", factor: 1, names: [/pairs?/] },

    {
      label: "sq ft",
      dim: "area",
      factor: 1,
      names: [/sq\.?\s*ft\.?/, /sqft/, /square\s+(?:feet|foot)/],
    },
    {
      label: "sq yd",
      dim: "area",
      factor: 9,
      names: [/sq\.?\s*yds?\.?/, /square\s+yards?/],
    },

    {
      label: "ft",
      dim: "length",
      factor: 1,
      names: [/ft\.?/, /feet/, /foot/],
    },
    {
      label: "yd",
      dim: "length",
      factor: 3,
      names: [/yds?\.?/, /yards?/],
    },
    {
      label: "m",
      dim: "length",
      factor: 3.28084,
      names: [/m/, /meters?/, /metres?/],
    },
    { label: "cm", dim: "length", factor: 0.0328084, names: [/cm/] },
  ]
  for (const u of UNITS)
    u.exact = new RegExp(
      "^(?:" + u.names.map((r) => r.source).join("|") + ")$",
      "i",
    )

  const DIM_ORDER = [...new Set(UNITS.map((u) => u.dim))]
  const baseLabel = (dim) =>
    UNITS.find((u) => u.dim === dim && u.factor === 1).label

  const UNIT_ALT = UNITS.flatMap((u) =>
    u.names.map((r) => r.source),
  ).join("|")

  // 12c/oz   $123.11/lb   .9 ¢/fl oz   12 cents per oz   $2.50 / 100 g   $1,234.50/kg
  const UNIT_PRICE_RE = new RegExp(
    String.raw`(?<![\w.,])(?:(?<cur>[$€£])\s*)?(?<amt>${NUM})\s*(?<cents>¢|c(?![a-z])|cents?(?![a-z]))?` +
      String.raw`\s*(?:\/|\bper\b)\s*(?:(?<qty>${NUM})\s*)?(?<unit>${UNIT_ALT})(?![a-z])`,
    "i",
  )

  const PRICE_RE = new RegExp(
    String.raw`(?<![\w.,])(?:(?<cur>[$€£])\s*(?<amt>${NUM})|(?<cents>${NUM})\s*¢)`,
    "g",
  )
  // "Was $5.98", "Reg. $5", "Save $2", "$5 off" are not the current price.
  const PRIOR_BEFORE =
    /(?:\bwas|\breg(?:ular)?\.?|\blist(?: price)?|\borig(?:inal)?(?: price)?|\bmsrp|\bcompare at|\bsave|\bsaving|\byou save)\s*:?\s*$/i
  const AFTER_OFF = /^\s*off\b/i

  const num = (s) => parseFloat(s.replace(/,/g, ""))

  // -> { amount (dollars per `qty` `unit`), qty, unit, dim, size (base units in qty*unit),
  //      base (dollars per base unit), cur, raw, index, length } | null
  function parseUnitPrice(text) {
    const m = UNIT_PRICE_RE.exec(text)
    if (!m) return null
    const g = m.groups
    const amt = num(g.amt)
    const amount = g.cents ? amt / 100 : amt
    const qty = g.qty ? num(g.qty) : 1
    if (!(amount > 0) || !(qty > 0)) return null
    const entry = UNITS.find((u) => u.exact.test(g.unit))
    if (!entry)
      throw new Error(
        `unit regex matched "${g.unit}" but the unit table has no entry for it`,
      )
    const size = qty * entry.factor
    return {
      amount,
      qty,
      unit: entry.label,
      dim: entry.dim,
      size,
      base: amount / size,
      cur: g.cur ?? null,
      raw: m[0].trim(),
      index: m.index,
      length: m[0].length,
    }
  }

  // The text with a parseUnitPrice() match cut out, so the unit price isn't mistaken for the price.
  const stripMatch = (text, m) =>
    text.slice(0, m.index) + " " + text.slice(m.index + m.length)

  // First "current" price in the text -> { value, cur } | null
  function parsePrice(text) {
    for (const m of text.matchAll(PRICE_RE)) {
      const end = m.index + m[0].length
      if (
        PRIOR_BEFORE.test(
          text.slice(Math.max(0, m.index - 24), m.index),
        )
      )
        continue
      if (AFTER_OFF.test(text.slice(end, end + 6))) continue
      const g = m.groups
      const value = g.cents ? num(g.cents) / 100 : num(g.amt)
      if (!(value > 0)) continue
      return { value, cur: g.cur ?? "$" }
    }
    return null
  }

  // ---- formatting ----
  const trim = (n) => String(Number(n.toFixed(2)))
  const money = (v, cur) =>
    cur +
    v.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  // < $1 reads better as cents: 12.5¢, 0.9¢
  const unitAmount = (amount, cur) =>
    amount < 1 ? trim(amount * 100) + "¢" : money(amount, cur)
  const fmtUnit = (u, cur) =>
    `${unitAmount(u.amount, cur)}/${u.qty === 1 ? "" : trim(u.qty) + " "}${u.unit}`

  // prev -> cur. `scale` converts the diff into display units.
  function change(prev, cur, scale = 1) {
    const diff = cur - prev
    const dir =
      Math.abs(diff) <= Math.abs(prev) * 1e-9 ? 0 : Math.sign(diff)
    return {
      diff: dir === 0 ? 0 : diff * scale,
      pct: (diff / prev) * 100,
      dir,
    }
  }

  return {
    UNITS,
    DIM_ORDER,
    baseLabel,
    parseUnitPrice,
    parsePrice,
    stripMatch,
    money,
    unitAmount,
    fmtUnit,
    change,
    trim,
  }
})()
