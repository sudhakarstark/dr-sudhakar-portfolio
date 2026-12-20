/**
 * admin.js — Dr.R.SUDHAKAR Admin Studio with Encrypted Username/Password Vault
 *
 * Auth Flow:
 *  1) First-Time Setup  — Verify Repository + GitHub PAT once, create Admin Username & Password.
 *                         The PAT is encrypted via Web Crypto PBKDF2 (120k iter) + AES-GCM-256
 *                         using your credentials — NEVER stored in plaintext or pushed to GitHub.
 *  2) Normal Login      — Clean Username & Password sign-in (decrypts your GitHub PAT in memory).
 *  3) Forgot Recovery   — Paste GitHub PAT to prove ownership and reset Username & Password.
 *  4) Inside Settings   — Update Repository / Token or change Username & Password anytime.
 */
(() => {
  'use strict';

  const DRAFT_KEY = 'portfolio_draft_v1';
  const VAULT_KEY = 'portfolio_admin_vault_v1';
  const PASS_KEY = 'portfolio_admin_pass_sha256';
  const GH_SESSION_KEY = 'portfolio_admin_gh_session';

  let data = null;
  let activeTab = 'upcoming';
  let dirty = false;
  let session = null; // { mode: 'github', ownerRepo, token, user } | { mode: 'local' }
  let pendingUploads = { photo: null, resume: null };
  let onModalSave = null;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let toastTimer = null;
  const toast = (msg, duration = 2600) => {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), duration);
  };

  // =========================================================================
  // CRYPTO UTILITIES (PBKDF2 + AES-GCM-256 + SHA-256)
  // =========================================================================
  const bytesToB64 = (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };
  const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const utf8ToBase64 = (str) => bytesToB64(new TextEncoder().encode(str));

  async function sha256(str) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function deriveAesKey(username, password, saltBytes) {
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(`${username.trim().toLowerCase()}\u0000${password}`),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: 120000, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function saveVault({ username, password, ownerRepo, token, githubUser }) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(username, password, salt);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(token)
    );
    const vault = {
      v: 1,
      ownerRepo,
      githubUser,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      cipher: bytesToB64(new Uint8Array(cipherBuf)),
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
    return vault;
  }

  function loadVault() {
    try {
      const raw = localStorage.getItem(VAULT_KEY);
      if (!raw) return null;
      const v = JSON.parse(raw);
      return v && v.salt && v.iv && v.cipher && v.ownerRepo ? v : null;
    } catch { return null; }
  }

  async function unlockVault(username, password) {
    const vault = loadVault();
    if (!vault) throw new Error('No admin setup found in this browser.');
    try {
      const key = await deriveAesKey(username, password, b64ToBytes(vault.salt));
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBytes(vault.iv) },
        key,
        b64ToBytes(vault.cipher)
      );
      const token = new TextDecoder().decode(plainBuf);
      return { ownerRepo: vault.ownerRepo, token, user: vault.githubUser || 'admin' };
    } catch {
      throw new Error('Incorrect username or password.');
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function markDirty() {
    dirty = true;
    $('unsavedPill').hidden = false;
    updateCounts();
  }
  function clearDirty() {
    dirty = false;
    $('unsavedPill').hidden = true;
  }
  function updateCounts() {
    $('cntUpcoming').textContent = (data?.upcoming || []).length;
    $('cntPubs').textContent = (data?.publications || []).length;
    $('cntSems').textContent = (data?.seminars || []).length;
    $('cntEdu').textContent = (data?.education || []).length;
    $('cntSkills').textContent = (data?.skills || []).length;
  }

  // =========================================================================
  // GITHUB API VALIDATION
  // =========================================================================
  const cleanRepo = (v) => String(v || '').trim()
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/$/, '');

  function friendlyGhError(status, message, ownerRepo) {
    const m = String(message || '');
    if (status === 401) return 'Invalid or expired GitHub token (401). Please generate a fresh token.';
    if (/resource not accessible by personal access token/i.test(m) || status === 403) {
      return `Permission denied (403). Use a Classic token with "public_repo" (or "repo"), OR a Fine-grained token with Repository access set to "Only select repositories → ${ownerRepo}" and Contents set to "Read and write".`;
    }
    if (status === 404) return `Repository "${ownerRepo}" not found (404). Check the name and token access.`;
    return m || `GitHub API error (${status})`;
  }

  async function verifyGitHubToken(ownerRepo, token) {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const [uRes, rRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers }),
      fetch(`https://api.github.com/repos/${ownerRepo}`, { headers }),
    ]);
    if (!uRes.ok) throw new Error(friendlyGhError(uRes.status, (await uRes.json().catch(() => ({}))).message, ownerRepo));
    if (!rRes.ok) throw new Error(friendlyGhError(rRes.status, (await rRes.json().catch(() => ({}))).message, ownerRepo));
    const user = await uRes.json();
    const repo = await rRes.json();
    if (repo.permissions && repo.permissions.push === false) {
      throw new Error(friendlyGhError(403, 'Resource not accessible by personal access token', ownerRepo));
    }
    const cRes = await fetch(`https://api.github.com/repos/${ownerRepo}/contents/data/portfolio.json?ref=main`, { headers, cache: 'no-store' });
    if (cRes.status === 403) throw new Error(friendlyGhError(403, (await cRes.json().catch(() => ({}))).message, ownerRepo));
    return { user: user.login, ownerRepo, token };
  }

  // =========================================================================
  // AUTH SCREEN SWITCHING (Setup vs Login vs Recovery vs Offline)
  // =========================================================================
  function showAuthScreen(mode) {
    const forms = { login: $('loginForm'), setup: $('setupForm'), recovery: $('recoveryForm'), local: $('localForm') };
    Object.entries(forms).forEach(([k, el]) => { if (el) el.hidden = k !== mode; });
    ['loginError', 'setupError', 'recError', 'localError'].forEach((id) => { const el = $(id); if (el) el.hidden = true; });

    const titles = {
      login: ['Admin Sign In', 'Sign in with your admin username and password.'],
      setup: ['First-Time Admin Setup', 'Link your GitHub repository once to create your permanent username & password login.'],
      recovery: ['Forgot Login?', 'Verify your GitHub Personal Access Token to reset your username & password.'],
      local: ['Offline Draft Mode', 'Edit locally in this browser and export portfolio.json anytime.'],
    };
    const [h, s] = titles[mode] || titles.login;
    $('authHeading').textContent = h;
    $('authSubtitle').textContent = s;

    if (mode === 'local') {
      const hasPass = !!localStorage.getItem(PASS_KEY);
      $('localConfirmWrap').hidden = hasPass;
      $('localNote').textContent = hasPass
        ? 'Enter your local passcode to unlock offline editing.'
        : 'Create a local passcode for offline draft editing in this browser.';
      $('localSubmitBtn').textContent = hasPass ? 'Unlock Offline Studio' : 'Create Passcode & Enter';
    }
    if (mode === 'recovery') {
      const v = loadVault();
      if (v?.ownerRepo) $('recRepo').value = v.ownerRepo;
    }
  }

  $('openRecoveryBtn').addEventListener('click', () => showAuthScreen('recovery'));
  $('backToLoginBtn').addEventListener('click', () => showAuthScreen(loadVault() ? 'login' : 'setup'));
  $('openLocalBtn').addEventListener('click', () => showAuthScreen('local'));
  $('setupToLocalBtn').addEventListener('click', () => showAuthScreen('local'));
  $('localBackBtn').addEventListener('click', () => showAuthScreen(loadVault() ? 'login' : 'setup'));

  // 1) NORMAL LOGIN (Username & Password)
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('loginError');
    errEl.hidden = true;
    const btn = $('loginSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const creds = await unlockVault($('loginUser').value, $('loginPass').value);
      session = { mode: 'github', ownerRepo: creds.ownerRepo, token: creds.token, user: creds.user };
      sessionStorage.setItem(GH_SESSION_KEY, JSON.stringify(session));
      $('loginPass').value = '';
      await enterStudio();
      toast(`Welcome back, @${creds.user}`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });

  // 2) FIRST-TIME SETUP (Verify GitHub Token + Create Username & Password)
  $('setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('setupError');
    errEl.hidden = true;
    const repo = cleanRepo($('setupRepo').value);
    const token = $('setupToken').value.trim();
    const user = $('setupUser').value.trim();
    const pass = $('setupPass').value;
    if (pass !== $('setupPassConfirm').value) {
      errEl.textContent = 'Passwords do not match.';
      errEl.hidden = false;
      return;
    }
    const btn = $('setupSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Verifying token...';
    try {
      const verified = await verifyGitHubToken(repo, token);
      await saveVault({ username: user, password: pass, ownerRepo: verified.ownerRepo, token: verified.token, githubUser: verified.user });
      session = { mode: 'github', ownerRepo: verified.ownerRepo, token: verified.token, user: verified.user };
      sessionStorage.setItem(GH_SESSION_KEY, JSON.stringify(session));
      $('setupToken').value = '';
      $('setupPass').value = '';
      $('setupPassConfirm').value = '';
      await enterStudio();
      toast(`Admin login created! Signed in as @${verified.user}`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Verify Token & Create Login';
    }
  });

  // 3) FORGOT USERNAME / PASSWORD RECOVERY (Via GitHub Token)
  $('recoveryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('recError');
    errEl.hidden = true;
    const repo = cleanRepo($('recRepo').value);
    const token = $('recToken').value.trim();
    const user = $('recUser').value.trim();
    const pass = $('recPass').value;
    if (pass !== $('recPassConfirm').value) {
      errEl.textContent = 'Passwords do not match.';
      errEl.hidden = false;
      return;
    }
    const btn = $('recSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Verifying token...';
    try {
      const verified = await verifyGitHubToken(repo, token);
      await saveVault({ username: user, password: pass, ownerRepo: verified.ownerRepo, token: verified.token, githubUser: verified.user });
      session = { mode: 'github', ownerRepo: verified.ownerRepo, token: verified.token, user: verified.user };
      sessionStorage.setItem(GH_SESSION_KEY, JSON.stringify(session));
      $('recToken').value = '';
      $('recPass').value = '';
      $('recPassConfirm').value = '';
      await enterStudio();
      toast('Username & password reset successfully!');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Verify Token & Reset Login';
    }
  });

  // 4) OPTIONAL OFFLINE DRAFT MODE
  $('localForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('localError');
    errEl.hidden = true;
    const pass = $('localPass').value;
    const saved = localStorage.getItem(PASS_KEY);
    const hashed = await sha256(pass);
    if (!saved) {
      if (pass !== $('localPassConfirm').value) {
        errEl.textContent = 'Passcodes do not match.';
        errEl.hidden = false;
        return;
      }
      localStorage.setItem(PASS_KEY, hashed);
    } else if (hashed !== saved) {
      errEl.textContent = 'Incorrect passcode.';
      errEl.hidden = false;
      return;
    }
    session = { mode: 'local' };
    $('localPass').value = '';
    await enterStudio();
  });

  // Boot: restore active tab session OR show Login (if vault exists) OR First-Time Setup
  const savedGh = sessionStorage.getItem(GH_SESSION_KEY);
  if (savedGh) {
    try {
      session = JSON.parse(savedGh);
      enterStudio();
    } catch {
      sessionStorage.removeItem(GH_SESSION_KEY);
      showAuthScreen(loadVault() ? 'login' : 'setup');
    }
  } else {
    showAuthScreen(loadVault() ? 'login' : 'setup');
  }

  // =========================================================================
  // DATA LOADING & STUDIO ENTRY
  // =========================================================================
  async function loadPortfolioData() {
    const draft = localStorage.getItem(DRAFT_KEY);
    if (draft) {
      try { data = JSON.parse(draft); return; } catch { /* ignore */ }
    }
    if (session?.mode === 'github') {
      const r = await fetch(`https://api.github.com/repos/${session.ownerRepo}/contents/data/portfolio.json?ref=main`, {
        headers: {
          Authorization: `Bearer ${session.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        cache: 'no-store',
      });
      if (r.ok) {
        const j = await r.json();
        const bytes = b64ToBytes(j.content.replace(/\n/g, ''));
        data = JSON.parse(new TextDecoder().decode(bytes));
        return;
      }
    }
    const r = await fetch(`data/portfolio.json?v=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('Could not load data/portfolio.json');
    data = await r.json();
  }

  async function enterStudio() {
    try {
      await loadPortfolioData();
    } catch {
      toast('Loaded blank template — import portfolio.json if needed');
      data = { profile: {}, upcoming: [], publications: [], seminars: [], education: [], skills: [], contact: {} };
    }
    data.upcoming = Array.isArray(data.upcoming) ? data.upcoming : [];
    data.publications = Array.isArray(data.publications) ? data.publications : [];
    data.seminars = Array.isArray(data.seminars) ? data.seminars : [];
    data.education = Array.isArray(data.education) ? data.education : [];
    data.skills = Array.isArray(data.skills) ? data.skills : [];

    $('loginView').hidden = true;
    $('appView').hidden = false;

    const pill = $('sessionPill');
    if (session.mode === 'github') {
      pill.textContent = `GitHub Live · @${session.user}`;
      pill.classList.remove('local');
      $('publishBtn').hidden = false;
    } else {
      pill.textContent = 'Offline Draft Mode';
      pill.classList.add('local');
      $('publishBtn').hidden = true;
    }
    updateCounts();
    renderTab();
  }

  // =========================================================================
  // TOPBAR ACTIONS
  // =========================================================================
  $('saveDraftBtn').addEventListener('click', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
    clearDirty();
    toast('Draft saved! Click "Preview ↗" to see your changes.');
  });

  $('signOutBtn').addEventListener('click', () => {
    sessionStorage.removeItem(GH_SESSION_KEY);
    session = null;
    pendingUploads = { photo: null, resume: null };
    $('appView').hidden = true;
    $('loginView').hidden = false;
    showAuthScreen(loadVault() ? 'login' : 'setup');
  });

  async function ghPutFile(path, base64Content, message) {
    const apiUrl = `https://api.github.com/repos/${session.ownerRepo}/contents/${path}`;
    const headers = {
      Authorization: `Bearer ${session.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    };
    let sha = undefined;
    const getRes = await fetch(`${apiUrl}?ref=main`, { headers, cache: 'no-store' });
    if (getRes.ok) {
      sha = (await getRes.json()).sha;
    } else if (getRes.status === 403 || getRes.status === 401) {
      const err = await getRes.json().catch(() => ({}));
      throw new Error(friendlyGhError(getRes.status, err.message, session.ownerRepo));
    }
    const body = { message, content: base64Content, branch: 'main' };
    if (sha) body.sha = sha;
    const putRes = await fetch(apiUrl, { method: 'PUT', headers, body: JSON.stringify(body) });
    if (!putRes.ok) {
      const err = await putRes.json().catch(() => ({}));
      throw new Error(friendlyGhError(putRes.status, err.message, session.ownerRepo));
    }
  }

  $('publishBtn').addEventListener('click', async () => {
    if (session?.mode !== 'github') return;
    const btn = $('publishBtn');
    btn.disabled = true;
    btn.textContent = 'Publishing...';
    try {
      if (pendingUploads.photo) {
        await ghPutFile(pendingUploads.photo.path, pendingUploads.photo.base64, 'Update profile photo via Admin Studio');
        data.profile.photoPath = pendingUploads.photo.path;
        pendingUploads.photo = null;
      }
      if (pendingUploads.resume) {
        await ghPutFile(pendingUploads.resume.path, pendingUploads.resume.base64, 'Update resume PDF via Admin Studio');
        data.profile.resumePath = pendingUploads.resume.path;
        pendingUploads.resume = null;
      }
      const jsonStr = JSON.stringify(data, null, 2) + '\n';
      await ghPutFile('data/portfolio.json', utf8ToBase64(jsonStr), 'Update portfolio content via Admin Studio');
      localStorage.removeItem(DRAFT_KEY);
      clearDirty();
      toast('Published live! GitHub Pages rebuilds in ~30–60s.');
    } catch (err) {
      toast(err.message, 6500);
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Publish Live';
    }
  });

  // Sidebar navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
      renderTab();
    });
  });

  // =========================================================================
  // MODAL HELPER
  // =========================================================================
  const modal = $('itemModal');
  const closeModal = () => { modal.hidden = true; onModalSave = null; };
  $('itemModalClose').addEventListener('click', closeModal);
  $('itemModalCancel').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  $('itemModalForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (onModalSave) onModalSave(new FormData(e.target));
    closeModal();
  });

  function openModal(title, fieldsHtml, saveFn, afterOpen) {
    $('itemModalTitle').textContent = title;
    $('itemModalFields').innerHTML = fieldsHtml;
    onModalSave = saveFn;
    modal.hidden = false;
    if (afterOpen) afterOpen();
  }

  function moveItem(arr, index, dir) {
    const next = index + dir;
    if (next < 0 || next >= arr.length) return;
    [arr[index], arr[next]] = [arr[next], arr[index]];
    markDirty();
    renderTab();
  }

  function deleteItem(arr, index, label) {
    if (!confirm(`Delete "${label}"?`)) return;
    arr.splice(index, 1);
    markDirty();
    renderTab();
    toast('Deleted');
  }

  // =========================================================================
  // TAB RENDERERS
  // =========================================================================
  function renderTab() {
    const root = $('editorContent');
    if (activeTab === 'upcoming') renderUpcoming(root);
    else if (activeTab === 'profile') renderProfile(root);
    else if (activeTab === 'publications') renderPublications(root);
    else if (activeTab === 'seminars') renderSeminars(root);
    else if (activeTab === 'education') renderEducation(root);
    else if (activeTab === 'skills') renderSkills(root);
    else if (activeTab === 'contact') renderContact(root);
    else if (activeTab === 'media') renderMedia(root);
    else if (activeTab === 'theme') renderTheme(root);
    else if (activeTab === 'settings') renderSettings(root);
  }

  // 1) UPCOMING & UPDATES
  function renderUpcoming(root) {
    const items = data.upcoming;
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2>Upcoming &amp; Recent Updates</h2>
            <p>Add upcoming conferences, workshops, papers in press, guest lectures, or awards. Hidden on the site when empty.</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="addUpcomingBtn">+ Add Update</button>
        </div>
        <div class="item-list">
          ${items.length ? items.map((u, i) => `
            <div class="item-row">
              <div class="item-info">
                <div class="item-badges">
                  <span class="mini-badge">${esc(u.category || 'Upcoming')}</span>
                  <span class="mini-badge ${u.visible === false ? 'muted' : 'mint'}">${u.visible === false ? 'Hidden' : 'Visible'}</span>
                  ${u.date ? `<span class="mini-badge muted">${esc(u.date)}</span>` : ''}
                </div>
                <div class="item-title">${esc(u.title)}</div>
                <div class="item-meta">${esc(u.description || '')}</div>
              </div>
              <div class="item-actions">
                <button type="button" class="icon-act" data-up="${i}">↑</button>
                <button type="button" class="icon-act" data-dn="${i}">↓</button>
                <button type="button" class="btn btn-ghost btn-sm" data-edit="${i}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del="${i}">Delete</button>
              </div>
            </div>
          `).join('') : '<div class="empty-box">No upcoming updates yet. Click <strong>+ Add Update</strong> to announce your next conference, paper, or lecture!</div>'}
        </div>
      </div>
    `;
    const openUpForm = (item = null, idx = -1) => {
      openModal(item ? 'Edit Upcoming Update' : 'Add Upcoming Update', `
        <div class="field-grid">
          <div class="field"><label>Category</label>
            <select name="category">
              ${['Upcoming Conference','Paper in Press','Workshop','Guest Lecture','Award / Honor','Announcement'].map((o) =>
                `<option value="${o}" ${item?.category === o ? 'selected' : ''}>${o}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Date / Month</label><input name="date" value="${esc(item?.date || '')}" placeholder="e.g., March 2027"/></div>
        </div>
        <div class="field"><label>Badge Color</label>
          <select name="badgeClass">
            <option value="b-cyan" ${item?.badgeClass === 'b-cyan' ? 'selected' : ''}>Sky Blue</option>
            <option value="b-mint" ${item?.badgeClass === 'b-mint' ? 'selected' : ''}>Emerald</option>
            <option value="b-violet" ${item?.badgeClass === 'b-violet' ? 'selected' : ''}>Violet</option>
            <option value="b-gold" ${item?.badgeClass === 'b-gold' ? 'selected' : ''}>Amber</option>
          </select>
        </div>
        <div class="field"><label>Title *</label><input name="title" required value="${esc(item?.title || '')}" placeholder="e.g., Keynote Talk on WSN & Deep Learning"/></div>
        <div class="field"><label>Description</label><textarea name="description">${esc(item?.description || '')}</textarea></div>
        <div class="field"><label>Optional Link (https://...)</label><input name="link" value="${esc(item?.link || '')}" placeholder="https://"/></div>
        <label class="checkbox-row"><input type="checkbox" name="visible" ${item?.visible === false ? '' : 'checked'}/> Show publicly on portfolio</label>
      `, (fd) => {
        const obj = {
          id: item?.id || uid('up'),
          category: fd.get('category'),
          date: fd.get('date').trim(),
          badgeClass: fd.get('badgeClass'),
          title: fd.get('title').trim(),
          description: fd.get('description').trim(),
          link: fd.get('link').trim(),
          visible: fd.get('visible') === 'on',
        };
        if (idx >= 0) items[idx] = obj; else items.unshift(obj);
        markDirty(); renderTab(); toast('Update saved');
      });
    };
    $('addUpcomingBtn').addEventListener('click', () => openUpForm());
    root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.up, -1)));
    root.querySelectorAll('[data-dn]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.dn, 1)));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openUpForm(items[+b.dataset.edit], +b.dataset.edit)));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteItem(items, +b.dataset.del, items[+b.dataset.del].title)));
  }

  // 2) PROFILE & HERO
  function renderProfile(root) {
    const p = data.profile;
    root.innerHTML = `
      <form class="panel" id="profileForm">
        <div class="panel-head">
          <div><h2>Profile &amp; Hero Details</h2><p>Updates appear across the Hero, Profile card, and Footer.</p></div>
          <button type="submit" class="btn btn-primary btn-sm">Apply Changes</button>
        </div>
        <div class="field-grid">
          <div class="field"><label>Full Name</label><input name="fullName" value="${esc(p.fullName)}"/></div>
          <div class="field"><label>Credentials</label><input name="credentials" value="${esc(p.credentials)}"/></div>
          <div class="field"><label>Name Prefix</label><input name="brandPrefix" value="${esc(p.brandPrefix)}"/></div>
          <div class="field"><label>Name Highlight</label><input name="brandMain" value="${esc(p.brandMain)}"/></div>
          <div class="field"><label>Role / Designation</label><input name="role" value="${esc(p.role)}"/></div>
          <div class="field"><label>Current Institution</label><input name="currentInstitution" value="${esc(p.currentInstitution)}"/></div>
          <div class="field"><label>University</label><input name="university" value="${esc(p.university)}"/></div>
          <div class="field"><label>Location</label><input name="location" value="${esc(p.location)}"/></div>
          <div class="field"><label>Languages Known</label><input name="languages" value="${esc(p.languages)}"/></div>
          <div class="field"><label>CV Updated (Month Day / Year)</label>
            <div class="field-grid" style="gap:0.5rem">
              <input name="cvUpdated" value="${esc(p.cvUpdated)}" placeholder="Jan 24"/>
              <input name="cvYear" value="${esc(p.cvYear)}" placeholder="2026"/>
            </div>
          </div>
        </div>
        <div class="field"><label>Hero Status Chip</label><input name="statusChip" value="${esc(p.statusChip)}"/></div>
        <div class="field"><label>Hero Subtitle</label><input name="subtitle" value="${esc(p.subtitle)}"/></div>
        <div class="field"><label>Hero Intro Paragraph</label><textarea name="lead">${esc(p.lead)}</textarea></div>
        <div class="field"><label>Career Objective</label><textarea name="objective">${esc(p.objective)}</textarea></div>
        <div class="field"><label>Responsibilities Undertaken (one per line)</label><textarea name="responsibilities">${esc((p.responsibilities || []).join('\n'))}</textarea></div>
        <div class="field-grid">
          <div class="field"><label>Area of Interest (comma-separated)</label><input name="interests" value="${esc((p.interests || []).join(', '))}"/></div>
          <div class="field"><label>Subjects Handled (comma-separated)</label><input name="subjectsHandled" value="${esc((p.subjectsHandled || []).join(', '))}"/></div>
        </div>
        <div class="field"><label>Personal Skills (comma-separated)</label><input name="personalSkills" value="${esc((p.personalSkills || []).join(', '))}"/></div>
      </form>
    `;
    const splitList = (s, sep) => String(s || '').split(sep).map((x) => x.trim()).filter(Boolean);
    $('profileForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      Object.assign(data.profile, {
        fullName: fd.get('fullName').trim(), credentials: fd.get('credentials').trim(),
        brandPrefix: fd.get('brandPrefix').trim(), brandMain: fd.get('brandMain').trim(),
        role: fd.get('role').trim(), currentInstitution: fd.get('currentInstitution').trim(),
        university: fd.get('university').trim(), location: fd.get('location').trim(),
        languages: fd.get('languages').trim(), cvUpdated: fd.get('cvUpdated').trim(),
        cvYear: fd.get('cvYear').trim(), statusChip: fd.get('statusChip').trim(),
        subtitle: fd.get('subtitle').trim(), lead: fd.get('lead').trim(),
        objective: fd.get('objective').trim(),
        responsibilities: splitList(fd.get('responsibilities'), '\n'),
        interests: splitList(fd.get('interests'), ','),
        subjectsHandled: splitList(fd.get('subjectsHandled'), ','),
        personalSkills: splitList(fd.get('personalSkills'), ','),
      });
      markDirty();
      toast('Profile updated — click Save Draft or Publish Live');
    });
  }

  // 3) PUBLICATIONS
  function renderPublications(root) {
    const items = data.publications;
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Publications &amp; Conferences</h2><p>Hero counters and filter badges recalculate automatically.</p></div>
          <button type="button" class="btn btn-primary btn-sm" id="addPubBtn">+ Add Publication</button>
        </div>
        <div class="item-list">
          ${items.map((p, i) => `
            <div class="item-row">
              <div class="item-info">
                <div class="item-badges"><span class="mini-badge">${esc(p.badgeLabel)}</span><span class="mini-badge muted">${esc(p.year)}</span></div>
                <div class="item-title">${esc(p.title)}</div>
                <div class="item-meta">${esc(p.venue)} · ${esc(p.authors)}</div>
              </div>
              <div class="item-actions">
                <button type="button" class="icon-act" data-up="${i}">↑</button>
                <button type="button" class="icon-act" data-dn="${i}">↓</button>
                <button type="button" class="btn btn-ghost btn-sm" data-edit="${i}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del="${i}">Delete</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    const badgeMap = { wos: 'b-mint', scopus: 'b-cyan', ugc: 'b-violet', journal: 'b-gold', conference: 'b-gold' };
    const openPubForm = (item = null, idx = -1) => {
      openModal(item ? 'Edit Publication' : 'Add Publication', `
        <div class="field-grid">
          <div class="field"><label>Category</label>
            <select name="category">
              <option value="wos" ${item?.category === 'wos' ? 'selected' : ''}>Web of Science</option>
              <option value="scopus" ${item?.category === 'scopus' ? 'selected' : ''}>Scopus</option>
              <option value="ugc" ${item?.category === 'ugc' ? 'selected' : ''}>UGC</option>
              <option value="journal" ${item?.category === 'journal' ? 'selected' : ''}>Journal</option>
              <option value="conference" ${item?.category === 'conference' ? 'selected' : ''}>Conference</option>
            </select>
          </div>
          <div class="field"><label>Year *</label><input name="year" required value="${esc(item?.year || new Date().getFullYear())}"/></div>
        </div>
        <div class="field"><label>Badge Label *</label><input name="badgeLabel" required value="${esc(item?.badgeLabel || '')}"/></div>
        <div class="field"><label>Paper Title *</label><textarea name="title" required>${esc(item?.title || '')}</textarea></div>
        <div class="field"><label>Journal / Conference Venue *</label><input name="venue" required value="${esc(item?.venue || '')}"/></div>
        <div class="field"><label>Authors *</label><input name="authors" required value="${esc(item?.authors || 'R. Sudhakar')}"/></div>
        <div class="field"><label>Short Summary</label><textarea name="summary">${esc(item?.summary || '')}</textarea></div>
        <div class="field">
          <label>APA Citation <button type="button" class="btn btn-ghost btn-sm" id="autoCiteBtn" style="margin-left:0.5rem;padding:0.15rem 0.5rem;font-size:0.68rem">Auto-generate APA &amp; BibTeX</button></label>
          <textarea name="apa" id="apaField">${esc(item?.apa || '')}</textarea>
        </div>
        <div class="field"><label>BibTeX</label><textarea name="bibtex" id="bibField" class="mono">${esc(item?.bibtex || '')}</textarea></div>
      `, (fd) => {
        const cat = fd.get('category');
        const obj = {
          id: item?.id || uid('pub'), category: cat, badgeClass: badgeMap[cat] || 'b-cyan',
          badgeLabel: fd.get('badgeLabel').trim(), year: fd.get('year').trim(),
          title: fd.get('title').trim(), venue: fd.get('venue').trim(),
          authors: fd.get('authors').trim(), summary: fd.get('summary').trim(),
          apa: fd.get('apa').trim(), bibtex: fd.get('bibtex').trim(),
        };
        if (idx >= 0) items[idx] = obj; else items.unshift(obj);
        markDirty(); renderTab(); toast('Publication saved');
      }, () => {
        $('autoCiteBtn')?.addEventListener('click', () => {
          const f = $('itemModalForm');
          const title = f.title.value.trim(), venue = f.venue.value.trim(), authors = f.authors.value.trim(), year = f.year.value.trim();
          const type = f.category.value === 'conference' ? 'inproceedings' : 'article';
          const key = `sudhakar${year}${title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)}`;
          $('apaField').value = `${authors} (${year}). ${title}. ${venue}.`;
          $('bibField').value = `@${type}{${key},\n  author  = {${authors}},\n  title   = {${title}},\n  ${type === 'inproceedings' ? 'booktitle' : 'journal'} = {${venue}},\n  year    = {${year}}\n}`;
        });
      });
    };
    $('addPubBtn').addEventListener('click', () => openPubForm());
    root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.up, -1)));
    root.querySelectorAll('[data-dn]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.dn, 1)));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openPubForm(items[+b.dataset.edit], +b.dataset.edit)));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteItem(items, +b.dataset.del, items[+b.dataset.del].title)));
  }

  // 4) SEMINARS
  function renderSeminars(root) {
    const items = data.seminars;
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Seminars &amp; Workshops</h2><p>Manage national/international seminars, FDPs, and workshops.</p></div>
          <button type="button" class="btn btn-primary btn-sm" id="addSemBtn">+ Add Seminar</button>
        </div>
        <div class="item-list">
          ${items.map((s, i) => `
            <div class="item-row">
              <div class="item-info">
                <div class="item-badges"><span class="mini-badge">${esc(s.type)}</span><span class="mini-badge muted">${esc(s.year)}</span></div>
                <div class="item-title">${esc(s.title)}</div>
                <div class="item-meta">${esc(s.venue)}</div>
              </div>
              <div class="item-actions">
                <button type="button" class="icon-act" data-up="${i}">↑</button>
                <button type="button" class="icon-act" data-dn="${i}">↓</button>
                <button type="button" class="btn btn-ghost btn-sm" data-edit="${i}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del="${i}">Delete</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    const openSemForm = (item = null, idx = -1) => {
      openModal(item ? 'Edit Seminar' : 'Add Seminar / Workshop', `
        <div class="field-grid">
          <div class="field"><label>Type</label><input name="type" required value="${esc(item?.type || 'National Seminar')}"/></div>
          <div class="field"><label>Year *</label><input name="year" required value="${esc(item?.year || new Date().getFullYear())}"/></div>
        </div>
        <div class="field"><label>Badge Color</label>
          <select name="badgeClass">
            <option value="b-mint" ${item?.badgeClass === 'b-mint' ? 'selected' : ''}>Emerald</option>
            <option value="b-cyan" ${item?.badgeClass === 'b-cyan' ? 'selected' : ''}>Sky Blue</option>
            <option value="b-violet" ${item?.badgeClass === 'b-violet' ? 'selected' : ''}>Violet</option>
            <option value="b-gold" ${item?.badgeClass === 'b-gold' ? 'selected' : ''}>Amber</option>
          </select>
        </div>
        <div class="field"><label>Title *</label><textarea name="title" required>${esc(item?.title || '')}</textarea></div>
        <div class="field"><label>Institution / Venue *</label><input name="venue" required value="${esc(item?.venue || '')}"/></div>
      `, (fd) => {
        const obj = {
          id: item?.id || uid('sem'), type: fd.get('type').trim(), year: fd.get('year').trim(),
          badgeClass: fd.get('badgeClass'), title: fd.get('title').trim(), venue: fd.get('venue').trim(),
        };
        if (idx >= 0) items[idx] = obj; else items.unshift(obj);
        markDirty(); renderTab(); toast('Seminar saved');
      });
    };
    $('addSemBtn').addEventListener('click', () => openSemForm());
    root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.up, -1)));
    root.querySelectorAll('[data-dn]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.dn, 1)));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openSemForm(items[+b.dataset.edit], +b.dataset.edit)));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteItem(items, +b.dataset.del, items[+b.dataset.del].title)));
  }

  // 5) EDUCATION
  function renderEducation(root) {
    const items = data.education;
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Educational Qualification</h2><p>Add, edit, or reorder degrees and certifications.</p></div>
          <button type="button" class="btn btn-primary btn-sm" id="addEduBtn">+ Add Degree</button>
        </div>
        <div class="item-list">
          ${items.map((e, i) => `
            <div class="item-row">
              <div class="item-info">
                <div class="item-badges"><span class="mini-badge">${esc(e.year)}</span>${e.badge ? `<span class="mini-badge mint">${esc(e.badge)}</span>` : ''}</div>
                <div class="item-title">${esc(e.degree)}</div>
                <div class="item-meta">${esc(e.institution)}</div>
              </div>
              <div class="item-actions">
                <button type="button" class="icon-act" data-up="${i}">↑</button>
                <button type="button" class="icon-act" data-dn="${i}">↓</button>
                <button type="button" class="btn btn-ghost btn-sm" data-edit="${i}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del="${i}">Delete</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    const openEduForm = (item = null, idx = -1) => {
      openModal(item ? 'Edit Qualification' : 'Add Qualification', `
        <div class="field-grid">
          <div class="field"><label>Year / Status *</label><input name="year" required value="${esc(item?.year || '')}"/></div>
          <div class="field"><label>Grade / Remarks</label><input name="badge" value="${esc(item?.badge || '')}"/></div>
        </div>
        <div class="field"><label>Accent Color</label>
          <select name="color">
            <option value="cyan" ${item?.nodeClass === 'n-cyan' ? 'selected' : ''}>Sky Blue</option>
            <option value="violet" ${item?.nodeClass === 'n-violet' ? 'selected' : ''}>Violet</option>
            <option value="mint" ${item?.nodeClass === 'n-mint' ? 'selected' : ''}>Emerald</option>
            <option value="neutral" ${!item?.nodeClass ? 'selected' : ''}>Neutral Slate</option>
          </select>
        </div>
        <div class="field"><label>Degree *</label><input name="degree" required value="${esc(item?.degree || '')}"/></div>
        <div class="field"><label>Institution &amp; University *</label><input name="institution" required value="${esc(item?.institution || '')}"/></div>
      `, (fd) => {
        const col = fd.get('color');
        const obj = {
          id: item?.id || uid('edu'), year: fd.get('year').trim(), badge: fd.get('badge').trim(),
          badgeClass: col === 'neutral' ? 'b-neutral' : `b-${col}`,
          nodeClass: col === 'neutral' ? '' : `n-${col}`,
          degree: fd.get('degree').trim(), institution: fd.get('institution').trim(),
        };
        if (idx >= 0) items[idx] = obj; else items.unshift(obj);
        markDirty(); renderTab(); toast('Qualification saved');
      });
    };
    $('addEduBtn').addEventListener('click', () => openEduForm());
    root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.up, -1)));
    root.querySelectorAll('[data-dn]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.dn, 1)));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEduForm(items[+b.dataset.edit], +b.dataset.edit)));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteItem(items, +b.dataset.del, items[+b.dataset.del].degree)));
  }

  // 6) SKILLS
  function renderSkills(root) {
    const items = data.skills;
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Technical Skills</h2><p>Manage skill categories and individual technologies.</p></div>
          <button type="button" class="btn btn-primary btn-sm" id="addSkillBtn">+ Add Category</button>
        </div>
        <div class="item-list">
          ${items.map((g, i) => `
            <div class="item-row">
              <div class="item-info">
                <div class="item-title">${esc(g.category)}</div>
                <div class="item-meta">${esc((g.items || []).join(', '))}</div>
              </div>
              <div class="item-actions">
                <button type="button" class="icon-act" data-up="${i}">↑</button>
                <button type="button" class="icon-act" data-dn="${i}">↓</button>
                <button type="button" class="btn btn-ghost btn-sm" data-edit="${i}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del="${i}">Delete</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    const openSkillForm = (item = null, idx = -1) => {
      openModal(item ? 'Edit Skill Category' : 'Add Skill Category', `
        <div class="field"><label>Category Name *</label><input name="category" required value="${esc(item?.category || '')}"/></div>
        <div class="field"><label>Skills (comma-separated) *</label><textarea name="items" required>${esc((item?.items || []).join(', '))}</textarea></div>
      `, (fd) => {
        const obj = {
          id: item?.id || uid('sk'), category: fd.get('category').trim(),
          items: fd.get('items').split(',').map((x) => x.trim()).filter(Boolean),
        };
        if (idx >= 0) items[idx] = obj; else items.push(obj);
        markDirty(); renderTab(); toast('Skill category saved');
      });
    };
    $('addSkillBtn').addEventListener('click', () => openSkillForm());
    root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.up, -1)));
    root.querySelectorAll('[data-dn]').forEach((b) => b.addEventListener('click', () => moveItem(items, +b.dataset.dn, 1)));
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openSkillForm(items[+b.dataset.edit], +b.dataset.edit)));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteItem(items, +b.dataset.del, items[+b.dataset.del].category)));
  }

  // 7) CONTACT & REFERENCE
  function renderContact(root) {
    const c = data.contact;
    root.innerHTML = `
      <form class="panel" id="contactForm">
        <div class="panel-head">
          <div><h2>Contact &amp; Academic Reference</h2><p>Update contact details, address, reference, and declaration date.</p></div>
          <button type="submit" class="btn btn-primary btn-sm">Apply Changes</button>
        </div>
        <div class="field-grid">
          <div class="field"><label>Mobile Number</label><input name="mobile" value="${esc(c.mobile)}"/></div>
          <div class="field"><label>Primary E-Mail</label><input name="primaryEmail" type="email" value="${esc(c.primaryEmail)}"/></div>
          <div class="field"><label>Alternate E-Mail</label><input name="altEmail" type="email" value="${esc(c.altEmail)}"/></div>
          <div class="field"><label>Declaration Date</label><input name="declarationDate" value="${esc(c.declarationDate)}"/></div>
        </div>
        <div class="field"><label>Permanent Address</label><textarea name="address">${esc(c.address)}</textarea></div>
        <div class="field"><label>Contact Subtext</label><textarea name="subtext">${esc(c.subtext)}</textarea></div>
        <div class="field-grid">
          <div class="field"><label>Reference Name</label><input name="referenceName" value="${esc(c.referenceName)}"/></div>
          <div class="field"><label>Reference Role</label><input name="referenceRole" value="${esc(c.referenceRole)}"/></div>
          <div class="field"><label>Reference Institution</label><input name="referenceInstitution" value="${esc(c.referenceInstitution)}"/></div>
          <div class="field"><label>Reference Location</label><input name="referenceLocation" value="${esc(c.referenceLocation)}"/></div>
          <div class="field"><label>Reference Phone</label><input name="referencePhone" value="${esc(c.referencePhone)}"/></div>
          <div class="field"><label>Declaration Place</label><input name="declarationPlace" value="${esc(c.declarationPlace)}"/></div>
        </div>
      </form>
    `;
    $('contactForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const mob = fd.get('mobile').trim(), addr = fd.get('address').trim(), rph = fd.get('referencePhone').trim();
      Object.assign(data.contact, {
        mobile: mob, mobileHref: mob.replace(/[^+\d]/g, ''),
        primaryEmail: fd.get('primaryEmail').trim(), altEmail: fd.get('altEmail').trim(),
        address: addr, addressCopy: addr.replace(/\n/g, ' '), subtext: fd.get('subtext').trim(),
        referenceName: fd.get('referenceName').trim(), referenceRole: fd.get('referenceRole').trim(),
        referenceInstitution: fd.get('referenceInstitution').trim(), referenceLocation: fd.get('referenceLocation').trim(),
        referencePhone: rph, referencePhoneHref: rph.replace(/[^+\d]/g, ''),
        declarationPlace: fd.get('declarationPlace').trim(), declarationDate: fd.get('declarationDate').trim(),
      });
      markDirty(); toast('Contact details updated');
    });
  }

  // 8) PHOTO, CV & BACKUP
  function renderMedia(root) {
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Photo, Resume PDF &amp; Backup</h2><p>Replace your portrait/CV (uploaded when you click <strong>Publish Live</strong>) or export/import JSON.</p></div>
        </div>
        <div class="media-grid">
          <div class="media-box">
            <h3>Profile Portrait</h3>
            <img id="mediaPhotoPreview" class="media-preview" src="${esc(data.profile.photoPath || 'assets/sudhakar-photo.jpeg')}" alt="Current portrait"/>
            <p>${pendingUploads.photo ? `Queued: <strong>${esc(pendingUploads.photo.name)}</strong>` : 'Upload a new JPG/PNG/WebP headshot.'}</p>
            <input type="file" id="photoInput" accept="image/*"/>
          </div>
          <div class="media-box">
            <h3>Resume PDF</h3>
            <p>${pendingUploads.resume ? `Queued: <strong>${esc(pendingUploads.resume.name)}</strong>` : `Current: <code>${esc(data.profile.resumePath || 'assets/R_Sudhakar_Resume.pdf')}</code>`}</p>
            <input type="file" id="resumeInput" accept="application/pdf"/>
          </div>
        </div>
        <div class="media-box">
          <h3>JSON Backup &amp; Reset</h3>
          <div class="backup-row">
            <button type="button" class="btn btn-primary btn-sm" id="exportJsonBtn">Export portfolio.json</button>
            <label class="btn btn-ghost btn-sm" style="margin:0">Import JSON <input type="file" id="importJsonInput" accept="application/json" hidden/></label>
            <button type="button" class="btn btn-danger btn-sm" id="resetDraftBtn">Discard Draft &amp; Reload Live</button>
          </div>
        </div>
      </div>
    `;
    $('photoInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      const ext = (f.name.split('.').pop() || 'jpeg').toLowerCase();
      pendingUploads.photo = { name: f.name, base64: await fileToBase64(f), path: `assets/sudhakar-photo.${ext}` };
      $('mediaPhotoPreview').src = URL.createObjectURL(f);
      markDirty(); toast('Photo queued — click Publish Live to upload');
    });
    $('resumeInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      pendingUploads.resume = { name: f.name, base64: await fileToBase64(f), path: 'assets/R_Sudhakar_Resume.pdf' };
      markDirty(); toast('Resume PDF queued — click Publish Live to upload');
    });
    $('exportJsonBtn').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = 'portfolio.json'; a.click();
      toast('Exported portfolio.json');
    });
    $('importJsonInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      try { data = JSON.parse(await f.text()); markDirty(); renderTab(); toast('Imported JSON backup'); }
      catch { toast('Invalid JSON file'); }
    });
    $('resetDraftBtn').addEventListener('click', async () => {
      if (!confirm('Discard local draft and reload live data/portfolio.json?')) return;
      localStorage.removeItem(DRAFT_KEY); pendingUploads = { photo: null, resume: null }; clearDirty();
      await loadPortfolioData(); updateCounts(); renderTab(); toast('Reloaded live data');
    });
  }

  // 8B) THEME & LAYOUT STUDIO (2 Full Site Layouts + 8 Presets + Custom Mode)
  const THEME_PRESETS = {
    light:       { name:'Bright Porcelain', desc:'Crisp airy white & sky blue',   bg:'#f8fafc', bgAlt:'#f1f5f9', surface:'#ffffff', text:'#0f172a', textSoft:'#475569', muted:'#64748b', cyan:'#0284c7', mint:'#059669', violet:'#7c3aed', gold:'#d97706', isDark:false },
    tunisDark:   { name:'Tunis Gold Dark',  desc:'Signature #111 & golden amber', bg:'#111111', bgAlt:'#161616', surface:'#1d1d1d', text:'#ffffff', textSoft:'#c4c4c4', muted:'#8e8e8e', cyan:'#ffb400', mint:'#ffb400', violet:'#f59e0b', gold:'#ffb400', isDark:true },
    tunisLight:  { name:'Tunis Gold Light', desc:'Crisp white & golden amber',    bg:'#ffffff', bgAlt:'#f7f7f7', surface:'#ffffff', text:'#1f2937', textSoft:'#555555', muted:'#777777', cyan:'#ffb400', mint:'#d97706', violet:'#7c3aed', gold:'#ffb400', isDark:false },
    midnight:    { name:'Midnight Slate',   desc:'Sleek dark navy & cyan',        bg:'#0b1120', bgAlt:'#0f172a', surface:'#151f34', text:'#f1f5f9', textSoft:'#a9b8cf', muted:'#7184a1', cyan:'#38bdf8', mint:'#34d399', violet:'#a78bfa', gold:'#fbbf24', isDark:true },
    indigo:      { name:'Royal Indigo',     desc:'Clean academic indigo',         bg:'#f6f7fb', bgAlt:'#eceff7', surface:'#ffffff', text:'#1e1b4b', textSoft:'#475569', muted:'#64748b', cyan:'#4f46e5', mint:'#0d9488', violet:'#7c3aed', gold:'#d97706', isDark:false },
    emerald:     { name:'Botanical Mint',   desc:'Fresh forest emerald',          bg:'#f3faf7', bgAlt:'#e6f4ee', surface:'#ffffff', text:'#062d22', textSoft:'#3f5f54', muted:'#5c7d72', cyan:'#047857', mint:'#0284c7', violet:'#6d28d9', gold:'#b45309', isDark:false },
    sand:        { name:'Warm Ivory',       desc:'Editorial parchment & gold',    bg:'#fbf8f3', bgAlt:'#f3ede2', surface:'#fffdf9', text:'#231d16', textSoft:'#5c5144', muted:'#7a6f62', cyan:'#b45309', mint:'#0f766e', violet:'#6d28d9', gold:'#c2410c', isDark:false },
    graphite:    { name:'Graphite Dark',    desc:'Executive matte carbon',        bg:'#14171d', bgAlt:'#191d25', surface:'#1f252f', text:'#f3f4f6', textSoft:'#b2bac6', muted:'#7d8796', cyan:'#60a5fa', mint:'#4ade80', violet:'#c084fc', gold:'#fbbf24', isDark:true },
  };
  const FONT_LABELS = {
    editorial: ['Playfair Display (Editorial Serif)', "'Playfair Display', Georgia, serif"],
    modern:    ['Plus Jakarta Sans (Modern Sans)', "'DM Sans', sans-serif"],
    classic:   ['Georgia (Classic Journal Serif)', "Georgia, 'Times New Roman', serif"],
  };
  const RADIUS_LABELS = {
    rounded: ['Rounded (16px)', '16px', '10px'],
    sharp:   ['Sharp Architectural (4px)', '4px', '4px'],
    soft:    ['Soft Pill (24px)', '24px', '999px'],
  };

  function renderTheme(root) {
    if (!data.theme || typeof data.theme !== 'object') {
      data.theme = { layout: 'classic', preset: 'light', font: 'editorial', radius: 'rounded', custom: { ...THEME_PRESETS.light } };
    }
    const t = data.theme;
    if (!t.layout) t.layout = 'classic';
    const activeColors = t.preset === 'custom'
      ? { ...THEME_PRESETS.light, ...(t.custom || {}) }
      : (THEME_PRESETS[t.preset] || THEME_PRESETS.light);
    if (!t.custom) t.custom = { ...activeColors };

    const [, rc, rs] = RADIUS_LABELS[t.radius] || RADIUS_LABELS.rounded;
    const [, fontCss] = FONT_LABELS[t.font] || FONT_LABELS.editorial;

    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Theme &amp; Layout Studio</h2><p>Switch between <strong>2 full site layouts</strong>, 8 color presets, or Custom Mode — then click <strong>Save Draft</strong> or <strong>Publish Live</strong>.</p></div>
        </div>

        <h3 style="font-size:0.92rem;margin-bottom:0.75rem">Full Site Layout Format</h3>
        <div class="layout-grid">
          <button type="button" class="layout-card${t.layout !== 'tunis' ? ' active' : ''}" data-layout="classic">
            <div class="layout-wire lw-classic"></div>
            <div class="preset-name">Modern 3D Academic</div>
            <div class="preset-desc">Top navbar, large Hero 3D model showcase, crisp multi-band layout</div>
          </button>
          <button type="button" class="layout-card${t.layout === 'tunis' ? ' active' : ''}" data-layout="tunis">
            <div class="layout-wire lw-tunis"><span class="lw-dots"><i></i><i></i><i></i><i></i></span></div>
            <div class="preset-name">Tunis Editorial Split</div>
            <div class="preset-desc">Diagonal accent slab, framed left portrait, right circular icon rail, watermark titles &amp; pill buttons</div>
          </button>
        </div>

        <h3 style="font-size:0.92rem;margin-bottom:0.75rem">Preset Themes &amp; Color Skins</h3>
        <div class="preset-grid">
          ${Object.entries(THEME_PRESETS).map(([key, pr]) => `
            <button type="button" class="preset-card${t.preset === key ? ' active' : ''}" data-preset="${key}">
              <div class="preset-swatches">
                <i style="background:${pr.bg}"></i>
                <i style="background:${pr.surface}"></i>
                <i style="background:${pr.cyan}"></i>
                <i style="background:${pr.mint}"></i>
              </div>
              <div class="preset-name">${esc(pr.name)}</div>
              <div class="preset-desc">${esc(pr.desc)}</div>
            </button>
          `).join('')}
        </div>

        <div class="media-box" style="margin-bottom:1.1rem">
          <h3>Typography &amp; Card Format</h3>
          <div class="field-grid" style="margin-top:0.75rem">
            <div class="field" style="margin-bottom:0"><label>Name Font Style</label>
              <select id="themeFontSel">
                ${Object.entries(FONT_LABELS).map(([k, [lbl]]) => `<option value="${k}" ${t.font === k ? 'selected' : ''}>${lbl}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="margin-bottom:0"><label>Card &amp; Button Corners</label>
              <select id="themeRadiusSel">
                ${Object.entries(RADIUS_LABELS).map(([k, [lbl]]) => `<option value="${k}" ${t.radius === k ? 'selected' : ''}>${lbl}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>

        <div class="media-box">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.75rem">
            <div>
              <h3 style="margin-bottom:0.15rem">Custom Theme Mode ${t.preset === 'custom' ? '<span class="mini-badge mint" style="margin-left:0.4rem">Active</span>' : ''}</h3>
              <p style="margin:0">Adjust any color below to automatically switch into Custom Mode.</p>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="activateCustomBtn">Use Custom Colors</button>
          </div>
          <div class="color-grid">
            ${[
              ['bg', 'Background'], ['bgAlt', 'Alt Section'], ['surface', 'Card Surface'],
              ['text', 'Main Text'], ['textSoft', 'Sub Text'], ['cyan', 'Primary Accent'], ['mint', 'Secondary Accent'],
            ].map(([key, label]) => `
              <label class="color-field">
                <input type="color" data-ckey="${key}" value="${esc(t.custom[key] || activeColors[key])}"/>
                <div><span>${label}</span><small>${esc((t.custom[key] || activeColors[key]).toUpperCase())}</small></div>
              </label>
            `).join('')}
          </div>
          <label class="checkbox-row" style="margin-bottom:0">
            <input type="checkbox" id="themeIsDarkChk" ${activeColors.isDark ? 'checked' : ''}/>
            Dark surface mode (optimizes borders, navbar, and contrast for dark backgrounds)
          </label>
        </div>

        <div class="theme-preview" id="themeLivePreview" style="background:${activeColors.bg};color:${activeColors.text};border-radius:${rc}">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem">
            <strong style="font-family:${fontCss};font-size:1.15rem;color:${activeColors.cyan}">${esc(data.profile.fullName || 'Dr.R.SUDHAKAR')}</strong>
            <span class="tp-badge" style="color:${activeColors.mint};border:1px solid ${activeColors.mint};background:${activeColors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.03)'}">${t.preset === 'custom' ? 'CUSTOM MODE' : esc((THEME_PRESETS[t.preset]?.name || 'LIGHT').toUpperCase())}</span>
          </div>
          <div class="tp-card" style="background:${activeColors.surface};border-radius:${rc}">
            <div class="tp-title" style="font-family:${fontCss};color:${activeColors.text}">Live Theme Preview</div>
            <div class="tp-sub" style="color:${activeColors.textSoft}">${esc(data.profile.role || 'Assistant Professor')} · ${esc(data.profile.currentInstitution || 'Dr.R.A.N.M Arts and Science College')}</div>
            <span class="tp-btn" style="background:${activeColors.cyan};color:${activeColors.isDark ? '#061019' : '#ffffff'};border-radius:${rs}">Explore Research</span>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-layout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ly = btn.dataset.layout;
        t.layout = ly;
        if (ly === 'tunis' && t.preset === 'light') {
          t.preset = 'tunisDark';
          t.custom = { ...THEME_PRESETS.tunisDark };
        }
        markDirty();
        renderTheme(root);
        toast(ly === 'tunis' ? 'Switched to Tunis Editorial Split layout! Click Preview ↗ or Publish Live' : 'Switched to Modern 3D Academic layout!');
      });
    });

    root.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.preset;
        t.preset = key;
        t.custom = { ...THEME_PRESETS[key] };
        markDirty();
        renderTheme(root);
        toast(`Applied "${THEME_PRESETS[key].name}" theme — Save Draft or Publish Live`);
      });
    });

    $('themeFontSel').addEventListener('change', (e) => {
      t.font = e.target.value;
      markDirty();
      renderTheme(root);
    });
    $('themeRadiusSel').addEventListener('change', (e) => {
      t.radius = e.target.value;
      markDirty();
      renderTheme(root);
    });
    $('activateCustomBtn').addEventListener('click', () => {
      t.preset = 'custom';
      markDirty();
      renderTheme(root);
      toast('Switched to Custom Theme Mode');
    });
    root.querySelectorAll('[data-ckey]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const key = e.target.dataset.ckey;
        t.preset = 'custom';
        t.custom[key] = e.target.value;
        e.target.parentElement.querySelector('small').textContent = e.target.value.toUpperCase();
        markDirty();
        // Fast live preview update without rebuilding entire DOM during drag
        const pv = $('themeLivePreview');
        if (pv) {
          pv.style.background = t.custom.bg;
          pv.style.color = t.custom.text;
          const card = pv.querySelector('.tp-card');
          if (card) card.style.background = t.custom.surface;
          const ttl = pv.querySelector('.tp-title');
          if (ttl) ttl.style.color = t.custom.text;
          const sub = pv.querySelector('.tp-sub');
          if (sub) sub.style.color = t.custom.textSoft;
          const btn = pv.querySelector('.tp-btn');
          if (btn) btn.style.background = t.custom.cyan;
          const nm = pv.querySelector('strong');
          if (nm) nm.style.color = t.custom.cyan;
        }
      });
    });
    $('themeIsDarkChk').addEventListener('change', (e) => {
      t.preset = 'custom';
      t.custom.isDark = e.target.checked;
      markDirty();
      renderTheme(root);
    });
  }

  // 9) INSIDE ADMIN SETTINGS — Repository, GitHub Token & Username/Password Management
  function renderSettings(root) {
    const vault = loadVault();
    const isGh = session.mode === 'github';
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>GitHub &amp; Security Settings</h2><p>Manage your connected repository, encrypted Personal Access Token, and admin login credentials.</p></div>
        </div>

        <div class="settings-status">
          <div>
            <strong>${isGh ? `Connected to @${esc(session.user)}` : 'Currently in Offline Draft Mode'}</strong>
            <p>${isGh ? `Repository: <code>${esc(session.ownerRepo)}</code> · Token is encrypted inside this browser with PBKDF2 + AES-GCM.` : 'Link your GitHub repository below to enable 1-click Publish Live and Username/Password login.'}</p>
          </div>
          <span class="mini-badge ${isGh ? 'mint' : 'muted'}">${isGh ? 'Live Publish Ready' : 'Offline Only'}</span>
        </div>

        <form id="settingsCredsForm" class="media-box" style="margin-bottom:1.1rem">
          <h3>${isGh ? 'Update Repository, Token or Admin Login' : 'Link GitHub & Create Admin Login'}</h3>
          <p>Verify a GitHub token and save your encrypted username &amp; password for quick future sign-ins.</p>
          <div class="field"><label>Repository</label><input name="repo" value="${esc(isGh ? session.ownerRepo : (vault?.ownerRepo || 'sudhakarstark/dr-sudhakar-portfolio'))}" required/></div>
          <div class="field"><label>GitHub Personal Access Token</label><input name="token" type="password" placeholder="${isGh ? 'Leave blank to keep current saved token' : 'ghp_... or github_pat_...'}" autocomplete="off"/></div>
          <div class="field"><label>Admin Username</label><input name="username" minlength="3" placeholder="e.g., sudhakar" required/></div>
          <div class="field-grid">
            <div class="field"><label>New Password</label><input name="password" type="password" minlength="6" required/></div>
            <div class="field"><label>Confirm Password</label><input name="confirm" type="password" minlength="6" required/></div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" id="saveSettingsBtn">Save &amp; Encrypt Credentials</button>
        </form>

        <div class="media-box">
          <h3>Reset Admin Setup on This Browser</h3>
          <p>Removes the encrypted admin vault from this browser so the First-Time Setup screen appears next visit (does not delete your live website).</p>
          <button type="button" class="btn btn-danger btn-sm" id="disconnectVaultBtn">Disconnect &amp; Reset Setup</button>
        </div>
      </div>
    `;

    $('settingsCredsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const repo = cleanRepo(fd.get('repo'));
      const newToken = fd.get('token').trim() || (isGh ? session.token : '');
      const username = fd.get('username').trim();
      const password = fd.get('password');
      if (!newToken) { toast('Please enter your GitHub Personal Access Token'); return; }
      if (password !== fd.get('confirm')) { toast('Passwords do not match'); return; }
      const btn = $('saveSettingsBtn');
      btn.disabled = true; btn.textContent = 'Saving...';
      try {
        const verified = await verifyGitHubToken(repo, newToken);
        await saveVault({ username, password, ownerRepo: verified.ownerRepo, token: verified.token, githubUser: verified.user });
        session = { mode: 'github', ownerRepo: verified.ownerRepo, token: verified.token, user: verified.user };
        sessionStorage.setItem(GH_SESSION_KEY, JSON.stringify(session));
        $('sessionPill').textContent = `GitHub Live · @${verified.user}`;
        $('sessionPill').classList.remove('local');
        $('publishBtn').hidden = false;
        toast('Credentials & GitHub token encrypted and saved!');
        renderSettings(root);
      } catch (err) {
        toast(err.message, 6000);
        alert(err.message);
      } finally {
        btn.disabled = false; btn.textContent = 'Save & Encrypt Credentials';
      }
    });

    $('disconnectVaultBtn').addEventListener('click', () => {
      if (!confirm('Reset admin login & remove saved GitHub token from this browser?')) return;
      localStorage.removeItem(VAULT_KEY);
      sessionStorage.removeItem(GH_SESSION_KEY);
      session = null;
      $('appView').hidden = true;
      $('loginView').hidden = false;
      showAuthScreen('setup');
      toast('Admin setup reset — ready for new admin setup');
    });
  }
})();
