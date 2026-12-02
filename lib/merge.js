// Validation and merging of exported items. Pure functions: used by background.js (importScripts) and the node tests (vm).
//
// An exported file is the JSON array the popup's Export button writes: one object per item, see the layout
// comment at the top of background.js. Anything that doesn't match that shape throws, naming the item and field.
globalThis.PriceTrackerMerge = (() => {
  const isNum = (v) => typeof v === "number" && Number.isFinite(v)
  const isStr = (v) => typeof v === "string" && v.length > 0

  function need(cond, where, what) {
    if (!cond) throw new Error(`${where}: ${what}`)
  }

  function httpUrl(v, where) {
    need(isStr(v), where, "must be a non-empty string")
    let u
    try {
      u = new URL(v)
    } catch {
      throw new Error(`${where}: not a valid URL (${v})`)
    }
    need(
      u.protocol === "https:" || u.protocol === "http:",
      where,
      `must be http(s), got ${v}`,
    )
  }

  function validateUnit(u, where) {
    need(
      u !== null && typeof u === "object" && !Array.isArray(u),
      where,
      "must be an object or null",
    )
    for (const f of ["amount", "qty", "size", "base"])
      need(
        isNum(u[f]) && u[f] > 0,
        `${where}.${f}`,
        "must be a positive number",
      )
    for (const f of ["unit", "dim", "raw"])
      need(isStr(u[f]), `${where}.${f}`, "must be a non-empty string")
  }

  function validateItem(item, where) {
    need(
      item !== null &&
        typeof item === "object" &&
        !Array.isArray(item),
      where,
      "must be an object",
    )
    for (const f of ["id", "site", "key", "title", "cur"])
      need(
        isStr(item[f]),
        `${where}.${f}`,
        "must be a non-empty string",
      )
    need(
      item.id === `item:${item.site}|${item.key}`,
      `${where}.id`,
      `must be "item:<site>|<key>", got "${item.id}"`,
    )
    httpUrl(item.url, `${where}.url`)
    if (item.image !== null) httpUrl(item.image, `${where}.image`)
    need(
      isNum(item.firstSeen) && isNum(item.lastSeen),
      where,
      "firstSeen and lastSeen must be numbers",
    )
    need(
      Array.isArray(item.history) && item.history.length > 0,
      `${where}.history`,
      "must be a non-empty array",
    )
    item.history.forEach((p, i) => {
      const w = `${where}.history[${i}]`
      need(
        p !== null && typeof p === "object",
        w,
        "must be an object",
      )
      need(
        isNum(p.t) && p.t > 0,
        `${w}.t`,
        "must be a timestamp in ms",
      )
      need(
        isNum(p.price) && p.price > 0,
        `${w}.price`,
        "must be a positive number",
      )
      need(
        p.unit !== undefined,
        `${w}.unit`,
        "missing (use null for no unit price)",
      )
      if (p.unit !== null) validateUnit(p.unit, `${w}.unit`)
    })
  }

  // Throws on the first problem; nothing is imported unless the whole file is valid.
  function validateExport(data) {
    need(
      Array.isArray(data),
      "file",
      "expected the JSON array written by Export",
    )
    need(data.length > 0, "file", "contains no items")
    const seen = new Set()
    data.forEach((item, i) => {
      validateItem(item, `item ${i}`)
      need(!seen.has(item.id), `item ${i}`, `duplicate id ${item.id}`)
      seen.add(item.id)
    })
  }

  // Union of both histories; a point is the same snapshot when its timestamp is identical, so importing
  // the same file twice changes nothing. The item that was seen most recently supplies the descriptive fields.
  function mergeItem(a, b, maxPoints) {
    if (a.id !== b.id)
      throw new Error(
        `cannot merge different items: ${a.id} / ${b.id}`,
      )
    const byT = new Map()
    for (const p of [...a.history, ...b.history])
      if (!byT.has(p.t)) byT.set(p.t, p)
    const history = [...byT.values()].sort((x, y) => x.t - y.t)
    if (history.length > maxPoints)
      history.splice(0, history.length - maxPoints)
    const [newer, older] = a.lastSeen >= b.lastSeen ? [a, b] : [b, a]
    return {
      ...newer,
      image: newer.image ?? older.image,
      firstSeen: Math.min(a.firstSeen, b.firstSeen),
      lastSeen: Math.max(a.lastSeen, b.lastSeen),
      history,
    }
  }

  return { validateExport, mergeItem }
})()
