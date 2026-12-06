/* ============================================================
   JelajahJogja — search-suggest.js
   Saran pencarian destinasi dengan pola combobox/listbox.
   Pemfilteran daftar tetap dilakukan oleh script.js.
   ============================================================ */

'use strict';

(function () {

  const MAX_SUGGESTIONS = 6;

  let input = null;
  let searchBox = null;
  let list = null;
  let liveRegion = null;
  let currentItems = [];
  let activeIndex = -1;

  /* ──────────────────────────────────────────────
     1. NORMALISASI & LEVENSHTEIN
     ────────────────────────────────────────────── */

  /**
   * Menormalkan teks: huruf kecil, tanpa diakritik dan tanda baca.
   * @param {string} value
   * @returns {string}
   */
  function normalizeText(value) {
    return String(value == null ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Mengabaikan awalan "desa wisata" saat mencocokkan. */
  function stripDesaWisata(text) {
    return text.replace(/^desa wisata\s+/, '').trim();
  }

  /** Query efektif; tetap utuh bila hanya berisi frasa "desa wisata". */
  function getEffectiveQuery(value) {
    const normalized = normalizeText(value);
    return stripDesaWisata(normalized) || normalized;
  }

  /**
   * Menghitung jarak Levenshtein dua kata secara sederhana.
   * @param {string} a
   * @param {string} b
   * @returns {number}
   */
  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    let previous = [];
    for (let j = 0; j <= b.length; j += 1) previous[j] = j;

    for (let i = 1; i <= a.length; i += 1) {
      const current = [i];
      for (let j = 1; j <= b.length; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        current[j] = Math.min(
          current[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + cost
        );
      }
      previous = current;
    }

    return previous[b.length];
  }

  /* ──────────────────────────────────────────────
     2. PENCARIAN SARAN
     ────────────────────────────────────────────── */

  /**
   * Menyusun saran berurutan: awalan, mengandung, lalu fuzzy.
   * @param {string} rawQuery
   * @returns {Object}
   */
  function buildSuggestions(rawQuery) {
    const destinations = typeof STATE !== 'undefined' && Array.isArray(STATE.allDestinations)
      ? STATE.allDestinations
      : [];
    const query = getEffectiveQuery(rawQuery);
    const tokens = query.split(' ').filter(Boolean);
    const prefix = [];
    const contains = [];
    const fuzzy = [];

    if (!query) {
      return { query: String(rawQuery || '').trim(), items: [], fuzzyOnly: false };
    }

    destinations.forEach((dest) => {
      const name = dest && dest.name ? String(dest.name) : '';
      if (!name) return;

      const fullName = normalizeText(name);
      const strippedName = stripDesaWisata(fullName);
      const candidates = strippedName === fullName ? [fullName] : [strippedName, fullName];
      const fullWords = fullName.split(' ').filter(Boolean);

      const prefixPosition = candidates.some((candidate) => candidate.startsWith(query));
      if (prefixPosition) {
        prefix.push({ dest, position: 0, distance: 0 });
        return;
      }

      let position = -1;
      candidates.forEach((candidate) => {
        const found = candidate.indexOf(query);
        if (found >= 0 && (position < 0 || found < position)) position = found;
      });
      if (position >= 0) {
        contains.push({ dest, position, distance: 0 });
        return;
      }

      let isFuzzy = tokens.length > 0;
      let worstDistance = 0;

      for (const token of tokens) {
        const limit = token.length >= 5 ? 2 : token.length >= 3 ? 1 : 0;
        if (limit === 0) {
          isFuzzy = false;
          break;
        }

        let bestDistance = Infinity;
        fullWords.forEach((word) => {
          if (Math.abs(word.length - token.length) > limit) return;
          const distance = levenshtein(token, word);
          if (distance < bestDistance) bestDistance = distance;
        });

        if (bestDistance > limit) {
          isFuzzy = false;
          break;
        }
        worstDistance = Math.max(worstDistance, bestDistance);
      }

      if (isFuzzy) {
        fuzzy.push({ dest, position: 0, distance: worstDistance });
      }
    });

    prefix.sort((a, b) => a.dest.name.localeCompare(b.dest.name, 'id'));
    contains.sort((a, b) => a.position - b.position || a.dest.name.localeCompare(b.dest.name, 'id'));
    fuzzy.sort((a, b) => a.distance - b.distance || a.dest.name.localeCompare(b.dest.name, 'id'));

    const fuzzyOnly = prefix.length === 0 && contains.length === 0 && fuzzy.length > 0;
    const items = [...prefix, ...contains, ...fuzzy]
      .slice(0, MAX_SUGGESTIONS)
      .map((entry) => entry.dest);

    return { query: String(rawQuery || '').trim(), items, fuzzyOnly };
  }

  /* ──────────────────────────────────────────────
     3. RENDER SARAN
     ────────────────────────────────────────────── */

  /**
   * Menambahkan nama dengan bagian yang cocok disorot memakai elemen mark.
   * @param {HTMLElement} container
   * @param {string} name
   * @param {string} normalizedQuery
   */
  function appendHighlightedName(container, name, normalizedQuery) {
    const tokens = normalizedQuery.split(' ').filter(Boolean);
    const wordPattern = /\S+/g;
    let cursor = 0;
    let match;

    while ((match = wordPattern.exec(name)) !== null) {
      const word = match[0];
      const normalizedWord = normalizeText(word);
      const isMatch = tokens.some((token) => {
        if (!token) return false;
        if (normalizedWord.startsWith(token) || normalizedWord.includes(token)) return true;
        const limit = token.length >= 5 ? 2 : token.length >= 3 ? 1 : 0;
        if (limit === 0) return false;
        return Math.abs(normalizedWord.length - token.length) <= limit
          && levenshtein(token, normalizedWord) <= limit;
      });

      if (match.index > cursor) {
        container.appendChild(document.createTextNode(name.slice(cursor, match.index)));
      }

      if (isMatch) {
        const mark = document.createElement('mark');
        mark.textContent = word;
        container.appendChild(mark);
      } else {
        container.appendChild(document.createTextNode(word));
      }
      cursor = match.index + word.length;
    }

    if (cursor < name.length) {
      container.appendChild(document.createTextNode(name.slice(cursor)));
    }
  }

  function setExpanded(expanded) {
    if (input) input.setAttribute('aria-expanded', String(expanded));
  }

  function setActiveDescendant(id) {
    if (input) input.setAttribute('aria-activedescendant', id || '');
  }

  function clearActive() {
    activeIndex = -1;
    setActiveDescendant('');
  }

  function announce(message) {
    if (liveRegion) liveRegion.textContent = message;
  }

  function closeSuggestions() {
    if (list) {
      list.hidden = true;
      list.textContent = '';
    }
    currentItems = [];
    clearActive();
    setExpanded(false);
  }

  function renderSuggestions(result) {
    if (!list) return;

    list.textContent = '';
    currentItems = result.items;
    clearActive();

    if (!result.query || result.query.length === 0) {
      closeSuggestions();
      announce('');
      return;
    }

    if (result.items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'search-suggest__empty';
      empty.textContent = `Tidak ada destinasi yang cocok dengan ${result.query}`;
      list.appendChild(empty);
      list.hidden = false;
      setExpanded(true);
      announce('Tidak ada saran destinasi');
      return;
    }

    if (result.fuzzyOnly) {
      const heading = document.createElement('p');
      heading.className = 'search-suggest__heading';
      heading.textContent = 'Mungkin maksud Anda';
      list.appendChild(heading);
    }

    result.items.forEach((dest, index) => {
      const option = document.createElement('div');
      option.className = 'search-suggest__option';
      option.id = `searchSuggestOption${index}`;
      option.dataset.id = dest.id;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');

      const name = document.createElement('span');
      name.className = 'search-suggest__name';
      appendHighlightedName(name, dest.name, getEffectiveQuery(result.query));

      const meta = document.createElement('span');
      meta.className = 'search-suggest__meta';
      meta.textContent = `${dest.region} · ${dest.category}`;

      option.append(name, meta);
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => selectSuggestion(index));
      list.appendChild(option);
    });

    list.hidden = false;
    setExpanded(true);
    announce(`${result.items.length} saran tersedia`);
  }

  function updateSuggestions() {
    if (!input) return;
    const value = input.value;
    if (!getEffectiveQuery(value)) {
      closeSuggestions();
      announce('');
      return;
    }
    renderSuggestions(buildSuggestions(value));
  }

  /* ──────────────────────────────────────────────
     4. SOROTAN & PEMILIHAN
     ────────────────────────────────────────────── */

  function setActiveIndex(index) {
    if (!list) return;
    const options = [...list.querySelectorAll('.search-suggest__option')];
    if (options.length === 0) return;

    activeIndex = ((index % options.length) + options.length) % options.length;
    options.forEach((option, i) => {
      const isActive = i === activeIndex;
      option.classList.toggle('is-active', isActive);
      option.setAttribute('aria-selected', String(isActive));
    });

    const active = options[activeIndex];
    setActiveDescendant(active.id);
    active.scrollIntoView({ block: 'nearest' });
  }

  function selectSuggestion(index) {
    const dest = currentItems[index];
    if (!dest || !input) return;

    input.value = dest.name;
    if (typeof STATE !== 'undefined') STATE.filters.search = dest.name;

    const clearButton = document.getElementById('searchClear');
    if (clearButton) clearButton.hidden = false;

    closeSuggestions();

    if (typeof applyFilters === 'function') applyFilters();
    if (typeof scrollToSection === 'function') scrollToSection('peta');
    if (typeof setActiveDestination === 'function') setActiveDestination(dest.id);
  }

  /* ──────────────────────────────────────────────
     5. EVENT KEYBOARD & FOKUS
     ────────────────────────────────────────────── */

  function handleKeyDown(event) {
    const isOpen = list && !list.hidden;

    if (event.key === 'ArrowDown') {
      if (!isOpen) updateSuggestions();
      if (list && !list.hidden) {
        event.preventDefault();
        setActiveIndex(activeIndex < 0 ? 0 : activeIndex + 1);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      if (!isOpen) return;
      event.preventDefault();
      setActiveIndex(activeIndex < 0 ? currentItems.length - 1 : activeIndex - 1);
      return;
    }

    if (event.key === 'Enter') {
      if (isOpen && activeIndex >= 0) {
        event.preventDefault();
        selectSuggestion(activeIndex);
      }
      return;
    }

    if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        closeSuggestions();
      }
    }
  }

  function bindEvents() {
    input.addEventListener('input', updateSuggestions);
    input.addEventListener('keydown', handleKeyDown);

    const clearButton = document.getElementById('searchClear');
    if (clearButton) {
      clearButton.addEventListener('click', () => {
        closeSuggestions();
        announce('');
      });
    }

    input.addEventListener('focus', () => {
      if (input.value && getEffectiveQuery(input.value)) {
        updateSuggestions();
      }
    });

    input.addEventListener('blur', () => {
      window.setTimeout(() => {
        if (document.activeElement !== input && list && !list.contains(document.activeElement)) {
          closeSuggestions();
        }
      }, 120);
    });

    document.addEventListener('click', (event) => {
      if (searchBox && !searchBox.contains(event.target)) closeSuggestions();
    });
  }

  /* ──────────────────────────────────────────────
     6. INISIALISASI
     ────────────────────────────────────────────── */

  function init() {
    input = document.getElementById('searchInput');
    searchBox = input ? input.closest('.search-box') : null;
    if (!input || !searchBox) return;

    list = document.createElement('div');
    list.id = 'searchSuggestList';
    list.className = 'search-suggest';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Saran destinasi wisata');
    list.hidden = true;

    liveRegion = document.createElement('div');
    liveRegion.className = 'search-suggest__live';
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    liveRegion.setAttribute('aria-atomic', 'true');

    searchBox.append(list, liveRegion);

    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('aria-activedescendant', '');

    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
