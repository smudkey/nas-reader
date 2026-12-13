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
