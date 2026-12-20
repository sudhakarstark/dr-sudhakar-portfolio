/**
 * engine3d.js — Ultra-Fast Contained WebGL 3D Showcase (Hero Only)
 * - Renders strictly inside #stageHitarea (4x fewer pixels shaded than fullscreen).
 * - Automatically PAUSES via IntersectionObserver when scrolled out of view.
 * - Stops GPU buffer uploads once topology morph settles (near-0% CPU overhead).
 * - Calm, executive studio lighting — no starfield, radar noise, or flashing pulses.
 */
(() => {
  'use strict';

  const canvas = document.getElementById('sceneCanvas');
  const stage = document.getElementById('stageHitarea');
  if (!canvas || !stage) return;

  const hintEl = document.getElementById('stageHint');
  const teleEl = document.getElementById('modelTelemetry');
  const capEl = document.getElementById('modelCaption');
  const fpsEl = document.getElementById('fpsReadout');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;

  // Column-major matrix helpers (pre-allocated)
  const mat4Persp = (o, fov, aspect, near, far) => {
    const f = 1 / Math.tan(fov * 0.5);
    o.fill(0);
    o[0] = f / aspect; o[5] = f;
    o[10] = (far + near) / (near - far); o[11] = -1;
    o[14] = (2 * far * near) / (near - far);
  };
  const mat4Mul = (o, a, b) => {
    for (let i = 0; i < 4; i++) {
      const b0 = b[i*4], b1 = b[i*4+1], b2 = b[i*4+2], b3 = b[i*4+3];
      o[i*4]   = b0*a[0] + b1*a[4] + b2*a[8]  + b3*a[12];
      o[i*4+1] = b0*a[1] + b1*a[5] + b2*a[9]  + b3*a[13];
      o[i*4+2] = b0*a[2] + b1*a[6] + b2*a[10] + b3*a[14];
      o[i*4+3] = b0*a[3] + b1*a[7] + b2*a[11] + b3*a[15];
    }
  };
  const mat4TRS = (o, rx, ry, rz, s, tx, ty, tz) => {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    o[0] = cy*cz*s; o[1] = cy*sz*s; o[2] = -sy*s; o[3] = 0;
    o[4] = (sx*sy*cz - cx*sz)*s; o[5] = (sx*sy*sz + cx*cz)*s; o[6] = sx*cy*s; o[7] = 0;
    o[8] = (cx*sy*cz + sx*sz)*s; o[9] = (cx*sy*sz - sx*cz)*s; o[10] = cx*cy*s; o[11] = 0;
    o[12] = tx; o[13] = ty; o[14] = tz; o[15] = 1;
  };
  const norm3 = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x/l, y/l, z/l]; };

  // Procedural geometry
  function buildGeodesic(r, sub) {
    const p = (1 + Math.sqrt(5)) / 2;
    const v = [
      [-1,p,0],[1,p,0],[-1,-p,0],[1,-p,0],[0,-1,p],[0,1,p],
      [0,-1,-p],[0,1,-p],[p,0,-1],[p,0,1],[-p,0,-1],[-p,0,1],
    ].map(([x,y,z]) => norm3(x,y,z));
    let f = [
      [0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
      [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1],
    ];
    const cache = new Map();
    const mid = (i, j) => {
      const k = i < j ? `${i}_${j}` : `${j}_${i}`;
      if (cache.has(k)) return cache.get(k);
      const a = v[i], b = v[j], idx = v.length;
      v.push(norm3((a[0]+b[0])*0.5, (a[1]+b[1])*0.5, (a[2]+b[2])*0.5));
      cache.set(k, idx);
      return idx;
    };
    for (let s = 0; s < sub; s++) {
      const nx = [];
      for (const [a,b,c] of f) {
        const ab = mid(a,b), bc = mid(b,c), ca = mid(c,a);
        nx.push([a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]);
      }
      f = nx;
    }
    const pos = new Float32Array(f.length*9), nrm = new Float32Array(f.length*9);
    const wire = new Float32Array(f.length*18);
    let vi = 0, wi = 0;
    for (const [ia,ib,ic] of f) {
      const a = v[ia], b = v[ib], c = v[ic];
      const ax=a[0]*r, ay=a[1]*r, az=a[2]*r, bx=b[0]*r, by=b[1]*r, bz=b[2]*r, cx=c[0]*r, cy=c[1]*r, cz=c[2]*r;
      const n = norm3((by-ay)*(cz-az)-(bz-az)*(cy-ay),(bz-az)*(cx-ax)-(bx-ax)*(cz-az),(bx-ax)*(cy-ay)-(by-ay)*(cx-ax));
      pos.set([ax,ay,az,bx,by,bz,cx,cy,cz], vi);
      nrm.set([n[0],n[1],n[2],n[0],n[1],n[2],n[0],n[1],n[2]], vi);
      vi += 9;
      const e = 1.012;
      wire.set([ax*e,ay*e,az*e,bx*e,by*e,bz*e,bx*e,by*e,bz*e,cx*e,cy*e,cz*e,cx*e,cy*e,cz*e,ax*e,ay*e,az*e], wi);
      wi += 18;
    }
    return { pos, nrm, wire, triVerts: f.length*3, wireVerts: f.length*6 };
  }

  function buildTorus(R, r, segU, segV) {
    const pos = new Float32Array(segU*segV*18), nrm = new Float32Array(segU*segV*18);
    let k = 0;
    const pt = (u, v) => {
      const cu=Math.cos(u), su=Math.sin(u), cv=Math.cos(v), sv=Math.sin(v), rr=R+r*cv;
      return [rr*cu, r*sv, rr*su, cv*cu, sv, cv*su];
    };
    for (let i=0;i<segU;i++) {
      const u0=i/segU*Math.PI*2, u1=(i+1)/segU*Math.PI*2;
      for (let j=0;j<segV;j++) {
        const v0=j/segV*Math.PI*2, v1=(j+1)/segV*Math.PI*2;
        const a=pt(u0,v0), b=pt(u1,v0), c=pt(u1,v1), d=pt(u0,v1);
        for (const q of [a,b,c,a,c,d]) { pos[k]=q[0]; pos[k+1]=q[1]; pos[k+2]=q[2]; nrm[k]=q[3]; nrm[k+1]=q[4]; nrm[k+2]=q[5]; k+=3; }
      }
    }
    return { pos, nrm, triVerts: segU*segV*6 };
  }

  // 4 clean research topologies (120 nodes exact for crisp, uncluttered clarity)
  const N = 120;
  const GA = Math.PI * (3 - Math.sqrt(5));
  function buildTopologies() {
    const wsn = new Float32Array(N*3), lstm = new Float32Array(N*3), qabc = new Float32Array(N*3), pso = new Float32Array(N*3);

    // 01 WSN Mesh (spherical sensor clusters)
    for (let i=0;i<N;i++) {
      const y = 1 - (i/N)*2, rp = Math.sqrt(Math.max(0,1-y*y)), th = GA*i;
      const rad = i%6===0 ? 1.52 : 1.98;
      wsn[i*3] = Math.cos(th)*rp*rad; wsn[i*3+1] = y*rad; wsn[i*3+2] = Math.sin(th)*rp*rad;
    }

    // 02 G-LSTM (4 structured neural layers: 20 + 36 + 40 + 24 = 120)
    const L = [
      { x:-1.78, r:4, c:5, sy:1.65, sz:1.7 },
      { x:-0.59, r:6, c:6, sy:2.1,  sz:2.1 },
      { x: 0.59, r:5, c:8, sy:2.0,  sz:2.2 },
      { x: 1.78, r:4, c:6, sy:1.7,  sz:1.8 },
    ];
    let idx = 0;
    for (const l of L) {
      for (let r=0;r<l.r;r++) for (let c=0;c<l.c;c++) {
        lstm[idx*3] = l.x;
        lstm[idx*3+1] = (r/(l.r-1)-0.5)*l.sy;
        lstm[idx*3+2] = (c/(l.c-1)-0.5)*l.sz;
        idx++;
      }
    }

    // 03 Q-ABC (5 stacked hexagonal rings: 5 * 24 = 120)
    let hi = 0;
    const ys = [-1.05, -0.52, 0, 0.52, 1.05];
    for (let lv=0; lv<5; lv++) {
      const cap = [8, 16];
      const rads = [1.18, 1.92];
      for (let rg=0; rg<2; rg++) {
        const cnt = cap[rg], rad = rads[rg];
        for (let k=0; k<cnt; k++) {
          const ang = (k/cnt)*Math.PI*2 + (lv%2)*(Math.PI/cnt);
          const hex = 0.93 + 0.07*Math.cos(6*ang);
          qabc[hi*3] = Math.cos(ang)*rad*hex;
          qabc[hi*3+1] = ys[lv];
          qabc[hi*3+2] = Math.sin(ang)*rad*hex;
          hi++;
        }
      }
    }

    // 04 MNPSO (3 helical orbital swarms)
    for (let i=0;i<N;i++) {
      const arm = i%3, f = i/N, ang = f*Math.PI*9 + (arm*Math.PI*2)/3;
      const rad = 0.95 + f*1.32;
      pso[i*3] = Math.cos(ang)*rad;
      pso[i*3+1] = Math.sin(f*Math.PI*4 + arm*2.09)*(0.45 + f*0.75);
      pso[i*3+2] = Math.sin(ang)*rad;
    }

    const linkDist = (arr, maxD, maxPer) => {
      const out = [];
      for (let i=0;i<N;i++) {
        let c = 0;
        for (let j=i+1;j<N;j++) {
          const d = Math.hypot(arr[i*3]-arr[j*3], arr[i*3+1]-arr[j*3+1], arr[i*3+2]-arr[j*3+2]);
          if (d < maxD && c < maxPer) { out.push(i, j); c++; }
        }
      }
      return new Uint16Array(out);
    };

    const lstmLinks = [];
    const ranges = [[0,20],[20,56],[56,96],[96,120]];
    for (let l=0;l<3;l++) {
      const [s0,e0]=ranges[l], [s1,e1]=ranges[l+1];
      for (let i=s0;i<e0;i++) {
        let b1=s1, b2=s1+1, d1=1e9, d2=1e9;
        for (let j=s1;j<e1;j++) {
          const dy=lstm[i*3+1]-lstm[j*3+1], dz=lstm[i*3+2]-lstm[j*3+2], dd=dy*dy+dz*dz;
          if (dd<d1) { d2=d1; b2=b1; d1=dd; b1=j; }
          else if (dd<d2) { d2=dd; b2=j; }
        }
        lstmLinks.push(i, b1, i, b2);
      }
    }

    return {
      nodes: { wsn, lstm, qabc, pso },
      links: {
        wsn: linkDist(wsn, 1.02, 3),
        lstm: new Uint16Array(lstmLinks),
        qabc: linkDist(qabc, 0.96, 3),
        pso: linkDist(pso, 0.85, 3),
      },
    };
  }

  const THEMES = {
    wsn:  { a:[0.01,0.52,0.78], b:[0.02,0.59,0.41], label:'WSN · 120 NODES', caption:'Wireless Sensor Network spherical topology modeling cluster-head relays around a deep learning core.' },
    lstm: { a:[0.49,0.23,0.93], b:[0.01,0.52,0.78], label:'G-LSTM · 4 LAYERS', caption:'4-layer Gated LSTM neural tensor architecture representing sequential feature routing in WSN.' },
    qabc: { a:[0.85,0.47,0.02], b:[0.02,0.59,0.41], label:'Q-ABC · HEX LATTICE', caption:'Augmented Q-Learning Artificial Bee Colony hexagonal lattice for balanced energy optimization.' },
    pso:  { a:[0.02,0.59,0.41], b:[0.01,0.52,0.78], label:'MNPSO · SWARM OPT', caption:'Multiple Node Particle Swarm Optimization converging smoothly toward an energy-optimal state.' },
  };

  // State
  let mode = 'wsn', quality = 'ultra';
  let rotX = 0.30, rotY = -0.45, velX = 0, velY = 0;
  let zoom = 1.0, tgtZoom = 1.0;
  let dragging = false, lastX = 0, lastY = 0;
  let visible = true, tabHidden = false, morphDirty = true;
  let fps = 60, width = 480, height = 400, dpr = 1;

  const topo = buildTopologies();
  const curNodes = new Float32Array(topo.nodes.wsn);
  const colA = new Float32Array(THEMES.wsn.a);
  const colB = new Float32Array(THEMES.wsn.b);

  // Interactions (strictly on the stage box)
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    stage.setPointerCapture(e.pointerId);
    hintEl?.classList.add('faded');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    velY = dx * 0.0065; velX = dy * 0.0065;
    rotY += velY;
    rotX = Math.max(-1.1, Math.min(1.1, rotX + velX));
  });
  const endDrag = () => { dragging = false; };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) api.resetView(); });
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    tgtZoom = Math.max(0.76, Math.min(1.42, tgtZoom - e.deltaY * 0.0008));
  }, { passive: false });

  // Pause completely when Hero scrolls out of view!
  const visObs = new IntersectionObserver((ents) => { visible = ents[0]?.isIntersecting ?? true; }, { threshold: 0.02 });
  visObs.observe(stage);
  document.addEventListener('visibilitychange', () => { tabHidden = document.hidden; });

  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'high-performance', stencil: false });

  const hexToRgb = (hex) => {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return null;
    return [parseInt(h.slice(0,2),16)/255, parseInt(h.slice(2,4),16)/255, parseInt(h.slice(4,6),16)/255];
  };
  let customA = null, customB = null;

  const api = {
    setMode(m) {
      if (!THEMES[m]) return;
      mode = m;
      morphDirty = true;
      if (teleEl) teleEl.textContent = THEMES[m].label;
      if (capEl) capEl.textContent = THEMES[m].caption;
    },
    setTheme({ primary, secondary } = {}) {
      customA = hexToRgb(primary);
      customB = hexToRgb(secondary);
      if (customA) for (let i=0;i<3;i++) colA[i] = customA[i];
      if (customB) for (let i=0;i<3;i++) colB[i] = customB[i];
    },
    setQuality(q) { quality = q === 'eco' ? 'eco' : 'ultra'; resize(); },
    getQuality: () => quality,
    zoomBy(d) { tgtZoom = Math.max(0.76, Math.min(1.42, tgtZoom + d)); },
    resetView() { rotX = 0.30; rotY = -0.45; velX = 0; velY = 0; tgtZoom = 1.0; },
  };
  window.Portfolio3D = api;

  function resize() {
    width = Math.max(1, stage.clientWidth);
    height = Math.max(1, stage.clientHeight);
    dpr = quality === 'eco' ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);

  if (!gl) {
    // Ultra-lightweight Canvas2D fallback
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let last = performance.now();
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (!visible || tabHidden) { last = now; return; }
      const dt = Math.min(0.05, (now - last) * 0.001); last = now;
      if (!dragging && !reduced) rotY += 0.16 * dt;
      zoom += (tgtZoom - zoom) * 0.12;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const cx = canvas.width * 0.5, cy = canvas.height * 0.5;
      const sc = Math.min(canvas.width, canvas.height) * 0.185 * zoom;
      const tgt = topo.nodes[mode];
      const cyr=Math.cos(rotY), syr=Math.sin(rotY), cxr=Math.cos(rotX), sxr=Math.sin(rotX);
      const pr = new Array(N);
      for (let i=0;i<N;i++) {
        curNodes[i*3]+=(tgt[i*3]-curNodes[i*3])*0.12;
        curNodes[i*3+1]+=(tgt[i*3+1]-curNodes[i*3+1])*0.12;
        curNodes[i*3+2]+=(tgt[i*3+2]-curNodes[i*3+2])*0.12;
        const x=curNodes[i*3], y=curNodes[i*3+1], z=curNodes[i*3+2];
        const x1=x*cyr-z*syr, z1=x*syr+z*cyr, y2=y*cxr-z1*sxr, z2=y*sxr+z1*cxr;
        const p=5/(5+z2); pr[i]=[cx+x1*sc*p, cy+y2*sc*p, p];
      }
      ctx.strokeStyle = 'rgba(2,132,199,0.28)'; ctx.lineWidth = 1; ctx.beginPath();
      const lk = topo.links[mode];
      for (let i=0;i<lk.length;i+=2) { const a=pr[lk[i]], b=pr[lk[i+1]]; ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]); }
      ctx.stroke();
      for (let i=0;i<N;i++) {
        ctx.beginPath(); ctx.arc(pr[i][0], pr[i][1], Math.max(1.8, 3.2*pr[i][2]*dpr), 0, Math.PI*2);
        ctx.fillStyle = i%6===0 ? '#059669' : '#0284c7'; ctx.fill();
      }
    };
    requestAnimationFrame(tick);
    return;
  }

  // Compile minimal crisp shaders
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; };
  const pr = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); return p; };

  const meshProg = pr(
    `attribute vec3 aP; attribute vec3 aN; uniform mat4 uProj, uM; varying vec3 vN, vP;
     void main(){ vec4 w=uM*vec4(aP,1.0); vP=w.xyz; vN=normalize(mat3(uM)*aN); gl_Position=uProj*w; }`,
    `precision mediump float; varying vec3 vN, vP; uniform vec3 uA, uB; uniform float uAl;
     void main(){
       vec3 N=normalize(vN), V=normalize(-vP), L=normalize(vec3(3.5,4.5,5.0));
       float d=max(dot(N,L),0.0), sp=pow(max(dot(N,normalize(L+V)),0.0),28.0);
       float fr=pow(1.0-max(dot(N,V),0.0),2.0);
       vec3 col=mix(vec3(0.08,0.16,0.28), uA, 0.35)*(0.65+d*0.65) + uA*(fr*0.55) + vec3(1.0)*(sp*0.55) + uB*(fr*0.2);
       gl_FragColor=vec4(col,uAl);
     }`
  );
  const lineProg = pr(
    `attribute vec3 aP; uniform mat4 uProj, uM; void main(){ gl_Position=uProj*uM*vec4(aP,1.0); }`,
    `precision mediump float; uniform vec3 uC; uniform float uAl; void main(){ gl_FragColor=vec4(uC,uAl); }`
  );
  const ptProg = pr(
    `attribute vec3 aP; uniform mat4 uProj, uM; uniform float uSz;
     void main(){ vec4 mv=uM*vec4(aP,1.0); gl_Position=uProj*mv; gl_PointSize=clamp(uSz*(6.2/max(1.5,-mv.z)),2.0,20.0); }`,
    `precision mediump float; uniform vec3 uC; uniform float uAl;
     void main(){ float d=length(gl_PointCoord-0.5); if(d>0.5) discard; float a=smoothstep(0.5,0.08,d); gl_FragColor=vec4(uC,a*uAl); }`
  );

  const mk = (d, u=gl.STATIC_DRAW) => { const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,d,u); return b; };

  const core = buildGeodesic(0.86, 2);
  const corePos = mk(core.pos), coreNrm = mk(core.nrm), coreWire = mk(core.wire);
  const r1 = buildTorus(1.42, 0.019, 64, 8), r2 = buildTorus(1.92, 0.014, 68, 8);
  const rings = [
    { pos: mk(r1.pos), nrm: mk(r1.nrm), cnt: r1.triVerts, rx: 0.55, ry: 0.2 },
    { pos: mk(r2.pos), nrm: mk(r2.nrm), cnt: r2.triVerts, rx: -0.68, ry: 0.4 },
  ];

  const maxLk = Math.max(topo.links.wsn.length, topo.links.lstm.length, topo.links.qabc.length, topo.links.pso.length) / 2;
  const lkPosData = new Float32Array(maxLk * 6);
  const nodeBuf = mk(curNodes, gl.DYNAMIC_DRAW);
  const lkBuf = mk(lkPosData, gl.DYNAMIC_DRAW);

  const rebuildLinks = () => {
    const lk = topo.links[mode];
    let o = 0;
    for (let i = 0; i < lk.length; i += 2) {
      const a = lk[i]*3, b = lk[i+1]*3;
      lkPosData[o]=curNodes[a]; lkPosData[o+1]=curNodes[a+1]; lkPosData[o+2]=curNodes[a+2];
      lkPosData[o+3]=curNodes[b]; lkPosData[o+4]=curNodes[b+1]; lkPosData[o+5]=curNodes[b+2];
      o += 6;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, lkBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, lkPosData.subarray(0, o));
    return o / 3;
  };
  let activeLkVerts = rebuildLinks();

  const mL = { p:gl.getAttribLocation(meshProg,'aP'), n:gl.getAttribLocation(meshProg,'aN'), proj:gl.getUniformLocation(meshProg,'uProj'), m:gl.getUniformLocation(meshProg,'uM'), a:gl.getUniformLocation(meshProg,'uA'), b:gl.getUniformLocation(meshProg,'uB'), al:gl.getUniformLocation(meshProg,'uAl') };
  const lL = { p:gl.getAttribLocation(lineProg,'aP'), proj:gl.getUniformLocation(lineProg,'uProj'), m:gl.getUniformLocation(lineProg,'uM'), c:gl.getUniformLocation(lineProg,'uC'), al:gl.getUniformLocation(lineProg,'uAl') };
  const pL = { p:gl.getAttribLocation(ptProg,'aP'), proj:gl.getUniformLocation(ptProg,'uProj'), m:gl.getUniformLocation(ptProg,'uM'), sz:gl.getUniformLocation(ptProg,'uSz'), c:gl.getUniformLocation(ptProg,'uC'), al:gl.getUniformLocation(ptProg,'uAl') };

  const projM = new Float32Array(16), modM = new Float32Array(16), subM = new Float32Array(16), cmbM = new Float32Array(16);
  gl.enable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); tabHidden = true; });
  canvas.addEventListener('webglcontextrestored', () => { tabHidden = false; resize(); });

  let last = performance.now(), fSum = 0, fCnt = 0, fTime = last;

  function render(now) {
    requestAnimationFrame(render);
    if (!visible || tabHidden) { last = now; return; }

    const dt = Math.min(0.05, Math.max(0.001, (now - last) * 0.001));
    last = now;
    const t = now * 0.001;

    fSum += dt; fCnt++;
    if (now - fTime >= 600) {
      fps = Math.round(fCnt / fSum);
      if (fpsEl) fpsEl.textContent = `${Math.min(240, fps)} FPS`;
      fSum = 0; fCnt = 0; fTime = now;
    }

    // Smooth color transition (uses custom Theme Studio colors when active)
    const th = THEMES[mode];
    const tgtA = (mode === 'wsn' && customA) ? customA : th.a;
    const tgtB = (mode === 'wsn' && customB) ? customB : th.b;
    const cl = Math.min(1, dt * 6);
    for (let i=0;i<3;i++) { colA[i]+=(tgtA[i]-colA[i])*cl; colB[i]+=(tgtB[i]-colB[i])*cl; }

    // Morph nodes only while dirty — stops ALL CPU->GPU uploads at rest!
    if (morphDirty) {
      const tgt = topo.nodes[mode];
      const ml = Math.min(1, dt * 7.5);
      let maxDiff = 0;
      for (let i=0;i<N*3;i++) {
        const d = tgt[i] - curNodes[i];
        curNodes[i] += d * ml;
        const ad = Math.abs(d);
        if (ad > maxDiff) maxDiff = ad;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, nodeBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, curNodes);
      activeLkVerts = rebuildLinks();
      if (maxDiff < 0.003) morphDirty = false;
    }

    // Calm, silky-smooth rotation
    if (!dragging) {
      velX *= 0.9; velY *= 0.9;
      rotX = Math.max(-1.1, Math.min(1.1, rotX + velX));
      rotY += velY + (reduced ? 0 : (quality === 'eco' ? 0.09 : 0.14) * dt);
    }
    zoom += (tgtZoom - zoom) * Math.min(1, dt * 10);

    mat4Persp(projM, 0.72, width / Math.max(1, height), 0.1, 30);
    mat4TRS(modM, rotX, rotY, 0, zoom, 0, 0, -5.85);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1. Solid Matte-Glass Faceted Core
    gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(meshProg);
    gl.uniformMatrix4fv(mL.proj, false, projM);
    gl.uniformMatrix4fv(mL.m, false, modM);
    gl.uniform3fv(mL.a, colA); gl.uniform3fv(mL.b, colB);
    gl.uniform1f(mL.al, 0.92);
    gl.bindBuffer(gl.ARRAY_BUFFER, corePos); gl.enableVertexAttribArray(mL.p); gl.vertexAttribPointer(mL.p, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, coreNrm); gl.enableVertexAttribArray(mL.n); gl.vertexAttribPointer(mL.n, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, core.triVerts);

    // 2. Two Calm Orbital Rings
    const rCount = quality === 'eco' ? 1 : 2;
    for (let i=0;i<rCount;i++) {
      const rg = rings[i];
      mat4TRS(subM, rg.rx + (reduced?0:t*0.14*(i===0?1:-0.8)), rg.ry + (reduced?0:t*0.1), 0, 1, 0, 0, 0);
      mat4Mul(cmbM, modM, subM);
      gl.uniformMatrix4fv(mL.m, false, cmbM);
      gl.uniform1f(mL.al, i===0 ? 0.78 : 0.56);
      gl.bindBuffer(gl.ARRAY_BUFFER, rg.pos); gl.vertexAttribPointer(mL.p, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, rg.nrm); gl.vertexAttribPointer(mL.n, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, rg.cnt);
    }

    // 3. Subtle Core Wireframe + Network Links
    gl.depthMask(false);
    gl.useProgram(lineProg);
    gl.uniformMatrix4fv(lL.proj, false, projM);
    gl.uniformMatrix4fv(lL.m, false, modM);
    gl.uniform3fv(lL.c, colA);
    gl.uniform1f(lL.al, 0.28);
    gl.bindBuffer(gl.ARRAY_BUFFER, coreWire); gl.enableVertexAttribArray(lL.p); gl.vertexAttribPointer(lL.p, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, core.wireVerts);

    gl.uniform1f(lL.al, mode === 'lstm' ? 0.42 : 0.34);
    gl.bindBuffer(gl.ARRAY_BUFFER, lkBuf); gl.vertexAttribPointer(lL.p, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, activeLkVerts);

    // 4. Clean Node Points (Single Draw Call!)
    gl.useProgram(ptProg);
    gl.uniformMatrix4fv(pL.proj, false, projM);
    gl.uniformMatrix4fv(pL.m, false, modM);
    gl.uniform1f(pL.sz, 7.6 * dpr);
    gl.uniform3fv(pL.c, colB);
    gl.uniform1f(pL.al, 0.92);
    gl.bindBuffer(gl.ARRAY_BUFFER, nodeBuf); gl.enableVertexAttribArray(pL.p); gl.vertexAttribPointer(pL.p, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.POINTS, 0, N);

    gl.depthMask(true);
  }
  requestAnimationFrame(render);
})();
