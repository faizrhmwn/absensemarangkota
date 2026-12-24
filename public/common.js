const AUTH_TOKEN_KEY = 'absen_semarang_token';
let currentUser = null;

const PIN_ICON_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
const COORD_ICON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>';
const POLY_ICON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 22 8.5 18 21 6 21 2 8.5 12 2"/></svg>';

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

function renderPaginationButtons(containerId, activePage, totalPages, onPageChange) {
  const pagEl = document.getElementById(containerId);
  if (!pagEl) return;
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
      const dotBtn = document.createElement('button');
      dotBtn.type = 'button';
      dotBtn.className = 'page-btn page-ellipsis-btn';
      dotBtn.title = `Loncat ke halaman (1–${totalPages})`;
      dotBtn.textContent = '...';
      dotBtn.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '1';
        input.max = String(totalPages);
        input.className = 'page-jump-input';
        input.placeholder = `1-${totalPages}`;
        input.title = 'Ketik nomor halaman lalu tekan Enter';

        const commitJump = () => {
          const val = parseInt(input.value, 10);
          if (!Number.isNaN(val)) {
            const target = Math.max(1, Math.min(totalPages, val));
            onPageChange(target);
          } else {
            input.replaceWith(dotBtn);
          }
        };

        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitJump();
          } else if (e.key === 'Escape') {
            input.replaceWith(dotBtn);
          }
        });
        input.addEventListener('blur', commitJump);

        dotBtn.replaceWith(input);
        input.focus();
      });
      pagEl.appendChild(dotBtn);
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

async function requireAuth() {
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (!token) {
    window.location.replace('/login.html');
    return null;
  }
  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` }
    });
    const json = await res.json();
    if (!json.ok || !json.user) {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      window.location.replace('/login.html');
      return null;
    }
    currentUser = json.user;
    const displayName = currentUser.nama || currentUser.username || 'User';
    const elName = document.getElementById('profileName');
    const elAvatar = document.getElementById('profileAvatar');
    const elRole = document.getElementById('profileRole');
    if (elName) elName.textContent = displayName;
    if (elAvatar) elAvatar.textContent = displayName.charAt(0).toUpperCase();
    if (elRole) elRole.textContent = isAdmin() ? 'Admin' : 'Viewer (Hanya Lihat)';

    const btnLogout = document.getElementById('btnLogout');
    if (btnLogout) {
      btnLogout.addEventListener('click', () => {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        window.location.replace('/login.html');
      });
    }

    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.close).hidden = true;
      });
    });

    return currentUser;
  } catch {
    window.location.replace('/login.html');
    return null;
  }
}
