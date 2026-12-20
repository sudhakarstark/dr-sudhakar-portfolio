/**
 * app.js — Lightweight, Fast UI Controller (zero cursor lag, zero tilt overhead)
 */
(() => {
  'use strict';

  const PUBLICATIONS = [
    {
      id: 'telimatique-2025',
      category: 'wos',
      badgeClass: 'b-mint',
      badgeLabel: 'Web of Science',
      year: '2025',
      title: 'Deep Learning Based Energy Intensive Computation Method for Anomaly Detection in Wireless Sensor Networks',
      venue: 'Telimatique, Volume 24 Issue 1, 2025',
      authors: 'R. Sudhakar & Dr. P. Srimanchari',
      summary: 'Deep learning computation methodology engineered for accurate anomaly detection across energy-constrained Wireless Sensor Networks.',
      apa: 'Sudhakar, R., & Srimanchari, P. (2025). Deep Learning Based Energy Intensive Computation Method for Anomaly Detection in Wireless Sensor Networks. Telimatique, 24(1).',
      bibtex: `@article{sudhakar2025anomaly,
  author  = {Sudhakar, R. and Srimanchari, P.},
  title   = {Deep Learning Based Energy Intensive Computation Method for Anomaly Detection in Wireless Sensor Networks},
  journal = {Telimatique},
  volume  = {24},
  number  = {1},
  year    = {2025}
}`,
    },
    {
      id: 'glstm-2024',
      category: 'scopus',
      badgeClass: 'b-cyan',
      badgeLabel: 'Scopus',
      year: '2024',
      title: 'Deep Learning Based G-LSTM Method for Effective Communication in Wireless Sensor Networking',
      venue: 'Library Progress International · ISSN 0970-1052 · Vol. 44 No. 3, Jul–Dec 2024',
      authors: 'R. Sudhakar & Dr. P. Srimanchari',
      summary: 'Gated LSTM (G-LSTM) deep learning approach delivering reliable and efficient communication routing in Wireless Sensor Networks.',
      apa: 'Sudhakar, R., & Srimanchari, P. (2024). Deep Learning Based G-LSTM Method for Effective Communication in Wireless Sensor Networking. Library Progress International, 44(3), ISSN 0970-1052.',
      bibtex: `@article{sudhakar2024glstm,
  author  = {Sudhakar, R. and Srimanchari, P.},
  title   = {Deep Learning Based G-LSTM Method for Effective Communication in Wireless Sensor Networking},
  journal = {Library Progress International},
  volume  = {44},
  number  = {3},
  year    = {2024},
  issn    = {0970-1052}
}`,
    },
    {
      id: 'ijprt-2024',
      category: 'ugc',
      badgeClass: 'b-violet',
      badgeLabel: 'UGC',
      year: '2024',
      title: 'Impact and Significance of Wireless Sensor Network in Health Care: A Systematic Analysis',
      venue: 'International Journal of Pharmacy Research & Technology · ISSN 2250-1150 · Vol. 14 No. 2 (2024)',
      authors: 'R. Sudhakar & Dr. P. Srimanchari',
      summary: 'Systematic review examining the transformative role and impact of Wireless Sensor Networks across modern healthcare monitoring.',
      apa: 'Sudhakar, R., & Srimanchari, P. (2024). Impact and Significance of Wireless Sensor Network in Health Care: A Systematic Analysis. International Journal of Pharmacy Research & Technology, 14(2), ISSN 2250-1150.',
      bibtex: `@article{sudhakar2024healthcare,
  author  = {Sudhakar, R. and Srimanchari, P.},
  title   = {Impact and Significance of Wireless Sensor Network in Health Care: A Systematic Analysis},
  journal = {International Journal of Pharmacy Research \\& Technology},
  volume  = {14},
  number  = {2},
  year    = {2024},
  issn    = {2250-1150}
}`,
    },
    {
      id: 'utilitas-2025',
      category: 'journal',
      badgeClass: 'b-gold',
      badgeLabel: 'Journal · 2025',
      year: '2025',
      title: 'Augmented Q-Learning-Based Artificial Bee Colony Algorithms in Wireless Sensor Networks Leveraging Deep Learning for Energy Optimization',
      venue: 'Utilitas Mathematica, Volume 122 (2), 2025',
      authors: 'R. Sudhakar & Dr. P. Srimanchari',
      summary: 'Hybridizes augmented Q-Learning, Artificial Bee Colony optimization, and deep learning to optimize energy efficiency in WSNs.',
      apa: 'Sudhakar, R., & Srimanchari, P. (2025). Augmented Q-Learning-Based Artificial Bee Colony Algorithms in Wireless Sensor Networks Leveraging Deep Learning for Energy Optimization. Utilitas Mathematica, 122(2).',
      bibtex: `@article{sudhakar2025qabc,
  author  = {Sudhakar, R. and Srimanchari, P.},
  title   = {Augmented Q-Learning-Based Artificial Bee Colony Algorithms in Wireless Sensor Networks Leveraging Deep Learning for Energy Optimization},
  journal = {Utilitas Mathematica},
  volume  = {122},
  number  = {2},
  year    = {2025}
}`,
    },
    {
      id: 'icmtcc-2024',
      category: 'conference',
      badgeClass: 'b-gold',
      badgeLabel: "Conference · ICMTCC'24",
      year: '2024',
      title: 'Multiple Node Based Particle Swarm Optimization (MNPSO) Algorithm in WSN',
      venue: 'Vivekanandha College of Arts and Science · March 2024',
      authors: 'R. Sudhakar',
      summary: "Multiple Node Based Particle Swarm Optimization algorithm presented at ICMTCC'24 for enhanced node coordination and energy balance in WSNs.",
      apa: "Sudhakar, R. (2024). Multiple Node Based Particle Swarm Optimization (MNPSO) Algorithm in WSN. In Proceedings of ICMTCC'24, Vivekanandha College of Arts and Science, March 2024.",
      bibtex: `@inproceedings{sudhakar2024mnpso,
  author    = {Sudhakar, R.},
  title     = {Multiple Node Based Particle Swarm Optimization (MNPSO) Algorithm in WSN},
  booktitle = {ICMTCC'24, Vivekanandha College of Arts and Science},
  month     = {March},
  year      = {2024}
}`,
    },
    {
      id: 'icactis-2024',
      category: 'conference',
      badgeClass: 'b-gold',
      badgeLabel: "Conference · ICACTIS'24",
      year: '2024',
      title: 'Enhancing Remote Patient Monitoring through Wireless Sensor Networks and AI: A Hybrid Approach',
      venue: 'Mary Matha College of Arts and Science · September 2024',
      authors: 'R. Sudhakar',
      summary: "Hybrid WSN and Artificial Intelligence framework presented at ICACTIS'24 for accurate and responsive remote patient monitoring.",
      apa: "Sudhakar, R. (2024). Enhancing Remote Patient Monitoring through Wireless Sensor Networks and AI: A Hybrid Approach. In Proceedings of ICACTIS'24, Mary Matha College of Arts and Science, September 2024.",
      bibtex: `@inproceedings{sudhakar2024rpm,
  author    = {Sudhakar, R.},
  title     = {Enhancing Remote Patient Monitoring through Wireless Sensor Networks and AI: A Hybrid Approach},
  booktitle = {ICACTIS'24, Mary Matha College of Arts and Science},
  month     = {September},
  year      = {2024}
}`,
    },
  ];

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = document.getElementById('toast');
  let toastTimer = null;
  const showToast = (msg) => {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2000);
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

  // Publications & Citation Modal
  const listEl = document.getElementById('publicationsList');
  const searchEl = document.getElementById('pubSearch');
  const filterBtns = document.querySelectorAll('.filter-btn');
  const modal = document.getElementById('pubModal');
  const mBadge = document.getElementById('modalBadge');
  const mTitle = document.getElementById('modalTitle');
  const mMeta = document.getElementById('modalMeta');
  const mSum = document.getElementById('modalSummary');
  const citeBox = document.getElementById('citeBox');
  const citeTabs = document.querySelectorAll('.cite-tab');
  let filter = 'all', query = '', curPub = null, citeFmt = 'apa';

  function renderPubs() {
    if (!listEl) return;
    const q = query.trim().toLowerCase();
    const rows = PUBLICATIONS.filter((p) =>
      (filter === 'all' || p.category === filter) &&
      (!q || `${p.title} ${p.venue} ${p.authors} ${p.badgeLabel} ${p.year}`.toLowerCase().includes(q))
    );
    if (!rows.length) {
      listEl.innerHTML = `<div class="pub-empty">No publications match "<strong>${esc(query)}</strong>".</div>`;
      return;
    }
    listEl.innerHTML = rows.map((p) => `
      <article class="pub-card" data-pub="${p.id}" tabindex="0" role="button" aria-label="Cite ${esc(p.title)}">
        <div class="pub-top">
          <span class="badge ${p.badgeClass}">${esc(p.badgeLabel)}</span>
          <span class="pub-year">${esc(p.year)}</span>
        </div>
        <h3 class="pub-title">"${esc(p.title)}"</h3>
        <p class="pub-meta">${esc(p.venue)} · ${esc(p.authors)}</p>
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
    mBadge.className = `badge ${curPub.badgeClass}`;
    mBadge.textContent = curPub.badgeLabel;
    mTitle.textContent = curPub.title;
    mMeta.textContent = `${curPub.venue} · ${curPub.authors}`;
    mSum.textContent = curPub.summary;
    citeFmt = 'apa';
    updateCite();
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  const closeModal = () => { if (modal) modal.hidden = true; document.body.style.overflow = ''; curPub = null; };
  function updateCite() {
    if (!curPub || !citeBox) return;
    citeBox.textContent = citeFmt === 'bibtex' ? curPub.bibtex : curPub.apa;
    citeTabs.forEach((t) => {
      const a = t.dataset.cite === citeFmt;
      t.classList.toggle('active', a);
      t.setAttribute('aria-selected', String(a));
    });
  }

  filterBtns.forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    filterBtns.forEach((x) => { const a = x === b; x.classList.toggle('active', a); x.setAttribute('aria-selected', String(a)); });
    renderPubs();
  }));
  searchEl?.addEventListener('input', (e) => { query = e.target.value; renderPubs(); });
  citeTabs.forEach((t) => t.addEventListener('click', () => { citeFmt = t.dataset.cite; updateCite(); }));
  document.getElementById('copyCitationBtn')?.addEventListener('click', () => curPub && copyText(citeBox.textContent, `${citeFmt.toUpperCase()} citation copied`));
  document.getElementById('modalClose')?.addEventListener('click', closeModal);
  document.getElementById('modalCloseBtn')?.addEventListener('click', closeModal);
  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  renderPubs();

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

  // Fast passive scroll progress & nav highlight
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

  // Copy Buttons & Back to Top
  document.querySelectorAll('.copy-btn[data-copy]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyText(btn.dataset.copy, `Copied: ${btn.dataset.copy}`);
      const prev = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = prev; }, 1200);
    });
  });
  document.getElementById('backToTop')?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
})();
