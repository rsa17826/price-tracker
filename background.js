// Owns all writes to storage (one queue, so two tabs can't clobber each other) and
// turns granted site permissions into auto-tracking content scripts.
//
// storage.local layout: one key per product, "item:<site>|<key>":
//   { id, site, key, title, url, image, cur, firstSeen, lastSeen,
//     history: [{ t, price, unit: {amount, qty, unit, dim, size, base, raw} | null }] }

importScripts("lib/merge.js")

const SNAPSHOT_INTERVAL_MS = 60 * 60 * 1000 // unchanged prices add a point at most this often
const MAX_POINTS = 2000
const CONTENT_FILES =
  chrome.runtime.getManifest().content_scripts[0].js

function httpUrl(s, what) {
  const u = new URL(s)
  if (u.protocol !== "https:" && u.protocol !== "http:")
    throw new Error(`${what} must be http(s), got ${s}`)
  return u.href
}

const unitSig = (u) => (u ? `${u.base}` : "")

async function recordSnapshot({ site, products }) {
  if (!products.length) return
  const ids = products.map((p) => `item:${site}|${p.key}`)
  const existing = await chrome.storage.local.get(ids)
  const now = Date.now()
  const updates = {}

  products.forEach((p, i) => {
    const id = ids[i]
    const url = httpUrl(p.url, "product url")
    const image = p.image ? httpUrl(p.image, "image url") : null
    const point = { t: now, price: p.price, unit: p.unit }
    const prev = existing[id]

    if (!prev) {
      updates[id] = {
        id,
        site,
        key: p.key,
        title: p.title,
        url,
        image,
        cur: p.cur,
        firstSeen: now,
        lastSeen: now,
        history: [point],
      }
      return
    }
    const last = prev.history.at(-1)
    const changed =
      last.price !== p.price || unitSig(last.unit) !== unitSig(p.unit)
    if (changed || now - last.t >= SNAPSHOT_INTERVAL_MS)
      prev.history.push(point)
    if (prev.history.length > MAX_POINTS)
      prev.history.splice(0, prev.history.length - MAX_POINTS)
    prev.title = p.title
    prev.url = url
    prev.cur = p.cur
    if (image) prev.image = image
    prev.lastSeen = now
    updates[id] = prev
  })

  await chrome.storage.local.set(updates)
}

// Merge an exported file into storage. Validates everything first, so a bad file changes nothing.
async function importItems(data) {
  PriceTrackerMerge.validateExport(data)
  const existing = await chrome.storage.local.get(
    data.map((i) => i.id),
  )
  const updates = {}
  const result = { added: 0, merged: 0, unchanged: 0, newPoints: 0 }
  for (const incoming of data) {
    const current = existing[incoming.id]
    if (!current) {
      updates[incoming.id] = PriceTrackerMerge.mergeItem(
        incoming,
        incoming,
        MAX_POINTS,
      ) // sorts + dedupes + caps
      result.added++
      result.newPoints += updates[incoming.id].history.length
      continue
    }
    const merged = PriceTrackerMerge.mergeItem(
      current,
      incoming,
      MAX_POINTS,
    )
    const gained = merged.history.length - current.history.length
    if (
      gained === 0 &&
      merged.lastSeen === current.lastSeen &&
      merged.firstSeen === current.firstSeen
    ) {
      result.unchanged++
      continue
    }
    updates[incoming.id] = merged
    result.merged++
    result.newPoints += gained
  }
  await chrome.storage.local.set(updates)
  return result
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== "import") return
  const job = queue.then(() => importItems(msg.items))
  queue = job.catch(() => {}) // a failed import must not wedge the snapshot queue
  job.then(
    (result) => sendResponse({ ok: true, ...result }),
    (err) => sendResponse({ ok: false, error: err.message }),
  )
  return true // response is async
})

function setBadge(tabId, found, errors) {
  chrome.action.setBadgeBackgroundColor({
    tabId,
    color: errors ? "#d33" : "#2a7",
  })
  chrome.action.setBadgeText({
    tabId,
    text: errors ? `${found}!` : String(found),
  })
}

let queue = Promise.resolve()
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== "snapshot") return
  queue = queue
    .then(() => recordSnapshot(msg))
    .then(() => setBadge(sender.tab.id, msg.found, msg.errors))
    .catch((err) =>
      console.error("[PriceTracker] snapshot failed", err),
    )
})

// ---- auto-track: every granted optional host permission gets the content script ----
const scriptId = (origin) => "track:" + origin

chrome.permissions.onAdded.addListener(async ({ origins }) => {
  if (!origins?.length) return
  await chrome.scripting.registerContentScripts(
    origins.map((o) => ({
      id: scriptId(o),
      matches: [o],
      js: CONTENT_FILES,
      runAt: "document_idle",
      persistAcrossSessions: true,
    })),
  )
  // already-open tabs don't get registered scripts until they navigate
  for (const tab of await chrome.tabs.query({ url: origins })) {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: CONTENT_FILES,
    })
  }
})

chrome.permissions.onRemoved.addListener(async ({ origins }) => {
  if (!origins?.length) return
  await chrome.scripting.unregisterContentScripts({
    ids: origins.map(scriptId),
  })
})
