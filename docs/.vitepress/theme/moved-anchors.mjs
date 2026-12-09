// Where an old `#fragment` should go now, for a section that moved to another page.
//
// A 308 redirect carries the path but never the fragment: the browser keeps `#…` to itself. So when a
// section moves, its old id stays on the old page as `<a id="…" data-moved-to="/new/page#…">` inside a
// hidden block at the end (docsMoves checks every target exists), and MovedAnchors.vue sends a visit to
// that id on to `data-moved-to`. This file is the decision alone, without the DOM, so it can be tested.

/**
 * The address to forward to, or null to stay.
 *
 * @param {string} hash `location.hash`, as the browser gives it: `#` included, a Hangul id percent-encoded.
 * @param {(id: string) => (string | null)[]} elementsWithId Every element carrying that id, as its
 *   `data-moved-to` value, or null for an element without one (a heading, a plain `<a id>`).
 * @returns {string | null}
 */
export function movedTarget(hash, elementsWithId) {
  if (!hash || hash.length < 2) return null
  let id
  try {
    id = decodeURIComponent(hash.slice(1))
  } catch {
    return null // a malformed escape is not an id we wrote
  }
  // Ids are written in NFC (the KO slugify normalises); an address typed or pasted on macOS can be NFD.
  id = id.normalize('NFC')
  const found = elementsWithId(id)
  // Any element that is not a moved anchor answers first: the section is back on this page, or the id is
  // a heading that was never moved. docsMoves reports such an entry as dead; this keeps it harmless.
  if (found.length === 0 || found.some((to) => to === null)) return null
  return found[0]
}
