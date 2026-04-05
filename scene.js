// ════════════════════════════════════════════════
//  CASA 3D — Resistencia, Chaco
//  Motor de renderizado canvas 2D isométrico
// ════════════════════════════════════════════════

const canvas = document.getElementById('canvas');
const ctx    = canvas.getContext('2d');

// ── Resize ──────────────────────────────────────
let W = 0, H = 0;
function resize() {
  W = canvas.width  = canvas.offsetWidth;
  H = canvas.height = canvas.offsetHeight;
}
resize();
window.addEventListener('resize', resize);

// ── Camera ──────────────────────────────────────
const cam = { yaw: 0.6, pitch: 0.52, dist: 40, cx: 0, cy: 0 };
const target = { ...cam };

const VIEWS = {
  libre:  { yaw: 0.6,          pitch: 0.52,            dist: 40 },
  norte:  { yaw: Math.PI,      pitch: 0.38,             dist: 44 },
  sur:    { yaw: 0,            pitch: 0.38,             dist: 44 },
  este:   { yaw: -Math.PI/2,   pitch: 0.38,             dist: 44 },
  oeste:  { yaw:  Math.PI/2,   pitch: 0.38,             dist: 44 },
  arriba: { yaw: 0.4,          pitch: Math.PI/2 - 0.01, dist: 48 },
};

// ── Layers ──────────────────────────────────────
const layers = { casa: true, terreno: true, solar: true, labels: true };

// ── Solar time ──────────────────────────────────
let horaAnim  = true;
let horaSolar = 12;
let animT     = 0;

// ── Room data ───────────────────────────────────
// Coordinate system: X = East, Y = North, Z = Up
// House occupies X: -4.5→4.5  Y: -4→4  (9×8 m centered)
const ROOMS = [
  {
    id: 'living', label: 'Living / Comedor',
    dim: '6.5 × 4 m = 26 m²',
    solar: 'Zona norte ideal. Ventana grande al NORTE: luz todo el día. Entrada al sur.',
    x: -4.5, y:  0, w: 6.5, d: 4, h: 3.0,
    colorHex: '#0d2a4a',
  },
  {
    id: 'cocina', label: 'Cocina',
    dim: '2.5 × 4 m',
    solar: 'Esquina noreste. Ventana al norte o este, buena luz matutina.',
    x:  2.0, y:  0, w: 2.5, d: 4, h: 3.0,
    colorHex: '#0d2e12',
  },
  {
    id: 'hab1', label: 'Habitación 1',
    dim: '4 × 4 m = 16 m²',
    solar: 'Lado sur-oeste. Fresca en verano. Ventana al sur: luz difusa constante.',
    x: -4.5, y: -4, w: 4.0, d: 4, h: 3.0,
    colorHex: '#2e1800',
  },
  {
    id: 'pasillo', label: 'Pasillo',
    dim: '1.5 × 1 m',
    solar: 'Circulación central entre habitaciones y baño.',
    x: -0.5, y:  0, w: 1.5, d: 1, h: 3.0,
    colorHex: '#1c1c1c',
  },
  {
    id: 'bano', label: 'Baño',
    dim: '1.5 × 2.5 m',
    solar: 'Ventana pequeña al sur para ventilación. Sin sol directo.',
    x: -0.5, y: -4, w: 1.5, d: 2.5, h: 3.0,
    colorHex: '#062030',
  },
  {
    id: 'hab2', label: 'Habitación 2',
    dim: '3.5 × 4 m = 14 m²',
    solar: 'Lado sureste. Ventana al ESTE: sol agradable por la mañana.',
    x:  1.0, y: -4, w: 3.5, d: 4, h: 3.0,
    colorHex: '#2a1200',
  },
];

const HOUSE_H  = 3.0;
const ROOF_H   = 1.8;
const HOUSE_W  = 9;
const HOUSE_D  = 8;

// Terreno shape in world coords (approx from satellite)
// Lot ~20×20 m, house centered, irregular border
const TERRAIN_PTS = [
  [-6, -6], [-6, 8], [5, 10], [12, 6], [12, -6], [5, -8]
];

// ── Sun position (Resistencia -27.48°S) ─────────
function sunDir(hora) {
  const lat  = -27.48 * Math.PI / 180;
  const decl = -23.45 * Math.PI / 180 * Math.cos((284 + 172) / 365 * 2 * Math.PI);
  const h    = (hora - 12) * 15 * Math.PI / 180;
  const sinA = Math.sin(lat)*Math.sin(decl) + Math.cos(lat)*Math.cos(decl)*Math.cos(h);
  const alt  = Math.asin(Math.max(-1, Math.min(1, sinA)));
  const cosAz = (Math.sin(decl) - Math.sin(lat)*sinA) / (Math.cos(lat)*Math.cos(alt) + 1e-9);
  const azBase = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  const az   = hora < 12 ? -azBase : azBase;   // E morning, W afternoon (south hemi)
  return {
    x:   Math.cos(alt) * Math.sin(az),
    y:   Math.cos(alt) * Math.cos(az),
    z:   Math.sin(alt),
    alt,
  };
}

// ── Lighting ─────────────────────────────────────
function dot3(n, s) { return n[0]*s.x + n[1]*s.y + n[2]*s.z; }

function lightFactor(normal, sun) {
  return Math.max(0.04, dot3(normal, sun));
}

function hexToRgb(hex) {
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return [r, g, b];
}

function shadedColor(hex, factor) {
  let [r,g,b] = hexToRgb(hex);
  r = Math.round(Math.max(0, Math.min(255, r * factor + 15)));
  g = Math.round(Math.max(0, Math.min(255, g * factor + 15)));
  b = Math.round(Math.max(0, Math.min(255, b * factor + 20)));
  return `rgb(${r},${g},${b})`;
}

// ── 3-D projection ───────────────────────────────
function project([x, y, z]) {
  const cosY = Math.cos(cam.yaw),   sinY = Math.sin(cam.yaw);
  const cosP = Math.cos(cam.pitch), sinP = Math.sin(cam.pitch);
  const rx = x*cosY - y*sinY;
  const ry = x*sinY + y*cosY;
  const rz = z;
  const ex =  rx;
  const ey =  ry*cosP - rz*sinP;
  const ez =  ry*sinP + rz*cosP + cam.dist;
  if (ez <= 0.01) return [0, 0, -1];
  const fov = Math.min(W, H) * 0.70;
  return [W/2 + (ex/ez)*fov + cam.cx, H/2 - (ey/ez)*fov + cam.cy, ez];
}

function avgZ(pts) { return pts.reduce((s,p)=>s+p[2], 0) / pts.length; }

function drawFace(verts3, fill, stroke = 'rgba(0,0,0,0.25)', lw = 0.6) {
  const pts = verts3.map(v => project(v));
  if (pts.some(p => p[2] <= 0)) return null;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;   ctx.fill();
  if (lw > 0) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  return avgZ(pts);
}

// ── Scene objects (painter's algorithm) ─────────
let sceneObjs = [];

function pushFace(verts3, fill, stroke, lw, meta) {
  const pts = verts3.map(v => project(v));
  if (pts.some(p => p[2] <= 0)) return;
  sceneObjs.push({ type:'face', pts, fill, stroke: stroke||'rgba(0,0,0,0.25)', lw: lw||0.6, z: avgZ(pts), ...meta });
}

function pushLine(p0, p1, color, lw) {
  const a = project(p0), b = project(p1);
  if (a[2]<=0 || b[2]<=0) return;
  sceneObjs.push({ type:'line', ax:a[0], ay:a[1], bx:b[0], by:b[1], color, lw, z:(a[2]+b[2])/2 });
}

function pushLabel(pos3, text, color, size, bold) {
  const p = project(pos3);
  if (p[2] <= 0) return;
  sceneObjs.push({ type:'label', x:p[0], y:p[1], text, color: color||'rgba(200,220,255,0.9)', size: size||10, bold: !!bold, z: p[2] });
}

function pushCircle(pos3, r, color) {
  const p = project(pos3);
  if (p[2] <= 0) return;
  sceneObjs.push({ type:'circle', x:p[0], y:p[1], r, color, z: p[2] });
}

// ── Build scene ──────────────────────────────────
function buildScene() {
  sceneObjs = [];
  const sun      = sunDir(horaSolar);
  const dayF     = Math.max(0, sun.alt / (Math.PI/2));
  const ambient  = 0.12 + dayF * 0.08;

  // ── Sky gradient stops ──
  const skyL = `hsl(${210 + dayF*15}, ${50+dayF*30}%, ${8+dayF*42}%)`;

  // ── Ground plane ──
  const groundCol = sun.alt > 0 ? '#273d18' : '#111a08';
  pushFace(
    [[-18,-14,0],[18,-14,0],[18,16,0],[-18,16,0]],
    groundCol, 'none', 0
  );

  // ── Terreno boundary ──
  if (layers.terreno) {
    const tPts = TERRAIN_PTS.map(([x,y]) => [x, y, 0.02]);
    pushFace(tPts, sun.alt>0 ? '#2d4a1e' : '#18280e', 'none', 0);
    // Border glow
    for (let i = 0; i < TERRAIN_PTS.length; i++) {
      const a = TERRAIN_PTS[i], b = TERRAIN_PTS[(i+1)%TERRAIN_PTS.length];
      pushLine([a[0],a[1],0.05], [b[0],b[1],0.05], 'rgba(255,255,120,0.65)', 2);
    }
    pushLabel([-1, -7, 0.2], 'Tu terreno  ~392 m²', '#b8e060', 11);
  }

  // ── House rooms ──
  if (layers.casa) {
    ROOMS.forEach(room => {
      const x0=room.x, x1=room.x+room.w;
      const y0=room.y, y1=room.y+room.d;
      const z0=0,      z1=room.h;

      const normals = {
        top:   [0, 0,  1],
        front: [0,-1,  0],
        back:  [0, 1,  0],
        right: [1, 0,  0],
        left:  [-1,0,  0],
      };
      const facesDef = [
        { n:'top',   verts:[[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]] },
        { n:'front', verts:[[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]] },
        { n:'back',  verts:[[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]] },
        { n:'right', verts:[[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]] },
        { n:'left',  verts:[[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],[x0,y0,z1]] },
      ];

      facesDef.forEach(fd => {
        const lf = lightFactor(normals[fd.n], sun) + ambient;
        const col = shadedColor(room.colorHex, lf);
        pushFace(fd.verts, col, 'rgba(0,0,0,0.3)', 0.5, { roomId: room.id, faceName: fd.n });
      });
    });

    // ── Roof (pitch N-S) ──
    const hx0=-4.5, hx1=4.5, hy0=-4, hy1=4;
    const ridgeY = 0; // center
    const roofHex = '#2e1a0a';
    [
      { n:[0,-1,0.7], v:[[hx0,hy0,HOUSE_H],[hx1,hy0,HOUSE_H],[hx1,ridgeY,HOUSE_H+ROOF_H],[hx0,ridgeY,HOUSE_H+ROOF_H]] },
      { n:[0, 1,0.7], v:[[hx0,hy1,HOUSE_H],[hx1,hy1,HOUSE_H],[hx1,ridgeY,HOUSE_H+ROOF_H],[hx0,ridgeY,HOUSE_H+ROOF_H]] },
    ].forEach(rf => {
      const lf = lightFactor(rf.n, sun)*0.9 + ambient;
      pushFace(rf.v, shadedColor(roofHex, lf), 'rgba(0,0,0,0.4)', 0.5);
    });
    // Gable triangles
    [hx0, hx1].forEach(x => {
      pushFace([[x,hy0,HOUSE_H],[x,hy1,HOUSE_H],[x,ridgeY,HOUSE_H+ROOF_H]], shadedColor(roofHex, 0.5+ambient), 'rgba(0,0,0,0.3)', 0.5);
    });

    // ── Windows ──
    if (layers.labels) {
      const winDay   = 'rgba(90,170,255,0.65)';
      const winNight = 'rgba(255,210,80,0.22)';
      const winCol   = sun.alt > 0 ? winDay : winNight;
      const winStr   = '#3a8ae0';

      // North wall big window (living) — BEST solar orientation in southern hemi
      pushFace([[-3.5,4,0.9],[-0.5,4,0.9],[-0.5,4,2.2],[-3.5,4,2.2]], winCol, winStr, 1.5);
      // North cocina window
      pushFace([[2.2,4,0.9],[4.2,4,0.9],[4.2,4,2.0],[2.2,4,2.0]], winCol, winStr, 1.5);
      // South hab1 window
      pushFace([[-4,−4,0.9],[−2,−4,0.9],[−2,−4,2.0],[−4,−4,2.0]], winCol, winStr, 1.2);
      // South hab2 window
      pushFace([[1.5,−4,0.9],[3.5,−4,0.9],[3.5,−4,2.0],[1.5,−4,2.0]], winCol, winStr, 1.2);
      // East hab2 window
      pushFace([[4.5,−3,0.9],[4.5,−1.2,0.9],[4.5,−1.2,2.0],[4.5,−3,2.0]], winCol, winStr, 1.2);
      // Bano south small
      pushFace([[-0.3,−4,1.1],[0.8,−4,1.1],[0.8,−4,1.9],[−0.3,−4,1.9]], winCol, winStr, 1.0);

      // Main door (south center)
      pushFace([[−0.8,−4,0],[0.8,−4,0],[0.8,−4,2.1],[−0.8,−4,2.1]], '#2a1408', '#4a2810', 1.2);
      // Hab doors
      pushFace([[−0.5, 0, 0],[0.5, 0, 0],[0.5, 0, 2.1],[−0.5, 0, 2.1]], '#2a1408', '#4a2810', 1.0);
      pushFace([[1.0, 0, 0],[0.5, 0, 0],[0.5, 0, 2.1],[1.0, 0, 2.1]], '#2a1408', '#4a2810', 1.0);
    }
  }

  // ── Room labels ──
  if (layers.labels && layers.casa) {
    ROOMS.forEach(r => {
      const cx = r.x + r.w/2, cy = r.y + r.d/2;
      pushLabel([cx, cy, HOUSE_H + 0.12], r.label, 'rgba(210,230,255,0.92)', 10);
    });
    // Cardinal directions
    [['N',0,14,0.3],['S',0,-14,0.3],['E',14,0,0.3],['O',-14,0,0.3]].forEach(([t,x,y,z])=>{
      pushLabel([x,y,z], t, '#e24b4a', 15, true);
    });
  }

  // ── Solar rays ──
  if (layers.solar && sun.alt > 0.05) {
    const a = 0.10 + dayF * 0.25;
    const rc = `rgba(255,210,60,${a.toFixed(2)})`;
    for (let xi = -3; xi <= 4; xi += 2.2) {
      for (let yi = -3; yi <= 4; yi += 2.2) {
        const len = 5;
        pushLine(
          [xi, yi, HOUSE_H + 2.5],
          [xi - sun.x*len, yi - sun.y*len, HOUSE_H + 2.5 - sun.z*len],
          rc, 1
        );
      }
    }
    // Sun sphere
    const sf = Math.max(0, sun.alt) / (Math.PI/2);
    const sunX = -14 + sun.x * 20, sunY = -4 + sun.y * 4, sunZ = HOUSE_H + 3 + sun.z * 14;
    const sunColor = sun.alt < 0.18 ? '#ff7020' : '#ffe060';
    pushCircle([sunX, sunY, sunZ], 10, sunColor);
  }

  // Sort back-to-front
  sceneObjs.sort((a,b) => (b.z||0) - (a.z||0));
  return { skyColor: skyL };
}

// ── Draw frame ───────────────────────────────────
function drawFrame() {
  const { skyColor } = buildScene();

  // Sky
  const grad = ctx.createLinearGradient(0,0,0,H);
  grad.addColorStop(0, skyColor);
  grad.addColorStop(1, '#060a10');
  ctx.fillStyle = grad; ctx.fillRect(0,0,W,H);

  sceneObjs.forEach(obj => {
    switch (obj.type) {
      case 'face': {
        if (obj.pts.some(p=>p[2]<=0)) break;
        ctx.beginPath();
        ctx.moveTo(obj.pts[0][0], obj.pts[0][1]);
        obj.pts.slice(1).forEach(p => ctx.lineTo(p[0],p[1]));
        ctx.closePath();
        ctx.fillStyle = obj.fill;   ctx.fill();
        if (obj.lw > 0) { ctx.strokeStyle = obj.stroke; ctx.lineWidth = obj.lw; ctx.stroke(); }
        break;
      }
      case 'line': {
        ctx.beginPath(); ctx.moveTo(obj.ax, obj.ay); ctx.lineTo(obj.bx, obj.by);
        ctx.strokeStyle = obj.color; ctx.lineWidth = obj.lw; ctx.stroke();
        break;
      }
      case 'circle': {
        ctx.beginPath(); ctx.arc(obj.x, obj.y, obj.r, 0, Math.PI*2);
        ctx.fillStyle = obj.color; ctx.fill();
        const g = ctx.createRadialGradient(obj.x,obj.y,0,obj.x,obj.y,obj.r*3);
        g.addColorStop(0,'rgba(255,220,80,0.20)'); g.addColorStop(1,'rgba(255,180,0,0)');
        ctx.beginPath(); ctx.arc(obj.x, obj.y, obj.r*3, 0, Math.PI*2);
        ctx.fillStyle = g; ctx.fill();
        break;
      }
      case 'label': {
        const lines = obj.text.split('\n');
        ctx.font = `${obj.bold?'700':'500'} ${obj.size}px system-ui`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        // Shadow
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        lines.forEach((l,i) => ctx.fillText(l, obj.x+1, obj.y+1 + (i-(lines.length-1)/2)*14));
        ctx.fillStyle = obj.color;
        lines.forEach((l,i) => ctx.fillText(l, obj.x, obj.y + (i-(lines.length-1)/2)*14));
        break;
      }
    }
  });
}

// ── Compass update ───────────────────────────────
function updateCompass() {
  const arrow = document.getElementById('compass-arrow-n');
  if (arrow) arrow.setAttribute('transform', `rotate(${(cam.yaw*180/Math.PI).toFixed(1)} 28 28)`);
}

// ── Hora display ─────────────────────────────────
function updateHoraDisplay() {
  const h = Math.floor(horaSolar);
  const m = Math.round((horaSolar - h) * 60);
  const el = document.getElementById('stat-hora');
  if (el) el.textContent = `${h}:${m.toString().padStart(2,'0')}`;
  const sl = document.getElementById('hora-slider');
  if (sl && horaAnim) sl.value = horaSolar.toFixed(1);
}

// ── Animation loop ───────────────────────────────
let last = 0;
function lerp(a,b,t){ return a+(b-a)*t; }

function loop(ts) {
  const dt = Math.min((ts - last) / 1000, 0.05); last = ts;

  if (horaAnim) {
    animT += dt * 0.4;
    horaSolar = 6.5 + (Math.sin(animT) * 0.5 + 0.5) * 13.5;
  }

  // Smooth camera
  cam.yaw   = lerp(cam.yaw,   target.yaw,   0.09);
  cam.pitch = lerp(cam.pitch, target.pitch, 0.09);
  cam.dist  = lerp(cam.dist,  target.dist,  0.09);

  drawFrame();
  updateCompass();
  updateHoraDisplay();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ── Mouse / Touch input ──────────────────────────
let dragging = false, lastMx = 0, lastMy = 0;

canvas.addEventListener('mousedown',  e => { dragging=true; lastMx=e.clientX; lastMy=e.clientY; });
canvas.addEventListener('mousemove',  e => {
  if (!dragging) return;
  const dx = (e.clientX - lastMx) * 0.006;
  const dy = (e.clientY - lastMy) * 0.006;
  target.yaw   += dx;
  target.pitch  = Math.max(0.06, Math.min(Math.PI/2-0.01, target.pitch + dy));
  lastMx = e.clientX; lastMy = e.clientY;
});
canvas.addEventListener('mouseup',   () => dragging = false);
canvas.addEventListener('mouseleave',() => dragging = false);

canvas.addEventListener('wheel', e => {
  target.dist = Math.max(8, Math.min(90, target.dist + e.deltaY * 0.06));
  e.preventDefault();
}, { passive: false });

// Touch
let touch1 = null, touch2 = null, lastPinch = 0;
canvas.addEventListener('touchstart', e => {
  if (e.touches.length === 1) {
    dragging = true; lastMx = e.touches[0].clientX; lastMy = e.touches[0].clientY;
  } else if (e.touches.length === 2) {
    dragging = false;
    lastPinch = Math.hypot(e.touches[0].clientX-e.touches[1].clientX, e.touches[0].clientY-e.touches[1].clientY);
  }
}, { passive: true });

canvas.addEventListener('touchmove', e => {
  if (e.touches.length === 1 && dragging) {
    const dx = (e.touches[0].clientX - lastMx) * 0.006;
    const dy = (e.touches[0].clientY - lastMy) * 0.006;
    target.yaw   += dx;
    target.pitch  = Math.max(0.06, Math.min(Math.PI/2-0.01, target.pitch + dy));
    lastMx = e.touches[0].clientX; lastMy = e.touches[0].clientY;
  } else if (e.touches.length === 2) {
    const d = Math.hypot(e.touches[0].clientX-e.touches[1].clientX, e.touches[0].clientY-e.touches[1].clientY);
    target.dist = Math.max(8, Math.min(90, target.dist - (d - lastPinch) * 0.15));
    lastPinch = d;
  }
  e.preventDefault();
}, { passive: false });
canvas.addEventListener('touchend', () => { dragging = false; });

// Click room info
canvas.addEventListener('click', e => {
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;

  // Find face under cursor
  for (const obj of sceneObjs) {
    if (obj.type !== 'face' || !obj.roomId) continue;
    if (!isPointInPoly(mx, my, obj.pts)) continue;
    const room = ROOMS.find(r => r.id === obj.roomId);
    if (!room) continue;
    showRoomInfo(room);
    return;
  }
  hideRoomInfo();
});

function isPointInPoly(px, py, pts) {
  let inside = false;
  for (let i=0, j=pts.length-1; i<pts.length; j=i++) {
    const xi=pts[i][0], yi=pts[i][1], xj=pts[j][0], yj=pts[j][1];
    if (((yi>py)!==(yj>py)) && (px<(xj-xi)*(py-yi)/(yj-yi)+xi)) inside=!inside;
  }
  return inside;
}

function showRoomInfo(room) {
  document.getElementById('room-name').textContent  = room.label;
  document.getElementById('room-dim').textContent   = '📐 ' + room.dim;
  document.getElementById('room-solar').textContent = '☀ ' + room.solar;
  document.getElementById('room-info').classList.remove('hidden');
}
function hideRoomInfo() {
  document.getElementById('room-info').classList.add('hidden');
}
document.getElementById('room-close').addEventListener('click', hideRoomInfo);

// ── UI event listeners ────────────────────────────
document.querySelectorAll('[data-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-view]').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    const v = VIEWS[btn.dataset.view];
    if (v) Object.assign(target, v);
  });
});

document.querySelectorAll('[data-hora]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-hora]').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    const h = parseFloat(btn.dataset.hora);
    if (h === -1) { horaAnim = true; }
    else { horaAnim = false; horaSolar = h; document.getElementById('hora-slider').value = h; }
  });
});

document.getElementById('hora-slider').addEventListener('input', e => {
  horaAnim = false;
  horaSolar = parseFloat(e.target.value);
  document.querySelectorAll('[data-hora]').forEach(b=>b.classList.remove('active'));
});

document.querySelectorAll('.layer-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const l = btn.dataset.layer;
    layers[l] = !layers[l];
    btn.classList.toggle('active', layers[l]);
  });
});
