# NAS Reader local changes

Upstream: foliate-js 78914aef4466eb960965702401634c2cb348e9b1 (MIT).

- paginator.js / fixed-layout.js: load chapters via frame-document.js. Embedded browser Blob navigation stalled in a minimal reproduction, while srcdoc rendered the same chapter. The adapter fetches local Blob documents, inserts a restrictive content CSP, removes active elements, and uses srcdoc. Rewritten local image/font/style Blob URLs remain intact. An error/12-second timeout propagates instead of hanging.
- paginator.js: optional cleanup when no chapter has completed loading.
- paginator.js (reader 0.1.5): disconnect the observed resize targets on teardown, ignore layout while a chapter document has no body, and guard delayed font-ready callbacks after closing. This prevents a queued resize during reading-mode switches from touching a detached chapter. The original book is unchanged.
- fixed-layout.js: detect a root SVG inside the HTML document wrapper for viewport sizing.
- fixed-layout.js: expose whether the displayed spread is the final spread, matching the paginator's `atEnd` interface.
- paginator.js: allow the reader to choose two columns based on the actual available width. Center a lone leaf using content bounds without changing pagination, snap browser-triggered partial scrolls to the page grid, and expose the stable reading anchor separately from the visible spread.

Book scripts are disabled. Original EPUB files are never modified.
- The shipped Foliate distribution only opens EPUB. The NAS reader uses its own PDF.js and does not include Foliate's PDF/FB2/MOBI/CBZ adapters, demo app or debug maps.
- epub.js: apply the existing XHTML-to-HTML fallback to detached chapter documents as well (offline text and search).
- epub.js: retry damaged UTF-8 decoding only for explicitly declared Chinese legacy encodings. The frame policy and sandbox remain unchanged.
- paginator.js: skip resize/scroll position sampling during chapter frame navigation when there is no document body.
- epub.js and chapter-repair.js: recover detached paragraph endings from malformed converted XHTML, joining split UTF-8 bytes only after strict decoding. Existing index anchors keep their original row numbers.
- paginator.js: constrain single illustrations to one paginated leaf with room for their captions; do not resize nested SVG content.
- paginator.js: apply the paginated viewport before measuring the content range; recheck the active frame after a hidden grid settles.
- chapter-repair.js: return a displaced quotation closing tag with its paragraph ending when the intervening wrappers balance. Restore the corresponding prose style in legacy indexes.
- paginator.js: expose narrow horizontal page geometry on the book root, independently of the expanded iframe width. Clear the hint on scroll layout.
