const U = PriceTrackerUnits
const $ = (id) => document.getElementById(id)

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag)
  Object.assign(e, props)
  e.append(...kids)
  return e
}

localStorage.view ??= JSON.stringify({
  q: "",
  site: "all",
  dim: "all",
  limit: 100,
  scroll: 0,
  open: [],
  mark: null,
})
// the separate "Unit price" sorts are now "Price" with "Per unit" selected
if (localStorage.sort?.startsWith("unit-")) {
  localStorage.sort = localStorage.sort.replace("unit-", "price-")
  localStorage.metric = "unit"
}

const view = JSON.parse(localStorage.view)
const state = {
  ...view,
  open: new Set(view.open),
  sort: (localStorage.sort ??= "recent"),
  metric: (localStorage.metric ??= "price"),
}
const saveView = () => {
  const { q, site, dim, limit, scroll, open, mark } = state
  localStorage.view = JSON.stringify({ q, site, dim, limit, scroll, open: [...open], mark })
}
let items = []
let importing = false

// ---------- units ----------
// item.history with each unit resolved (page's own or from the title). Stored data is never changed.
const historyCache = new WeakMap()
function historyOf(item) {
  let h = historyCache.get(item)
  if (!h) {
    h = U.resolveHistory(item.title, item.history)
    historyCache.set(item, h)
  }
  return h
}

const warning = (u) =>
  `Potentially unreliable: units taken from the title (${u.raw}).`

// ---------- data ----------
async function load() {
  const all = await chrome.storage.local.get(null)
  items = Object.entries(all)
    .filter(([k]) => k.startsWith("item:"))
    .map(([, v]) => v)
  fillSelect(
    $("site"),
    "site",
    "All sites",
    [...new Set(items.map((i) => i.site))].sort().map((s) => [s, s]),
  )
  if (state.mark && !items.some((i) => i.id === state.mark)) state.mark = null // the marked item was deleted
  const dims = new Set(
    items.map((i) => historyOf(i).at(-1).unit?.dim).filter(Boolean),
  )
  fillSelect(
    $("dim"),
    "dim",
    "Any unit",
    U.DIM_ORDER.filter((d) => dims.has(d)).map((d) => [
      d,
      `per ${U.baseLabel(d)}`,
    ]),
  )
  render()
}

function fillSelect(select, key, allLabel, options) {
  if (
    state[key] !== "all" &&
    !options.some(([v]) => v === state[key])
  )
    state[key] = "all"
  select.replaceChildren(
    el("option", { value: "all", textContent: allLabel }),
    ...options.map(([value, textContent]) =>
      el("option", { value, textContent }),
    ),
  )
  select.value = state[key]
}

let reloadTimer = 0
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area !== "local" || importing) return
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(load, 250)
})

// ---------- derived values ----------
function derive(item) {
  const h = historyOf(item)
  const last = h.at(-1)
  const prev = h.length > 1 ? h.at(-2) : null
  return {
    item,
    last,
    prev,
    priceChange: prev ? U.change(prev.price, last.price) : null,
    unitChange:
      prev?.unit && last.unit && prev.unit.dim === last.unit.dim ?
        U.change(prev.unit.base, last.unit.base, last.unit.size)
      : null,
  }
}

// chart series; unit prices are re-expressed in the latest snapshot's unit (e.g. per lb) so the axis is consistent
function series(item, metric) {
  if (metric === "price")
    return item.history.map((p) => ({ t: p.t, v: p.price }))
  const history = historyOf(item)
  const ref = [...history].reverse().find((p) => p.unit)
  if (!ref) return []
  return history
    .filter((p) => p.unit?.dim === ref.unit.dim)
    .map((p) => ({ t: p.t, v: p.unit.base * ref.unit.size }))
}

function formatters(item, metric) {
  if (metric === "price") return { fmtV: (v) => U.money(v, item.cur) }
  const ref = [...historyOf(item)].reverse().find((p) => p.unit).unit
  const suffix = `/${ref.qty === 1 ? "" : U.trim(ref.qty) + " "}${ref.unit}`
  return {
    fmtV: (v, short) =>
      U.unitAmount(v, item.cur) + (short ? "" : suffix),
  }
}

function fmtT(t, mode, sameYear) {
  const d = new Date(t)
  if (mode === "full")
    return d.toLocaleString([], {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
  return d.toLocaleDateString(
    [],
    sameYear ?
      { month: "short", day: "numeric" }
    : { year: "2-digit", month: "short", day: "numeric" },
  )
}

function ago(t) {
  const m = Math.round((Date.now() - t) / 60000)
  if (m < 1) return "just now"
  if (m < 60) return `${m}m ago`
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`
  return `${Math.round(m / 1440)}d ago`
}

// ---------- filter + sort ----------
function visible() {
  const terms = state.q.toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    if (state.site !== "all" && item.site !== state.site) return false
    if (
      state.dim !== "all" &&
      historyOf(item).at(-1).unit?.dim !== state.dim
    )
      return false
    const hay = `${item.title} ${item.site} ${item.url}`.toLowerCase()
    return terms.every((t) => hay.includes(t))
  })
}

const SORTS = {
  recent: (a, b) => b.item.lastSeen - a.item.lastSeen,
  "price-asc": (a, b) => byPrice(a, b, 1),
  "price-desc": (a, b) => byPrice(a, b, -1),
  drop: (a, b) => byChange(a, b, 1),
  rise: (a, b) => byChange(a, b, -1),
  name: (a, b) => a.item.title.localeCompare(b.item.title),
}

// "Price" means whichever of Total / Per unit is selected.
function byPrice(a, b, dir) {
  return state.metric === "unit" ? byUnit(a, b, dir) : dir * (a.last.price - b.last.price)
}

// Unit prices are only comparable within a dimension, so group weight / volume / count / … and sort inside each.
// Items with no unit price always go last.
function byUnit(a, b, dir) {
  const ua = a.last.unit,
    ub = b.last.unit
  if (!ua || !ub) return !!ub - !!ua
  return (
    U.DIM_ORDER.indexOf(ua.dim) - U.DIM_ORDER.indexOf(ub.dim) ||
    dir * (ua.base - ub.base)
  )
}

// Items whose price never changed go last for both "drop" and "rise".
function byChange(a, b, dir) {
  const ca = a.priceChange?.dir ? a.priceChange.pct : null
  const cb = b.priceChange?.dir ? b.priceChange.pct : null
  if (ca === null || cb === null) return (cb === null) - (ca === null)
  return dir * (ca - cb)
}

// ---------- rendering ----------
function deltaEl(change, fmtAbs) {
  if (!change)
    return el("div", {
      className: "delta",
      textContent: "first snapshot",
    })
  if (change.dir === 0)
    return el("div", { className: "delta", textContent: "no change" })
  const cls = change.dir < 0 ? "down" : "up"
  return el("div", {
    className: `delta ${cls}`,
    textContent: `${change.dir < 0 ? "▼" : "▲"} ${fmtAbs(Math.abs(change.diff))} (${Math.abs(change.pct).toFixed(1)}%)`,
  })
}

function chartFor(item, metric, opts) {
  const pts = series(item, metric)
  if (!pts.length)
    return el("div", {
      className: "nochart",
      textContent: "no unit price",
    })
  return PTChart.render(pts, {
    ...opts,
    ...formatters(item, metric),
    fmtT,
  })
}

// this item vs the marked one: difference and % are relative to the marked item
function vsEl(change, fmtAbs, unreliable) {
  const e = deltaEl(change, fmtAbs)
  e.classList.add("vs")
  e.textContent = `vs ${change.dir === 0 ? "same" : e.textContent}${unreliable ? " ⚠" : ""}`
  return e
}

const noVs = (text) => el("div", { className: "delta vs", textContent: `vs ${text}` })

function priceVs(d, ref) {
  if (d.item.cur !== ref.item.cur) return noVs("other currency")
  return vsEl(U.change(ref.last.price, d.last.price), (v) => U.money(v, d.item.cur))
}

function unitVs(d, ref) {
  const unit = d.last.unit
  const other = ref.last.unit
  if (!other) return noVs("mark has no unit")
  if (d.item.cur !== ref.item.cur) return noVs("other currency")
  if (unit.dim !== other.dim) return noVs(`can't: ${other.unit} ≠ ${unit.unit}`)
  const suffix = `/${unit.qty === 1 ? "" : U.trim(unit.qty) + " "}${unit.unit}`
  return vsEl(
    U.change(other.base, unit.base, unit.size),
    (v) => U.unitAmount(v, d.item.cur) + suffix,
    unit.fromTitle || other.fromTitle,
  )
}

// open in a background tab, so the popup stays open
const openBehind = (url) => (e) => {
  if (e.button > 1) return
  e.preventDefault()
  chrome.tabs.create({ url, active: false })
}

function rowEl(d, ref) {
  const { item, last } = d
  const isOpen = state.open.has(item.id)
  const unitCell =
    last.unit ?
      el(
        "div",
        {
          className: "num",
          title: last.unit.fromTitle ? warning(last.unit) : `seen as ${last.unit.raw}`,
        },
        el("div", {
          className: "v",
          textContent: U.fmtUnit(last.unit, item.cur),
        }),
        d.unitChange || !d.prev ?
          deltaEl(d.unitChange, (v) => U.unitAmount(v, item.cur))
        : el("div", { className: "delta", textContent: "new" }),
        ...(last.unit.fromTitle ?
          [el("div", { className: "warn", textContent: "⚠ from title" })]
        : []),
        ...(ref && ref.item.id !== item.id ? [unitVs(d, ref)] : []),
      )
    : el(
        "div",
        { className: "num" },
        el("div", {
          className: "v none",
          textContent: "no unit price",
        }),
      )

  const remove = el("button", {
    className: "x",
    title: "Delete this item",
    textContent: "✕",
  })
  remove.onclick = (e) => {
    e.stopPropagation()
    chrome.storage.local.remove(item.id)
  }

  const marked = state.mark === item.id
  const mark = el("button", {
    className: "x mark" + (marked ? " on" : ""),
    title: marked ? "Stop comparing" : "Compare all items to this one",
    textContent: "⚖",
  })
  mark.onclick = (e) => {
    e.stopPropagation()
    state.mark = marked ? null : item.id
    render()
  }

  const link = el("a", {
    className: "title",
    href: item.url,
    rel: "noreferrer",
    title: item.title,
    textContent: item.title,
  })
  link.onclick = link.onauxclick = openBehind(item.url)

  const main = el(
    "div",
    { className: "main" },
    item.image ?
      el("img", {
        className: "thumb",
        src: item.image,
        loading: "lazy",
        alt: "",
      })
    : el("div", { className: "thumb" }),
    el(
      "div",
      { className: "info" },
      link,
      el("div", {
        className: "meta",
        textContent: `${item.site} · ${item.history.length} snapshot${item.history.length === 1 ? "" : "s"} · seen ${ago(item.lastSeen)}`,
      }),
    ),
    el(
      "div",
      { className: "num" },
      el("div", {
        className: "v",
        textContent: U.money(last.price, item.cur),
      }),
      deltaEl(d.priceChange, (v) => U.money(v, item.cur)),
      ...(ref && !marked ? [priceVs(d, ref)] : []),
    ),
    unitCell,
    el(
      "div",
      {},
      chartFor(item, state.metric, {
        width: 80,
        height: 30,
        detailed: false,
      }),
    ),
    el("div", { className: "actions" }, mark, remove),
  )
  main.onclick = (e) => {
    if (e.target.closest("a")) return
    if (isOpen) state.open.delete(item.id)
    else state.open.add(item.id)
    render()
  }

  const row = el(
    "div",
    { className: "row" + (isOpen ? " open" : "") + (marked ? " marked" : "") },
    main,
  )
  if (isOpen) row.append(detailEl(item))
  return row
}

function detailEl(item) {
  const prices = item.history.map((p) => p.price)
  const detail = el(
    "div",
    { className: "detail" },
    el("h4", { textContent: "Price" }),
    chartFor(item, "price", {
      width: 624,
      height: 110,
      detailed: true,
    }),
    el("div", {
      className: "stats",
      textContent: `low ${U.money(Math.min(...prices), item.cur)} · high ${U.money(Math.max(...prices), item.cur)} · first seen ${new Date(item.firstSeen).toLocaleDateString()}`,
    }),
  )
  const history = historyOf(item)
  if (history.some((p) => p.unit)) {
    const ref = [...history].reverse().find((p) => p.unit).unit
    if (ref.fromTitle)
      detail.append(el("div", { className: "warn", textContent: `⚠ ${warning(ref)}` }))
    detail.append(
      el("h4", {
        textContent: `Price per ${ref.qty === 1 ? "" : U.trim(ref.qty) + " "}${ref.unit}`,
      }),
      chartFor(item, "unit", {
        width: 624,
        height: 110,
        detailed: true,
      }),
    )
  }
  return detail
}

function render() {
  for (const b of document.querySelectorAll("[data-metric]"))
    b.classList.toggle("on", b.dataset.metric === state.metric)
  $("sort").value = state.sort

  const markedItem = items.find((i) => i.id === state.mark)
  const ref = markedItem ? derive(markedItem) : null
  renderMarkBar(ref)

  const rows = visible().map(derive).sort(SORTS[state.sort])
  $("count").textContent =
    rows.length === items.length ?
      `${items.length} items`
    : `${rows.length} of ${items.length} items`

  saveView()

  const list = $("list")
  if (!items.length) {
    list.replaceChildren(
      el("div", {
        className: "empty",
        textContent:
          "Nothing captured yet. Browse a walmart.com results page, or open any shop page and press “Scan page”.",
      }),
    )
    return
  }
  if (!rows.length) {
    list.replaceChildren(
      el("div", {
        className: "empty",
        textContent: "No items match.",
      }),
    )
    return
  }
  const scroll = state.scroll
  list.replaceChildren(...rows.slice(0, state.limit).map((d) => rowEl(d, ref)))
  if (rows.length > state.limit) {
    const more = el("button", {
      textContent: `Show ${Math.min(100, rows.length - state.limit)} more of ${rows.length - state.limit} remaining`,
    })
    more.onclick = () => {
      state.limit += 100
      render()
    }
    list.append(more)
  }
  list.scrollTop = scroll
}

// stays visible even when the marked item is filtered out or scrolled away
function renderMarkBar(ref) {
  const bar = $("markbar")
  bar.hidden = !ref
  if (!ref) return bar.replaceChildren()
  const { item, last } = ref
  const stop = el("button", { textContent: "Stop comparing" })
  stop.onclick = () => {
    state.mark = null
    render()
  }
  const unit = last.unit ? ` · ${U.fmtUnit(last.unit, item.cur)}${last.unit.fromTitle ? " ⚠" : ""}` : " · no unit price"
  bar.replaceChildren(
    el("span", { className: "name", title: item.title, textContent: `⚖ ${item.title}` }),
    el("span", { textContent: `${U.money(last.price, item.cur)}${unit}` }),
    stop,
  )
}

// ---------- controls ----------
$("q").value = state.q
$("list").onscroll = (e) => {
  state.scroll = e.target.scrollTop
  saveView()
}
$("q").oninput = (e) => {
  state.q = e.target.value
  state.limit = 100
  render()
}
$("sort").onchange = (e) => {
  state.sort = localStorage.sort = e.target.value
  render()
}
$("site").onchange = (e) => {
  state.site = e.target.value
  render()
}
$("dim").onchange = (e) => {
  state.dim = e.target.value
  render()
}
for (const b of document.querySelectorAll("[data-metric]")) {
  b.onclick = () => {
    state.metric = localStorage.metric = b.dataset.metric
    render()
  }
}

const status = (text, isError = false) => {
  $("status").textContent = text
  $("status").classList.toggle("error", isError)
  $("status").title = text
}
// Run a click handler; show any error in the footer and still let it reach the console.
const run = (fn) => async () => {
  try {
    await fn()
  } catch (err) {
    status(err.message, true)
    throw err
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  })
  return tab
}

$("scan").onclick = run(async () => {
  const tab = await activeTab()
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: chrome.runtime.getManifest().content_scripts[0].js,
  })
  const r = await chrome.tabs.sendMessage(tab.id, { type: "scan" })
  if (!r.found && !r.errors)
    status(
      `No products with a price found on this page (${r.cards} candidate cards, adapter: ${r.adapter}).`,
      true,
    )
  else
    status(
      `${r.found} products captured via ${r.adapter} adapter` +
        (r.errors ?
          `, ${r.errors} failed - see the page console`
        : ""),
      r.errors > 0,
    )
})

$("export").onclick = () => {
  const blob = new Blob([JSON.stringify(items, null, 1)], {
    type: "application/json",
  })
  const a = el("a", {
    href: URL.createObjectURL(blob),
    download: `price-tracker-${new Date().toISOString().slice(0, 10)}.json`,
  })
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

// Chrome closes a toolbar popup as soon as a file picker opens, killing the import before it runs.
// So the picker is only opened from a full tab (popup.html?tab); in the popup, Import opens that tab.
const inTab = new URLSearchParams(location.search).has("tab")
if (inTab) document.documentElement.classList.add("tab")
$("import").onclick = run(async () => {
  if (inTab) return $("import-file").click()
  await chrome.tabs.create({
    url: chrome.runtime.getURL("popup/popup.html?tab&import"),
  })
  window.close()
})
if (inTab && new URLSearchParams(location.search).has("import"))
  status("Click Import to choose the file to merge.")
// A message to the background worker can't exceed 64 MB and a big storage write takes many seconds,
// so the file goes over in chunks of about this many snapshots, with progress shown after each one.
const IMPORT_CHUNK_POINTS = 20000
const IMPORT_CHUNK_ITEMS = 300

function* importChunks(data) {
  let chunk = [],
    points = 0
  for (const item of data) {
    chunk.push(item)
    points += item.history.length
    if (
      points >= IMPORT_CHUNK_POINTS ||
      chunk.length >= IMPORT_CHUNK_ITEMS
    ) {
      yield chunk
      chunk = []
      points = 0
    }
  }
  if (chunk.length) yield chunk
}

$("import-file").onchange = run(async () => {
  const input = $("import-file")
  const file = input.files[0]
  input.value = "" // so picking the same file again still fires change
  status(`Reading ${file.name}…`)
  let data
  try {
    data = JSON.parse(await file.text())
  } catch (err) {
    throw new Error(`${file.name} is not valid JSON: ${err.message}`)
  }
  // whole file is checked here first, so a bad file changes nothing
  try {
    PriceTrackerMerge.validateExport(data)
  } catch (err) {
    throw new Error(`Import failed, nothing changed - ${err.message}`)
  }

  const total = { added: 0, merged: 0, unchanged: 0, newPoints: 0 }
  let done = 0
  importing = true // the list isn't reloaded per chunk (that re-reads the whole store); it is once at the end
  try {
    for (const chunk of importChunks(data)) {
      status(
        `Importing ${file.name}: ${done} / ${data.length} items…`,
      )
      const r = await chrome.runtime.sendMessage({
        type: "import",
        items: chunk,
      })
      if (!r.ok)
        throw new Error(
          `Import stopped after ${done} of ${data.length} items (those are saved; import the file again to finish) - ${r.error}`,
        )
      for (const k of Object.keys(total)) total[k] += r[k]
      done += chunk.length
    }
  } finally {
    importing = false
    await load()
  }
  status(
    `Imported ${file.name}: ${total.added} new, ${total.merged} merged (+${total.newPoints} snapshots), ${total.unchanged} already up to date`,
  )
})

// two-click confirm, since a native confirm() dialog can close the popup
let armTimer = 0
$("clear").onclick = run(async () => {
  const b = $("clear")
  if (!b.classList.contains("armed")) {
    b.classList.add("armed")
    b.textContent = "Click again to delete everything"
    armTimer = setTimeout(() => {
      b.classList.remove("armed")
      b.textContent = "Clear all"
    }, 3000)
    return
  }
  clearTimeout(armTimer)
  b.classList.remove("armed")
  b.textContent = "Clear all"
  await chrome.storage.local.remove(items.map((i) => i.id))
})

// ---------- auto-track (= optional host permission; background.js registers the content script) ----------
const matchRegex = (pattern) =>
  new RegExp(
    "^" +
      pattern
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/^\*:/, "https?:")
        .replace("//\\*\\.", "//([^/]+\\.)?")
        .replace(/\*/g, ".*") +
      "$",
  )

async function initTrackButton() {
  const b = $("track")
  const tab = await activeTab()
  if (!tab?.url || !/^https?:/.test(tab.url)) {
    b.textContent = "Auto-track site"
    b.disabled = true
    b.title = "Open a website in the current tab first"
    $("scan").disabled = true
    return
  }
  const url = new URL(tab.url)
  const origin = `${url.protocol}//${url.hostname}/*`
  if (
    chrome.runtime
      .getManifest()
      .content_scripts.some((cs) =>
        cs.matches.some((m) => matchRegex(m).test(tab.url)),
      )
  ) {
    b.textContent = `Auto-tracking ${url.hostname} (built in)`
    b.disabled = true
    return
  }
  if (await chrome.permissions.contains({ origins: [origin] })) {
    b.textContent = `Stop auto-tracking ${url.hostname}`
    b.onclick = run(async () => {
      await chrome.permissions.remove({ origins: [origin] })
      await initTrackButton()
    })
  } else {
    b.textContent = `Auto-track ${url.hostname}`
    // The permission prompt may close this popup; background.js finishes the job when it is granted.
    b.onclick = run(async () => {
      await chrome.permissions.request({ origins: [origin] })
      await initTrackButton()
    })
  }
}

load()
initTrackButton()
