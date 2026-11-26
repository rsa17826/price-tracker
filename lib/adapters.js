// Site-adapter framework + generic fallback adapter.
//
// An adapter is:
//   { id, name, matches(hostname) -> bool,
//     cards(document) -> candidate[],     // one candidate per product on the page
//     parse(candidate) -> product | null } // null = legitimately no price (out of stock etc.), throw = broken markup
// product = { key, title, url, image, price, cur, unit }  (see makeProduct)
//
// Register one with PriceTracker.register(...). See adapters/walmart.js and README.md.
globalThis.PriceTracker = (() => {
  const U = globalThis.PriceTrackerUnits
  const adapters = []

  // Climbing out of a product never crosses these, so filters / headers / carts aren't swallowed.
  const STOP_TAGS = new Set([
    "MAIN",
    "ASIDE",
    "NAV",
    "HEADER",
    "FOOTER",
    "FORM",
    "BODY",
    "HTML",
  ])
  const TRACKING_PARAMS =
    /^(utm_.+|fbclid|gclid|msclkid|mc_cid|mc_eid|_ga|ref|ref_|referrer)$/i

  const collapse = (s) => s.replace(/\s+/g, " ").trim()
  const siteOf = (hostname) => hostname.replace(/^www\./, "")

  function isStruck(el) {
    return (
      !!el.closest("s, del, strike") ||
      getComputedStyle(el).textDecorationLine.includes("line-through")
    )
  }

  // Visible text, text nodes joined by spaces (so "$4" "98" never fuse with a neighbour),
  // skipping hidden and struck-through ("was") text.
  function textOf(root) {
    const parts = []
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
    )
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.nodeValue.trim()
      if (!t) continue
      const p = n.parentElement
      if (p.closest("script, style, noscript, template")) continue
      if (!p.checkVisibility() || isStruck(p)) continue
      parts.push(t)
    }
    return parts.join(" ")
  }

  function canonicalUrl(href) {
    const u = new URL(href, document.baseURI)
    u.hash = ""
    for (const k of [...u.searchParams.keys()])
      if (TRACKING_PARAMS.test(k)) u.searchParams.delete(k)
    u.searchParams.sort()
    return u.href
  }

  function imgSrc(img) {
    if (!img) return null
    const src =
      img.currentSrc || img.getAttribute("src") || img.dataset.src
    if (!src) return null
    const u = new URL(src, document.baseURI)
    return /^https?:$/.test(u.protocol) ? u.href : null
  }
  const imageOf = (card) => imgSrc(card.querySelector("img"))

  // Longest visible text chunk that isn't a price: last-resort title.
  function longestText(card) {
    let best = ""
    const walker = document.createTreeWalker(
      card,
      NodeFilter.SHOW_TEXT,
    )
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = collapse(n.nodeValue)
      const p = n.parentElement
      if (
        t.length <= best.length ||
        p.closest("script, style, noscript") ||
        !p.checkVisibility()
      )
        continue
      if (U.parsePrice(t) || U.parseUnitPrice(t)) continue
      best = t
    }
    return best
  }

  function pickTitle(card, link) {
    const heading = card.querySelector(
      'h1, h2, h3, h4, h5, [role="heading"]',
    )
    const candidates = [
      heading && textOf(heading),
      link.getAttribute("aria-label"),
      link.title,
      card.querySelector("img[alt]")?.alt,
      longestText(card),
    ]
    const title = candidates
      .map((c) => c && collapse(c))
      .find((c) => c && c.length >= 3)
    if (!title) throw new Error("no title found in product card")
    return title
  }

  const toUnit = ({ amount, qty, unit, dim, size, base, raw }) => ({
    amount,
    qty,
    unit,
    dim,
    size,
    base,
    raw,
  })

  // Pull a unit price ("12.5 ¢/oz") out of free text; what's left is where the price lives.
  function splitUnit(text) {
    const m = U.parseUnitPrice(text)
    return m ?
        { priceText: U.stripMatch(text, m), unit: toUnit(m) }
      : { priceText: text, unit: null }
  }

  function makeProduct({ key, title, url, image, priceText, unit }) {
    const price = U.parsePrice(priceText)
    if (!price) return null
    return {
      key,
      title: collapse(title),
      url,
      image,
      price: price.value,
      cur: price.cur,
      unit,
    }
  }

  // Product grids where every product has a link: find each product's outermost container
  // that still contains only that one product's links.
  // idOf(link) -> product id string, or null to ignore the link.
  function cardsFromLinks(doc, selector, idOf, maxDepth = 10) {
    const links = [...doc.querySelectorAll(selector)]
    const ids = new Map(links.map((a) => [a, idOf(a)]))
    const out = new Map()
    for (const link of links) {
      const id = ids.get(link)
      if (id === null || out.has(id)) continue
      let card = link
      let el = link.parentElement
      for (
        let d = 0;
        d < maxDepth && el && !STOP_TAGS.has(el.tagName);
        d++, el = el.parentElement
      ) {
        const inside = new Set()
        for (const a of el.querySelectorAll(selector))
          if (ids.get(a) !== null) inside.add(ids.get(a))
        if (inside.size > 1) break
        card = el
      }
      out.set(id, { el: card, link, id })
    }
    return [...out.values()]
  }

  // Config-only adapter: all selectors are CSS, `card` is absolute, the rest are relative to the card.
  //   { id, name, hosts: ['example.com'], card, link, title, price, unitPrice?, image? }
  function selectorAdapter(cfg) {
    return {
      id: cfg.id,
      name: cfg.name,
      matches: (host) =>
        cfg.hosts.some((h) => host === h || host.endsWith("." + h)),
      cards: (doc) => [...doc.querySelectorAll(cfg.card)],
      parse(card) {
        const link = card.querySelector(cfg.link)
        if (!link) throw new Error(`no "${cfg.link}" inside card`)
        const titleEl = card.querySelector(cfg.title)
        if (!titleEl) throw new Error(`no "${cfg.title}" inside card`)
        const priceEl = card.querySelector(cfg.price)
        if (!priceEl) return null // no price shown (out of stock, "see price in cart")
        // unit price: its own element if configured, otherwise searched for in the whole card
        const unitEl =
          cfg.unitPrice ? card.querySelector(cfg.unitPrice) : card
        const unit = unitEl ? splitUnit(textOf(unitEl)).unit : null
        const url = canonicalUrl(link.href)
        return makeProduct({
          key: url,
          title: textOf(titleEl),
          url,
          image: imgSrc(card.querySelector(cfg.image ?? "img")),
          priceText: textOf(priceEl),
          unit,
        })
      },
    }
  }

  // ---------- generic fallback: price text -> enclosing "card" that holds a link ----------
  const PRICE_NODE = /[$€£]\s*\d|\d\s*¢/

  function isRealLink(a) {
    const h = a.getAttribute("href")
    return !!h && !h.startsWith("#") && /^https?:/.test(a.href)
  }

  function cardAround(start) {
    const inLink = start.closest("a[href]")
    if (inLink && isRealLink(inLink)) return inLink
    let el = start.parentElement
    for (
      let d = 0;
      d < 8 && el && !STOP_TAGS.has(el.tagName);
      d++, el = el.parentElement
    ) {
      if ([...el.querySelectorAll("a[href]")].some(isRealLink))
        return el
    }
    return null
  }

  function mainLink(card) {
    const links = [...card.querySelectorAll("a[href]")].filter(
      isRealLink,
    )
    if (!links.length) throw new Error("no link in card")
    const score = (a) =>
      collapse(a.textContent).length +
      (a.querySelector("img") ? 10 : 0)
    return links.reduce((best, a) =>
      score(a) > score(best) ? a : best,
    )
  }

  const generic = {
    id: "generic",
    name: "Generic",
    matches: () => true,
    cards(doc) {
      const found = new Set()
      const walker = document.createTreeWalker(
        doc.body,
        NodeFilter.SHOW_TEXT,
      )
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (
          !PRICE_NODE.test(n.nodeValue) ||
          n.parentElement.closest("script, style, noscript")
        )
          continue
        const card = cardAround(n.parentElement)
        if (card) found.add(card)
      }
      // a card that contains another card is a wrapper, not a product
      return [...found].filter(
        (c) => ![...found].some((o) => o !== c && c.contains(o)),
      )
    },
    parse(card) {
      const link = card.matches("a[href]") ? card : mainLink(card)
      const { priceText, unit } = splitUnit(textOf(card))
      const url = canonicalUrl(link.href)
      return makeProduct({
        key: url,
        title: pickTitle(card, link),
        url,
        image: imageOf(card),
        priceText,
        unit,
      })
    },
  }

  const register = (adapter) => {
    adapters.push(adapter)
  }
  const pick = (hostname) =>
    adapters.find((a) => a.matches(hostname)) ?? generic

  // -> { products, errors, cards }
  function extract(adapter, doc) {
    const cards = adapter.cards(doc)
    const byKey = new Map()
    let errors = 0
    for (const c of cards) {
      try {
        const p = adapter.parse(c)
        if (p && !byKey.has(p.key)) byKey.set(p.key, p)
      } catch (err) {
        errors++
        console.error(
          "[PriceTracker] could not parse product",
          c,
          err,
        )
      }
    }
    if (cards.length && !byKey.size && !errors)
      console.warn(
        `[PriceTracker] ${adapter.id}: found ${cards.length} product cards but none had a price - selectors may be outdated`,
      )
    return {
      products: [...byKey.values()],
      errors,
      cards: cards.length,
    }
  }

  return {
    adapters,
    generic,
    register,
    pick,
    extract,
    selectorAdapter,
    textOf,
    canonicalUrl,
    imageOf,
    imgSrc,
    pickTitle,
    splitUnit,
    makeProduct,
    cardsFromLinks,
    collapse,
    siteOf,
  }
})()
