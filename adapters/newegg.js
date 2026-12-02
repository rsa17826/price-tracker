// walmart.com: search results, category pages, carousels. Every product tile links to /ip/<slug>/<id>
// (sponsored tiles go through /sp/track?...&rd=<encoded /ip/ url>), so tiles are found from those links.
;(() => {
  const PT = globalThis.PriceTracker
  const U = globalThis.PriceTrackerUnits

  const LINKS = ":is(.goods-info, .item-container)"
  const TITLE = ":is(.item-title, .goods-title)"
  const PRICE =
    ":is(.goods-price-current, .price-current, .item-price-current)"

  // The real product URL behind a tile link, or null if the link isn't a product.
  function productUrl(a) {
    const u = a?.href ? new URL(a.href) : null
    return u
  }

  const idOf = (a) => {
    const u = productUrl(a.querySelector(TITLE))
    const m = u && /\/p\/([^/?#]+(?:\/|$))/.exec(u.pathname)
    return m ? m[1] : null
  }

  PT.register({
    id: "newegg",
    name: "Newegg",
    matches: (host) =>
      host === "newegg.com" || host.endsWith(".newegg.com"),

    cards: (doc) => {
      console.log(PT.cardsFromLinks(doc, LINKS, idOf))
      return PT.cardsFromLinks(doc, LINKS, idOf)
    },

    parse({ el, link, id }) {
      const titleEl = el.querySelector(TITLE)
      const title =
        titleEl ? PT.textOf(titleEl) : PT.pickTitle(el, link)

      const priceEl = el.querySelector(PRICE)
      let priceText
      if (priceEl) {
        priceText = PT.textOf(priceEl)
      }

      // Unit price ("12.5 ¢/oz") lives somewhere in the tile; search the tile text minus the title.
      const text = PT.textOf(el).replace(title, " ")
      const split = PT.splitUnit(text)

      const u = productUrl(link.querySelector(TITLE))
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
