/* ============================================================
   JelajahJogja — reviews.js
   Ulasan destinasi berbasis Supabase REST API (tanpa supabase-js).
   Semua teks pengguna dirender dengan textContent.
   ============================================================ */

'use strict';

(function () {

  /* ──────────────────────────────────────────────
     1. KONSTANTA
     ────────────────────────────────────────────── */
  const REVIEWED_KEY = 'jelajahjogja_reviewed';
  const FETCH_TIMEOUT_MS = 10000;
  const MAX_REVIEWS = 20;
  const NICKNAME_MIN = 1;
  const NICKNAME_MAX = 30;
  const COMMENT_MIN = 5;
  const COMMENT_MAX = 300;

  let statsReady = false;
  let reviewsAvailable = true;
  let currentDestinationId = null;

  STATE.reviewStats = STATE.reviewStats || {};

  /* ──────────────────────────────────────────────
     2. KONFIGURASI & FETCH
     ────────────────────────────────────────────── */

  /** Mengembalikan konfigurasi Supabase bila tersedia dan terisi. */
  function getConfig() {
    const url = typeof SUPABASE_URL === 'string' ? SUPABASE_URL.trim() : '';
    const key = typeof SUPABASE_PUBLISHABLE_KEY === 'string'
      ? SUPABASE_PUBLISHABLE_KEY.trim()
      : '';
    if (!url || !key) return null;
    return { url, key };
  }

  /**
   * Memanggil Supabase REST dengan header apikey (bukan Authorization Bearer).
   * Setiap permintaan dibatasi AbortController selama 10 detik.
   * @param {string} path
   * @param {Object} options
   * @returns {Promise<Response>}
   */
  async function supabaseFetch(path, options) {
    const config = getConfig();
    if (!config) throw new Error('Konfigurasi Supabase kosong.');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(`${config.url}/rest/v1/${path}`, {
        method: options && options.method ? options.method : 'GET',
        headers: {
          apikey: config.key,
          'Content-Type': 'application/json',
          ...(options && options.headers ? options.headers : {}),
        },
        body: options && options.body ? options.body : undefined,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ──────────────────────────────────────────────
     3. STATISTIK ULASAN
     ────────────────────────────────────────────── */

  function formatStats(stats) {
    if (!stats || !stats.count) return 'Belum ada ulasan';
    const average = (stats.sum / stats.count).toFixed(1).replace('.', ',');
    return `${average} (${stats.count} ulasan)`;
  }

  async function loadReviewStats() {
    if (!getConfig()) {
      markUnavailable();
      return;
    }

    try {
      const response = await supabaseFetch(
        'reviews?select=destination_id,rating&limit=1000'
      );
      const rows = await response.json();
      const stats = {};

      (Array.isArray(rows) ? rows : []).forEach((row) => {
        if (!row || typeof row.destination_id !== 'string') return;
        const rating = Number(row.rating);
        if (!Number.isFinite(rating)) return;
        if (!stats[row.destination_id]) {
          stats[row.destination_id] = { sum: 0, count: 0 };
        }
        stats[row.destination_id].sum += rating;
        stats[row.destination_id].count += 1;
      });

      STATE.reviewStats = stats;
      statsReady = true;
      reviewsAvailable = true;
      updateReviewLabels();
    } catch (error) {
      console.warn('Statistik ulasan tidak dapat dimuat:', error.message);
      markUnavailable();
    }
  }

  /** Menandai ulasan tidak tersedia tanpa menghentikan aplikasi. */
  function markUnavailable() {
    statsReady = true;
    reviewsAvailable = false;
    updateReviewLabels();
    const list = document.getElementById('reviewList');
    if (list && currentDestinationId) {
      list.textContent = 'Ulasan belum tersedia';
    }
    const form = document.getElementById('reviewForm');
    if (form) form.hidden = true;
  }

  /** Memperbarui rating pada kartu sidebar dan modal. */
  function updateReviewLabels() {
    if (!statsReady) return;

    document.querySelectorAll('[data-rating-id]').forEach((el) => {
      const stats = STATE.reviewStats[el.dataset.ratingId];
      el.textContent = formatStats(stats);
      el.classList.toggle('is-empty', !stats || !stats.count);
      el.hidden = false;
    });

    const modalRating = document.getElementById('modalRating');
    if (modalRating && currentDestinationId) {
      modalRating.textContent = formatStats(STATE.reviewStats[currentDestinationId]);
    }

    const modalReviewStats = document.getElementById('modalReviewStats');
    if (modalReviewStats && currentDestinationId) {
      modalReviewStats.textContent = formatStats(STATE.reviewStats[currentDestinationId]);
    }
  }
  window.updateReviewLabels = updateReviewLabels;

  /* ──────────────────────────────────────────────
     4. DAFTAR ULASAN PER DESTINASI
     ────────────────────────────────────────────── */

  function setReviewListMessage(text) {
    const list = document.getElementById('reviewList');
    if (!list) return;
    list.textContent = '';
    const p = document.createElement('p');
    p.className = 'review-list__empty';
    p.textContent = text;
    list.appendChild(p);
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Tanggal tidak tersedia';
    return date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function renderReviewList(rows) {
    const list = document.getElementById('reviewList');
    if (!list) return;
    list.textContent = '';

    if (!Array.isArray(rows) || rows.length === 0) {
      setReviewListMessage('Belum ada ulasan untuk destinasi ini.');
      return;
    }

    rows.forEach((row) => {
      if (!row) return;

      const item = document.createElement('article');
      item.className = 'review-item';

      const head = document.createElement('div');
      head.className = 'review-item__head';

      const nickname = document.createElement('span');
      nickname.className = 'review-item__nickname';
      nickname.textContent = row.nickname || 'Anonim';

      head.appendChild(nickname);

      if (row.is_sample === true) {
        const sample = document.createElement('span');
        sample.className = 'review-item__sample';
        sample.textContent = 'Contoh';
        head.appendChild(sample);
      }

      const meta = document.createElement('div');
      meta.className = 'review-item__meta';

      const rating = Math.min(5, Math.max(0, Number(row.rating) || 0));
      const stars = document.createElement('span');
      stars.className = 'review-item__stars';
      stars.textContent = '★'.repeat(rating) + '☆'.repeat(5 - rating);
      stars.setAttribute('aria-label', `${rating} dari 5 bintang`);

      const date = document.createElement('span');
      date.className = 'review-item__date';
      date.textContent = formatDate(row.created_at);

      meta.append(stars, date);

      const comment = document.createElement('p');
      comment.className = 'review-item__comment';
      comment.textContent = row.comment || '';

      item.append(head, meta, comment);
      list.appendChild(item);
    });
  }

  async function loadReviewsForDestination(id) {
    if (!reviewsAvailable || !getConfig()) {
      setReviewListMessage('Ulasan belum tersedia');
      return;
    }

    setReviewListMessage('Memuat ulasan…');

    try {
      const query = 'reviews?select=id,nickname,rating,comment,is_sample,created_at'
        + `&destination_id=eq.${encodeURIComponent(id)}`
        + '&order=created_at.desc'
        + `&limit=${MAX_REVIEWS}`;

      const response = await supabaseFetch(query);
      const rows = await response.json();

      if (currentDestinationId !== id) return;
      renderReviewList(rows);
    } catch (error) {
      console.warn('Daftar ulasan tidak dapat dimuat:', error.message);
      if (currentDestinationId === id) {
        setReviewListMessage('Ulasan belum tersedia');
      }
    }
  }

  /* ──────────────────────────────────────────────
     5. PEMBATAS SATU ULASAN PER PERAMBAN
     ────────────────────────────────────────────── */

  /*
   * Pembatas ini hanya ringan: disimpan di localStorage dan dapat
   * dilewati pengguna yang menghapus data peramban atau memakai
   * peramban lain. Bukan pengganti validasi di sisi server.
   */
  function loadReviewedIds() {
    try {
      const raw = localStorage.getItem(REVIEWED_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((id) => typeof id === 'string')
        : [];
    } catch (error) {
      console.warn('Daftar ulasan peramban tidak dapat dibaca:', error.message);
      return [];
    }
  }

  function saveReviewedId(id) {
    try {
      const ids = loadReviewedIds();
      if (!ids.includes(id)) ids.push(id);
      localStorage.setItem(REVIEWED_KEY, JSON.stringify(ids));
    } catch (error) {
      console.warn('Daftar ulasan peramban tidak dapat disimpan:', error.message);
    }
  }

  function hasReviewed(id) {
    return loadReviewedIds().includes(id);
  }

  /* ──────────────────────────────────────────────
     6. FORMULIR ULASAN
     ────────────────────────────────────────────── */

  function getFormElements() {
    return {
      form: document.getElementById('reviewForm'),
      nickname: document.getElementById('reviewNickname'),
      comment: document.getElementById('reviewComment'),
      website: document.getElementById('reviewWebsite'),
      counter: document.getElementById('reviewCounter'),
      status: document.getElementById('reviewStatus'),
      submit: document.getElementById('reviewSubmit'),
      ratingInput: document.getElementById('ratingInput'),
    };
  }

  function setStatus(message, type) {
    const { status } = getFormElements();
    if (!status) return;
    status.textContent = message || '';
    status.className = 'review-form__status';
    if (type) status.classList.add(`is-${type}`);
  }

  function getSelectedRating() {
    const checked = document.querySelector('input[name="rating"]:checked');
    return checked ? Number(checked.value) : 0;
  }

  function updateStarFill() {
    const rating = getSelectedRating();
    document.querySelectorAll('#ratingInput label').forEach((label) => {
      label.classList.toggle('is-filled', Number(label.dataset.value) <= rating);
    });
  }

  function updateCounter() {
    const { comment, counter } = getFormElements();
    if (!counter) return;
    counter.textContent = String(comment ? comment.value.length : 0);
  }

  function setFormEnabled(enabled) {
    const { form, submit } = getFormElements();
    if (!form) return;
    form.querySelectorAll('input, textarea, button').forEach((el) => {
      if (el.id === 'reviewWebsite') return;
      el.disabled = !enabled;
    });
    if (submit) submit.textContent = 'Kirim Ulasan';
  }

  function resetForm() {
    const { form, counter } = getFormElements();
    if (!form) return;
    form.reset();
    if (counter) counter.textContent = '0';
    setStatus('');
    setFormEnabled(true);
    updateStarFill();
  }

  /** Menyesuaikan formulir saat modal dibuka untuk destinasi tertentu. */
  function prepareFormFor(destId) {
    const { form } = getFormElements();
    if (!form) return;

    if (!reviewsAvailable) {
      form.hidden = true;
      return;
    }
    form.hidden = false;
    resetForm();

    if (hasReviewed(destId)) {
      setFormEnabled(false);
      setStatus(
        'Anda sudah mengirim ulasan untuk destinasi ini dari peramban ini.',
        'info'
      );
    }
  }

  function validateForm() {
    const { nickname, comment, website } = getFormElements();
    const nicknameValue = nickname ? nickname.value.trim() : '';
    const commentValue = comment ? comment.value.trim() : '';
    const rating = getSelectedRating();

    if (website && website.value.trim() !== '') {
      return { ok: false, message: 'Ulasan tidak dapat dikirim. Silakan coba lagi.' };
    }
    if (nicknameValue.length < NICKNAME_MIN || nicknameValue.length > NICKNAME_MAX) {
      return { ok: false, message: 'Nama panggilan harus 1–30 karakter.' };
    }
    if (!rating || rating < 1 || rating > 5) {
      return { ok: false, message: 'Pilih rating 1 sampai 5 bintang.' };
    }
    if (commentValue.length < COMMENT_MIN || commentValue.length > COMMENT_MAX) {
      return { ok: false, message: 'Komentar harus 5–300 karakter.' };
    }

    return {
      ok: true,
      data: {
        nickname: nicknameValue,
        rating,
        comment: commentValue,
      },
    };
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!currentDestinationId || !reviewsAvailable) {
      setStatus('Ulasan belum tersedia', 'error');
      return;
    }

    if (hasReviewed(currentDestinationId)) {
      setStatus('Anda sudah mengirim ulasan untuk destinasi ini dari peramban ini.', 'info');
      setFormEnabled(false);
      return;
    }

    const result = validateForm();
    if (!result.ok) {
      setStatus(result.message, 'error');
      return;
    }

    const { submit } = getFormElements();
    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Mengirim…';
    }
    setStatus('');

    const destinationId = currentDestinationId;
    try {
      await supabaseFetch('reviews', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          destination_id: destinationId,
          nickname: result.data.nickname,
          rating: result.data.rating,
          comment: result.data.comment,
          is_sample: false,
        }),
      });

      saveReviewedId(destinationId);
      setStatus('Ulasan berhasil dikirim.', 'success');
      resetForm();
      setFormEnabled(false);
      setStatus('Ulasan berhasil dikirim.', 'success');

      await Promise.all([
        loadReviewStats(),
        loadReviewsForDestination(destinationId),
      ]);
    } catch (error) {
      console.warn('Ulasan gagal dikirim:', error.message);
      setStatus('Ulasan gagal dikirim. Silakan coba lagi nanti.', 'error');
      if (submit) {
        submit.disabled = false;
        submit.textContent = 'Kirim Ulasan';
      }
    }
  }

  function bindForm() {
    const { form, comment, ratingInput } = getFormElements();
    if (!form) return;

    form.addEventListener('submit', handleSubmit);

    if (comment) {
      comment.addEventListener('input', updateCounter);
    }
    if (ratingInput) {
      ratingInput.addEventListener('change', updateStarFill);
    }
  }

  /* ──────────────────────────────────────────────
     7. TITIK PENGAIT MODAL
     ────────────────────────────────────────────── */
  window.updateModalReviews = function (dest) {
    if (!dest) return;
    currentDestinationId = dest.id;

    const ratingEl = document.getElementById('modalRating');
    if (ratingEl) {
      ratingEl.textContent = statsReady
        ? formatStats(STATE.reviewStats[dest.id])
        : 'Memuat ulasan…';
    }

    const summaryEl = document.getElementById('modalReviewStats');
    if (summaryEl) {
      summaryEl.textContent = statsReady
        ? formatStats(STATE.reviewStats[dest.id])
        : 'Memuat ulasan…';
    }

    prepareFormFor(dest.id);

    if (!reviewsAvailable) {
      setReviewListMessage('Ulasan belum tersedia');
      return;
    }
    loadReviewsForDestination(dest.id);
  };

  /* ──────────────────────────────────────────────
     8. INISIALISASI
     ────────────────────────────────────────────── */
  function init() {
    bindForm();
    updateCounter();
    loadReviewStats();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
