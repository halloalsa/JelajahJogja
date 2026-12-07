/* ============================================================
   JelajahJogja — script.js
   Sistem Pemetaan Wisata Alternatif & Sentra Kerajinan DIY
   Author: Capstone Project Geospasial
   ============================================================ */

'use strict';

/* ──────────────────────────────────────────────
   1. KONFIGURASI APLIKASI
   ────────────────────────────────────────────── */
const CONFIG = {
  /** Koordinat pusat peta (Yogyakarta) */
  mapCenter: [-7.8, 110.37],
  /** Level zoom awal */
  mapZoom: 10,
  /** Level zoom saat flyTo destinasi tertentu */
  flyZoom: 15,
  /** Path ke file data destinasi */
  dataPath: './data/destinations.json',
  /** URL tile OpenStreetMap */
  osmTileUrl: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  /** Atribusi OpenStreetMap (wajib dicantumkan sesuai ketentuan OSM) */
  osmAttribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors | JelajahJogja',
};

/* ──────────────────────────────────────────────
   2. STATE APLIKASI
   ────────────────────────────────────────────── */
const STATE = {
  allDestinations: [],
  filteredDestinations: [],
  map: null,
  markers: {},
  popup: null,
  popupId: null,
  pendingOpen: null,
  activeId: null,
  filters: { search: '', category: '', region: '', favoriteOnly: false },
  favorites: new Set(),
  heroItems: [],
  heroIndex: 0,
  selectionFilter: 'all',
  recommendedIds: [],
  /** Lokasi pengguna aktif (diisi lbs.js): { lat, lon, accuracy, timestamp }. */
  userLocation: null,
  /** Peta id destinasi ke jarak dalam meter (diisi lbs.js). */
  distances: {},
  /** Tiga id destinasi terdekat (kNN, k = 3). */
  nearestIds: [],
  /** Statistik ulasan per destinasi (diisi reviews.js). */
  reviewStats: {},
};

/* ──────────────────────────────────────────────
   3. MODUL PETA
   ────────────────────────────────────────────── */

/**
 * Menginisialisasi peta Leaflet + tile OSM.
 * Melempar Error jika library Leaflet tidak tersedia.
 */
function initMap() {
  if (typeof L === 'undefined') {
    throw new Error('Leaflet.js belum dimuat. Periksa koneksi internet atau CDN.');
  }

  // Buat instance peta — zoomControl: false agar kita atur posisinya sendiri
  STATE.map = L.map('map', {
    center: CONFIG.mapCenter,
    zoom: CONFIG.mapZoom,
    zoomControl: false,
  });

  // Tile layer OpenStreetMap
  const tileLayer = L.tileLayer(CONFIG.osmTileUrl, {
    attribution: CONFIG.osmAttribution,
    maxZoom: 19,
    // errorTileUrl tidak digunakan agar error tetap silent di tile individual
  });
  tileLayer.addTo(STATE.map);

  // Kontrol zoom di kanan bawah agar tidak bertabrakan dengan sidebar
  L.control.zoom({ position: 'bottomright' }).addTo(STATE.map);

  // Popup bersama untuk semua marker destinasi.
  STATE.popup = L.popup({
    maxWidth: 280,
    minWidth: 220,
    closeButton: true,
    closeOnClick: false,
    autoPan: true,
    offset: [0, -38],
  });
  STATE.popup.on('remove', () => {
    STATE.popupId = null;
  });

  // invalidateSize dipanggil dua kali dengan rAF — memastikan container
  // sudah benar-benar dirender browser sebelum Leaflet mengukur ukurannya.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (STATE.map) STATE.map.invalidateSize();
    });
  });
}

/**
 * Membuat Leaflet DivIcon dengan tampilan teardrop per kategori.
 * @param {string} category
 * @returns {L.DivIcon}
 */
function createMarkerIcon(category) {
  const isWisata = category === 'Wisata Alternatif';
  const colorClass = isWisata ? 'custom-marker--wisata' : 'custom-marker--kerajinan';

  const iconSvg = isWisata
    ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="white"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>`
    : `<svg width="13" height="13" viewBox="0 0 24 24" fill="white"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>`;

  return L.divIcon({
    className: '',
    html: `<div class="custom-marker ${colorClass}"><div class="custom-marker__inner">${iconSvg}</div></div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 36],
    popupAnchor: [0, -38],
  });
}

/**
 * Membuat HTML konten popup Leaflet.
 * @param {Object} dest
 * @returns {string}
 */
function createPopupContent(dest) {
  const badgeClass = dest.category === 'Wisata Alternatif'
    ? 'popup-badge--wisata'
    : 'popup-badge--kerajinan';

  return `
    <div class="popup-content">
      <span class="popup-badge ${badgeClass}">${dest.category}</span>
      <p class="popup-name">${dest.name}</p>
      <p class="popup-region">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" style="display:inline-block;vertical-align:middle;margin-right:3px"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
        ${dest.region}
      </p>
      <button class="popup-btn" onclick="openModalById('${dest.id}')">Lihat Detail</button>
    </div>`.trim();
}

/**
 * Render ulang semua marker di peta. Diabaikan bila peta belum siap.
 * @param {Array} destinations
 */
function renderMarkers(destinations) {
  if (!STATE.map) return;

  // Tutup popup bersama hanya bila destinasi yang terbuka sudah tidak ada
  // di daftar hasil filter; selain itu biarkan tetap terbuka.
  if (STATE.popup && STATE.map.hasLayer(STATE.popup) && STATE.popupId) {
    const stillVisible = destinations.some((d) => d.id === STATE.popupId);
    if (!stillVisible) STATE.map.closePopup(STATE.popup);
  }

  // Hapus marker lama
  Object.values(STATE.markers).forEach((m) => m.remove());
  STATE.markers = {};

  destinations.forEach((dest) => {
    if (!isValidCoordinate(dest.latitude, dest.longitude)) {
      console.warn(`Koordinat tidak valid: ${dest.name}`);
      return;
    }

    const icon = createMarkerIcon(dest.category);
    const marker = L.marker([dest.latitude, dest.longitude], { icon })
      .addTo(STATE.map);

    marker.on('click', () => {
      setActiveDestination(dest.id);
      scrollCardIntoView(dest.id);
    });

    STATE.markers[dest.id] = marker;
  });
}

/**
 * Animasi pindah kamera peta ke koordinat tertentu.
 * @param {number} lat
 * @param {number} lng
 */
function flyToLocation(lat, lng) {
  if (!STATE.map) return;
  const zoom = Math.max(STATE.map.getZoom(), CONFIG.flyZoom);
  STATE.map.flyTo([lat, lng], zoom, { duration: 0.8, easeLinearity: 0.35 });
}

/**
 * Validasi koordinat WGS84 untuk wilayah DIY dan sekitarnya.
 * @param {*} lat
 * @param {*} lng
 * @returns {boolean}
 */
function isValidCoordinate(lat, lng) {
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    lat >= -9 && lat <= -6 &&
    lng >= 108 && lng <= 112
  );
}

/* ──────────────────────────────────────────────
   4. MODUL DATA
   ────────────────────────────────────────────── */

/**
 * Memuat data destinasi dari JSON via Fetch API.
 */
async function loadData() {
  try {
    const response = await fetch(CONFIG.dataPath);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    STATE.allDestinations = data;
    STATE.filteredDestinations = data;

    const sidebarCount = document.getElementById('sidebarCount');
    if (sidebarCount) {
      sidebarCount.textContent = `${data.length} destinasi wisata & kerajinan DIY`;
    }

    populateRegionFilter(data);
    renderMarkers(data);
    renderCards(data);
    updateStats(data);
    hideLoading();
    initLanding(data);

  } catch (error) {
    console.error('Gagal memuat data destinasi:', error);
    showLoadError();
  }
}

/**
 * Menerapkan filter search + kategori + wilayah dan memperbarui UI.
 */
function applyFilters() {
  const { search, category, region, favoriteOnly } = STATE.filters;
  const query = search.toLowerCase().trim();

  STATE.filteredDestinations = STATE.allDestinations.filter((dest) => {
    const matchSearch = !query || dest.name.toLowerCase().includes(query);
    const matchCategory = !category || dest.category === category;
    const matchRegion = !region || dest.region === region;
    const matchFavorite = !favoriteOnly || STATE.favorites.has(dest.id);
    return matchSearch && matchCategory && matchRegion && matchFavorite;
  });

  // Titik pengait LBS: filter radius dan urutan terdekat (lbs.js).
  if (typeof window.applyLbsFilters === 'function') {
    STATE.filteredDestinations = window.applyLbsFilters(STATE.filteredDestinations);
  }

  renderMarkers(STATE.filteredDestinations);
  renderCards(STATE.filteredDestinations);
  updateStats(STATE.filteredDestinations);

  if (STATE.activeId && !STATE.filteredDestinations.find((d) => d.id === STATE.activeId)) {
    STATE.activeId = null;
  }
}

/**
 * Mengisi dropdown filter wilayah secara dinamis (tanpa duplikasi).
 * @param {Array} destinations
 */
function populateRegionFilter(destinations) {
  const regionSelect = document.getElementById('filterRegion');
  const regions = [...new Set(destinations.map((d) => d.region))].sort();
  regions.forEach((region) => {
    const option = document.createElement('option');
    option.value = region;
    option.textContent = region;
    regionSelect.appendChild(option);
  });
}

/* ──────────────────────────────────────────────
   5. MODUL UI
   ────────────────────────────────────────────── */

/**
 * Merender daftar kartu destinasi di sidebar.
 * @param {Array} destinations
 */
function renderCards(destinations) {
  const list = document.getElementById('destinationList');
  const countEl = document.getElementById('listCount');

  countEl.textContent = `${destinations.length} destinasi`;

  // Hapus card lama dan empty state sebelumnya
  list.querySelectorAll('.destination-card, .list-empty').forEach((el) => el.remove());

  if (destinations.length === 0) {
    list.insertAdjacentHTML('beforeend', `
      <div class="list-empty">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <p>Tidak ada destinasi ditemukan.<br>Coba ubah filter atau kata kunci pencarian.</p>
      </div>`);
    return;
  }

  destinations.forEach((dest) => {
    const isActive = dest.id === STATE.activeId;
    const badgeClass = dest.category === 'Wisata Alternatif' ? 'card__badge--wisata' : 'card__badge--kerajinan';
    const badgeLabel = dest.category === 'Wisata Alternatif' ? 'Wisata' : 'Kerajinan';
    const verifiedClass = dest.verification_status === 'Terverifikasi' ? 'card__verification--verified' : 'card__verification--unverified';
    const verifiedIcon = dest.verification_status === 'Terverifikasi'
      ? `<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M20 6 9 17l-5-5"/></svg>`
      : `<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>`;

    list.insertAdjacentHTML('beforeend', `
      <div class="destination-card ${isActive ? 'is-active' : ''}"
           id="card-${dest.id}" data-id="${dest.id}"
           role="listitem" tabindex="0"
           aria-label="${dest.name}, ${dest.region}">
        <div class="card__header">
          <h3 class="card__name">${dest.name}</h3>
          <span class="card__badge ${badgeClass}">${badgeLabel}</span>
        </div>
        <p class="card__region">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
          ${dest.region}
        </p>
        <p class="card__meta">
          <span class="card__distance" data-distance-id="${dest.id}" hidden></span>
          <span class="card__rating" data-rating-id="${dest.id}" hidden></span>
          <span class="card__nearest" data-nearest-id="${dest.id}" hidden>Terdekat</span>
        </p>
        <p class="card__description">${dest.description}</p>
        <span class="card__verification ${verifiedClass}">${verifiedIcon} ${dest.verification_status}</span>
      </div>`);
  });

  // Pasang event listener pada semua card baru
  list.querySelectorAll('.destination-card').forEach((card) => {
    card.addEventListener('click', () => {
      setActiveDestination(card.dataset.id);
      openModalById(card.dataset.id);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
    });
  });

  // Titik pengait label dinamis (jarak & rating) setelah kartu dirender.
  if (typeof window.updateDistanceUI === 'function') window.updateDistanceUI();
  if (typeof window.updateReviewLabels === 'function') window.updateReviewLabels();
}

/**
 * Stub untuk updateStats — stats chip sudah dihapus dari UI.
 * Dipertahankan agar pemanggil tidak perlu diubah.
 */
function updateStats(_destinations) {
  // Stats chip tidak ditampilkan; tidak ada operasi DOM.
}

/**
 * Membuka popup bersama pada destinasi tertentu.
 * @param {string} id
 */
function openDestinationPopup(id) {
  if (!STATE.map || !STATE.popup) return;
  const dest = STATE.allDestinations.find((d) => d.id === id);
  const marker = STATE.markers[id];
  if (!dest || !marker) return;

  STATE.popup
    .setLatLng(marker.getLatLng())
    .setContent(createPopupContent(dest))
    .openOn(STATE.map);
  STATE.popupId = id;
}

/**
 * Menetapkan destinasi aktif: highlight card + marker, flyTo lokasi,
 * lalu buka popup setelah peta berhenti bergerak.
 * @param {string} id
 */
function setActiveDestination(id) {
  // Hapus active state sebelumnya
  const prevCard = document.getElementById(`card-${STATE.activeId}`);
  if (prevCard) prevCard.classList.remove('is-active');

  if (STATE.activeId && STATE.markers[STATE.activeId]) {
    const prevEl = STATE.markers[STATE.activeId].getElement();
    if (prevEl) prevEl.querySelector('.custom-marker')?.classList.remove('is-highlighted');
  }

  STATE.activeId = id;

  // Terapkan active state baru
  const newCard = document.getElementById(`card-${id}`);
  if (newCard) newCard.classList.add('is-active');

  if (STATE.markers[id]) {
    const el = STATE.markers[id].getElement();
    if (el) el.querySelector('.custom-marker')?.classList.add('is-highlighted');
  }

  const marker = STATE.markers[id];
  const dest = STATE.allDestinations.find((d) => d.id === id);
  if (!marker || !dest || !isValidCoordinate(dest.latitude, dest.longitude)) return;

  const targetZoom = Math.max(STATE.map.getZoom(), CONFIG.flyZoom);
  flyToLocation(dest.latitude, dest.longitude);

  // Lepas listener once lama agar tidak menumpuk saat klik beruntun.
  if (STATE.pendingOpen) {
    STATE.map.off('moveend', STATE.pendingOpen);
    STATE.pendingOpen = null;
  }

  // Jika peta sudah di posisi dan zoom tujuan, moveend tidak akan terpicu.
  const atPosition = STATE.map.getCenter().distanceTo(marker.getLatLng()) < 1;
  const atZoom = STATE.map.getZoom() >= targetZoom;
  if (atPosition && atZoom) {
    openDestinationPopup(id);
    return;
  }

  STATE.pendingOpen = () => {
    STATE.map.off('moveend', STATE.pendingOpen);
    STATE.pendingOpen = null;
    openDestinationPopup(id);
  };
  STATE.map.once('moveend', STATE.pendingOpen);

  // Cadangan: pastikan popup terbuka bila moveend tidak terpicu.
  setTimeout(() => {
    if (STATE.map && !STATE.map.hasLayer(STATE.popup)) {
      openDestinationPopup(id);
    }
  }, 1500);
}

/**
 * Scroll card destinasi agar terlihat di daftar sidebar.
 * @param {string} id
 */
function scrollCardIntoView(id) {
  document.getElementById(`card-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/**
 * Membuka modal detail berdasarkan ID destinasi.
 * Bersifat global agar bisa dipanggil dari HTML popup Leaflet.
 * @param {string} id
 */
window.openModalById = function (id) {
  const dest = STATE.allDestinations.find((d) => d.id === id);
  if (!dest) return;
  setActiveDestination(id);
  populateModal(dest);
  openModal();
};

/**
 * Mengisi semua elemen modal dengan data destinasi.
 * @param {Object} dest
 */
function populateModal(dest) {
  const catClass = dest.category === 'Wisata Alternatif' ? 'modal-badge--wisata' : 'modal-badge--kerajinan';
  const verClass = dest.verification_status === 'Terverifikasi' ? 'modal-badge--verified' : 'modal-badge--unverified';

  document.getElementById('modalBadges').innerHTML = `
    <span class="modal-badge ${catClass}">${dest.category}</span>
    <span class="modal-badge ${verClass}">${dest.verification_status}</span>`;

  document.getElementById('modalName').textContent = dest.name;
  document.getElementById('modalRegion').innerHTML = `
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
    ${dest.region}`;

  document.getElementById('modalAddress').textContent = dest.address || 'Alamat belum tersedia.';
  document.getElementById('modalCoords').textContent = isValidCoordinate(dest.latitude, dest.longitude)
    ? `${dest.latitude}, ${dest.longitude}` : 'Koordinat tidak tersedia.';
  document.getElementById('modalDescription').textContent = dest.description || 'Deskripsi belum tersedia.';

  // Helper: tampilkan/sembunyikan section tag list
  function renderTags(sectionId, listId, items) {
    const section = document.getElementById(sectionId);
    const list = document.getElementById(listId);
    if (items && items.length > 0) {
      list.innerHTML = items.map((i) => `<li>${i}</li>`).join('');
      section.style.display = '';
    } else {
      section.style.display = 'none';
    }
  }
  renderTags('modalCraftsSection', 'modalCrafts', dest.crafts);
  renderTags('modalActivitiesSection', 'modalActivities', dest.educational_activities);
  renderTags('modalFacilitiesSection', 'modalFacilities', dest.facilities);

  // Jam operasional
  const hoursRow = document.getElementById('modalHoursRow');
  if (dest.operating_hours) {
    document.getElementById('modalHours').textContent = dest.operating_hours;
    hoursRow.style.display = '';
  } else {
    hoursRow.style.display = 'none';
  }

  // Kontak
  const contactRow = document.getElementById('modalContactRow');
  if (dest.contact) {
    document.getElementById('modalContact').textContent = dest.contact;
    contactRow.style.display = '';
  } else {
    contactRow.style.display = 'none';
  }

  // Sumber & verifikasi
  document.getElementById('modalSource').textContent = dest.source || 'Tidak diketahui';
  const verEl = document.getElementById('modalVerification');
  verEl.textContent = dest.verification_status;
  verEl.className = `modal__verification ${dest.verification_status === 'Terverifikasi' ? 'modal__verification--verified' : 'modal__verification--unverified'
    }`;

  // Tombol Google Maps Direction
  const dirBtn = document.getElementById('modalDirections');
  if (isValidCoordinate(dest.latitude, dest.longitude)) {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${dest.latitude},${dest.longitude}`;
    dirBtn.onclick = () => window.open(url, '_blank', 'noopener,noreferrer');
    dirBtn.disabled = false;
  } else {
    dirBtn.onclick = null;
    dirBtn.disabled = true;
  }

  // Titik pengait modal: jarak dari lokasi pengguna dan ulasan.
  if (typeof window.updateModalDistance === 'function') window.updateModalDistance(dest);
  if (typeof window.updateModalReviews === 'function') window.updateModalReviews(dest);
}

/** Tampilkan overlay modal. */
function openModal() {
  const overlay = document.getElementById('modalOverlay');
  overlay.removeAttribute('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => document.getElementById('modalClose').focus(), 50);
}

/** Tutup overlay modal. */
function closeModal() {
  document.getElementById('modalOverlay').setAttribute('hidden', '');
  document.body.style.overflow = '';
}

/** Sembunyikan spinner loading. */
function hideLoading() {
  document.getElementById('listLoading')?.remove();
}

/** Tampilkan pesan error di sidebar. */
function showLoadError() {
  const list = document.getElementById('destinationList');
  hideLoading();
  list.innerHTML = `
    <div class="list-empty">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
      <p><strong>Gagal memuat data.</strong><br>Pastikan menggunakan Live Server. File JSON tidak dapat dibuka via <code>file://</code>.</p>
    </div>`;
}

/* ──────────────────────────────────────────────
   5b. MODUL LANDING (HERO, DESTINASI PILIHAN, FAVORIT)
   ────────────────────────────────────────────── */

const FAVORITES_KEY = 'jelajahjogja_favorites';
const BOOKMARK_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';
let heroTimer = null;
let heroBgInitialized = false;

/** Cek preferensi gerakan minimal pengguna. */
function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Escape teks agar aman dimasukkan ke HTML/atribut. */
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Helper gambar: mengembalikan jalur gambar destinasi.
 * @param {Object} dest
 * @returns {string}
 */
function getImage(dest) {
  if (!dest) return '';
  return dest.image || `images/${dest.id}.jpg`;
}

/**
 * Fallback gambar: sembunyikan gambar rusak dan tampilkan gradien + ikon pin
 * lewat class CSS pada pembungkusnya.
 * @param {HTMLImageElement} img
 */
function applyImageFallback(img) {
  if (!img) return;
  img.classList.add('is-fallback-image');
  img.removeAttribute('src');
  const holder = img.closest('.photo, .hero__layer');
  if (holder) holder.classList.add('is-fallback');
}

/** Membuat elemen <img> dengan fallback terpasang. */
function createPhotoImg(dest, options = {}) {
  const img = document.createElement('img');
  img.src = getImage(dest);
  img.alt = options.alt != null ? options.alt : `Foto ${dest.name}`;
  img.width = options.width || 800;
  img.height = options.height || 1000;
  img.decoding = 'async';
  if (options.eager) {
    img.loading = 'eager';
    img.fetchPriority = 'high';
  } else {
    img.loading = 'lazy';
  }
  if (options.className) img.className = options.className;
  img.addEventListener('error', () => applyImageFallback(img), { once: true });
  return img;
}

/* ── Favorit ── */
function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      STATE.favorites = new Set(parsed.filter((id) => typeof id === 'string'));
    }
  } catch (err) {
    console.warn('Favorit tidak dapat dimuat:', err);
    STATE.favorites = new Set();
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify([...STATE.favorites]));
  } catch (err) {
    console.warn('Favorit tidak dapat disimpan:', err);
  }
}

function toggleFavorite(id) {
  if (!id) return;
  if (STATE.favorites.has(id)) STATE.favorites.delete(id);
  else STATE.favorites.add(id);
  saveFavorites();
  updateFavoriteUI();
  if (STATE.filters.favoriteOnly) applyFilters();
}

function updateFavoriteUI() {
  const count = STATE.favorites.size;

  document.querySelectorAll('[data-fav-id]').forEach((btn) => {
    const active = STATE.favorites.has(btn.dataset.favId);
    btn.classList.toggle('is-favorite', active);
    btn.setAttribute('aria-pressed', String(active));
    const label = btn.dataset.favLabel || 'destinasi';
    btn.setAttribute('aria-label', active ? `Hapus ${label} dari favorit` : `Simpan ${label} ke favorit`);
  });

  document.querySelectorAll('[data-fav-count]').forEach((el) => {
    el.textContent = String(count);
    el.hidden = count === 0;
  });

  document.querySelectorAll('[data-favorite-filter]').forEach((btn) => {
    btn.classList.toggle('is-active', STATE.filters.favoriteOnly);
    btn.setAttribute('aria-pressed', String(STATE.filters.favoriteOnly));
  });

  const navFav = document.getElementById('navFavBtn');
  if (navFav) navFav.setAttribute('aria-pressed', String(STATE.filters.favoriteOnly));
}

function setFavoriteFilter(on) {
  STATE.filters.favoriteOnly = Boolean(on);
  applyFilters();
  updateFavoriteUI();
}

function toggleFavoriteFilter() {
  setFavoriteFilter(!STATE.filters.favoriteOnly);
}

/* ── Navigasi & gulir ── */
function scrollToSection(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'start' });
}

function closeMobileNav() {
  const toggle = document.getElementById('menuToggle');
  const nav = document.getElementById('primaryNav');
  if (nav) nav.classList.remove('is-open');
  if (toggle) {
    toggle.classList.remove('is-active');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Buka menu navigasi');
  }
}

function openSidebar() {
  closeMobileNav();
  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.add('is-open');
  scrollToSection('peta');
}

function closeSidebar() {
  document.getElementById('sidebar')?.classList.remove('is-open');
}

function resetAllFilters() {
  STATE.filters = { search: '', category: '', region: '', favoriteOnly: false };
  const searchInput = document.getElementById('searchInput');
  const categorySelect = document.getElementById('filterCategory');
  const regionSelect = document.getElementById('filterRegion');
  const searchClear = document.getElementById('searchClear');
  if (searchInput) searchInput.value = '';
  if (categorySelect) categorySelect.value = '';
  if (regionSelect) regionSelect.value = '';
  if (searchClear) searchClear.hidden = true;
  // Titik pengait LBS: kembalikan kontrol jarak ke keadaan awal.
  if (typeof window.resetLbsControls === 'function') window.resetLbsControls();
  applyFilters();
  updateFavoriteUI();
}

function initNavbar() {
  const navbar = document.getElementById('siteNavbar');
  if (!navbar) return;

  const syncNavbar = () => navbar.classList.toggle('is-scrolled', window.scrollY > 40);
  window.addEventListener('scroll', syncNavbar, { passive: true });
  syncNavbar();

  const toggle = document.getElementById('menuToggle');
  const nav = document.getElementById('primaryNav');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      toggle.classList.toggle('is-active', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Tutup menu navigasi' : 'Buka menu navigasi');
    });
    nav.querySelectorAll('a[href^="#"]').forEach((link) => {
      link.addEventListener('click', () => {
        if (window.innerWidth <= 960) closeMobileNav();
      });
    });
  }

  document.getElementById('navSidebarTrigger')?.addEventListener('click', (event) => {
    event.preventDefault();
    openSidebar();
  });

  document.querySelector('.navbar__brand')?.addEventListener('click', () => {
    if (window.innerWidth <= 960) closeMobileNav();
  });
}

function initMapVisibility() {
  const section = document.getElementById('peta');
  if (section && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && STATE.map) STATE.map.invalidateSize();
      });
    }, { threshold: 0.15 });
    observer.observe(section);
  }
  window.addEventListener('resize', () => {
    if (STATE.map) STATE.map.invalidateSize();
  });
}

/* ── Hero ── */
function pickHeroItems(data) {
  const verified = data.filter((d) => d.verification_status === 'Terverifikasi');
  const others = data.filter((d) => d.verification_status !== 'Terverifikasi');
  return [...verified, ...others].slice(0, 10);
}

function createBookmarkButton(dest, className) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.dataset.favId = dest.id;
  btn.dataset.favLabel = dest.name;
  btn.setAttribute('aria-pressed', 'false');
  btn.setAttribute('aria-label', `Simpan ${dest.name} ke favorit`);
  btn.innerHTML = BOOKMARK_SVG;
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleFavorite(dest.id);
  });
  return btn;
}

function createHeroCard(dest, index) {
  const card = document.createElement('article');
  card.className = 'hero-card';
  card.dataset.index = String(index);
  card.dataset.id = dest.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'listitem');
  card.setAttribute('aria-label', `${dest.name}, ${dest.region}`);

  const media = document.createElement('div');
  media.className = 'hero-card__media photo';
  media.appendChild(createPhotoImg(dest, { width: 600, height: 800 }));
  media.appendChild(createBookmarkButton(dest, 'hero-card__bookmark'));

  const dots = document.createElement('div');
  dots.className = 'hero-card__dots';
  dots.innerHTML = '<span></span><span></span><span></span>';
  media.appendChild(dots);

  const info = document.createElement('div');
  info.className = 'hero-card__info';
  const region = document.createElement('p');
  region.className = 'hero-card__region';
  region.textContent = dest.region;
  const name = document.createElement('h3');
  name.className = 'hero-card__name';
  name.textContent = dest.name;
  info.append(region, name);
  media.appendChild(info);

  card.appendChild(media);
  card.addEventListener('click', () => setHeroActive(index));
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setHeroActive(index);
    }
  });
  return card;
}

function renderHero(data) {
  STATE.heroItems = pickHeroItems(data);
  const track = document.getElementById('heroTrack');
  const indicator = document.getElementById('heroIndicator');
  const totalEl = document.getElementById('heroTotal');
  if (!track || !indicator) return;

  track.innerHTML = '';
  indicator.innerHTML = '';

  if (STATE.heroItems.length === 0) {
    updateHeroContent(null);
    return;
  }

  STATE.heroItems.forEach((dest, index) => {
    track.appendChild(createHeroCard(dest, index));
    const dot = document.createElement('span');
    dot.className = 'hero__progress-dot';
    indicator.appendChild(dot);
  });

  if (totalEl) totalEl.textContent = String(STATE.heroItems.length).padStart(2, '0');
  STATE.heroIndex = 0;
  setHeroActive(0, { scroll: false });
  startHeroAutoplay();
}

function updateHeroContent(dest) {
  const regionEl = document.getElementById('heroActiveRegion');
  const nameEl = document.getElementById('heroActiveName');
  const taglineEl = document.getElementById('heroActiveTagline');
  if (!dest) {
    if (regionEl) regionEl.textContent = '';
    if (nameEl) nameEl.textContent = '';
    if (taglineEl) taglineEl.textContent = '';
    return;
  }
  if (regionEl) regionEl.textContent = dest.region || '';
  if (nameEl) nameEl.textContent = dest.name || '';
  if (taglineEl) {
    taglineEl.textContent = dest.tagline
      || (dest.description ? `${dest.description.slice(0, 77).trim()}…` : '');
  }
}

function setHeroBackground(dest) {
  const layers = [...document.querySelectorAll('#heroBackdrop .hero__layer')];
  if (!layers.length || !dest) return;

  if (!heroBgInitialized) {
    const layer = layers[0];
    const img = layer.querySelector('.hero__photo');
    layer.classList.remove('is-fallback');
    if (img) {
      img.classList.remove('is-fallback-image');
      img.onerror = () => applyImageFallback(img);
      img.loading = 'eager';
      img.fetchPriority = 'high';
      img.src = getImage(dest);
      img.alt = '';
    }
    layer.classList.add('is-active');
    heroBgInitialized = true;
    return;
  }

  const active = layers.find((layer) => layer.classList.contains('is-active')) || layers[0];
  const next = layers.find((layer) => layer !== active) || layers[0];
  const img = next.querySelector('.hero__photo');

  next.classList.remove('is-fallback');
  if (img) {
    img.classList.remove('is-fallback-image');
    img.onerror = () => applyImageFallback(img);
    img.loading = 'lazy';
    img.src = getImage(dest);
    img.alt = '';
  }
  next.classList.add('is-active');
  active.classList.remove('is-active');
}

function setHeroActive(index, options = {}) {
  const total = STATE.heroItems.length;
  if (total === 0) return;

  let target = index;
  if (options.wrap) target = ((index % total) + total) % total;
  if (target < 0) target = 0;
  if (target >= total) target = total - 1;

  STATE.heroIndex = target;

  const cards = [...document.querySelectorAll('#heroTrack .hero-card')];
  cards.forEach((card, i) => card.classList.toggle('is-active', i === target));

  const dots = [...document.querySelectorAll('#heroIndicator .hero__progress-dot')];
  dots.forEach((dot, i) => dot.classList.toggle('is-active', i === target));

  const currentEl = document.getElementById('heroCurrent');
  if (currentEl) currentEl.textContent = String(target + 1).padStart(2, '0');

  const dest = STATE.heroItems[target];
  updateHeroContent(dest);
  setHeroBackground(dest);

  if (options.scroll !== false) {
    const viewport = document.querySelector('#heroCarousel .hero__viewport');
    const card = cards[target];
    if (viewport && card) {
      const left = Math.max(0, card.offsetLeft - (viewport.clientWidth - card.offsetWidth) / 2);
      viewport.scrollTo({
        left,
        behavior: prefersReducedMotion() ? 'instant' : 'smooth',
      });
    }
  }
}

function startHeroAutoplay() {
  if (prefersReducedMotion() || STATE.heroItems.length === 0) return;
  stopHeroAutoplay();
  heroTimer = window.setInterval(() => {
    setHeroActive(STATE.heroIndex + 1, { wrap: true });
  }, 6000);
}

function stopHeroAutoplay() {
  if (heroTimer !== null) {
    window.clearInterval(heroTimer);
    heroTimer = null;
  }
}

/* ── Destinasi Pilihan ── */
function getSelectionInterests(data) {
  const set = new Set();
  data.forEach((dest) => {
    if (Array.isArray(dest.interests)) {
      dest.interests.forEach((interest) => {
        if (typeof interest === 'string') set.add(interest);
      });
    }
  });
  return [...set];
}

function renderSelectionChips(data) {
  const wrap = document.getElementById('selectionChips');
  if (!wrap) return;

  const chips = [
    { value: 'all', label: 'Semua' },
    { value: 'Wisata Alternatif', label: 'Wisata Alternatif' },
    { value: 'Sentra Kerajinan Edukatif', label: 'Sentra Kerajinan Edukatif' },
  ];
  getSelectionInterests(data).forEach((name) => {
    chips.push({ value: `interest:${name}`, label: name });
  });

  wrap.innerHTML = '';
  chips.forEach((chip) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip${STATE.selectionFilter === chip.value ? ' is-active' : ''}`;
    btn.dataset.filter = chip.value;
    btn.textContent = chip.label;
    btn.setAttribute('aria-pressed', String(STATE.selectionFilter === chip.value));
    btn.addEventListener('click', () => {
      STATE.selectionFilter = chip.value;
      wrap.querySelectorAll('.chip').forEach((el) => {
        const on = el.dataset.filter === chip.value;
        el.classList.toggle('is-active', on);
        el.setAttribute('aria-pressed', String(on));
      });
      renderSelectionGrid();
    });
    wrap.appendChild(btn);
  });
}

function createSelectionCard(dest) {
  const isWisata = dest.category === 'Wisata Alternatif';
  const card = document.createElement('article');
  card.className = 'selection-card';
  card.tabIndex = 0;
  card.dataset.id = dest.id;
  card.setAttribute('role', 'listitem');
  card.setAttribute('aria-label', `${dest.name}, ${dest.region}`);

  const media = document.createElement('div');
  media.className = 'selection-card__media photo';
  media.appendChild(createPhotoImg(dest, { width: 640, height: 800 }));
  media.appendChild(createBookmarkButton(dest, 'selection-card__bookmark'));

  const overlay = document.createElement('div');
  overlay.className = 'selection-card__overlay';
  const badge = document.createElement('span');
  badge.className = `selection-card__badge ${isWisata ? 'selection-card__badge--wisata' : 'selection-card__badge--kerajinan'}`;
  badge.textContent = isWisata ? 'Wisata' : 'Kerajinan';
  const name = document.createElement('h3');
  name.className = 'selection-card__name';
  name.textContent = dest.name;
  const region = document.createElement('p');
  region.className = 'selection-card__region';
  region.textContent = dest.region;
  const distance = document.createElement('p');
  distance.className = 'selection-card__distance';
  distance.dataset.distanceId = dest.id;
  distance.hidden = true;
  overlay.append(badge, name, region, distance);
  media.appendChild(overlay);

  card.appendChild(media);
  card.addEventListener('click', () => focusDestination(dest.id));
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      focusDestination(dest.id);
    }
  });
  return card;
}

function renderSelectionGrid() {
  const grid = document.getElementById('selectionGrid');
  if (!grid) return;

  const filter = STATE.selectionFilter;
  let items = STATE.allDestinations.filter((dest) => {
    if (filter === 'all') return true;
    if (filter.startsWith('interest:')) {
      const name = filter.slice(9);
      return Array.isArray(dest.interests) && dest.interests.includes(name);
    }
    return dest.category === filter;
  });

  items = items.slice(0, 8);
  grid.innerHTML = '';

  if (items.length === 0) {
    grid.insertAdjacentHTML('beforeend', '<p class="selection__empty">Tidak ada destinasi pada filter ini.</p>');
    return;
  }

  items.forEach((dest) => grid.appendChild(createSelectionCard(dest)));
  updateFavoriteUI();
  if (typeof window.updateDistanceUI === 'function') window.updateDistanceUI();
  if (typeof window.updateReviewLabels === 'function') window.updateReviewLabels();
}

/**
 * Fokus ke destinasi dari kartu/hero: gulir ke peta, aktifkan marker,
 * dan buka modal memakai fungsi yang sudah ada.
 * @param {string} id
 */
function focusDestination(id) {
  const dest = STATE.allDestinations.find((d) => d.id === id);
  if (!dest) return;

  if (!STATE.filteredDestinations.some((d) => d.id === id)) {
    resetAllFilters();
  }

  // Gulir seketika agar posisi peta sudah tepat sebelum scroll dikunci modal.
  document.getElementById('peta')?.scrollIntoView({ behavior: 'instant', block: 'start' });
  window.openModalById(id);
  window.setTimeout(() => {
    if (STATE.map) STATE.map.invalidateSize();
  }, 400);
}
window.focusDestination = focusDestination;

function initLandingStatic() {
  loadFavorites();
  initNavbar();
  initMapVisibility();
  updateFavoriteUI();

  document.getElementById('heroExplore')?.addEventListener('click', () => scrollToSection('peta'));

  document.getElementById('heroViewMap')?.addEventListener('click', () => {
    const dest = STATE.heroItems[STATE.heroIndex];
    if (dest) focusDestination(dest.id);
  });

  document.getElementById('heroPrev')?.addEventListener('click', () => {
    setHeroActive(STATE.heroIndex - 1, { wrap: true });
  });
  document.getElementById('heroNext')?.addEventListener('click', () => {
    setHeroActive(STATE.heroIndex + 1, { wrap: true });
  });

  // Hentikan putar otomatis saat hero keluar dari layar
  const heroSection = document.getElementById('beranda');
  if (heroSection && 'IntersectionObserver' in window) {
    const heroObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) startHeroAutoplay();
        else stopHeroAutoplay();
      });
    }, { threshold: 0.25 });
    heroObserver.observe(heroSection);
  }

  const carousel = document.getElementById('heroCarousel');
  if (carousel) {
    carousel.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setHeroActive(STATE.heroIndex - 1, { wrap: true });
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setHeroActive(STATE.heroIndex + 1, { wrap: true });
      }
    });
    carousel.addEventListener('mouseenter', stopHeroAutoplay);
    carousel.addEventListener('mouseleave', startHeroAutoplay);
    carousel.addEventListener('focusin', stopHeroAutoplay);
    carousel.addEventListener('focusout', (event) => {
      if (!carousel.contains(event.relatedTarget)) startHeroAutoplay();
    });
  }

  document.getElementById('selectionSeeAll')?.addEventListener('click', () => {
    resetAllFilters();
    scrollToSection('peta');
  });

  document.getElementById('favoriteFilter')?.addEventListener('click', toggleFavoriteFilter);
  document.getElementById('navFavBtn')?.addEventListener('click', () => {
    setFavoriteFilter(true);
    openSidebar();
  });
  document.getElementById('navRecommendation')?.addEventListener('click', () => {
    if (typeof window.openRecommendationWizard === 'function') window.openRecommendationWizard();
  });

  if (typeof window.openRecommendationWizard === 'function') {
    const heroBtn = document.getElementById('heroRecommend');
    const navBtn = document.getElementById('navRecommendation');
    if (heroBtn) heroBtn.hidden = false;
    if (navBtn) navBtn.hidden = false;
  }
}

function initLanding(data) {
  renderHero(data);
  renderSelectionChips(data);
  renderSelectionGrid();
  updateFavoriteUI();
}

/* ──────────────────────────────────────────────
   6. MODUL EVENT
   ────────────────────────────────────────────── */

function bindEvents() {
  const searchInput = document.getElementById('searchInput');
  const searchClear = document.getElementById('searchClear');
  let searchScrolled = false;

  searchInput.addEventListener('input', (e) => {
    STATE.filters.search = e.target.value;
    searchClear.hidden = !e.target.value;
    applyFilters();

    const query = e.target.value.trim();
    if (query && !searchScrolled) {
      searchScrolled = true;
      scrollToSection('peta');
    }
    if (!query) searchScrolled = false;
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchClear.hidden = true;
    STATE.filters.search = '';
    searchScrolled = false;
    applyFilters();
    searchInput.focus();
  });

  document.getElementById('filterCategory').addEventListener('change', (e) => {
    STATE.filters.category = e.target.value;
    applyFilters();
  });

  document.getElementById('filterRegion').addEventListener('change', (e) => {
    STATE.filters.region = e.target.value;
    applyFilters();
  });

  document.getElementById('resetFilter').addEventListener('click', () => {
    resetAllFilters();
    searchScrolled = false;
  });

  document.getElementById('modalClose').addEventListener('click', closeModal);

  document.getElementById('modalOverlay').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('modalOverlay').hasAttribute('hidden')) {
      closeModal();
    }
  });

  // Menutup panel sidebar ponsel saat peta diketuk
  document.getElementById('map').addEventListener('click', () => {
    if (window.innerWidth <= 768) closeSidebar();
  });
}

/* ──────────────────────────────────────────────
   7. ENTRY POINT
   ────────────────────────────────────────────── */

function init() {
  // Inisialisasi peta — dibungkus try/catch agar kegagalan CDN
  // tidak menghentikan data loading dan interaksi sidebar.
  try {
    initMap();
  } catch (err) {
    console.error('Inisialisasi peta gagal:', err.message);
    const mapEl = document.getElementById('map');
    if (mapEl) {
      mapEl.classList.add('map--error');
      mapEl.innerHTML = `
        <div class="map-error">
          <svg class="map-error__icon" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          <p class="map-error__text">Peta tidak dapat dimuat.<br>Periksa koneksi internet Anda.</p>
          <button class="btn btn--primary btn--sm" onclick="location.reload()">Coba Lagi</button>
        </div>`;
    }
    // STATE.map tetap null — guard di renderMarkers() & flyToLocation() menangani ini
  }

  initLandingStatic(); // navbar, favorit, observer peta, tombol statis
  bindEvents();        // selalu dijalankan
  loadData();          // selalu dijalankan
}

// Script ini di-load dengan defer, sehingga DOM sudah siap saat dieksekusi.
// Panggil init() langsung — tidak perlu menunggu DOMContentLoaded.
if (document.readyState === 'loading') {
  // Fallback: jika karena alasan tertentu DOM belum siap
  document.addEventListener('DOMContentLoaded', init);
} else {
  // Normal path dengan defer: DOM sudah siap, langsung inisialisasi
  init();
}
