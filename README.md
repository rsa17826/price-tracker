# Unit Price Tracker

Chrome extension (Manifest V3, no build step, no dependencies). Captures every product on the page with its price
and unit price, stores a snapshot history, shows the change since the previous snapshot and charts it.

## Install
1. `chrome://extensions` -> enable **Developer mode** -> **Load unpacked** -> pick this folder.
2. Browse walmart.com search / category pages. The toolbar badge shows how many products were captured
   (red `N!` = some product tiles failed to parse; details are in the page console).
3. Click the toolbar icon for the popup.

## Using it on other sites
- **Scan page** (popup): captures the current tab once, on any site, using the generic heuristic adapter.
- **Auto-track <site>** (popup): grants this extension access to that site and scans it on every visit
  (also rescans as you scroll). Granting/revoking happens through Chrome's normal site-access prompt.
- **Dedicated adapter** (most reliable, see below) for sites the generic heuristic gets wrong.

## Snapshots
A new point is stored when the price or unit price changed, or when the last point is over an hour old
(`SNAPSHOT_INTERVAL_MS` in `background.js`). "Change" is always latest vs the snapshot before it.

## Unit prices
`lib/units.js` parses `12c/oz`, `$123.11/lb`, `.9 ¢/fl oz`, `12 cents per oz`, `$2.50 / 100 g`, `(21.6 ¢/oz)`, `$4.99 per lb`, ...
Every unit price is also normalised to dollars per base unit (oz, fl oz, ct, sq ft, ft, sheet, roll, ...), which is what
sorting uses, so `12c/oz` and `$1.92/lb` compare equal. Different kinds of unit (weight vs volume vs count) can't be
compared, so "Unit price" sorting groups by kind first; the **Any unit** filter narrows to one kind.
Add a unit by adding a row to `UNITS`.

## Adding a site
Create `adapters/<site>.js` and add it to `content_scripts[0].js` in `manifest.json` (before `content.js`, and add the
site to `matches`). Auto-tracked sites pick the file list up from the manifest automatically.

Config-only (works when each product tile is a single element):
```js
PriceTracker.register(PriceTracker.selectorAdapter({
  id: 'target', name: 'Target', hosts: ['target.com'],
  card: '[data-test="product-card"]',   // one element per product
  link: 'a[href*="/p/"]',               // relative to card from here down
  title: '[data-test="product-title"]',
  price: '[data-test="current-price"]',
  unitPrice: '[data-test="unit-price"]',  // optional: omit to search the whole card text
  image: 'img',                           // optional
}))
```
Full control (see `adapters/walmart.js`): `register({ id, name, matches(host), cards(doc), parse(candidate) })`.
`parse` returns `PriceTracker.makeProduct({ key, title, url, image, priceText, unit })`, `null` for "no price shown"
(out of stock), and throws on markup it doesn't understand (logged to the page console, counted in the badge).
Helpers: `textOf` (visible, non-struck text), `splitUnit`, `cardsFromLinks`, `pickTitle`, `imageOf`, `canonicalUrl`.

## Tests
`node --test test/units.test.js`

## Data
Everything is in `chrome.storage.local` (key `item:<site>|<id>`). The popup's **Export** button downloads it as JSON.
