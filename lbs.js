/* ============================================================
   JelajahJogja — lbs.js
   Fitur Location-Based Service: lokasi pengguna, jarak,
   filter radius, urutan terdekat, rute OSRM, dan catatan privasi.
   ============================================================ */

'use strict';

(function () {

  /* ──────────────────────────────────────────────
     1. KONSTANTA & STATE LOKAL
     ────────────────────────────────────────────── */
  const EARTH_RADIUS_M = 6371008.8;
  const LOCATION_OPTIONS = {
    enableHighAccuracy: true,
    timeout: 15000,
    maximumAge: 0,
  };
  const ROUTE_TIMEOUT_MS = 15000;

  let userMarker = null;
  let userCircle = null;
  let routeControl = null;
  let routeTimer = null;
  let locatePromise = null;
  let isLocating = false;

  /* State kontrol LBS. Disimpan terpisah dari objek destinasi. */
  STATE.distances = STATE.distances || {};
  STATE.nearestIds = STATE.nearestIds || [];
  STATE.lbs = STATE.lbs || { sortNearest: false, radiusAll: true, radiusKm: null };

  /* ──────────────────────────────────────────────
     2. UTILITAS JARAK
     ────────────────────────────────────────────── */

  /**
   * Menghitung jarak great-circle dua koordinat dalam meter.
   * @param {number} lat1
   * @param {number} lon1
   * @param {number} lat2
   * @param {number} lon2
   * @returns {number} jarak dalam meter
   */
  function haversine(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /**
   * Memformat jarak: di bawah 1000 m dalam meter bulat, sisanya km satu desimal.
   * @param {number} meters
   * @returns {string}
   */
  function formatDistance(meters) {
    if (typeof meters !== 'number' || !isFinite(meters)) return '';
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
  }

  /* Ekspos untuk pengujian manual di konsol. */
  window.haversine = haversine;

  /* ──────────────────────────────────────────────
     3. PESAN DI HALAMAN
     ────────────────────────────────────────────── */
  function showStatus(message, type) {
    const el = document.getElementById('mapStatus');
    if (!el) return;
    el.textContent = message;
    el.className = 'map-status is-visible';
    if (type) el.classList.add(`is-${type}`);
  }

  function hideStatus() {
    const el = document.getElementById('mapStatus');
    if (!el) return;
    el.textContent = '';
    el.className = 'map-status';
  }

  /* ──────────────────────────────────────────────
     4. LOKASI PENGGUNA
     ────────────────────────────────────────────── */

  /** Memeriksa dukungan geolocation dan konteks aman. */
  function checkGeolocationSupport() {
    if (!window.isSecureContext || !navigator.geolocation) {
      showStatus(
        'Lokasi hanya dapat diminta melalui halaman https atau http://localhost, bukan file://.',
        'error'
      );
      return false;
    }
    return true;
  }

  /**
   * Meminta lokasi sekali (bukan watchPosition).
   * @returns {Promise<Object>} objek lokasi STATE.userLocation
   */
  function requestLocation() {
    if (locatePromise) return locatePromise;
    if (!checkGeolocationSupport()) return Promise.reject(new Error('unsupported'));

    const btn = document.getElementById('locateBtn');
    isLocating = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-loading');
    }
    showStatus('Mengambil lokasi Anda. Mohon tunggu…', 'info');

    locatePromise = new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          locatePromise = null;
          isLocating = false;
          if (btn) {
            btn.disabled = false;
            btn.classList.remove('is-loading');
          }
          handleLocationSuccess(position);
          resolve(STATE.userLocation);
        },
        (error) => {
          locatePromise = null;
          isLocating = false;
          if (btn) {
            btn.disabled = false;
            btn.classList.remove('is-loading');
          }
          handleLocationError(error);
          reject(error);
        },
        LOCATION_OPTIONS
      );
    });

    return locatePromise;
  }

  /**
   * Menyimpan lokasi dan menggambar marker pengguna + lingkaran akurasi.
   * Pada klik ulang marker dan lingkaran lama diganti, bukan diduplikasi.
   */
  function handleLocationSuccess(position) {
    const { latitude, longitude, accuracy } = position.coords;
    STATE.userLocation = {
      lat: latitude,
      lon: longitude,
      accuracy: typeof accuracy === 'number' ? accuracy : 0,
      timestamp: Date.now(),
    };

    drawUserLocation(STATE.userLocation);
    computeDistances();
    enableLocationControls();
    updateDistanceUI();
    if (typeof applyFilters === 'function') applyFilters();
    updateDistanceUI();

    const accuracyText = formatDistance(STATE.userLocation.accuracy);
    let message = `Lokasi ditemukan. Akurasi perkiraan ±${accuracyText}.`;
    if (STATE.userLocation.accuracy > 100) {
      message += ' Akurasi rendah, sehingga jarak ke destinasi hanya perkiraan.';
      showStatus(message, 'warning');
    } else {
      showStatus(message, 'success');
    }
  }

  /** Menangani kode error geolocation dengan pesan yang berbeda. */
  function handleLocationError(error) {
    const code = error && error.code;
    if (code === 1) {
      showStatus(
        'Izin lokasi ditolak. Izinkan akses lokasi melalui pengaturan peramban untuk memakai fitur ini.',
        'error'
      );
    } else if (code === 2) {
      showStatus(
        'Posisi tidak tersedia. Pastikan GPS atau layanan lokasi aktif, lalu coba lagi.',
        'error'
      );
    } else if (code === 3) {
      showStatus(
        'Waktu pengambilan lokasi habis. Coba lagi di area dengan sinyal yang lebih baik.',
        'error'
      );
    } else {
      showStatus('Lokasi tidak dapat diambil. Silakan coba lagi.', 'error');
    }
  }

  /** Menggambar (atau memperbarui) marker pengguna dan lingkaran akurasi. */
  function drawUserLocation(location) {
    if (!STATE.map) return;

    if (userMarker) {
      userMarker.remove();
      userMarker = null;
    }
    if (userCircle) {
      userCircle.remove();
      userCircle = null;
    }

    const icon = L.divIcon({
      className: '',
      html: '<div class="user-marker" aria-hidden="true"><span></span></div>',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });

    userMarker = L.marker([location.lat, location.lon], {
      icon,
      keyboard: false,
      zIndexOffset: 1000,
    }).addTo(STATE.map);
    userMarker.bindTooltip('Lokasi Anda', { direction: 'top', offset: [0, -10] });

    userCircle = L.circle([location.lat, location.lon], {
      radius: Math.max(location.accuracy, 1),
      color: '#0EA5E9',
      weight: 1.5,
      fillColor: '#0EA5E9',
      fillOpacity: 0.12,
    }).addTo(STATE.map);

    STATE.map.fitBounds(userCircle.getBounds(), { padding: [30, 30], maxZoom: 17 });
  }

  /* ──────────────────────────────────────────────
     5. JARAK & FILTER LOKASI
     ────────────────────────────────────────────── */

  /** Menghitung jarak semua destinasi dan tiga terdekat. */
  function computeDistances() {
    const loc = STATE.userLocation;
    STATE.distances = {};
    if (!loc) {
      STATE.nearestIds = [];
      return;
    }

    STATE.allDestinations.forEach((dest) => {
      if (typeof dest.latitude === 'number' && typeof dest.longitude === 'number') {
        STATE.distances[dest.id] = haversine(
          loc.lat, loc.lon, dest.latitude, dest.longitude
        );
      }
    });

    STATE.nearestIds = Object.keys(STATE.distances)
      .sort((a, b) => STATE.distances[a] - STATE.distances[b])
      .slice(0, 3);
  }

  /** Memperbarui label jarak dan lencana "Terdekat" di seluruh UI. */
  function updateDistanceUI() {
    document.querySelectorAll('[data-distance-id]').forEach((el) => {
      const meters = STATE.distances[el.dataset.distanceId];
      if (typeof meters === 'number') {
        el.textContent = `${formatDistance(meters)} dari Anda`;
        el.hidden = false;
      } else {
        el.textContent = '';
        el.hidden = true;
      }
    });

    document.querySelectorAll('[data-nearest-id]').forEach((el) => {
      el.hidden = !STATE.nearestIds.includes(el.dataset.nearestId);
    });
  }
  window.updateDistanceUI = updateDistanceUI;

  /**
   * Titik pengait applyFilters: filter radius dan urutan terdekat.
   * @param {Array} list
   * @returns {Array}
   */
  function applyLbsFilters(list) {
    let result = list.slice();
    const lbs = STATE.lbs;

    if (STATE.userLocation && lbs && !lbs.radiusAll && typeof lbs.radiusKm === 'number') {
      const maxMeters = lbs.radiusKm * 1000;
      result = result.filter((dest) => {
        const meters = STATE.distances[dest.id];
        return typeof meters === 'number' && meters <= maxMeters;
      });
    }

    if (STATE.userLocation && lbs && lbs.sortNearest) {
      result.sort((a, b) => {
        const da = STATE.distances[a.id];
        const bd = STATE.distances[b.id];
        return (typeof da === 'number' ? da : Infinity) -
          (typeof bd === 'number' ? bd : Infinity);
      });
    }

    return result;
  }
  window.applyLbsFilters = applyLbsFilters;

  /** Memperbarui jarak di modal detail. */
  function updateModalDistance(dest) {
    const el = document.getElementById('modalDistance');
    if (!el || !dest) return;
    const meters = STATE.distances[dest.id];
    if (typeof meters === 'number') {
      el.textContent = `${formatDistance(meters)} dari Anda`;
      el.hidden = false;
    } else {
      el.textContent = 'Jarak belum tersedia. Tekan "Lokasi Saya" pada peta.';
      el.hidden = false;
    }
  }
  window.updateModalDistance = updateModalDistance;

  /* ──────────────────────────────────────────────
     6. KONTROL FILTER JARAK
     ────────────────────────────────────────────── */

  function getControls() {
    return {
      sortBtn: document.getElementById('sortNearest'),
      range: document.getElementById('radiusRange'),
      allCheck: document.getElementById('radiusAll'),
      valueLabel: document.getElementById('radiusValue'),
      hint: document.getElementById('lbsHint'),
    };
  }

  function enableLocationControls() {
    const { sortBtn, range, allCheck, hint } = getControls();
    if (sortBtn) sortBtn.disabled = false;
    if (allCheck) allCheck.disabled = false;
    if (range) range.disabled = Boolean(allCheck && allCheck.checked);
    if (hint) hint.textContent = 'Filter radius dan urutan memakai lokasi Anda saat ini.';
  }

  function syncRadiusUI() {
    const { range, allCheck, valueLabel } = getControls();
    const all = Boolean(allCheck && allCheck.checked);
    STATE.lbs.radiusAll = all;
    STATE.lbs.radiusKm = all ? null : Number(range ? range.value : 5);
    if (range) range.disabled = all || !STATE.userLocation;
    if (valueLabel) {
      valueLabel.textContent = all ? 'Semua' : `${STATE.lbs.radiusKm} km`;
    }
  }

  /** Mengembalikan kontrol LBS ke keadaan awal (dipanggil Reset Filter). */
  function resetLbsControls() {
    STATE.lbs = { sortNearest: false, radiusAll: true, radiusKm: null };
    const { sortBtn, range, allCheck, valueLabel } = getControls();
    if (sortBtn) {
      sortBtn.classList.remove('is-active');
      sortBtn.setAttribute('aria-pressed', 'false');
    }
    if (range) range.value = '50';
    if (allCheck) allCheck.checked = true;
    if (valueLabel) valueLabel.textContent = 'Semua';
    syncRadiusUI();
    if (STATE.userLocation) enableLocationControls();
  }
  window.resetLbsControls = resetLbsControls;

  function bindFilterControls() {
    const { sortBtn, range, allCheck } = getControls();

    if (sortBtn) {
      sortBtn.addEventListener('click', () => {
        if (!STATE.userLocation) return;
        STATE.lbs.sortNearest = !STATE.lbs.sortNearest;
        sortBtn.classList.toggle('is-active', STATE.lbs.sortNearest);
        sortBtn.setAttribute('aria-pressed', String(STATE.lbs.sortNearest));
        if (typeof applyFilters === 'function') applyFilters();
      });
    }

    if (range) {
      range.addEventListener('input', () => {
        if (!STATE.userLocation) return;
        syncRadiusUI();
        if (typeof applyFilters === 'function') applyFilters();
      });
    }

    if (allCheck) {
      allCheck.addEventListener('change', () => {
        if (!STATE.userLocation) return;
        syncRadiusUI();
        if (typeof applyFilters === 'function') applyFilters();
      });
    }
  }

  /* ──────────────────────────────────────────────
     7. RUTE OSRM
     ────────────────────────────────────────────── */

  function clearRoute() {
    if (routeTimer !== null) {
      clearTimeout(routeTimer);
      routeTimer = null;
    }
    if (routeControl && STATE.map) {
      STATE.map.removeControl(routeControl);
      routeControl = null;
    }
    const summary = document.getElementById('routeSummary');
    if (summary) summary.hidden = true;
  }

  function showRouteSummary(dest, meters, seconds) {
    const summary = document.getElementById('routeSummary');
    const title = document.getElementById('routeSummaryTitle');
    const meta = document.getElementById('routeSummaryMeta');
    if (!summary) return;
    if (title) title.textContent = `Rute ke ${dest.name}`;
    if (meta) {
      const km = (meters / 1000).toFixed(1).replace('.', ',');
      const minutes = Math.max(1, Math.round(seconds / 60));
      meta.textContent = `${km} km · sekitar ${minutes} menit`;
    }
    summary.hidden = false;
    showStatus('Rute ditemukan. Ringkasan rute ditampilkan di atas peta.', 'success');
  }

  function failRoute() {
    if (routeTimer !== null) {
      clearTimeout(routeTimer);
      routeTimer = null;
    }
    if (routeControl && STATE.map) {
      STATE.map.removeControl(routeControl);
      routeControl = null;
    }
    showStatus(
      'Layanan rute sedang tidak tersedia. Anda dapat memakai tombol "Buka di Google Maps" pada detail destinasi.',
      'error'
    );
  }

  /**
   * Menghitung rute dari lokasi pengguna ke destinasi tujuan.
   * @param {Object} dest
   */
  function startRoute(dest) {
    clearRoute();

    if (typeof L === 'undefined' || !L.Routing || !L.Routing.control) {
      showStatus(
        'Layanan rute tidak dapat dimuat. Anda masih dapat memakai tombol "Buka di Google Maps".',
        'error'
      );
      return;
    }
    if (!STATE.map || !STATE.userLocation) return;

    try {
      routeControl = L.Routing.control({
        waypoints: [
          L.latLng(STATE.userLocation.lat, STATE.userLocation.lon),
          L.latLng(dest.latitude, dest.longitude),
        ],
        router: L.Routing.osrmv1({
          serviceUrl: 'https://router.project-osrm.org/route/v1',
          profile: 'driving',
        }),
        addWaypoints: false,
        routeWhileDragging: false,
        fitSelectedRoutes: true,
        show: false,
        showAlternatives: false,
        createMarker: function () { return null; },
        lineOptions: {
          styles: [{ color: '#0B7A5C', weight: 6, opacity: 0.85 }],
        },
      }).addTo(STATE.map);

      routeControl.on('routesfound', (event) => {
        if (routeTimer !== null) {
          clearTimeout(routeTimer);
          routeTimer = null;
        }
        const route = event.routes && event.routes[0];
        if (!route || !route.summary) {
          failRoute();
          return;
        }
        showRouteSummary(dest, route.summary.totalDistance || 0, route.summary.totalTime || 0);
      });

      routeControl.on('routingerror', failRoute);

      routeTimer = setTimeout(failRoute, ROUTE_TIMEOUT_MS);
      showStatus('Menghitung rute dari lokasi Anda…', 'info');
    } catch (err) {
      console.warn('Rute gagal dibuat:', err);
      failRoute();
    }
  }

  /** Menangani tombol rute di footer modal. */
  async function handleRouteClick() {
    const dest = STATE.allDestinations.find((d) => d.id === STATE.activeId);
    if (!dest) return;

    if (typeof L === 'undefined' || !L.Routing) {
      showStatus(
        'Layanan rute tidak dapat dimuat. Gunakan tombol "Buka di Google Maps".',
        'error'
      );
      return;
    }

    if (!STATE.userLocation) {
      try {
        await requestLocation();
      } catch (err) {
        return;
      }
    }

    if (!STATE.userLocation) return;

    startRoute(dest);
    if (typeof closeModal === 'function') closeModal();
    if (window.innerWidth <= 768) {
      document.getElementById('sidebar')?.classList.remove('is-open');
    }
    const summary = document.getElementById('routeSummary');
    if (summary) summary.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ──────────────────────────────────────────────
     8. PRIVASI
     ────────────────────────────────────────────── */

  function openPrivacy() {
    const overlay = document.getElementById('privacyOverlay');
    if (!overlay) return;
    overlay.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
    setTimeout(() => document.getElementById('privacyClose')?.focus(), 50);
  }

  function closePrivacy() {
    const overlay = document.getElementById('privacyOverlay');
    if (!overlay) return;
    overlay.setAttribute('hidden', '');
    document.body.style.overflow = '';
  }

  function bindPrivacy() {
    document.getElementById('privacyOpen')?.addEventListener('click', openPrivacy);
    document.getElementById('privacyClose')?.addEventListener('click', closePrivacy);
    document.getElementById('privacyOverlay')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closePrivacy();
    });
    document.addEventListener('keydown', (event) => {
      const overlay = document.getElementById('privacyOverlay');
      if (event.key === 'Escape' && overlay && !overlay.hasAttribute('hidden')) {
        closePrivacy();
      }
    });
  }

  /* ──────────────────────────────────────────────
     9. INISIALISASI
     ────────────────────────────────────────────── */

  function init() {
    const locateBtn = document.getElementById('locateBtn');
    if (locateBtn) {
      locateBtn.addEventListener('click', () => {
        requestLocation().catch(() => { /* pesan sudah ditampilkan */ });
      });
    }

    document.getElementById('modalRoute')?.addEventListener('click', handleRouteClick);
    document.getElementById('routeClear')?.addEventListener('click', clearRoute);

    bindFilterControls();
    bindPrivacy();
    resetLbsControls();

    if (!window.isSecureContext || !navigator.geolocation) {
      const hint = document.getElementById('lbsHint');
      if (hint) {
        hint.textContent = 'Fitur lokasi memerlukan https atau http://localhost.';
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
