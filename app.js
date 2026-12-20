/**
 * app.js — Dynamic Data-Driven UI Controller for Dr.R.SUDHAKAR Portfolio
 * Loads live content from data/portfolio.json (or localStorage draft when ?preview=1).
 * Works cleanly both on GitHub Pages and offline via file:// (graceful fallback).
 */
(() => {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => {
    const str = String(u ?? '').trim();
    return /^(https?:\/\/|mailto:|tel:|#|assets\/)/i.test(str) ? str : '';
  };

  const toast = document.getElementById('toast');
  let toastTimer = null;
  const showToast = (msg) => {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
  };

  const copyText = async (txt, msg) => {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(txt);
      else {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.cssText = 'position:fixed;left:-9999px';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      showToast(msg || 'Copied');
    } catch { showToast('Copy failed — select manually'); }
  };

  // Default fallback matching initial HTML in case fetch is blocked on file://
  let PUBLICATIONS = [];
  let filter = 'all';
  let query = '';
  let curPub = null;
  let citeFmt = 'apa';

  const listEl = document.getElementById('publicationsList');
  const filterGroup = document.getElementById('filterGroup');
  const searchEl = document.getElementById('pubSearch');
  const modal = document.getElementById('pubModal');
  const mBadge = document.getElementById('modalBadge');
  const mTitle = document.getElementById('modalTitle');
  const mMeta = document.getElementById('modalMeta');
  const mSum = document.getElementById('modalSummary');
  const citeBox = document.getElementById('citeBox');
  const citeTabs = document.querySelectorAll('.cite-tab');

  function bindCopyButtons(root = document) {
    root.querySelectorAll('.copy-btn[data-copy]').forEach((btn) => {
      if (btn.dataset.copyBound) return;
      btn.dataset.copyBound = '1';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyText(btn.dataset.copy, `Copied: ${btn.dataset.copy}`);
        const prev = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = prev; }, 1200);
      });
    });
  }

  function renderFilterTabs() {
    if (!filterGroup) return;
    const counts = { all: PUBLICATIONS.length, wos: 0, scopus: 0, ugc: 0, journal: 0, conference: 0 };
    PUBLICATIONS.forEach((p) => { if (counts[p.category] !== undefined) counts[p.category]++; });
    const defs = [
      ['all', 'All'], ['wos', 'Web of Science'], ['scopus', 'Scopus'],
      ['ugc', 'UGC'], ['journal', 'Journal'], ['conference', 'Conference'],
    ];
    filterGroup.innerHTML = defs
      .filter(([k]) => k === 'all' || counts[k] > 0)
      .map(([k, label]) => `<button type="button" class="filter-btn${filter === k ? ' active' : ''}" data-filter="${k}" role="tab" aria-selected="${filter === k}">${label} <span>${counts[k]}</span></button>`)
      .join('');
    filterGroup.querySelectorAll('.filter-btn').forEach((b) => {
      b.addEventListener('click', () => {
        filter = b.dataset.filter;
        renderFilterTabs();
        renderPubs();
      });
    });
  }

  function renderPubs() {
    if (!listEl) return;
    const q = query.trim().toLowerCase();
    const rows = PUBLICATIONS.filter((p) =>
      (filter === 'all' || p.category === filter) &&
      (!q || `${p.title} ${p.venue} ${p.authors} ${p.badgeLabel} ${p.year}`.toLowerCase().includes(q))
    );
    if (!rows.length) {
      listEl.innerHTML = `<div class="pub-empty">${query ? `No publications match "<strong>${esc(query)}</strong>".` : 'No publications added yet.'}</div>`;
      return;
    }
    listEl.innerHTML = rows.map((p) => `
      <article class="pub-card" data-pub="${esc(p.id)}" tabindex="0" role="button" aria-label="Cite ${esc(p.title)}">
        <div class="pub-top">
          <span class="badge ${esc(p.badgeClass || 'b-cyan')}">${esc(p.badgeLabel || p.category)}</span>
          <span class="pub-year">${esc(p.year)}</span>
        </div>
        <h3 class="pub-title">"${esc(p.title)}"</h3>
        <p class="pub-meta">${esc(p.venue)}${p.authors ? ` · ${esc(p.authors)}` : ''}</p>
        <div class="pub-cta"><span>Inspect &amp; Cite (APA / BibTeX)</span><span>→</span></div>
      </article>
    `).join('');
    listEl.querySelectorAll('.pub-card').forEach((card) => {
      const open = () => openModal(card.dataset.pub);
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });
  }

  function openModal(id) {
    curPub = PUBLICATIONS.find((p) => p.id === id);
    if (!curPub || !modal) return;
    mBadge.className = `badge ${curPub.badgeClass || 'b-cyan'}`;
    mBadge.textContent = curPub.badgeLabel || curPub.category;
    mTitle.textContent = curPub.title;
    mMeta.textContent = `${curPub.venue}${curPub.authors ? ` · ${curPub.authors}` : ''}`;
    mSum.textContent = curPub.summary || '';
    citeFmt = 'apa';
    updateCite();
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  const closeModal = () => { if (modal) modal.hidden = true; document.body.style.overflow = ''; curPub = null; };
  function updateCite() {
    if (!curPub || !citeBox) return;
    citeBox.textContent = citeFmt === 'bibtex' ? (curPub.bibtex || curPub.apa || '') : (curPub.apa || '');
    citeTabs.forEach((t) => {
      const a = t.dataset.cite === citeFmt;
      t.classList.toggle('active', a);
      t.setAttribute('aria-selected', String(a));
    });
  }

  // Hydrate entire portfolio from structured JSON
  function hydrate(data) {
    if (!data || typeof data !== 'object') return;
    const p = data.profile || {};
    const pubs = Array.isArray(data.publications) ? data.publications : [];
    const sems = Array.isArray(data.seminars) ? data.seminars : [];
    const edus = Array.isArray(data.education) ? data.education : [];
    const skills = Array.isArray(data.skills) ? data.skills : [];
    const upcoming = Array.isArray(data.upcoming) ? data.upcoming.filter((u) => u && u.visible !== false) : [];
    const c = data.contact || {};

    // Title & Brand
    if (p.fullName) document.title = `${p.fullName}, ${p.credentials || ''} | ${p.role || ''}`.replace(/\s+\|\s+$/, '');
    const brandText = document.getElementById('brandText');
    if (brandText && (p.brandPrefix || p.brandMain)) {
      brandText.innerHTML = `${esc(p.brandPrefix || '')}<span>${esc(p.brandMain || '')}</span>`;
    }

    // Hero
    const setText = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.textContent = val; };
    setText('heroStatusChip', p.statusChip);
    setText('heroSubtitle', p.subtitle);
    setText('heroLead', p.lead);
    const heroName = document.getElementById('heroName');
    if (heroName && (p.brandPrefix || p.brandMain)) {
      heroName.innerHTML = `<span class="name-top">${esc(p.brandPrefix || '')}</span><span class="name-outline">${esc(p.brandMain || '')}</span>`;
    }

    // Resume & Photo links
    if (p.resumePath) {
      document.querySelectorAll('[data-resume-link]').forEach((a) => { a.href = p.resumePath; });
    }
    const photoEl = document.getElementById('profilePhoto');
    if (photoEl && p.photoPath) {
      photoEl.src = p.photoPath;
      if (p.fullName) photoEl.alt = `Portrait of ${p.fullName}, ${p.credentials || ''}`;
    }

    // Metrics (auto-counted!)
    const jCount = pubs.filter((x) => x.category !== 'conference').length;
    const cCount = pubs.filter((x) => x.category === 'conference').length;
    setText('metricJournals', String(jCount).padStart(2, '0'));
    setText('metricConferences', String(cCount).padStart(2, '0'));
    setText('metricSeminars', String(sems.length).padStart(2, '0'));
    setText('metricCvYear', p.cvYear || '2026');
    const cvLab = document.getElementById('metricCvLabel');
    if (cvLab && p.cvUpdated) cvLab.innerHTML = `CV Updated<br/>${esc(p.cvUpdated)}`;

    // Profile Card & Details
    setText('profileBadge', p.role);
    setText('profileName', p.fullName);
    setText('profileCreds', [p.credentials, p.role].filter(Boolean).join(' · '));
    const factsEl = document.getElementById('profileFacts');
    if (factsEl) {
      factsEl.innerHTML = [
        ['Location', p.location],
        ['Institution', p.currentInstitution],
        ['University', p.university],
        ['Languages', p.languages],
      ].filter(([, v]) => v).map(([k, v]) => `<li><span>${esc(k)}</span><strong>${esc(v)}</strong></li>`).join('');
    }
    const objEl = document.getElementById('profileObjective');
    if (objEl && p.objective) objEl.textContent = `"${p.objective.replace(/^"+|"+$/g, '')}"`;

    const respEl = document.getElementById('responsibilitiesList');
    if (respEl && Array.isArray(p.responsibilities)) {
      respEl.innerHTML = p.responsibilities.map((r) => `<li>${esc(r)}</li>`).join('');
    }
    const intEl = document.getElementById('interestsList');
    if (intEl && Array.isArray(p.interests)) {
      intEl.innerHTML = p.interests.map((x) => `<span class="chip chip-cyan">${esc(x)}</span>`).join('');
    }
    const subjEl = document.getElementById('subjectsList');
    if (subjEl && Array.isArray(p.subjectsHandled)) {
      subjEl.innerHTML = p.subjectsHandled.map((x) => `<span class="chip">${esc(x)}</span>`).join('');
    }
    const psEl = document.getElementById('personalSkillsList');
    if (psEl && Array.isArray(p.personalSkills)) {
      psEl.innerHTML = p.personalSkills.map((x) => `<div class="ps-item"><span class="ps-dot"></span>${esc(x)}</div>`).join('');
    }

    // Upcoming / Recent Updates (auto-hides if empty!)
    const upSec = document.getElementById('upcoming');
    const upList = document.getElementById('upcomingList');
    if (upSec && upList) {
      if (upcoming.length > 0) {
        upSec.hidden = false;
        upList.innerHTML = upcoming.map((u) => {
          const link = safeUrl(u.link);
          return `
            <article class="upcoming-card">
              <div class="upcoming-top">
                <span class="badge ${esc(u.badgeClass || 'b-cyan')}">${esc(u.category || 'Upcoming')}</span>
                <span class="upcoming-date">${esc(u.date || '')}</span>
              </div>
              <h3 class="upcoming-title">${esc(u.title)}</h3>
              ${u.description ? `<p class="upcoming-desc">${esc(u.description)}</p>` : ''}
              ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" class="upcoming-link">Learn more →</a>` : ''}
            </article>
          `;
        }).join('');
      } else {
        upSec.hidden = true;
      }
    }

    // Research Publications
    PUBLICATIONS = pubs;
    renderFilterTabs();
    renderPubs();

    // Seminars
    const semEl = document.getElementById('seminarsList');
    if (semEl) {
      semEl.innerHTML = sems.map((s) => `
        <article class="seminar-card reveal-up visible">
          <div class="sem-top">
            <span class="badge ${esc(s.badgeClass || 'b-mint')}">${esc(s.type || 'Seminar')}</span>
            <span class="sem-year">${esc(s.year || '')}</span>
          </div>
          <h3 class="sem-title">"${esc(s.title)}"</h3>
          <p class="sem-venue">Participated at <strong>${esc(s.venue || '')}</strong></p>
        </article>
      `).join('');
    }

    // Education
    const eduEl = document.getElementById('educationList');
    if (eduEl) {
      eduEl.innerHTML = edus.map((e) => `
        <article class="edu-card reveal-up visible">
          <span class="edu-node ${esc(e.nodeClass || '')}" aria-hidden="true"></span>
          <div class="edu-top">
            <span class="edu-year">${esc(e.year || '')}</span>
            ${e.badge ? `<span class="badge ${esc(e.badgeClass || 'b-neutral')}">${esc(e.badge)}</span>` : ''}
          </div>
          <h3 class="edu-degree">${esc(e.degree || '')}</h3>
          <p class="edu-inst">${esc(e.institution || '')}</p>
        </article>
      `).join('');
    }

    // Skills
    const skEl = document.getElementById('skillsList');
    if (skEl) {
      skEl.innerHTML = skills.map((g) => `
        <div class="skill-card reveal-up visible">
          <div class="skill-cat">${esc(g.category || '')}</div>
          <div class="skill-tags">${(g.items || []).map((it) => `<span>${esc(it)}</span>`).join('')}</div>
        </div>
      `).join('');
    }

    // Contact
    const ch = document.getElementById('contactHeading');
    if (ch && c.headingStart) {
      ch.innerHTML = `${esc(c.headingStart)} <span>${esc(c.headingHighlight || '')}</span> ${esc(c.headingEnd || '')}`;
    }
    setText('contactSub', c.subtext);
    const cList = document.getElementById('contactList');
    if (cList && c.mobile) {
      const rows = [
        { label: 'Mobile No', val: c.mobile, href: `tel:${c.mobileHref || c.mobile.replace(/\s+/g, '')}`, icon: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8 9.6a16 16 0 0 0 6.4 6.4l1.2-1.2a2 2 0 0 1 2.1-.5c.8.3 1.7.5 2.6.6a2 2 0 0 1 1.7 2z"/>' },
        { label: 'Primary E-Mail', val: c.primaryEmail, href: `mailto:${c.primaryEmail}`, icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>' },
        c.altEmail ? { label: 'Alternate E-Mail', val: c.altEmail, href: `mailto:${c.altEmail}`, icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>' } : null,
      ].filter(Boolean);
      cList.innerHTML = rows.map((r) => `
        <div class="contact-row">
          <a href="${esc(r.href)}" class="c-link">
            <span class="c-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8">${r.icon}</svg></span>
            <span><small>${esc(r.label)}</small><strong>${esc(r.val)}</strong></span>
          </a>
          <button type="button" class="copy-btn" data-copy="${esc(r.val)}" aria-label="Copy ${esc(r.label)}">Copy</button>
        </div>
      `).join('');
      bindCopyButtons(cList);
    }

    const cRight = document.getElementById('contactRight');
    if (cRight && c.address) {
      cRight.innerHTML = `
        <div class="info-card">
          <div class="info-head">
            <span class="panel-eyebrow" style="margin:0">Permanent Address</span>
            <button type="button" class="copy-btn" data-copy="${esc(c.addressCopy || c.address)}">Copy</button>
          </div>
          <p class="info-body">${esc(c.address).replace(/\n/g, '<br/>')}</p>
        </div>
        ${c.referenceName ? `
        <div class="info-card">
          <div class="info-head">
            <span class="panel-eyebrow" style="margin:0">Academic Reference</span>
            ${c.referencePhone ? `<button type="button" class="copy-btn" data-copy="${esc(c.referencePhone)}">Copy No.</button>` : ''}
          </div>
          <p class="info-body">
            <strong>${esc(c.referenceName)}</strong><br/>
            ${esc(c.referenceRole || '')}<br/>
            ${esc(c.referenceInstitution || '')}<br/>
            ${esc(c.referenceLocation || '')}${c.referencePhone ? `<br/>Contact: <a href="tel:${esc(c.referencePhoneHref || c.referencePhone)}" class="accent-link">${esc(c.referencePhone)}</a>` : ''}
          </p>
        </div>` : ''}
        <div class="info-card info-cta">
          <p class="info-note">Declaration signed at <strong>${esc(c.declarationPlace || 'Erode')}</strong> on <strong>${esc(c.declarationDate || '')}</strong>. Full academic resume available below.</p>
          <div class="cta-row">
            <a href="${esc(p.resumePath || 'assets/R_Sudhakar_Resume.pdf')}" download="R_Sudhakar_Resume.pdf" class="btn btn-primary btn-sm" data-resume-link>Download Resume PDF</a>
            <button type="button" class="btn btn-glass btn-sm" id="backToTop">Back to Top ↑</button>
          </div>
        </div>
      `;
      bindCopyButtons(cRight);
      document.getElementById('backToTop')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }

    // Footer
    const ftCopy = document.getElementById('footerCopy');
    if (ftCopy && p.fullName) {
      ftCopy.innerHTML = `© ${esc(p.cvYear || new Date().getFullYear())} <span class="ft-accent">${esc(p.fullName)}</span>, ${esc(p.credentials || '')} — ${esc(p.role || '')}`;
    }
    const ftInst = document.getElementById('footerInst');
    if (ftInst) {
      ftInst.textContent = [p.currentInstitution, p.university].filter(Boolean).join(' · ');
    }
  }

  // Load data: ?preview=1 loads localStorage draft, otherwise fetches live data/portfolio.json
  const params = new URLSearchParams(window.location.search);
  const wantsPreview = params.get('preview') === '1';
  const draftRaw = wantsPreview ? localStorage.getItem('portfolio_draft_v1') : null;
  if (draftRaw) {
    try {
      const draft = JSON.parse(draftRaw);
      hydrate(draft);
      const banner = document.getElementById('draftBanner');
      if (banner) banner.hidden = false;
      document.getElementById('exitPreviewBtn')?.addEventListener('click', () => {
        window.location.href = window.location.pathname;
      });
    } catch {
      fetchLiveData();
    }
  } else {
    fetchLiveData();
  }

  function fetchLiveData() {
    fetch(`data/portfolio.json?v=${Date.now()}`, { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error('Failed to load portfolio.json'); return r.json(); })
      .then((data) => hydrate(data))
      .catch(() => {
        // Offline / file:// graceful fallback keeps existing static HTML intact
        renderFilterTabs();
      });
  }

  // Event listeners
  searchEl?.addEventListener('input', (e) => { query = e.target.value; renderPubs(); });
  citeTabs.forEach((t) => t.addEventListener('click', () => { citeFmt = t.dataset.cite; updateCite(); }));
  document.getElementById('copyCitationBtn')?.addEventListener('click', () => curPub && copyText(citeBox.textContent, `${citeFmt.toUpperCase()} citation copied`));
  document.getElementById('modalClose')?.addEventListener('click', closeModal);
  document.getElementById('modalCloseBtn')?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  // 3D Model Tabs & Controls
  const modelTabs = document.querySelectorAll('.model-tab');
  const setMode = (m) => {
    modelTabs.forEach((t) => {
      const a = t.dataset.mode === m;
      t.classList.toggle('active', a);
      t.setAttribute('aria-selected', String(a));
    });
    window.Portfolio3D?.setMode(m);
  };
  modelTabs.forEach((t) => t.addEventListener('click', () => setMode(t.dataset.mode)));
  document.getElementById('zoomInBtn')?.addEventListener('click', () => window.Portfolio3D?.zoomBy(0.15));
  document.getElementById('zoomOutBtn')?.addEventListener('click', () => window.Portfolio3D?.zoomBy(-0.15));
  document.getElementById('resetViewBtn')?.addEventListener('click', () => window.Portfolio3D?.resetView());

  // Quality Toggle
  const perfToggle = document.getElementById('perfToggle');
  const qLabel = document.getElementById('qualityLabel');
  const dPerf = document.getElementById('drawerPerfToggle');
  const dQLabel = document.getElementById('drawerQualityLabel');
  const toggleQuality = () => {
    if (!window.Portfolio3D) return;
    const next = window.Portfolio3D.getQuality() === 'ultra' ? 'eco' : 'ultra';
    window.Portfolio3D.setQuality(next);
    const eco = next === 'eco';
    perfToggle?.classList.toggle('eco', eco);
    if (qLabel) qLabel.textContent = eco ? 'ECO' : 'ULTRA';
    if (dQLabel) dQLabel.textContent = eco ? 'ECO' : 'ULTRA';
    showToast(eco ? 'ECO mode enabled' : 'ULTRA 3D mode enabled');
  };
  perfToggle?.addEventListener('click', toggleQuality);
  dPerf?.addEventListener('click', toggleQuality);

  // Mobile Menu
  const menuBtn = document.getElementById('menuBtn');
  const drawer = document.getElementById('mobileDrawer');
  const setMenu = (open) => { menuBtn?.setAttribute('aria-expanded', String(open)); if (drawer) drawer.hidden = !open; };
  menuBtn?.addEventListener('click', () => setMenu(menuBtn.getAttribute('aria-expanded') !== 'true'));
  drawer?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMenu(false)));

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (modal && !modal.hidden) closeModal(); setMenu(false); return; }
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (e.key === '1') setMode('wsn');
    else if (e.key === '2') setMode('lstm');
    else if (e.key === '3') setMode('qabc');
    else if (e.key === '4') setMode('pso');
  });

  // Scroll progress & nav spy
  const navbar = document.getElementById('navbar');
  const bar = document.getElementById('scrollBar');
  const navLinks = document.querySelectorAll('.nav-links a[data-section]');
  const onScroll = () => {
    navbar?.classList.toggle('scrolled', window.scrollY > 24);
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (bar) bar.style.transform = `scaleX(${Math.min(1, window.scrollY / max).toFixed(4)})`;
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const revObs = new IntersectionObserver((ents) => {
    ents.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('visible'); revObs.unobserve(en.target); } });
  }, { threshold: 0.05 });
  document.querySelectorAll('.reveal-up').forEach((el) => revObs.observe(el));

  const spyObs = new IntersectionObserver((ents) => {
    ents.forEach((en) => { if (en.isIntersecting) navLinks.forEach((a) => a.classList.toggle('active', a.dataset.section === en.target.id)); });
  }, { rootMargin: '-35% 0px -55% 0px' });
  ['profile', 'research', 'seminars', 'education', 'skills', 'contact'].forEach((id) => {
    const s = document.getElementById(id); if (s) spyObs.observe(s);
  });

  bindCopyButtons(document);
  document.getElementById('backToTop')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
})();
