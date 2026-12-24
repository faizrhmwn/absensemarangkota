const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const SUPABASE_REST_URL = (process.env.SUPABASE_REST_URL || 'https://ryknyqqercmscerpsgnx.supabase.co/rest/v1').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_7pG7PlJwgRDVBQz2pJ7LJA_89XndTPH';
const AUTH_SECRET = process.env.AUTH_SECRET || 'absen-semarang-lokal-secret-2026';
const LEGACY_ADMIN_USERNAMES = new Set(['faiz', '1234', 'hafizhakbar14']);

function resolveUserRole(user) {
  if (user && user.role) return user.role;
  if (user && LEGACY_ADMIN_USERNAMES.has(String(user.username || '').toLowerCase())) return 'admin';
  return 'viewer';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, keyHex] = String(storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function createToken(user) {
  const payload = Buffer.from(
    JSON.stringify({
      id: user.id,
      username: user.username,
      nama: user.nama,
      role: resolveUserRole(user),
      iat: Date.now()
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp && data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function requireAdmin(req, res) {
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const decoded = verifyToken(token);
  if (!decoded) {
    sendJson(res, 401, { ok: false, message: 'Silakan login terlebih dahulu.' });
    return null;
  }
  if (resolveUserRole(decoded) !== 'admin') {
    sendJson(res, 403, { ok: false, message: 'Akses ditolak: akun viewer hanya dapat melihat data.' });
    return null;
  }
  return decoded;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

async function supabaseFetch(endpoint, options = {}) {
  const url = `${SUPABASE_REST_URL}${endpoint}`;
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const msg =
      (data && (data.message || data.error || data.hint)) ||
      `Supabase error (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

function parsePolygon(polygonInput) {
  const coords = typeof polygonInput === 'string' ? JSON.parse(polygonInput) : polygonInput;
  if (!Array.isArray(coords) || coords.length < 3) {
    throw new Error('Polygon harus berupa array minimal 3 titik koordinat [lat, lng].');
  }
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2 || typeof pt[0] !== 'number' || typeof pt[1] !== 'number') {
      throw new Error('Setiap titik polygon harus berupa [latitude, longitude] angka.');
    }
  }
  return coords;
}

function getPolygonCenter(coords) {
  const sum = coords.reduce(
    (acc, pt) => [acc[0] + pt[0], acc[1] + pt[1]],
    [0, 0]
  );
  return [sum[0] / coords.length, sum[1] / coords.length];
}

function isPointInPolygon(lat, lng, polygonCoords) {
  let inside = false;
  for (let i = 0, j = polygonCoords.length - 1; i < polygonCoords.length; j = i++) {
    const xi = polygonCoords[i][0];
    const yi = polygonCoords[i][1];
    const xj = polygonCoords[j][0];
    const yj = polygonCoords[j][1];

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
      const coords = parsePolygon(lok.polygon);
      if (isPointInPolygon(lat, lng, coords)) return true;
    } catch {
      // Abaikan polygon rusak
    }
  }
  if (typeof lok.latitude === 'number' && typeof lok.longitude === 'number' && Number(lok.radius) > 0) {
    return haversineMeters(lat, lng, lok.latitude, lok.longitude) <= Number(lok.radius);
  }
  return false;
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object') return Promise.resolve(req.body);
    if (typeof req.body === 'string') {
      try {
        return Promise.resolve(req.body ? JSON.parse(req.body) : {});
      } catch {
        return Promise.reject(new Error('Format JSON tidak valid.'));
      }
    }
  }
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) reject(new Error('Payload terlalu besar.'));
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Format JSON tidak valid.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  let safePath = urlPath === '/' ? '/index.html' : urlPath;
  if (!path.extname(safePath) && !safePath.endsWith('/')) {
    const withHtml = path.normalize(path.join(PUBLIC_DIR, `${safePath}.html`));
    if (withHtml.startsWith(PUBLIC_DIR) && fs.existsSync(withHtml)) {
      safePath = `${safePath}.html`;
    }
  }
  const resolved = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('File tidak ditemukan');
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

async function handleRequest(req, res) {
  const host = req.headers.host || 'localhost';
  const url = new URL(req.url, `http://${host}`);
  const pathname = url.pathname;

  try {
    // --- Auth Endpoints (Supabase) ---
    if (pathname === '/api/auth/signup' && req.method === 'POST') {
      const body = await parseBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const nama = String(body.nama || '').trim();
      const password = String(body.password || '');

      if (!username || username.length < 3 || !/^[a-z0-9_.-]+$/.test(username)) {
        return sendJson(res, 400, { ok: false, message: 'Username minimal 3 karakter (huruf kecil, angka, titik, atau _).' });
      }
      if (!nama) {
        return sendJson(res, 400, { ok: false, message: 'Nama lengkap wajib diisi.' });
      }
      if (password.length < 4) {
        return sendJson(res, 400, { ok: false, message: 'Password minimal 4 karakter.' });
      }

      const existing = await supabaseFetch(`/users?username=eq.${encodeURIComponent(username)}&select=id`);
      if (existing && existing.length > 0) {
        return sendJson(res, 400, { ok: false, message: 'Username sudah terdaftar. Silakan login.' });
      }

      let inserted;
      try {
        inserted = await supabaseFetch('/users', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            username,
            nama,
            password_hash: hashPassword(password),
            role: 'viewer'
          })
        });
      } catch {
        inserted = await supabaseFetch('/users', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            username,
            nama,
            password_hash: hashPassword(password)
          })
        });
      }
      const user = inserted?.[0];
      const safeUser = { id: user.id, username: user.username, nama: user.nama, role: resolveUserRole(user) };
      return sendJson(res, 201, { ok: true, user: safeUser, token: createToken(safeUser) });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await parseBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!username || !password) {
        return sendJson(res, 400, { ok: false, message: 'Username dan password wajib diisi.' });
      }

      const rows = await supabaseFetch(`/users?username=eq.${encodeURIComponent(username)}&select=*`);
      const user = rows?.[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { ok: false, message: 'Username atau password salah.' });
      }

      const safeUser = { id: user.id, username: user.username, nama: user.nama, role: resolveUserRole(user) };
      return sendJson(res, 200, { ok: true, user: safeUser, token: createToken(safeUser) });
    }

    if (pathname === '/api/auth/me' && req.method === 'GET') {
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
      const decoded = verifyToken(token);
      if (!decoded) {
        return sendJson(res, 401, { ok: false, message: 'Sesi tidak valid atau sudah berakhir.' });
      }
      return sendJson(res, 200, {
        ok: true,
        user: { id: decoded.id, username: decoded.username, nama: decoded.nama, role: resolveUserRole(decoded) }
      });
    }

    // --- OPD Endpoints (Supabase) ---
    if (pathname === '/api/opd' && req.method === 'GET') {
      const [opdList, lokasiList] = await Promise.all([
        supabaseFetch('/opd?select=id,kode,nama&order=id.asc'),
        supabaseFetch('/lokasi_absen?select=id,opd_id')
      ]);

      const countMap = new Map();
      for (const lok of lokasiList || []) {
        countMap.set(lok.opd_id, (countMap.get(lok.opd_id) || 0) + 1);
      }

      const enriched = (opdList || []).map((o) => ({
        ...o,
        jumlah_lokasi: countMap.get(o.id) || 0
      }));
      return sendJson(res, 200, { ok: true, data: enriched });
    }

    if (pathname === '/api/opd' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req);
      const kode = String(body.kode || '').trim();
      const nama = String(body.nama || '').trim().toUpperCase();
      if (!kode || !nama) {
        return sendJson(res, 400, { ok: false, message: 'Kode dan Nama OPD wajib diisi.' });
      }
      const inserted = await supabaseFetch('/opd', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ kode, nama })
      });
      return sendJson(res, 201, { ok: true, data: inserted?.[0] || null });
    }

    if (pathname.startsWith('/api/opd/') && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = Number(pathname.split('/').pop());
      await supabaseFetch(`/opd?id=eq.${id}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true });
    }

    // --- Lokasi Endpoints (Supabase) ---
    if (pathname === '/api/lokasi' && req.method === 'GET') {
      const opdIdParam = url.searchParams.get('opd_id');
      const filter = opdIdParam ? `&opd_id=eq.${Number(opdIdParam)}` : '';
      const list = await supabaseFetch(`/lokasi_absen?select=*${filter}&order=id.asc`);
      return sendJson(res, 200, { ok: true, data: list || [] });
    }

    if (pathname === '/api/lokasi' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req);
      const opdId = Number(body.opd_id);
      const keterangan = String(body.keterangan || '').trim().toUpperCase();
      if (!opdId) {
        return sendJson(res, 400, { ok: false, message: 'OPD wajib dipilih.' });
      }
      if (!keterangan || keterangan.length > 100) {
        return sendJson(res, 400, { ok: false, message: 'Keterangan wajib diisi (maksimal 100 karakter).' });
      }

      const coords = parsePolygon(body.polygon);
      const center = getPolygonCenter(coords);
      const inserted = await supabaseFetch('/lokasi_absen', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          opd_id: opdId,
          keterangan,
          latitude: Number(center[0].toFixed(6)),
          longitude: Number(center[1].toFixed(6)),
          radius: 0,
          polygon: JSON.stringify(coords)
        })
      });
      return sendJson(res, 201, { ok: true, data: inserted?.[0] || null });
    }

    if (pathname.startsWith('/api/lokasi/') && req.method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const id = Number(pathname.split('/').pop());
      const body = await parseBody(req);
      const keterangan = String(body.keterangan || '').trim().toUpperCase();
      if (!keterangan || keterangan.length > 100) {
        return sendJson(res, 400, { ok: false, message: 'Keterangan wajib diisi (maksimal 100 karakter).' });
      }

      const coords = parsePolygon(body.polygon);
      const center = getPolygonCenter(coords);
      const updated = await supabaseFetch(`/lokasi_absen?id=eq.${id}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          keterangan,
          latitude: Number(center[0].toFixed(6)),
          longitude: Number(center[1].toFixed(6)),
          radius: 0,
          polygon: JSON.stringify(coords)
        })
      });
      return sendJson(res, 200, { ok: true, data: updated?.[0] || null });
    }

    if (pathname.startsWith('/api/lokasi/') && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = Number(pathname.split('/').pop());
      await supabaseFetch(`/lokasi_absen?id=eq.${id}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true });
    }

    // --- Absensi Endpoints (Supabase) ---
    if (pathname === '/api/absensi' && req.method === 'GET') {
      const list = await supabaseFetch('/absensi?select=*&order=id.desc');
      return sendJson(res, 200, { ok: true, data: list || [] });
    }

    if (pathname === '/api/absensi' && req.method === 'POST') {
      const body = await parseBody(req);
      const nip = String(body.nip || '').trim();
      const nama = String(body.nama || '').trim();
      const filterOpdId = body.opd_id ? Number(body.opd_id) : null;
      const tipeAbsen = body.tipe_absen === 'Pulang' ? 'Pulang' : 'Masuk';
      const lat = Number(body.latitude);
      const lng = Number(body.longitude);

      if (!nip || !nama) {
        return sendJson(res, 400, { ok: false, message: 'NIP/ID dan Nama wajib diisi.' });
      }
      if (Number.isNaN(lat) || Number.isNaN(lng)) {
        return sendJson(res, 400, { ok: false, message: 'Koordinat latitude dan longitude tidak valid.' });
      }

      const filter = filterOpdId ? `&opd_id=eq.${filterOpdId}` : '';
      const [opdList, lokasiList] = await Promise.all([
        supabaseFetch('/opd?select=id,kode,nama'),
        supabaseFetch(`/lokasi_absen?select=*${filter}`)
      ]);

      let matchedLokasi = null;
      for (const lok of lokasiList || []) {
        if (isInsideLokasi(lat, lng, lok)) {
          matchedLokasi = lok;
          break;
        }
      }

      const matchedOpd = matchedLokasi
        ? (opdList || []).find((o) => o.id === matchedLokasi.opd_id)
        : filterOpdId
          ? (opdList || []).find((o) => o.id === filterOpdId)
          : null;

      const statusZona = matchedLokasi ? 'DALAM ZONA' : 'LUAR ZONA';
      const inserted = await supabaseFetch('/absensi', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          nip,
          nama,
          opd_id: matchedOpd ? matchedOpd.id : null,
          nama_opd: matchedOpd ? matchedOpd.nama : '-',
          lokasi_id: matchedLokasi ? matchedLokasi.id : null,
          keterangan_lokasi: matchedLokasi ? matchedLokasi.keterangan : 'Di luar zona terdaftar',
          tipe_absen: tipeAbsen,
          latitude: lat,
          longitude: lng,
          status_zona: statusZona
        })
      });

      return sendJson(res, 201, {
        ok: true,
        data: inserted?.[0] || null,
        message: matchedLokasi
          ? `Absen ${tipeAbsen} berhasil di zona: ${matchedLokasi.keterangan}`
          : `Absen ${tipeAbsen} tercatat dengan status LUAR ZONA.`
      });
    }

    return serveStatic(req, res, pathname);
  } catch (err) {
    return sendJson(res, 400, { ok: false, message: err.message || 'Terjadi kesalahan server.' });
  }
}

if (require.main === module) {
  const server = http.createServer(handleRequest);
  server.listen(PORT, () => {
    console.log(`Server Lokal terhubung ke Supabase berjalan di http://localhost:${PORT}`);
  });
}

module.exports = handleRequest;
