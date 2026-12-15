# Silence, Smiles, and Sliders

A gothic book website with a moonlit cover, ornamented reading pages, chapter navigation, adjustable type, and a saved reading position.

## Open locally

With Node.js installed, open this folder in VS Code and run:

```sh
node server.mjs
```

Open `http://127.0.0.1:4173/` in a browser. No installation or build step is needed.

You can also open `dist/index.html` directly in a browser. To produce a single file containing the book and all its artwork and fonts, run `python build-offline.py book.html`, then open `book.html`.

## Files

- `dist/index.html`: cover and reader structure
- `dist/style.css`: gothic design and responsive layouts
- `dist/app.js`: pagination, controls, and bookmarks
- `dist/content.js`: text copied verbatim from the supplied Word document
- `dist/assets/`: artwork, fonts, and font licenses

The source Word document was read without being modified. The book preserves its wording, punctuation, headings, and paragraph text. Pagination changes with the screen size and selected type size. Reading progress is saved in the current browser.

`verify_content.py` checks the book text against the original document. Install `python-docx`, then run `python verify_content.py "path/to/The College Experience.docx"` to confirm the source checksum and exact paragraph sequence.

The complete static website is in `dist/`. It can be served by any static website host.
