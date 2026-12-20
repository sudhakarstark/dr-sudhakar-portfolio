/**
 * admin.js — Secure Zero-Backend Admin Studio for Dr.R.SUDHAKAR Portfolio
 * Supports:
 *  1) GitHub Live Mode  — verifies PAT against GitHub API and commits directly to data/portfolio.json + assets/
 *  2) Local Draft Mode  — SHA-256 hashed local passcode in localStorage + Preview + Export/Import JSON
 */
(() => {
  'use strict';

  const DRAFT_KEY = 'portfolio_draft_v1';
  const PASS_KEY = 'portfolio_admin_pass_sha256';
  const GH_SESSION_KEY = 'portfolio_admin_gh_session';

  let data = null;
  let activeTab = 'upcoming';
  let dirty = false;
  let session = null; // { mode: 'github', ownerRepo, token, user } | { mode: 'local' }
  let pendingUploads = { photo: null, resume: null }; // { name, base64, path }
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

  async function sha256(str) {
    const buf = new TextEncoder().encode(str);
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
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
  // AUTH TABS & LOGIN
  // =========================================================================
  document.querySelectorAll('.auth-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.auth;
      document.querySelectorAll('.auth-tab').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      $('githubLoginForm').hidden = target !== 'github';
      $('localLoginForm').hidden = target !== 'local';
    });
  });

  // Detect whether a local passcode already exists
  const existingHash = localStorage.getItem(PASS_KEY);
  if (existingHash) {
    $('localModeNote').textContent = 'Enter your local passcode to unlock the browser draft studio.';
    $('localConfirmWrap').hidden = true;
    $('localLoginBtn').textContent = 'Unlock Local Studio';
  }

  function friendlyGhError(status, message, ownerRepo) {
    const m = String(message || '');
    if (status === 401) {
      return 'Invalid or expired token (401). Please generate a new GitHub token and paste it carefully.';
    }
    if (/resource not accessible by personal access token/i.test(m) || status === 403) {
      return `Permission denied (403: Resource not accessible by personal access token). Fix your token on GitHub → Settings → Developer settings → Personal access tokens: (1) Set Repository access to "Only select repositories" → "${ownerRepo}" (NOT Public repositories read-only), and (2) under Repository permissions, set "Contents" to "Read and write". Then click "Update token" or generate a new one.`;
    }
    if (status === 404) {
      return `Repository or file not found (404) for "${ownerRepo}". Check the repository name and confirm it is selected in your token's Repository access.`;
    }
    return m || `GitHub API error (${status})`;
  }

  $('githubLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('ghError');
    errEl.hidden = true;
    const ownerRepo = $('ghOwner').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
    const token = $('ghToken').value.trim();
    const btn = $('ghLoginBtn');
    btn.disabled = true;
    btn.textContent = 'Verifying...';

    try {
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      const [uRes, rRes] = await Promise.all([
        fetch('https://api.github.com/user', { headers }),
        fetch(`https://api.github.com/repos/${ownerRepo}`, { headers }),
      ]);
      if (!uRes.ok) {
        const j = await uRes.json().catch(() => ({}));
        throw new Error(friendlyGhError(uRes.status, j.message, ownerRepo));
      }
      if (!rRes.ok) {
        const j = await rRes.json().catch(() => ({}));
        throw new Error(friendlyGhError(rRes.status, j.message, ownerRepo));
      }
      const user = await uRes.json();
      const repo = await rRes.json();
      if (repo.permissions && repo.permissions.push === false) {
        throw new Error(friendlyGhError(403, 'Resource not accessible by personal access token', ownerRepo));
      }

      // Check Contents read scope right away so issues show on login instead of publish
      const cRes = await fetch(`https://api.github.com/repos/${ownerRepo}/contents/data/portfolio.json?ref=main`, { headers, cache: 'no-store' });
      if (!cRes.ok && cRes.status === 403) {
        const j = await cRes.json().catch(() => ({}));
        throw new Error(friendlyGhError(403, j.message, ownerRepo));
      }

      session = { mode: 'github', ownerRepo, token, user: user.login };
      sessionStorage.setItem(GH_SESSION_KEY, JSON.stringify(session));
      await enterStudio();
      toast(`Signed in as @${user.login}`);
    } catch (err) {
      errEl.textContent = err.message || 'Sign-in failed.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Verify & Sign In';
    }
  });

  $('localLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('localError');
    errEl.hidden = true;
    const pass = $('localPass').value;
    const saved = localStorage.getItem(PASS_KEY);

    try {
      const hashed = await sha256(pass);
      if (!saved) {
        if (pass !== $('localPassConfirm').value) {
          errEl.textContent = 'Passcodes do not match.';
          errEl.hidden = false;
          return;
        }
        localStorage.setItem(PASS_KEY, hashed);
        toast('Local passcode created');
      } else if (hashed !== saved) {
        errEl.textContent = 'Incorrect passcode.';
        errEl.hidden = false;
        return;
      }
      session = { mode: 'local' };
      await enterStudio();
    } catch (err) {
      errEl.textContent = err.message || 'Unlock failed.';
      errEl.hidden = false;
    }
  });

  // Restore active GitHub session within same tab
  const savedGh = sessionStorage.getItem(GH_SESSION_KEY);
  if (savedGh) {
    try {
      session = JSON.parse(savedGh);
      enterStudio();
    } catch { sessionStorage.removeItem(GH_SESSION_KEY); }
  }

  async function loadPortfolioData() {
    // Prefer unsaved draft if user already edited earlier
    const draft = localStorage.getItem(DRAFT_KEY);
    if (draft) {
      try {
        data = JSON.parse(draft);
        return;
      } catch { /* fall through */ }
    }
    if (session?.mode === 'github') {
      const r = await fetch(`https://api.github.com/repos/${session.ownerRepo}/contents/data/portfolio.json`, {
        headers: { Authorization: `Bearer ${session.token}`, Accept: 'application/vnd.github+json' },
        cache: 'no-store',
      });
      if (r.ok) {
        const j = await r.json();
        const bin = atob(j.content.replace(/\n/g, ''));
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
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
    } catch (err) {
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
      pill.textContent = 'Local Draft Mode';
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
    $('ghToken').value = '';
    $('localPass').value = '';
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
      const existing = await getRes.json();
      sha = existing.sha;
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
        <div class="item-list" id="upcomingItems">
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
                <button type="button" class="icon-act" data-up="${i}" title="Move up">↑</button>
                <button type="button" class="icon-act" data-dn="${i}" title="Move down">↓</button>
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
        <div class="field"><label>Description</label><textarea name="description" placeholder="Short details, venue, or announcement note...">${esc(item?.description || '')}</textarea></div>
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
          <div><h2>Profile &amp; Hero Details</h2><p>Updates immediately appear across the Hero, Profile card, and Footer.</p></div>
          <button type="submit" class="btn btn-primary btn-sm">Apply Changes</button>
        </div>
        <div class="field-grid">
          <div class="field"><label>Full Name</label><input name="fullName" value="${esc(p.fullName)}"/></div>
          <div class="field"><label>Credentials</label><input name="credentials" value="${esc(p.credentials)}"/></div>
          <div class="field"><label>Name Prefix (e.g. Dr.R.)</label><input name="brandPrefix" value="${esc(p.brandPrefix)}"/></div>
          <div class="field"><label>Name Highlight (e.g. SUDHAKAR)</label><input name="brandMain" value="${esc(p.brandMain)}"/></div>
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
        fullName: fd.get('fullName').trim(),
        credentials: fd.get('credentials').trim(),
        brandPrefix: fd.get('brandPrefix').trim(),
        brandMain: fd.get('brandMain').trim(),
        role: fd.get('role').trim(),
        currentInstitution: fd.get('currentInstitution').trim(),
        university: fd.get('university').trim(),
        location: fd.get('location').trim(),
        languages: fd.get('languages').trim(),
        cvUpdated: fd.get('cvUpdated').trim(),
        cvYear: fd.get('cvYear').trim(),
        statusChip: fd.get('statusChip').trim(),
        subtitle: fd.get('subtitle').trim(),
        lead: fd.get('lead').trim(),
        objective: fd.get('objective').trim(),
        responsibilities: splitList(fd.get('responsibilities'), '\n'),
        interests: splitList(fd.get('interests'), ','),
        subjectsHandled: splitList(fd.get('subjectsHandled'), ','),
        personalSkills: splitList(fd.get('personalSkills'), ','),
      });
      markDirty();
      toast('Profile changes applied — click Save Draft or Publish Live');
    });
  }

  // 3) PUBLICATIONS & CONFERENCES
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
                <div class="item-badges">
                  <span class="mini-badge">${esc(p.badgeLabel)}</span>
                  <span class="mini-badge muted">${esc(p.year)}</span>
                </div>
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
        <div class="field"><label>Badge Label *</label><input name="badgeLabel" required value="${esc(item?.badgeLabel || '')}" placeholder="e.g., Scopus or Conference · IEEE'26"/></div>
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
          id: item?.id || uid('pub'),
          category: cat,
          badgeClass: badgeMap[cat] || 'b-cyan',
          badgeLabel: fd.get('badgeLabel').trim(),
          year: fd.get('year').trim(),
          title: fd.get('title').trim(),
          venue: fd.get('venue').trim(),
          authors: fd.get('authors').trim(),
          summary: fd.get('summary').trim(),
          apa: fd.get('apa').trim(),
          bibtex: fd.get('bibtex').trim(),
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
          id: item?.id || uid('sem'),
          type: fd.get('type').trim(),
          year: fd.get('year').trim(),
          badgeClass: fd.get('badgeClass'),
          title: fd.get('title').trim(),
          venue: fd.get('venue').trim(),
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
          <div class="field"><label>Year / Status *</label><input name="year" required value="${esc(item?.year || '')}" placeholder="e.g., 2026 or Full Time"/></div>
          <div class="field"><label>Grade / Remarks</label><input name="badge" value="${esc(item?.badge || '')}" placeholder="e.g., 75% · First Class"/></div>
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
          id: item?.id || uid('edu'),
          year: fd.get('year').trim(),
          badge: fd.get('badge').trim(),
          badgeClass: col === 'neutral' ? 'b-neutral' : `b-${col}`,
          nodeClass: col === 'neutral' ? '' : `n-${col}`,
          degree: fd.get('degree').trim(),
          institution: fd.get('institution').trim(),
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

  // 6) TECHNICAL SKILLS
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
        <div class="field"><label>Category Name *</label><input name="category" required value="${esc(item?.category || '')}" placeholder="e.g., AI Frameworks"/></div>
        <div class="field"><label>Skills (comma-separated) *</label><textarea name="items" required placeholder="Python, PyTorch, TensorFlow">${esc((item?.items || []).join(', '))}</textarea></div>
      `, (fd) => {
        const obj = {
          id: item?.id || uid('sk'),
          category: fd.get('category').trim(),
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
      const mob = fd.get('mobile').trim();
      const addr = fd.get('address').trim();
      const rph = fd.get('referencePhone').trim();
      Object.assign(data.contact, {
        mobile: mob,
        mobileHref: mob.replace(/[^+\d]/g, ''),
        primaryEmail: fd.get('primaryEmail').trim(),
        altEmail: fd.get('altEmail').trim(),
        address: addr,
        addressCopy: addr.replace(/\n/g, ' '),
        subtext: fd.get('subtext').trim(),
        referenceName: fd.get('referenceName').trim(),
        referenceRole: fd.get('referenceRole').trim(),
        referenceInstitution: fd.get('referenceInstitution').trim(),
        referenceLocation: fd.get('referenceLocation').trim(),
        referencePhone: rph,
        referencePhoneHref: rph.replace(/[^+\d]/g, ''),
        declarationPlace: fd.get('declarationPlace').trim(),
        declarationDate: fd.get('declarationDate').trim(),
      });
      markDirty();
      toast('Contact details updated');
    });
  }

  // 8) PHOTO, RESUME PDF & JSON BACKUP
  function renderMedia(root) {
    root.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div><h2>Photo, Resume PDF &amp; Backup</h2><p>Replace your portrait/CV (uploaded when you click <strong>Publish Live</strong>) or export/import JSON backups.</p></div>
        </div>
        <div class="media-grid">
          <div class="media-box">
            <h3>Profile Portrait</h3>
            <img id="mediaPhotoPreview" class="media-preview" src="${esc(data.profile.photoPath || 'assets/sudhakar-photo.jpeg')}" alt="Current portrait"/>
            <p>${pendingUploads.photo ? `Queued for publish: <strong>${esc(pendingUploads.photo.name)}</strong>` : 'Upload a new JPG/PNG/WebP headshot.'}</p>
            <input type="file" id="photoInput" accept="image/*"/>
          </div>
          <div class="media-box">
            <h3>Resume PDF</h3>
            <p>${pendingUploads.resume ? `Queued for publish: <strong>${esc(pendingUploads.resume.name)}</strong>` : `Current file: <code>${esc(data.profile.resumePath || 'assets/R_Sudhakar_Resume.pdf')}</code>`}</p>
            <input type="file" id="resumeInput" accept="application/pdf"/>
            <p class="hint" style="margin-top:0.65rem">Tip: Remove sensitive page-3 personal details before publishing a public PDF.</p>
          </div>
        </div>
        <div class="media-box">
          <h3>JSON Backup &amp; Reset</h3>
          <p>Download <code>portfolio.json</code> anytime, import a backup, or discard your unsaved local draft.</p>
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
      const base64 = await fileToBase64(f);
      pendingUploads.photo = { name: f.name, base64, path: `assets/sudhakar-photo.${ext}` };
      $('mediaPhotoPreview').src = URL.createObjectURL(f);
      markDirty();
      toast(session.mode === 'github' ? 'Photo queued — click Publish Live to upload' : 'Photo preview ready (sign in with GitHub to upload)');
    });

    $('resumeInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      const base64 = await fileToBase64(f);
      pendingUploads.resume = { name: f.name, base64, path: 'assets/R_Sudhakar_Resume.pdf' };
      markDirty();
      toast(session.mode === 'github' ? 'Resume PDF queued — click Publish Live to upload' : 'Resume PDF queued (sign in with GitHub to upload)');
    });

    $('exportJsonBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'portfolio.json';
      a.click();
      toast('Exported portfolio.json');
    });

    $('importJsonInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0]; if (!f) return;
      try {
        data = JSON.parse(await f.text());
        markDirty(); renderTab(); toast('Imported JSON backup');
      } catch { toast('Invalid JSON file'); }
    });

    $('resetDraftBtn').addEventListener('click', async () => {
      if (!confirm('Discard local draft and reload live data/portfolio.json?')) return;
      localStorage.removeItem(DRAFT_KEY);
      pendingUploads = { photo: null, resume: null };
      clearDirty();
      await loadPortfolioData();
      updateCounts();
      renderTab();
      toast('Reloaded live data');
    });
  }
})();

