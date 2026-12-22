const AUTH_TOKEN_KEY = 'absen_semarang_token';
let currentUser = null;

const HOME_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>';
const PIN_ICON_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
const COORD_ICON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>';
const POLY_ICON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 22 8.5 18 21 6 21 2 8.5 12 2"/></svg>';

let opdCache = [];
let lokasiCache = [];
let kelolaLokasiList = [];

let currentPage = 1;
let perPage = 25;
let searchQuery = '';

let lokasiPage = 1;
let lokasiPerPage = 25;
let lokasiSearchQuery = '';
let selectedOpd = null;

let masterPage = 1;
let masterPerPage = 25;
let masterSearchQuery = '';

// Maps
let mapKelola = null;
let kelolaLayerGroup = null;
let lokasiMarkersMap = new Map();

let mapModal = null;
let modalDrawGroup = null;
let modalPolyPoints = [];
let editingLokasiId = null;

const navButtons = document.querySelectorAll('.nav-item');
const sections = document.querySelectorAll('.view-section');
const pageTitle = document.getElementById('pageTitle');
const pageBreadcrumb = document.getElementById('pageBreadcrumb');

function isAdmin() {
  return currentUser && currentUser.role === 'admin';
}

function authHeaders(extra = {}) {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  return {
    ...extra,
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showFeedback(el, message, isOk) {
  el.hidden = false;
  el.className = `feedback ${isOk ? 'ok' : 'err'}`;
  el.textContent = message;
}

function isPointInPolygon(lat, lng, coords) {
  let inside = false;
  for (let i = 0, j = coords.length - 1; i < coords.length; j = i++) {
    const xi = coords[i][0];
    const yi = coords[i][1];
    const xj = coords[j][0];
    const yj = coords[j][1];

    const intersect =
      (yi > lng) !== (yj > lng) &&
      lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isInsideLokasi(lat, lng, lok) {
  if (lok.polygon) {
    try {
      if (isPointInPolygon(lat, lng, JSON.parse(lok.polygon))) return true;
    } catch {
      // Abaikan
    }
  }
  if (typeof lok.latitude === 'number' && typeof lok.longitude === 'number' && Number(lok.radius) > 0) {
    return haversineMeters(lat, lng, lok.latitude, lok.longitude) <= Number(lok.radius);
  }
  return false;
}

function switchView(viewName) {
  sections.forEach((sec) => {
    sec.hidden = sec.id !== `view-${viewName}`;
  });

  navButtons.forEach((btn) => {
    const isMatch =
      btn.dataset.view === viewName ||
      (viewName === 'kelola-opd' && btn.dataset.view === 'lokasi-opd');
    btn.classList.toggle('active', isMatch);
  });

  if (viewName === 'lokasi-opd') {
    pageTitle.textContent = 'Lokasi Kerja';
    pageBreadcrumb.innerHTML = `${HOME_ICON_SVG}<span>/ Lokasi Kerja</span>`;
  } else if (viewName === 'kelola-opd' && selectedOpd) {
    pageTitle.textContent = 'Lokasi Kerja';
    pageBreadcrumb.innerHTML = `${HOME_ICON_SVG}<span>/ Lokasi Kerja / ${escapeHtml(selectedOpd.nama)}</span>`;
    initKelolaMap();
    setTimeout(() => mapKelola.invalidateSize(), 100);
  } else if (viewName === 'lokasi-pegawai') {
    pageTitle.textContent = 'Lokasi Per Pegawai';
    pageBreadcrumb.innerHTML = `${HOME_ICON_SVG}<span>/ Lokasi Per Pegawai</span>`;
  } else if (viewName === 'data-opd') {
    pageTitle.textContent = 'Data Master OPD';
    pageBreadcrumb.innerHTML = `${HOME_ICON_SVG}<span>/ Data OPD</span>`;
    renderMasterOpdTable();
  }
}

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

// Modal helpers
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.dataset.close).hidden = true;
  });
});

// --- Fetchers ---
async function fetchOpd() {
  const res = await fetch('/api/opd');
  const json = await res.json();
  opdCache = json.data || [];
  renderOpdList();
  renderMasterOpdTable();
}

async function fetchAllLokasi() {
  const res = await fetch('/api/lokasi');
  const json = await res.json();
  lokasiCache = json.data || [];
}

// --- VIEW 1: List OPD ---
function renderOpdList() {
  const filtered = opdCache.filter(
    (o) =>
      o.nama.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.kode.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  if (currentPage > totalPages) currentPage = totalPages;

  const startIdx = (currentPage - 1) * perPage;
  const endIdx = Math.min(startIdx + perPage, total);
  const pageItems = filtered.slice(startIdx, endIdx);

  document.getElementById('opdRangeInfo').textContent =
    total === 0 ? '0 dari 0 OPD' : `${startIdx + 1}–${endIdx} dari ${total} OPD`;

  const container = document.getElementById('opdListContainer');
  if (pageItems.length === 0) {
    container.innerHTML = '<p class="muted-sm" style="padding: 16px 0;">Tidak ada OPD yang cocok.</p>';
  } else {
    container.innerHTML = pageItems
      .map((opd) => {
        const initial = (opd.nama || '?').charAt(0).toUpperCase();
        return `
          <div class="opd-row">
            <div class="opd-left">
              <div class="opd-initial">${escapeHtml(initial)}</div>
              <div>
                <div class="opd-name">${escapeHtml(opd.nama)}</div>
                <div class="opd-meta">Kode: ${escapeHtml(opd.kode)} &bull; ${opd.jumlah_lokasi || 0} Lokasi</div>
              </div>
            </div>
            <button type="button" class="btn-blue btn-kelola" data-id="${opd.id}">${isAdmin() ? 'Kelola' : 'Lihat'}</button>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('.btn-kelola').forEach((btn) => {
      btn.addEventListener('click', () => openKelolaOpd(Number(btn.dataset.id)));
    });
  }

  renderPaginationButtons('opdPagination', currentPage, totalPages, (p) => {
    currentPage = p;
    renderOpdList();
  });
}

function renderPaginationButtons(containerId, activePage, totalPages, onPageChange) {
  const pagEl = document.getElementById(containerId);
  pagEl.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'page-btn';
  prevBtn.textContent = '<';
  prevBtn.disabled = activePage <= 1;
  prevBtn.addEventListener('click', () => onPageChange(activePage - 1));
  pagEl.appendChild(prevBtn);

  const pagesToShow = [];
  if (totalPages <= 7) {
    for (let p = 1; p <= totalPages; p++) pagesToShow.push(p);
  } else {
    pagesToShow.push(1);
    if (activePage > 3) pagesToShow.push('...');
    const start = Math.max(2, activePage - 1);
    const end = Math.min(totalPages - 1, activePage + 1);
    for (let p = start; p <= end; p++) pagesToShow.push(p);
    if (activePage < totalPages - 2) pagesToShow.push('...');
    pagesToShow.push(totalPages);
  }

  for (const item of pagesToShow) {
    if (item === '...') {
      const span = document.createElement('span');
      span.className = 'page-ellipsis';
      span.textContent = '...';
      span.style.padding = '0 6px';
      span.style.color = '#64748b';
      pagEl.appendChild(span);
      continue;
    }
    const pBtn = document.createElement('button');
    pBtn.className = `page-btn ${item === activePage ? 'active' : ''}`;
    pBtn.textContent = String(item);
    pBtn.addEventListener('click', () => onPageChange(item));
    pagEl.appendChild(pBtn);
  }

  const nextBtn = document.createElement('button');
  nextBtn.className = 'page-btn';
  nextBtn.textContent = '>';
  nextBtn.disabled = activePage >= totalPages;
  nextBtn.addEventListener('click', () => onPageChange(activePage + 1));
  pagEl.appendChild(nextBtn);
}

document.getElementById('searchOpd').addEventListener('input', (e) => {
  searchQuery = e.target.value;
  currentPage = 1;
  renderOpdList();
});

document.getElementById('perPageSelect').addEventListener('change', (e) => {
  perPage = Number(e.target.value);
  currentPage = 1;
  renderOpdList();
});

// Tambah OPD via Modal
document.getElementById('btnOpenTambahOpd').addEventListener('click', () => {
  document.getElementById('modalOpdFeedback').hidden = true;
  document.getElementById('formModalOpd').reset();
  document.getElementById('modalTambahOpd').hidden = false;
});

document.getElementById('formModalOpd').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fb = document.getElementById('modalOpdFeedback');
  try {
    const res = await fetch('/api/opd', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        kode: document.getElementById('modalOpdKode').value.trim(),
        nama: document.getElementById('modalOpdNama').value.trim()
      })
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Server error (${res.status}): ${text}`);
    }
    if (!json.ok) {
      showFeedback(fb, json.message, false);
      return;
    }
    document.getElementById('modalTambahOpd').hidden = true;
    await fetchOpd();
  } catch (err) {
    showFeedback(fb, err.message || 'Gagal menghubungi server.', false);
  }
});

// --- VIEW 1B: Kelola Lokasi Kerja OPD ---
function initKelolaMap() {
  if (mapKelola) return;
  mapKelola = L.map('mapKelola').setView([-6.9932, 110.4203], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(mapKelola);
  kelolaLayerGroup = L.layerGroup().addTo(mapKelola);
}

async function openKelolaOpd(opdId) {
  selectedOpd = opdCache.find((o) => o.id === opdId);
  if (!selectedOpd) return;

  lokasiPage = 1;
  lokasiSearchQuery = '';
  document.getElementById('searchLokasi').value = '';
  document.getElementById('kelolaOpdTitle').textContent = selectedOpd.nama;

  switchView('kelola-opd');
  await loadKelolaLokasi();
}

async function loadKelolaLokasi() {
  if (!selectedOpd) return;
  const res = await fetch(`/api/lokasi?opd_id=${selectedOpd.id}`);
  const json = await res.json();
  kelolaLokasiList = json.data || [];

  renderKelolaMapLayers();
  renderKelolaLokasiRows();
}

function renderKelolaMapLayers() {
  kelolaLayerGroup.clearLayers();
  lokasiMarkersMap.clear();

  const bounds = [];

  for (const lok of kelolaLokasiList) {
    let centerLat = lok.latitude;
    let centerLng = lok.longitude;
    let focusLayer = null;

    if (lok.polygon) {
      try {
        const coords = JSON.parse(lok.polygon);
        const poly = L.polygon(coords, { color: '#2563eb', fillColor: '#3b82f6', fillOpacity: 0.25, weight: 2 })
          .bindPopup(`<b>${escapeHtml(lok.keterangan)}</b>`)
          .addTo(kelolaLayerGroup);
        bounds.push(poly.getBounds());
        focusLayer = poly;
        if (centerLat == null || centerLng == null) {
          const c = poly.getBounds().getCenter();
          centerLat = c.lat;
          centerLng = c.lng;
        }
      } catch {
        // Abaikan
      }
    }

    if (centerLat != null && centerLng != null) {
      const marker = L.marker([centerLat, centerLng])
        .bindPopup(`<b>${escapeHtml(lok.keterangan)}</b><br>${centerLat.toFixed(6)}, ${centerLng.toFixed(6)}`)
        .addTo(kelolaLayerGroup);

      lokasiMarkersMap.set(lok.id, { lat: centerLat, lng: centerLng, marker, focusLayer });
      if (!focusLayer) bounds.push(L.latLngBounds([centerLat, centerLng], [centerLat, centerLng]));
    }
  }

  if (bounds.length > 0) {
    const combined = bounds[0];
    for (let i = 1; i < bounds.length; i++) combined.extend(bounds[i]);
    mapKelola.fitBounds(combined, { padding: [40, 40], maxZoom: 16 });
  } else {
    mapKelola.setView([-6.9932, 110.4203], 12);
  }
}

function renderKelolaLokasiRows() {
  const filtered = kelolaLokasiList.filter((l) =>
    l.keterangan.toLowerCase().includes(lokasiSearchQuery.toLowerCase())
  );

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / lokasiPerPage));
  if (lokasiPage > totalPages) lokasiPage = totalPages;

  const startIdx = (lokasiPage - 1) * lokasiPerPage;
  const endIdx = Math.min(startIdx + lokasiPerPage, total);
  const pageItems = filtered.slice(startIdx, endIdx);

  document.getElementById('lokasiRangeInfo').textContent =
    total === 0 ? '0 dari 0 lokasi' : `${startIdx + 1}–${endIdx} dari ${total} lokasi`;

  const container = document.getElementById('kelolaLokasiList');
  if (pageItems.length === 0) {
    container.innerHTML = '<p class="muted-sm" style="padding: 16px 0;">Belum ada lokasi kerja di OPD ini. Klik <b>+ Tambah Lokasi</b> untuk menambahkan.</p>';
  } else {
    container.innerHTML = pageItems
      .map((lok) => {
        const coordText =
          lok.latitude != null && lok.longitude != null
            ? `${Number(lok.latitude).toFixed(6)}, ${Number(lok.longitude).toFixed(6)}`
            : 'Polygon';
        let ptCount = 0;
        try {
          ptCount = lok.polygon ? JSON.parse(lok.polygon).length : 0;
        } catch {
          ptCount = 0;
        }
        const areaBadge = ptCount > 0 ? `Polygon (${ptCount} titik)` : 'Polygon';
        return `
          <div class="opd-row">
            <div class="opd-left">
              <div class="opd-initial">${PIN_ICON_SVG}</div>
              <div>
                <div class="opd-name">${escapeHtml(lok.keterangan)}</div>
                <div class="lokasi-pills">
                  <span class="pill-coord">${COORD_ICON_SVG} ${escapeHtml(coordText)}</span>
                  <span class="pill-radius">${POLY_ICON_SVG} ${escapeHtml(areaBadge)}</span>
                </div>
              </div>
            </div>
            <div class="btn-group">
              <button type="button" class="btn-blue btn-lihat-lokasi" data-id="${lok.id}">Lihat</button>
              ${isAdmin() ? `<button type="button" class="btn-outline-sm btn-edit-lokasi" data-id="${lok.id}">Edit Polygon</button>
              <button type="button" class="btn-del btn-hapus-lokasi" data-id="${lok.id}">Hapus</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('.btn-lihat-lokasi').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entry = lokasiMarkersMap.get(Number(btn.dataset.id));
        if (!entry) return;

        kelolaLayerGroup.eachLayer((layer) => {
          if (layer instanceof L.Polygon) {
            layer.setStyle({ color: '#2563eb', fillColor: '#3b82f6', fillOpacity: 0.25, weight: 2 });
          }
        });
        if (entry.focusLayer && entry.focusLayer.setStyle) {
          entry.focusLayer.setStyle({ color: '#1d4ed8', fillColor: '#2563eb', fillOpacity: 0.42, weight: 3 });
        }

        window.scrollTo({ top: 0, behavior: 'smooth' });
        mapKelola.invalidateSize();
        mapKelola.setView([entry.lat, entry.lng], 17, { animate: false });
        entry.marker.openPopup();
      });
    });

    container.querySelectorAll('.btn-edit-lokasi').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lok = kelolaLokasiList.find((l) => l.id === Number(btn.dataset.id));
        if (lok) openModalLokasi(lok);
      });
    });

    container.querySelectorAll('.btn-hapus-lokasi').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await fetch(`/api/lokasi/${btn.dataset.id}`, {
          method: 'DELETE',
          headers: authHeaders()
        });
        const json = await res.json();
        if (!json.ok) {
          alert(json.message || 'Gagal menghapus lokasi.');
          return;
        }
        await fetchAllLokasi();
        await fetchOpd();
        await loadKelolaLokasi();
      });
    });
  }

  renderPaginationButtons('lokasiPagination', lokasiPage, totalPages, (p) => {
    lokasiPage = p;
    renderKelolaLokasiRows();
  });
}

document.getElementById('searchLokasi').addEventListener('input', (e) => {
  lokasiSearchQuery = e.target.value;
  lokasiPage = 1;
  renderKelolaLokasiRows();
});

document.getElementById('perPageLokasiSelect').addEventListener('change', (e) => {
  lokasiPerPage = Number(e.target.value);
  lokasiPage = 1;
  renderKelolaLokasiRows();
});

document.getElementById('btnBackOpd').addEventListener('click', () => {
  switchView('lokasi-opd');
});

// --- Modal Tambah / Edit Lokasi Polygon ---
function initModalMap() {
  if (mapModal) return;
  mapModal = L.map('mapPickerModal').setView([-6.982571, 110.413334], 16);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(mapModal);
  modalDrawGroup = L.layerGroup().addTo(mapModal);

  mapModal.on('click', (e) => {
    const lat = Number(e.latlng.lat.toFixed(6));
    const lng = Number(e.latlng.lng.toFixed(6));
    modalPolyPoints.push([lat, lng]);
    syncPolygonTextarea();
    renderModalPreview();
  });
}

function syncPolygonTextarea() {
  document.getElementById('modalPolygon').value =
    modalPolyPoints.length > 0 ? JSON.stringify(modalPolyPoints) : '';
}

function renderModalPreview(fitToBounds = false) {
  if (!modalDrawGroup) return;
  modalDrawGroup.clearLayers();

  if (modalPolyPoints.length >= 3) {
    const poly = L.polygon(modalPolyPoints, { color: '#2563eb', fillOpacity: 0.25, weight: 2 }).addTo(modalDrawGroup);
    if (fitToBounds) {
      mapModal.fitBounds(poly.getBounds(), { padding: [30, 30], maxZoom: 17 });
    }
  } else if (modalPolyPoints.length === 2) {
    L.polyline(modalPolyPoints, { color: '#2563eb', weight: 2, dashArray: '4,4' }).addTo(modalDrawGroup);
  }

  modalPolyPoints.forEach((pt, idx) => {
    const vertexIcon = L.divIcon({
      className: 'vertex-handle',
      html: `<div style="width:14px;height:14px;border-radius:50%;background:#dc2626;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.4);cursor:grab;"></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7]
    });

    const marker = L.marker(pt, { draggable: true, icon: vertexIcon })
      .bindTooltip(`Titik ${idx + 1} (geser untuk atur, klik kanan hapus)`, { direction: 'top' })
      .addTo(modalDrawGroup);

    marker.on('drag', (ev) => {
      const pos = ev.target.getLatLng();
      modalPolyPoints[idx] = [Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6))];
      syncPolygonTextarea();
      // Update polygon shape live without destroying dragged marker
      modalDrawGroup.eachLayer((layer) => {
        if (layer instanceof L.Polygon) layer.setLatLngs(modalPolyPoints);
      });
    });

    marker.on('dragend', () => {
      renderModalPreview(false);
    });

    marker.on('contextmenu', () => {
      modalPolyPoints.splice(idx, 1);
      syncPolygonTextarea();
      renderModalPreview(false);
    });
  });
}

function openModalLokasi(lokasi = null) {
  editingLokasiId = lokasi ? lokasi.id : null;
  document.getElementById('modalLokasiTitle').textContent = lokasi
    ? `Edit Polygon: ${lokasi.keterangan}`
    : 'Tambah Lokasi Kerja (Polygon)';
  document.getElementById('modalLokasiFeedback').hidden = true;
  document.getElementById('formModalLokasi').reset();

  if (lokasi) {
    document.getElementById('modalLokasiKeterangan').value = lokasi.keterangan;
    try {
      modalPolyPoints = lokasi.polygon ? JSON.parse(lokasi.polygon) : [];
    } catch {
      modalPolyPoints = [];
    }
  } else {
    modalPolyPoints = [];
  }

  syncPolygonTextarea();
  document.getElementById('modalTambahLokasi').hidden = false;
  initModalMap();
  setTimeout(() => {
    mapModal.invalidateSize();
    if (modalPolyPoints.length > 0) {
      renderModalPreview(true);
    } else {
      mapModal.setView([-6.982571, 110.413334], 15);
      renderModalPreview(false);
    }
  }, 120);
}

document.getElementById('btnOpenTambahLokasi').addEventListener('click', () => openModalLokasi(null));

document.getElementById('btnUndoModalPoly').addEventListener('click', () => {
  modalPolyPoints.pop();
  syncPolygonTextarea();
  renderModalPreview(false);
});

document.getElementById('btnResetModalPoly').addEventListener('click', () => {
  modalPolyPoints = [];
  syncPolygonTextarea();
  renderModalPreview(false);
});

document.getElementById('modalPolygon').addEventListener('input', (e) => {
  try {
    const parsed = JSON.parse(e.target.value);
    if (Array.isArray(parsed)) {
      modalPolyPoints = parsed.filter(
        (pt) => Array.isArray(pt) && pt.length >= 2 && typeof pt[0] === 'number' && typeof pt[1] === 'number'
      );
      renderModalPreview(true);
    }
  } catch {
    // Abaikan saat user masih mengetik JSON
  }
});

document.getElementById('formModalLokasi').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fb = document.getElementById('modalLokasiFeedback');
  if (!selectedOpd) {
    showFeedback(fb, 'OPD belum dipilih.', false);
    return;
  }

  const keterangan = document.getElementById('modalLokasiKeterangan').value.trim();
  const polygon = document.getElementById('modalPolygon').value.trim();
  if (!keterangan) {
    showFeedback(fb, 'Keterangan lokasi wajib diisi.', false);
    return;
  }
  if (!polygon) {
    showFeedback(fb, 'Klik minimal 3 titik di peta atau isi JSON polygon terlebih dahulu.', false);
    return;
  }

  const payload = {
    opd_id: selectedOpd.id,
    keterangan,
    polygon
  };

  const url = editingLokasiId ? `/api/lokasi/${editingLokasiId}` : '/api/lokasi';
  const method = editingLokasiId ? 'PUT' : 'POST';

  try {
    const res = await fetch(url, {
      method,
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Server error (${res.status}): ${text}`);
    }
    if (!json.ok) {
      showFeedback(fb, json.message || 'Gagal menyimpan polygon.', false);
      return;
    }

    document.getElementById('modalTambahLokasi').hidden = true;
    await fetchAllLokasi();
    await fetchOpd();
    await loadKelolaLokasi();
  } catch (err) {
    showFeedback(fb, err.message || 'Gagal menghubungi server.', false);
  }
});

// --- VIEW 4: Master Data OPD ---
function renderMasterOpdTable() {
  const tbody = document.getElementById('masterOpdBody');
  if (!tbody) return;

  const filtered = opdCache.filter(
    (o) =>
      o.nama.toLowerCase().includes(masterSearchQuery.toLowerCase()) ||
      o.kode.toLowerCase().includes(masterSearchQuery.toLowerCase())
  );

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / masterPerPage));
  if (masterPage > totalPages) masterPage = totalPages;

  const startIdx = (masterPage - 1) * masterPerPage;
  const endIdx = Math.min(startIdx + masterPerPage, total);
  const pageItems = filtered.slice(startIdx, endIdx);

  document.getElementById('masterOpdRangeInfo').textContent =
    total === 0 ? '0 dari 0 OPD' : `${startIdx + 1}–${endIdx} dari ${total} OPD`;

  if (pageItems.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted-sm" style="text-align:center;">Tidak ada OPD yang cocok.</td></tr>';
  } else {
    tbody.innerHTML = pageItems
      .map(
        (o) => `
        <tr>
          <td>${escapeHtml(o.kode)}</td>
          <td>${escapeHtml(o.nama)}</td>
          <td>${o.jumlah_lokasi || 0}</td>
          <td>${isAdmin() ? `<button type="button" class="btn-del" data-id="${o.id}">Hapus</button>` : '<span class="muted-sm">Hanya Lihat</span>'}</td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('.btn-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await fetch(`/api/opd/${btn.dataset.id}`, {
          method: 'DELETE',
          headers: authHeaders()
        });
        const json = await res.json();
        if (!json.ok) {
          alert(json.message || 'Gagal menghapus OPD.');
          return;
        }
        await fetchAllLokasi();
        await fetchOpd();
      });
    });
  }

  renderPaginationButtons('masterOpdPagination', masterPage, totalPages, (p) => {
    masterPage = p;
    renderMasterOpdTable();
  });
}

document.getElementById('searchMasterOpd').addEventListener('input', (e) => {
  masterSearchQuery = e.target.value;
  masterPage = 1;
  renderMasterOpdTable();
});

document.getElementById('perPageMasterSelect').addEventListener('change', (e) => {
  masterPerPage = Number(e.target.value);
  masterPage = 1;
  renderMasterOpdTable();
});

document.getElementById('formAddOpdInline').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch('/api/opd', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      kode: document.getElementById('inlineOpdKode').value.trim(),
      nama: document.getElementById('inlineOpdNama').value.trim()
    })
  });
  const json = await res.json();
  showFeedback(
    document.getElementById('masterOpdFeedback'),
    json.ok ? 'OPD berhasil ditambahkan.' : json.message,
    json.ok
  );
  if (json.ok) {
    e.target.reset();
    await fetchOpd();
  }
});

// --- Auth Logic ---
function showAuthScreen() {
  document.getElementById('authScreen').hidden = false;
  document.getElementById('blueBanner').hidden = true;
  document.getElementById('appShell').hidden = true;
}

function showMainApp(user) {
  currentUser = user;
  document.getElementById('authScreen').hidden = true;
  document.getElementById('blueBanner').hidden = false;
  document.getElementById('appShell').hidden = false;
  const displayName = user.nama || user.username || 'User';
  document.getElementById('profileName').textContent = displayName;
  document.getElementById('profileAvatar').textContent = displayName.charAt(0).toUpperCase();
  document.getElementById('profileRole').textContent = isAdmin() ? 'Admin' : 'Viewer (Hanya Lihat)';

  const adminOnly = isAdmin();
  document.getElementById('btnOpenTambahOpd').hidden = !adminOnly;
  document.getElementById('btnOpenTambahLokasi').hidden = !adminOnly;
  document.getElementById('formAddOpdInline').hidden = !adminOnly;
}

document.getElementById('tabLogin').addEventListener('click', () => {
  document.getElementById('tabLogin').classList.add('active');
  document.getElementById('tabSignup').classList.remove('active');
  document.getElementById('formLogin').hidden = false;
  document.getElementById('formSignup').hidden = true;
  document.getElementById('loginFeedback').hidden = true;
});

document.getElementById('tabSignup').addEventListener('click', () => {
  document.getElementById('tabSignup').classList.add('active');
  document.getElementById('tabLogin').classList.remove('active');
  document.getElementById('formSignup').hidden = false;
  document.getElementById('formLogin').hidden = true;
  document.getElementById('signupFeedback').hidden = true;
});

document.getElementById('formLogin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fb = document.getElementById('loginFeedback');
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('loginUsername').value.trim(),
        password: document.getElementById('loginPassword').value
      })
    });
    const json = await res.json();
    if (!json.ok) {
      showFeedback(fb, json.message || 'Login gagal.', false);
      return;
    }
    localStorage.setItem(AUTH_TOKEN_KEY, json.token);
    e.target.reset();
    showMainApp(json.user);
    await fetchAllLokasi();
    await fetchOpd();
  } catch (err) {
    showFeedback(fb, err.message || 'Gagal menghubungi server.', false);
  }
});

document.getElementById('formSignup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fb = document.getElementById('signupFeedback');
  try {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama: document.getElementById('signupNama').value.trim(),
        username: document.getElementById('signupUsername').value.trim(),
        password: document.getElementById('signupPassword').value
      })
    });
    const json = await res.json();
    if (!json.ok) {
      showFeedback(fb, json.message || 'Pendaftaran gagal.', false);
      return;
    }
    localStorage.setItem(AUTH_TOKEN_KEY, json.token);
    e.target.reset();
    showMainApp(json.user);
    await fetchAllLokasi();
    await fetchOpd();
  } catch (err) {
    showFeedback(fb, err.message || 'Gagal menghubungi server.', false);
  }
});

document.getElementById('btnLogout').addEventListener('click', () => {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  currentUser = null;
  showAuthScreen();
});

// Init
(async function init() {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) {
    showAuthScreen();
    return;
  }
  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` }
    });
    const json = await res.json();
    if (!json.ok || !json.user) {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      showAuthScreen();
      return;
    }
    showMainApp(json.user);
    await fetchAllLokasi();
    await fetchOpd();
  } catch {
    showAuthScreen();
  }
})();
