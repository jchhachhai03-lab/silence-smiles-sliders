(() => {
  'use strict';

  const book = globalThis.BOOK;
  if (!book || !Array.isArray(book.sections)) {
    console.error('Book content is unavailable.');
    return;
  }

  const byId = (id) => document.getElementById(id);
  const state = {
    pages: [],
    index: 0,
    fontSize: 20,
    readerOpen: false,
    dirty: true,
    resizeTimer: 0,
    dialogReturnFocus: null,
  };
  const storageKey = `gothic-book:${book.sourceSha256 || book.title}`;
  let savedAnchor = null;
  let ui;

  function readSavedState() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && Number.isFinite(saved.fontSize)) {
        state.fontSize = Math.min(26, Math.max(18, saved.fontSize));
      }
      if (saved && saved.anchor) savedAnchor = saved.anchor;
    } catch (_) {
      // Reading remains available when local storage is disabled.
    }
  }

  function currentAnchor() {
    const page = state.pages[state.index];
    const fragment = page && page.fragments[0];
    return page ? {
      sectionId: book.sections[page.sectionIndex].id,
      paragraphIndex: fragment ? fragment.paragraphIndex : 0,
      offset: fragment ? fragment.start : 0,
    } : savedAnchor;
  }

  function saveState() {
    savedAnchor = currentAnchor();
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        fontSize: state.fontSize,
        anchor: savedAnchor,
      }));
    } catch (_) {
      // Private browsing and storage limits do not prevent navigation.
    }
  }

  function paragraphElement(fragment, sectionIndex) {
    const paragraph = document.createElement('p');
    paragraph.textContent = fragment.text;
    paragraph.className = fragment.start === 0 ? 'paragraph-start' : 'paragraph-continuation';
    paragraph.dataset.originalParagraph = String(fragment.paragraphIndex);
    paragraph.dataset.sectionId = book.sections[sectionIndex].id;
    paragraph.dataset.sourceStart = String(fragment.start);
    paragraph.dataset.sourceEnd = String(fragment.end);
    return paragraph;
  }

  function exposeReaderForMeasurement(callback) {
    const wasHidden = ui.reader.hidden;
    const priorVisibility = ui.reader.style.visibility;
    if (wasHidden) {
      ui.reader.style.visibility = 'hidden';
      ui.reader.hidden = false;
    }
    try {
      return callback();
    } finally {
      if (wasHidden) {
        ui.reader.hidden = true;
        ui.reader.style.visibility = priorVisibility;
      }
    }
  }

  function makeMeasurer() {
    const actual = ui.readingPage.getBoundingClientRect();
    const clone = ui.readingPage.cloneNode(true);
    clone.setAttribute('aria-hidden', 'true');
    clone.setAttribute('inert', '');
    clone.dataset.measurePage = 'true';
    clone.style.setProperty('position', 'fixed', 'important');
    clone.style.setProperty('left', '-100000px', 'important');
    clone.style.setProperty('top', '0', 'important');
    clone.style.setProperty('visibility', 'hidden', 'important');
    clone.style.setProperty('pointer-events', 'none', 'important');
    clone.style.setProperty('transform', 'none', 'important');
    clone.style.setProperty('animation', 'none', 'important');
    clone.style.setProperty('margin', '0', 'important');
    clone.style.setProperty('width', `${actual.width}px`, 'important');
    clone.style.setProperty('height', `${actual.height}px`, 'important');
    const heading = clone.querySelector('#page-heading');
    const body = clone.querySelector('#page-body');
    body.replaceChildren();
    body.style.overflowY = 'hidden';
    ui.reader.append(clone);

    return {
      body,
      configure(title) {
        heading.textContent = title;
        heading.hidden = !title;
        body.replaceChildren();
      },
      fits() {
        const available = body.clientHeight;
        if (available < 10) return false;
        const last = body.lastElementChild;
        const bottomFits = !last || last.getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom + 0.5;
        return body.scrollHeight <= available + 1 && bottomFits;
      },
      remove() { clone.remove(); },
    };
  }

  function whitespaceBoundaries(text, start) {
    const ends = [];
    const whitespace = /\s+/g;
    whitespace.lastIndex = start;
    let match;
    while ((match = whitespace.exec(text))) {
      const end = match.index + match[0].length;
      if (end > start) ends.push(end);
    }
    if (ends[ends.length - 1] !== text.length) ends.push(text.length);
    return ends;
  }

  function largestFittingEnd(text, start, paragraph, measurer) {
    const boundaries = whitespaceBoundaries(text, start);
    let low = 0;
    let high = boundaries.length - 1;
    let result = start;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const end = boundaries[middle];
      paragraph.textContent = text.slice(start, end);
      if (measurer.fits()) {
        result = end;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    paragraph.textContent = text.slice(start, result);
    return result;
  }

  function paginate() {
    const pages = [];
    exposeReaderForMeasurement(() => {
      const measure = makeMeasurer();
      try {
        book.sections.forEach((section, sectionIndex) => {
          let firstPage = true;
          let fragments = [];
          measure.configure(section.title || '');

          const commit = () => {
            if (!fragments.length && !(firstPage && section.title)) return;
            pages.push({
              sectionIndex,
              heading: firstPage ? (section.title || '') : '',
              fragments: fragments.slice(),
            });
            firstPage = false;
            fragments = [];
            measure.configure('');
          };

          section.paragraphs.forEach((text, paragraphIndex) => {
            let start = 0;
            while (start < text.length) {
              const fragment = { paragraphIndex, start, end: text.length, text: text.slice(start) };
              const paragraph = paragraphElement(fragment, sectionIndex);
              measure.body.append(paragraph);

              if (measure.fits()) {
                fragments.push(fragment);
                start = text.length;
                continue;
              }

              let end = largestFittingEnd(text, start, paragraph, measure);
              if (end > start && /\S/.test(text.slice(start, end))) {
                fragment.end = end;
                fragment.text = text.slice(start, end);
                paragraph.textContent = fragment.text;
                fragments.push(fragment);
                start = end;
                commit();
                continue;
              }

              paragraph.remove();
              if (fragments.length || (firstPage && section.title)) {
                commit();
                continue;
              }

              // A single exceptionally long word can exceed one page. Split it
              // only as a last resort, retaining every original character.
              const probe = paragraphElement(fragment, sectionIndex);
              measure.body.append(probe);
              let lo = start + 1;
              let hi = text.length;
              end = start;
              while (lo <= hi) {
                const mid = Math.floor((lo + hi) / 2);
                probe.textContent = text.slice(start, mid);
                if (measure.fits()) { end = mid; lo = mid + 1; }
                else hi = mid - 1;
              }
              if (end > start && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end -= 1;
              if (end <= start) {
                // Preserve the text on extremely short viewports. This page
                // becomes scrollable instead of dropping or altering words.
                end = whitespaceBoundaries(text, start)[0] || text.length;
                fragment.scrollable = true;
              }
              fragment.end = end;
              fragment.text = text.slice(start, end);
              probe.textContent = fragment.text;
              fragments.push(fragment);
              start = end;
              commit();
            }
          });
          commit();
        });
      } finally {
        measure.remove();
      }
    });

    state.pages = pages;
    state.dirty = false;
    const integrity = verifyIntegrity();
    if (!integrity.ok) {
      console.error('Book pagination failed its exact-text check.', integrity);
      throw new Error('Book content integrity check failed.');
    }
  }

  function pageForAnchor(anchor) {
    if (!anchor) return 0;
    const matches = state.pages.map((page, index) => ({ page, index }))
      .filter(({ page }) => book.sections[page.sectionIndex].id === anchor.sectionId);
    if (!matches.length) return 0;
    const containing = matches.find(({ page }) => page.fragments.some((fragment) =>
      fragment.paragraphIndex === anchor.paragraphIndex &&
      anchor.offset >= fragment.start && anchor.offset < fragment.end));
    if (containing) return containing.index;
    const subsequent = matches.find(({ page }) => page.fragments.some((fragment) =>
      fragment.paragraphIndex >= anchor.paragraphIndex));
    return subsequent ? subsequent.index : matches[matches.length - 1].index;
  }

  function animatePage(direction) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !ui.readingPage.animate) return;
    const x = direction === 'previous' ? -10 : 10;
    ui.readingPage.animate([
      { opacity: 0.35, transform: `translateX(${x}px)` },
      { opacity: 1, transform: 'translateX(0)' },
    ], { duration: 260, easing: 'ease-out' });
  }

  function render(direction, moveFocus = false) {
    const page = state.pages[state.index];
    if (!page) return;
    const section = book.sections[page.sectionIndex];
    ui.heading.textContent = page.heading;
    ui.heading.hidden = !page.heading;
    ui.body.replaceChildren(...page.fragments.map((fragment) => paragraphElement(fragment, page.sectionIndex)));
    ui.body.style.overflowY = page.fragments.some((fragment) => fragment.scrollable) ? 'auto' : '';
    ui.body.scrollTop = 0;
    ui.runningTitle.textContent = section.title || book.title;
    ui.position.textContent = `${String(state.index + 1).padStart(2, '0')} / ${String(state.pages.length).padStart(2, '0')}`;
    ui.progress.max = Math.max(1, state.pages.length);
    ui.progress.value = state.index + 1;
    ui.progress.setAttribute('aria-valuetext', `${state.index + 1} / ${state.pages.length}`);
    ui.previous.disabled = state.index === 0;
    ui.next.disabled = state.index === state.pages.length - 1;
    ui.smaller.disabled = state.fontSize <= 18;
    ui.larger.disabled = state.fontSize >= 26;
    for (const entry of ui.contentsList.querySelectorAll('button')) {
      if (entry.dataset.sectionId === section.id) entry.setAttribute('aria-current', 'page');
      else entry.removeAttribute('aria-current');
    }
    saveState();
    if (direction) animatePage(direction);
    if (moveFocus) {
      const target = page.heading ? ui.heading : ui.body;
      target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
  }

  async function open(sectionIndex) {
    await ready;
    state.readerOpen = true;
    ui.cover.hidden = true;
    ui.reader.hidden = false;
    document.body.classList.add('is-reading');
    const anchor = savedAnchor;
    if (state.dirty || !state.pages.length) paginate();
    if (Number.isInteger(sectionIndex)) {
      const found = state.pages.findIndex((page) => page.sectionIndex === sectionIndex);
      state.index = found < 0 ? 0 : found;
    } else {
      state.index = pageForAnchor(anchor);
    }
    render(null, true);
  }

  function close() {
    if (!ui) return;
    if (state.readerOpen) saveState();
    state.readerOpen = false;
    ui.reader.hidden = true;
    ui.cover.hidden = false;
    document.body.classList.remove('is-reading');
    ui.open.focus({ preventScroll: true });
  }

  function next() {
    if (!state.readerOpen || state.index >= state.pages.length - 1) return false;
    state.index += 1;
    render('next', true);
    return true;
  }

  function previous() {
    if (!state.readerOpen || state.index <= 0) return false;
    state.index -= 1;
    render('previous', true);
    return true;
  }

  function showContents() {
    if (!ui) return;
    state.dialogReturnFocus = document.activeElement;
    if (typeof ui.dialog.showModal === 'function') ui.dialog.showModal();
    else { ui.dialog.hidden = false; ui.dialog.setAttribute('open', ''); }
  }

  function closeContents() {
    if (typeof ui.dialog.close === 'function') ui.dialog.close();
    else { ui.dialog.hidden = true; ui.dialog.removeAttribute('open'); }
  }

  function changeFont(delta) {
    const size = Math.min(26, Math.max(18, state.fontSize + delta));
    if (size === state.fontSize) return;
    const anchor = currentAnchor();
    state.fontSize = size;
    document.documentElement.style.setProperty('--reading-size', `${size}px`);
    state.dirty = true;
    if (state.readerOpen) {
      paginate();
      state.index = pageForAnchor(anchor);
      render();
    }
    saveState();
  }

  function reflow() {
    state.dirty = true;
    if (!state.readerOpen) return;
    const anchor = currentAnchor();
    paginate();
    state.index = pageForAnchor(anchor);
    render();
  }

  function verifyIntegrity() {
    if (!state.pages.length) return { ok: false, reason: 'not-paginated' };
    const reconstructed = book.sections.map((section) => section.paragraphs.map(() => ''));
    const offsets = book.sections.map((section) => section.paragraphs.map(() => 0));
    let fragments = 0;
    for (const page of state.pages) {
      for (const fragment of page.fragments) {
        const sectionIndex = page.sectionIndex;
        const paragraphIndex = fragment.paragraphIndex;
        if (fragment.start !== offsets[sectionIndex][paragraphIndex] ||
            fragment.text !== book.sections[sectionIndex].paragraphs[paragraphIndex].slice(fragment.start, fragment.end)) {
          return { ok: false, reason: 'fragment-mismatch', sectionIndex, paragraphIndex };
        }
        reconstructed[sectionIndex][paragraphIndex] += fragment.text;
        offsets[sectionIndex][paragraphIndex] = fragment.end;
        fragments += 1;
      }
    }
    for (let s = 0; s < book.sections.length; s += 1) {
      for (let p = 0; p < book.sections[s].paragraphs.length; p += 1) {
        if (reconstructed[s][p] !== book.sections[s].paragraphs[p]) {
          return { ok: false, reason: 'paragraph-mismatch', sectionIndex: s, paragraphIndex: p };
        }
      }
    }
    const paragraphs = [book.author, ...(book.metadata || []), book.title];
    for (const section of book.sections) {
      if (section.title) paragraphs.push(section.title);
      paragraphs.push(...section.paragraphs);
    }
    const sourceMatches = !book.originalParagraphs || JSON.stringify(paragraphs) === JSON.stringify(book.originalParagraphs);
    return { ok: sourceMatches, reason: sourceMatches ? undefined : 'source-sequence-mismatch', pages: state.pages.length, fragments, paragraphs: paragraphs.length };
  }

  function snapshot() {
    const page = state.pages[state.index];
    return {
      pageCount: state.pages.length,
      currentPage: page ? state.index + 1 : 0,
      sectionId: page ? book.sections[page.sectionIndex].id : null,
      fontSize: state.fontSize,
      open: state.readerOpen,
      dirty: state.dirty,
    };
  }

  async function initialize() {
    ui = {
      cover: byId('cover-view'), reader: byId('reader-view'),
      coverTitle: byId('cover-title'), author: byId('cover-author'), metadata: byId('cover-metadata'),
      open: byId('open-book'), coverContents: byId('show-contents'),
      contentsButton: byId('reader-contents'), closeBook: byId('close-book'),
      smaller: byId('text-smaller'), larger: byId('text-larger'),
      runningTitle: byId('chapter-running-title'), position: byId('page-position'),
      progress: byId('reading-progress'), readingPage: byId('reading-page'),
      body: byId('page-body'), heading: byId('page-heading'),
      previous: byId('prev-page'), next: byId('next-page'),
      dialog: byId('contents-dialog'), contentsList: byId('contents-list'),
      contentsClose: byId('contents-close'),
    };
    const missing = Object.entries(ui).filter(([, element]) => !element).map(([name]) => name);
    if (missing.length) throw new Error(`Missing reader elements: ${missing.join(', ')}`);
    if (ui.coverTitle.textContent !== book.title) {
      const colon = book.title.indexOf(':');
      if (colon > 0) {
        const main = document.createElement('span');
        main.className = 'cover-main';
        main.textContent = book.title.slice(0, colon + 1);
        const subtitle = document.createElement('span');
        subtitle.className = 'cover-subtitle';
        subtitle.textContent = book.title.slice(colon + 1);
        ui.coverTitle.replaceChildren(main, subtitle);
      } else {
        ui.coverTitle.textContent = book.title;
      }
    }
    ui.author.textContent = book.author;
    ui.metadata.replaceChildren(...(book.metadata || []).map((text) => {
      const item = document.createElement('span');
      item.textContent = text;
      return item;
    }));
    ui.contentsList.replaceChildren(...book.sections.map((section, sectionIndex) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = section.title || book.title;
      button.dataset.sectionId = section.id;
      button.addEventListener('click', () => {
        state.dialogReturnFocus = null;
        closeContents();
        open(sectionIndex).catch(console.error);
      });
      li.append(button);
      return li;
    }));
    readSavedState();
    document.documentElement.style.setProperty('--reading-size', `${state.fontSize}px`);
    ui.open.addEventListener('click', () => open().catch(console.error));
    ui.coverContents.addEventListener('click', showContents);
    ui.contentsButton.addEventListener('click', showContents);
    ui.closeBook.addEventListener('click', close);
    ui.previous.addEventListener('click', previous);
    ui.next.addEventListener('click', next);
    ui.smaller.addEventListener('click', () => changeFont(-1));
    ui.larger.addEventListener('click', () => changeFont(1));
    ui.contentsClose.addEventListener('click', closeContents);
    ui.dialog.addEventListener('close', () => {
      if (state.dialogReturnFocus && state.dialogReturnFocus.isConnected) state.dialogReturnFocus.focus({ preventScroll: true });
    });
    ui.dialog.addEventListener('click', (event) => {
      if (event.target !== ui.dialog) return;
      const rect = ui.dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeContents();
    });
    document.addEventListener('keydown', (event) => {
      if (!state.readerOpen || ui.dialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
      if (event.key === 'ArrowRight' && next()) event.preventDefault();
      if (event.key === 'ArrowLeft' && previous()) event.preventDefault();
      if (event.key === 'Home') { event.preventDefault(); close(); }
    });
    window.addEventListener('resize', () => {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(reflow, 180);
    });
    window.addEventListener('pagehide', saveState);
    if (document.fonts) {
      await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 3000))]);
      document.fonts.addEventListener('loadingdone', () => {
        clearTimeout(state.resizeTimer);
        state.resizeTimer = setTimeout(reflow, 80);
      });
    }
    document.documentElement.dataset.bookReady = 'true';
  }

  const ready = document.readyState === 'loading'
    ? new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true })).then(initialize)
    : initialize();
  globalThis.bookApp = { next, previous, open, close, showContents, snapshot, verifyIntegrity, ready };
  ready.catch((error) => console.error('Unable to initialize the book reader.', error));
})();
