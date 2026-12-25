// Primitives géométriques de base (unités : mm, axe Z vers le haut)
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const DEG = Math.PI / 180;

/** Géométrie non indexée avec uniquement position + normal (requis pour le CSG et la fusion). */
export function clean(g) {
  const r = g.index ? g.toNonIndexed() : g;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', r.getAttribute('position').clone());
  if (r.getAttribute('normal')) out.setAttribute('normal', r.getAttribute('normal').clone());
  else out.computeVertexNormals();
  return out;
}

export function merge(list) {
  const parts = list.filter(Boolean).map(clean);
  if (parts.length === 1) return parts[0];
  return mergeGeometries(parts, false);
}

export function cyl(r, h, z0 = 0, seg = 48) {
  return new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2).translate(0, 0, z0 + h / 2);
}

export function cone(rBottom, rTop, h, z0 = 0, seg = 48) {
  return new THREE.CylinderGeometry(rTop, rBottom, h, seg).rotateX(Math.PI / 2).translate(0, 0, z0 + h / 2);
}

export function circlePts(r, n = 48, cx = 0, cy = 0, a0 = 0) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2;
    p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return p;
}

export function polyPts(n, R, rot = 0, cx = 0, cy = 0) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    p.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  return p;
}

export function arcPts(cx, cy, r, a0, a1, n = 8) {
  const p = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return p;
}

export function roundRectPts(w, h, r, cx = 0, cy = 0) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (r < 1e-6) return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  const x = w / 2 - r, y = h / 2 - r, H = Math.PI / 2;
  return [
    ...arcPts(cx + x, cy - y, r, -H, 0, 6),
    ...arcPts(cx + x, cy + y, r, 0, H, 6),
    ...arcPts(cx - x, cy + y, r, H, 2 * H, 6),
    ...arcPts(cx - x, cy - y, r, 2 * H, 3 * H, 6),
  ];
}

export function slotPts(L, w, cx = 0, cy = 0) {
  // oblong horizontal : entraxe L, largeur w
  const r = w / 2, H = Math.PI / 2;
  return [...arcPts(cx + L / 2, cy, r, -H, H, 16), ...arcPts(cx - L / 2, cy, r, H, 3 * H, 16)];
}

export function makeShape(outer, holes = []) {
  const s = new THREE.Shape(outer.map((p) => new THREE.Vector2(p[0], p[1])));
  for (const h of holes) s.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], p[1]))));
  return s;
}

/** Extrusion avec congé ou chanfrein sur les arêtes du dessus et du dessous */
export function prismEdges(shape, h, edge = 'Aucun', er = 0) {
  const shapes = Array.isArray(shape) ? shape : [shape];
  const c = Math.min(er || 0, h / 2 - 0.01);
  if (!edge || edge === 'Aucun' || c <= 0.01) return prism(shapes, h);
  return new THREE.ExtrudeGeometry(shapes, {
    depth: h - 2 * c, bevelEnabled: true, bevelThickness: c, bevelSize: c, bevelOffset: -c,
    bevelSegments: edge === 'Congé' ? 6 : 1, curveSegments: 24,
  }).translate(0, 0, c);
}

/** Tige filetée ISO réelle (profil trapézoïdal à 60°, pas à droite), de z0 à z0+L, avec chanfrein en bout */
export function threadedRod(d, pitch, L, z0 = 0, tipAtStart = true) {
  const rmaj = d / 2, rmin = d / 2 - 0.6134 * pitch;
  const n = 48, rows = Math.max(4, Math.ceil((L / pitch) * 10));
  const prof = (u) => {
    u -= Math.floor(u);
    if (u < 0.125) return 1;
    if (u < 0.4375) return 1 - (u - 0.125) / 0.3125;
    if (u < 0.6875) return 0;
    return (u - 0.6875) / 0.3125;
  };
  const pos = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const z = z0 + (L * j) / rows;
    const tip = tipAtStart ? z - z0 : z0 + L - z;
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      let r = rmin + (rmaj - rmin) * prof(z / pitch - t / (Math.PI * 2));
      r = Math.min(r, rmin + Math.max(0, tip) * 0.9 + 0.05);
      pos.push(r * Math.cos(t), r * Math.sin(t), z);
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
    const a = j * n + i, b = j * n + ((i + 1) % n), c = (j + 1) * n + ((i + 1) % n), e = (j + 1) * n + i;
    idx.push(a, b, c, a, c, e);
  }
  const c0 = pos.length / 3; pos.push(0, 0, z0);
  const c1 = pos.length / 3; pos.push(0, 0, z0 + L);
  for (let i = 0; i < n; i++) { idx.push(c0, (i + 1) % n, i); idx.push(c1, rows * n + i, rows * n + ((i + 1) % n)); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function prism(shape, h, z0 = 0) {
  const shapes = Array.isArray(shape) ? shape : [shape];
  return new THREE.ExtrudeGeometry(shapes, { depth: h, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, z0);
}

/** profil [[r, z], ...] tourné autour de Z */
export function lathe(profile, seg = 64, phi = Math.PI * 2) {
  return creased(new THREE.LatheGeometry(profile.map((p) => new THREE.Vector2(p[0], p[1])), seg, 0, phi).rotateX(Math.PI / 2));
}

/** Normales lissées uniquement entre faces proches (< 30°) : arêtes vives nettes */
export function creased(g, angle = 30) {
  return toCreasedNormals(g.index ? g.toNonIndexed() : g, (angle * Math.PI) / 180);
}

/** Oriente une géométrie construite le long de +Z vers l'axe demandé */
export function orientAxis(g, axis) {
  if (axis === 'X') g.rotateY(Math.PI / 2);
  else if (axis === 'Y') g.rotateX(-Math.PI / 2);
  return g;
}

const P = (k, label, def, extra = {}) => ({ k, label, def, unit: 'mm', min: 0.1, ...extra });
const P0 = (k, label, def, extra = {}) => P(k, label, def, { min: 0, ...extra });

/** Rectangle à coins arrondis : aire exacte (coins en quart de cercle) */
const rrArea = (l, w, r) => l * w - (4 - Math.PI) * r * r;

export const BASIC = {
  box: {
    label: 'Bloc', icon: 'box',
    params: [P('l', 'Longueur (X)', 100), P('w', 'Largeur (Y)', 60), P('h', 'Hauteur (Z)', 20), P0('r', 'Congé des arêtes', 0)],
    fix: (p) => { p.r = Math.min(p.r, p.l / 2 - 0.01, p.w / 2 - 0.01, p.h / 2 - 0.01); if (p.r <= 0.01) p.r = 0; },
    build: (p) => (p.r > 0 ? new RoundedBoxGeometry(p.l, p.w, p.h, 4, p.r) : new THREE.BoxGeometry(p.l, p.w, p.h)).translate(0, 0, p.h / 2),
    // bloc arrondi = somme de Minkowski d'un bloc intérieur (a, b, c) et d'une sphère r
    volume: (p) => { const r = p.r, a = p.l - 2 * r, b = p.w - 2 * r, c = p.h - 2 * r; return a * b * c + 2 * r * (a * b + b * c + c * a) + Math.PI * r * r * (a + b + c) + (4 / 3) * Math.PI * r ** 3; },
  },
  cylinder: {
    label: 'Cylindre', icon: 'cylinder',
    params: [P('d', 'Diamètre', 40), P('h', 'Hauteur', 50), P0('c', 'Chanfrein des bords (45°)', 0)],
    fix: (p) => { p.c = Math.min(p.c, p.d / 2 - 0.01, p.h / 2 - 0.01); if (p.c <= 0.01) p.c = 0; },
    build: (p) => {
      const R = p.d / 2, c = p.c;
      if (c <= 0) return cyl(R, p.h, 0, 64);
      return lathe([[0, 0], [R - c, 0], [R, c], [R, p.h - c], [R - c, p.h], [0, p.h]], 64);
    },
    // chanfrein : anneau triangulaire (aire c²/2, centre de gravité à R - c/3) enlevé aux deux bouts (Guldin)
    volume: (p) => Math.PI * (p.d / 2) ** 2 * p.h - 2 * 2 * Math.PI * (p.d / 2 - p.c / 3) * (p.c * p.c / 2),
  },
  tube: {
    label: 'Tube', icon: 'tube',
    params: [P('de', 'Ø extérieur', 40), P0('di', 'Ø intérieur', 30), P('h', 'Hauteur', 50)],
    fix: (p) => { p.di = Math.min(p.di, p.de - 0.2); if (p.di < 0.1) p.di = 0; },
    build: (p) => (p.di > 0 ? prism(makeShape(circlePts(p.de / 2, 64), [circlePts(p.di / 2, 64)]), p.h) : cyl(p.de / 2, p.h, 0, 64)),
    volume: (p) => (Math.PI / 4) * (p.de ** 2 - p.di ** 2) * p.h,
  },
  cone: {
    label: 'Cône', icon: 'cone',
    params: [P0('d1', 'Ø bas', 40), P0('d2', 'Ø haut', 0), P('h', 'Hauteur', 50)],
    fix: (p) => { if (p.d1 < 0.1 && p.d2 < 0.1) p.d1 = 0.1; },
    build: (p) => cone(p.d1 / 2, p.d2 / 2, p.h, 0, 64),
    volume: (p) => { const a = p.d1 / 2, b = p.d2 / 2; return (Math.PI * p.h / 3) * (a * a + a * b + b * b); },
  },
  sphere: {
    label: 'Sphère', icon: 'sphere',
    params: [P('d', 'Diamètre', 40)],
    build: (p) => new THREE.SphereGeometry(p.d / 2, 48, 32).translate(0, 0, p.d / 2),
    volume: (p) => (Math.PI / 6) * p.d ** 3,
  },
  torus: {
    label: 'Tore', icon: 'torus',
    params: [P('D', 'Ø moyen', 60), P('d', 'Ø section', 10)],
    fix: (p) => { p.d = Math.min(p.d, p.D * 0.999); }, // section plus grande que le Ø moyen : tore auto-sécant
    build: (p) => new THREE.TorusGeometry(p.D / 2, p.d / 2, 32, 96).translate(0, 0, p.d / 2),
    volume: (p) => 2 * Math.PI * Math.PI * (p.D / 2) * (p.d / 2) ** 2,
  },
  wedge: {
    label: 'Coin / rampe', icon: 'wedge',
    params: [P('l', 'Longueur (X)', 100), P('w', 'Largeur (Y)', 50), P('h', 'Hauteur (Z)', 40)],
    build: (p) => prism(makeShape([[-p.l / 2, 0], [p.l / 2, 0], [-p.l / 2, p.h]]), p.w).rotateX(Math.PI / 2).translate(0, p.w / 2, 0),
    volume: (p) => (p.l * p.h / 2) * p.w,
  },
  plate: {
    label: 'Plaque percée', icon: 'plate',
    params: [P('l', 'Longueur (X)', 120), P('w', 'Largeur (Y)', 80), P('h', 'Épaisseur', 8), P0('r', 'Rayon des coins', 5),
      P0('hd', 'Ø des 4 trous', 9), P0('m', 'Distance trous / bord', 10),
      { k: 'edge', label: 'Arêtes haut / bas', def: 'Aucun', options: ['Aucun', 'Congé', 'Chanfrein'] }, P0('er', 'Taille congé / chanfrein', 1)],
    fix: (p) => { p.r = Math.min(p.r, p.l / 2, p.w / 2); },
    warn: (p) => (p.hd > 0 && !plateHolesFit(p) ? 'Les 4 trous ne tiennent pas dans la plaque (Ø trop grand ou distance au bord trop petite) : ils sont ignorés.' : null),
    build: (p) => {
      const holes = [];
      if (p.hd > 0 && plateHolesFit(p)) {
        const x = p.l / 2 - p.m, y = p.w / 2 - p.m;
        for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) holes.push(circlePts(p.hd / 2, 32, sx * x, sy * y).reverse());
      }
      return prismEdges(makeShape(roundRectPts(p.l, p.w, p.r), holes), p.h, p.edge, p.er);
    },
    volume: (p) => (p.edge && p.edge !== 'Aucun' && p.er > 0.01 ? null : (rrArea(p.l, p.w, p.r) - (p.hd > 0 && plateHolesFit(p) ? Math.PI * p.hd * p.hd : 0)) * p.h),
  },
};

/** Les 4 trous de la plaque restent dans la matière et ne se chevauchent pas */
function plateHolesFit(p) {
  const R = p.hd / 2, x = p.l / 2 - p.m, y = p.w / 2 - p.m;
  if (p.m - R < 0.2 || x - R < 0.1 || y - R < 0.1) return false;
  // près d'un coin arrondi : le trou doit rester à l'intérieur de l'arc
  if (p.r > 0 && x > p.l / 2 - p.r && y > p.w / 2 - p.r) {
    const cx = p.l / 2 - p.r, cy = p.w / 2 - p.r;
    if (Math.hypot(x - cx, y - cy) + R > p.r - 0.2) return false;
  }
  return true;
}

/**
 * Paramètres d'un volume de base rendus sûrs : valeurs non numériques remplacées par la valeur par défaut,
 * minimums respectés, combinaisons impossibles corrigées (jamais de NaN dans la géométrie).
 */
export function basicParams(type, src = {}) {
  const def = BASIC[type];
  const p = {};
  for (const d of def.params) {
    const v = src[d.k];
    if (d.options) { p[d.k] = d.options.includes(v) ? v : d.def; continue; }
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
    p[d.k] = Number.isFinite(n) ? Math.min(1e6, Math.max(d.min ?? 0, n)) : d.def;
  }
  def.fix?.(p);
  return p;
}

/** Volume exact (mm³) d'un volume de base, ou null s'il n'a pas de formule simple */
export function basicVolume(type, src) {
  const def = BASIC[type];
  if (!def?.volume) return null;
  const v = def.volume(basicParams(type, src));
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Cordon de soudure (représentation) : gorge a, longueur L, le long de +X */
export function buildWeld(p) {
  const r = Math.max(0.3, (p.a * Math.SQRT2) / 2);
  const L = Math.max(0.1, p.L);
  return new THREE.CapsuleGeometry(r, L, 4, 12).rotateZ(-Math.PI / 2).translate(L / 2, 0, 0);
}

/** Perçage : outil d'enlèvement le long de -Z (posé sur une face) */
export const HOLE_PRESETS = {
  'Passage M3': 3.4, 'Passage M4': 4.5, 'Passage M5': 5.5, 'Passage M6': 6.6, 'Passage M8': 9, 'Passage M10': 11,
  'Passage M12': 13.5, 'Passage M16': 17.5, 'Passage M20': 22,
  'Taraudage M3 (Ø2,5)': 2.5, 'Taraudage M4 (Ø3,3)': 3.3, 'Taraudage M5 (Ø4,2)': 4.2, 'Taraudage M6 (Ø5)': 5,
  'Taraudage M8 (Ø6,8)': 6.8, 'Taraudage M10 (Ø8,5)': 8.5, 'Taraudage M12 (Ø10,2)': 10.2, 'Taraudage M16 (Ø14)': 14,
};

export function buildHole(p) {
  // outil d'un seul tenant (profil tourné) : deux cylindres superposés faussent le booléen (faces internes parasites)
  const r = Math.max(0.05, p.d / 2);
  const depth = p.through ? 5000 : Math.max(0.1, p.depth);
  const eps = 0.05;
  const prof = [[0, eps]];
  const R2 = (p.D2 || 0) / 2;
  if (p.kind === 'lamage' && R2 > r + 0.01 && p.h2 > 0.01) {
    const h2 = Math.min(p.h2, depth);
    prof.push([R2, eps], [R2, -h2], [r, -h2]);
  } else if (p.kind === 'fraisage' && R2 > r + 0.01) {
    const hc = Math.min(R2 - r, depth - 0.01); // fraisure à 90°
    prof.push([R2 + eps, eps], [R2 - hc, -hc]);
    if (R2 - hc > r + 1e-6) prof.push([r, -hc]);
  } else prof.push([r, eps]);
  prof.push([r, -depth], [0, -depth]);
  return lathe(prof.reverse(), 48);
}

/** Volume exact (mm³) enlevé par un perçage entièrement dans la matière (ou null) */
export function holeVolume(p, thickness = null) {
  const r = p.d / 2, R2 = (p.D2 || 0) / 2;
  const depth = p.through ? thickness : p.depth;
  if (depth == null) return null;
  let v = Math.PI * r * r * depth;
  if (p.kind === 'lamage' && R2 > r && p.h2 > 0) v += Math.PI * (R2 * R2 - r * r) * Math.min(p.h2, depth);
  if (p.kind === 'fraisage' && R2 > r) { const hc = R2 - r; v += (Math.PI * hc / 3) * (R2 * R2 + R2 * r + r * r) - Math.PI * r * r * hc; }
  return v;
}
