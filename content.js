// Runs on supported sites (manifest) and on demand (popup "Scan page" / auto-track).
// Finds products with the site's adapter and sends snapshots to the background worker.
;(() => {
  // Injected twice (manifest + "Scan page")? The first copy keeps running; the popup talks to it.
  if (globalThis.__priceTracker) return

  const PT = globalThis.PriceTracker
  const adapter = PT.pick(location.hostname)
  const site = PT.siteOf(location.hostname)

  // key -> last sent price signature, so infinite scroll only re-sends what changed
  const sent = new Map()
  const sig = (p) => `${p.price}|${p.unit ? p.unit.base : ""}`

  function scan(force) {
    const { products, errors, cards } = PT.extract(adapter, document)
    const fresh =
      force ? products : (
        products.filter((p) => sent.get(p.key) !== sig(p))
      )
    for (const p of fresh) sent.set(p.key, sig(p))
    if (fresh.length || errors) {
      chrome.runtime.sendMessage({
        type: "snapshot",
        site,
        adapter: adapter.id,
        products: fresh,
        found: products.length,
        errors,
      })
    }
    return {
      adapter: adapter.id,
      cards,
      found: products.length,
      sent: fresh.length,
      errors,
    }
  }

  chrome.runtime.onMessage.addListener(
    (msg, _sender, sendResponse) => {
      if (msg.type === "scan") sendResponse(scan(true))
    },
  )

  // Pages load products lazily / navigate without reloading: rescan after the DOM settles.
  let timer = 0
  new MutationObserver(() => {
    if (timer) return
    timer = setTimeout(() => {
      timer = 0
      scan(false)
    }, 1500)
  }).observe(document.body, { childList: true, subtree: true })

  globalThis.__priceTracker = { scan }
  setTimeout(() => scan(false), 800)
})()
