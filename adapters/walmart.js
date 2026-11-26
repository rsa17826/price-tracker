// walmart.com: search results, category pages, carousels. Every product tile links to /ip/<slug>/<id>
// (sponsored tiles go through /sp/track?...&rd=<encoded /ip/ url>), so tiles are found from those links.
;(() => {
  const PT = globalThis.PriceTracker
  const U = globalThis.PriceTrackerUnits

  const LINKS = 'a[href*="/ip/"], a[href*="/sp/track"]'

  // The real product URL behind a tile link, or null if the link isn't a product.
  function productUrl(a) {
    const u = new URL(a.href)
    if (u.pathname.startsWith("/sp/track")) {
      const rd = u.searchParams.get("rd")
      return rd ? new URL(rd, u) : null
    }
    return u
  }

  const idOf = (a) => {
    const u = productUrl(a)
    const m = u && /\/ip\/(?:[^/?#]+\/)?(\d+)/.exec(u.pathname)
    return m ? m[1] : null
  }

  PT.register({
    id: "walmart",
    name: "Walmart",
    matches: (host) =>
      host === "walmart.com" || host.endsWith(".walmart.com"),

    cards: (doc) => PT.cardsFromLinks(doc, LINKS, idOf),

    parse({ el, link, id }) {
      const titleEl = el.querySelector(
        '[data-automation-id="product-title"], [data-testid="product-title"]',
      )
      const title =
        titleEl ? PT.textOf(titleEl) : PT.pickTitle(el, link)

      // Price: the product-price block reads "current price $4.98" for screen readers.
      const priceEl = el.querySelector(
        '[data-automation-id="product-price"]',
      )
      let priceText
      if (priceEl) {
        const t = PT.textOf(priceEl)
        const i = t.search(/current price/i)
        priceText = i >= 0 ? t.slice(i + "current price".length) : t
      }

      // Unit price ("12.5 ¢/oz") lives somewhere in the tile; search the tile text minus the title.
      const text = PT.textOf(el).replace(title, " ")
      const split = PT.splitUnit(text)

      const u = productUrl(link)
      return PT.makeProduct({
        key: id,
        title,
        url: u.origin + u.pathname,
        image: PT.imageOf(el),
        priceText: priceText ?? split.priceText,
        unit: split.unit,
      })
    },
  })
})()
