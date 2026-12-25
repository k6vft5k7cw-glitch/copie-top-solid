// Esquisse 2D : entités, profils fermés et éditeur interactif
import * as THREE from 'three';
import { circlePts, arcPts, slotPts, makeShape } from './shapes.js';

const D2R = Math.PI / 180;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const fmt = (v) => (Math.round(v * 100) / 100).toString().replace('.', ',');

// ---------------------------------------------------------------- entités
// line {a,b} | rect {x,y,w,h} | circle {c,r} | arc {c,r,a0,a1 (deg, sens trigo)} | polygon {c,r,n,rot} | slot {a,b,r}

export function slotOutline(e) {
  const L = dist(e.a, e.b), ang = Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]);
  const cx = (e.a[0] + e.b[0]) / 2, cy = (e.a[1] + e.b[1]) / 2;
  const c = Math.cos(ang), s = Math.sin(ang);
  return slotPts(L, 2 * e.r).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

export function polygonPts(e) {
  const p = [];
  for (let i = 0; i < e.n; i++) {
    const a = (e.rot || 0) * D2R + (i / e.n) * Math.PI * 2;
    p.push([e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)]);
  }
  return p;
}

export function rectPts(e) {
  const x0 = Math.min(e.x, e.x + e.w), y0 = Math.min(e.y, e.y + e.h), w = Math.abs(e.w), h = Math.abs(e.h);
  return [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]];
}

export function arcSample(e, segDeg = 6) {
  let a1 = e.a1;
  while (a1 <= e.a0) a1 += 360;
  const n = Math.max(2, Math.ceil((a1 - e.a0) / segDeg));
  return arcPts(e.c[0], e.c[1], e.r, e.a0 * D2R, a1 * D2R, n);
}

/** Polylignes d'affichage de chaque entité */
export function entityPolyline(e) {
  switch (e.type) {
    case 'line': return { pts: [e.a, e.b], closed: false };
    case 'rect': return { pts: rectPts(e), closed: true };
    case 'circle': return { pts: circlePts(e.r, 72, e.c[0], e.c[1]), closed: true };
    case 'arc': return { pts: arcSample(e), closed: false };
    case 'polygon': return { pts: polygonPts(e), closed: true };
    case 'slot': return { pts: slotOutline(e), closed: true };
    case 'poly': return { pts: e.pts, closed: !!e.closed };
  }
  return { pts: [], closed: false };
}

/** Points d'accroche (extrémités, centres, milieux) */
export function snapPoints(e) {
  switch (e.type) {
    case 'line': return [e.a, e.b, [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]];
    case 'rect': return [...rectPts(e), [e.x + e.w / 2, e.y + e.h / 2]];
    case 'circle': return [e.c, [e.c[0] + e.r, e.c[1]], [e.c[0] - e.r, e.c[1]], [e.c[0], e.c[1] + e.r], [e.c[0], e.c[1] - e.r]];
    case 'arc': { const s = arcSample(e); let a1 = e.a1; while (a1 <= e.a0) a1 += 360; const m = ((e.a0 + a1) / 2) * D2R; return [e.c, s[0], s[s.length - 1], [e.c[0] + e.r * Math.cos(m), e.c[1] + e.r * Math.sin(m)]]; }
    case 'polygon': return [e.c, ...polygonPts(e)];
    case 'slot': return [e.a, e.b, [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]];
    case 'poly': return e.pts.length > 400 ? [e.pts[0], e.pts[e.pts.length - 1]] : e.pts;
  }
  return [];
}

function area(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Contours fermés : formes natives + chaînage des lignes / arcs bout à bout */
export function findLoops(entities, tol = 0.01) {
  const loops = [];
  const pieces = [];
  for (const e of entities) {
    if (e.construction) continue;
    const pl = entityPolyline(e);
    if (pl.closed) loops.push(pl.pts);
    else pieces.push(pl.pts.slice());
  }
  const used = new Array(pieces.length).fill(false);
  for (let i = 0; i < pieces.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    let chain = pieces[i].slice();
    let grew = true;
    while (grew && dist(chain[0], chain[chain.length - 1]) > tol) {
      grew = false;
      const end = chain[chain.length - 1];
      for (let j = 0; j < pieces.length; j++) {
        if (used[j]) continue;
        const p = pieces[j];
        if (dist(p[0], end) <= tol) { chain = chain.concat(p.slice(1)); used[j] = true; grew = true; break; }
        if (dist(p[p.length - 1], end) <= tol) { chain = chain.concat(p.slice().reverse().slice(1)); used[j] = true; grew = true; break; }
      }
    }
    if (chain.length > 2 && dist(chain[0], chain[chain.length - 1]) <= tol) {
      chain.pop();
      loops.push(chain);
    }
  }
  return loops.filter((l) => Math.abs(area(l)) > 1e-6);
}

/** Le contour `inner` est-il contenu dans `outer` ? (majorité des sommets à l'intérieur : robuste aux contours tangents) */
export function loopInLoop(inner, outer) {
  const step = Math.max(1, Math.floor(inner.length / 64));
  let n = 0, k = 0;
  for (let i = 0; i < inner.length; i += step, n++) if (inside(inner[i], outer)) k++;
  if (k * 2 > n) return true;
  if (k * 2 < n) return false;
  return inside(centroid(inner), outer);
}

/** Construit des THREE.Shape : un contour inclus dans un autre devient un trou (règle pair / impair) */
export function sketchShapes(entities) {
  const loops = findLoops(entities).map((pts) => ({ pts, a: Math.abs(area(pts)), parent: null, depth: 0, holes: [] }));
  loops.sort((a, b) => b.a - a.a);
  for (let i = 0; i < loops.length; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (loopInLoop(loops[i].pts, loops[j].pts)) {
        // plus petit contenant = le dernier trouvé en remontant
        loops[i].parent = loops[j];
        break;
      }
    }
  }
  const depthOf = (l) => (l.parent ? depthOf(l.parent) + 1 : 0);
  const shapes = [];
  for (const l of loops) {
    l.depth = depthOf(l);
    if (l.depth % 2 === 1) l.parent.holes.push(l.pts);
  }
  for (const l of loops) if (l.depth % 2 === 0) shapes.push(makeShape(l.pts, l.holes));
  return shapes;
}

function centroid(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

// ---------------------------------------------------------------- diagnostic des contours
/** Intersection franche (croisement) de deux segments ; un simple contact ne compte pas */
function segCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const s = Math.max(Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]), Math.abs(d[0] - c[0]) + Math.abs(d[1] - c[1]));
  const eps = 1e-7 * s * s;
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return [x0, y0, x1, y1];
}

const MAX_CHECK = 4000; // au-delà, pas de test d'intersection (import DXF très détaillé)

/** Le contour se recoupe-t-il lui-même ? */
export function selfIntersects(loop) {
  const n = loop.length;
  if (n < 4 || n > MAX_CHECK) return false;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segCross(a, b, loop[j], loop[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** Deux contours se coupent-ils ? */
export function loopsCross(A, B) {
  if (A.length * B.length > MAX_CHECK * 50) return false;
  const ba = bbox(A), bb = bbox(B);
  if (ba[2] < bb[0] || bb[2] < ba[0] || ba[3] < bb[1] || bb[3] < ba[1]) return false;
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = A[(i + 1) % A.length];
    for (let j = 0; j < B.length; j++) if (segCross(a, b, B[j], B[(j + 1) % B.length])) return true;
  }
  return false;
}

/** Extrémités libres (non reliées) des lignes / arcs / polylignes ouvertes */
export function openEnds(entities, tol = 0.01) {
  const ends = [];
  for (const e of entities) {
    if (e.construction) continue;
    const pl = entityPolyline(e);
    if (pl.closed || pl.pts.length < 2) continue;
    const a = pl.pts[0], b = pl.pts[pl.pts.length - 1];
    if (dist(a, b) <= tol) continue;
    ends.push(a, b);
  }
  return ends.filter((p, i) => !ends.some((q, j) => j !== i && dist(p, q) <= tol));
}

/** Analyse de l'esquisse : nombre de contours et problèmes (textes en français) */
export function sketchIssues(entities) {
  const loops = findLoops(entities);
  const issues = [];
  const free = openEnds(entities);
  if (free.length) issues.push(`${free.length} extrémité(s) libre(s) (points rouges) : le contour n'est pas fermé à cet endroit.`);
  const selfX = loops.filter(selfIntersects).length;
  if (selfX) issues.push(`${selfX} contour(s) se recoupe(nt) lui-même (auto-intersection) : impossible d'en faire un volume.`);
  let cross = 0;
  for (let i = 0; i < loops.length && loops.length < 200; i++) for (let j = i + 1; j < loops.length; j++) if (loopsCross(loops[i], loops[j])) cross++;
  if (cross) issues.push(`${cross} paire(s) de contours se chevauchent : un contour doit être entièrement à l'intérieur ou à l'extérieur d'un autre.`);
  const degenerate = entities.filter((e) => !e.construction && isDegenerate(e)).length;
  if (degenerate) issues.push(`${degenerate} élément(s) de taille nulle (à supprimer).`);
  return { loops: loops.length, issues, blocking: !!(selfX || cross), free };
}

/** Entité de taille nulle ou à coordonnées invalides */
export function isDegenerate(e) {
  const nums = [];
  const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (typeof v === 'number') nums.push(v); };
  for (const k of ['a', 'b', 'c', 'x', 'y', 'w', 'h', 'r']) if (k in e) walk(e[k]);
  if (nums.some((v) => !isFinite(v))) return true;
  switch (e.type) {
    case 'line': return dist(e.a, e.b) < 1e-6;
    case 'rect': return Math.abs(e.w) < 1e-6 || Math.abs(e.h) < 1e-6;
    case 'circle': case 'arc': case 'polygon': case 'slot': return !(e.r > 1e-6);
  }
  return false;
}

/** Message d'erreur bloquant pour créer un volume, ou null */
export function sketchVolumeError(entities, kind = 'extrude') {
  const d = sketchIssues(entities);
  if (!d.loops) return d.free.length ? `Aucun contour fermé : ${d.free.length} extrémité(s) libre(s) à relier (points rouges dans l'esquisse)` : 'L\'esquisse ne contient aucun contour fermé';
  if (d.blocking) return d.issues.filter((t) => /recoupe|chevauchent/.test(t)).join(' ');
  if (kind === 'revolve') {
    try { revolveProfiles(entities); } catch (err) { return err.message; }
  }
  return null;
}

/** Profils pour révolution autour de l'axe Y de l'esquisse : [{ outer, holes }] dans le demi-plan x ≥ 0,
 *  contours fermés (premier point répété), extérieur dans le sens trigonométrique, trous en sens inverse */
export function revolveProfiles(entities) {
  const loops = findLoops(entities);
  const eps = 1e-6;
  const side = loops.map((l) => {
    let mn = Infinity, mx = -Infinity;
    for (const p of l) { if (p[0] < mn) mn = p[0]; if (p[0] > mx) mx = p[0]; }
    if (mn < -eps && mx > eps) throw new Error('Le profil traverse l\'axe de révolution (axe vertical Y de l\'esquisse) : dessinez-le d\'un seul côté de l\'axe');
    return mx > eps ? 1 : -1;
  });
  // demi-plan x ≥ 0 ; une demi-coupe symétrique de l'autre côté de l'axe (même contour en miroir) est ignorée
  let ls = loops.map((l, i) => (side[i] < 0 ? l.map((p) => [-p[0], p[1]]) : l.map((p) => [p[0], p[1]])));
  const sig = (l) => { const b = bbox(l); return [...b, Math.abs(area(l))].map((v) => Math.round(v * 1000)).join(','); };
  const seen = new Set();
  ls = ls.filter((l) => { const k = sig(l); if (seen.has(k)) return false; seen.add(k); return true; });
  for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
    if (loopsCross(ls[i], ls[j])) throw new Error('Des contours se chevauchent une fois ramenés du même côté de l\'axe de révolution');
  }
  const items = ls.map((pts) => ({ pts, a: Math.abs(area(pts)), parent: null }));
  items.sort((a, b) => b.a - a.a);
  for (let i = 0; i < items.length; i++) for (let j = i - 1; j >= 0; j--) if (loopInLoop(items[i].pts, items[j].pts)) { items[i].parent = items[j]; break; }
  const depth = (l) => (l.parent ? depth(l.parent) + 1 : 0);
  const orient = (l, ccw) => { let q = l.slice(); if ((area(q) > 0) !== ccw) q = q.reverse(); q.push(q[0]); return q; };
  const out = [];
  for (const it of items) if (depth(it) % 2 === 0) { it.prof = { outer: orient(it.pts, true), holes: [] }; out.push(it.prof); }
  for (const it of items) if (depth(it) % 2 === 1) it.parent.prof.holes.push(orient(it.pts, false));
  return out;
}

// ---------------------------------------------------------------- rendu 3D d'une esquisse
export function sketchObject3D(entities, { selected = new Set(), showFill = true, active = false } = {}) {
  const g = new THREE.Group();
  const colN = active ? 0x1565c0 : 0x2e7d32, colS = 0xff6d00, colC = 0x9e9e9e;
  entities.forEach((e, i) => {
    const { pts, closed } = entityPolyline(e);
    if (!pts.length) return;
    const arr = pts.map((p) => new THREE.Vector3(p[0], p[1], 0));
    if (closed) arr.push(arr[0].clone());
    const geo = new THREE.BufferGeometry().setFromPoints(arr);
    const mat = e.construction
      ? new THREE.LineDashedMaterial({ color: selected.has(i) ? colS : colC, dashSize: 3, gapSize: 2 })
      : new THREE.LineBasicMaterial({ color: selected.has(i) ? colS : colN });
    const line = new THREE.Line(geo, mat);
    if (e.construction) line.computeLineDistances();
    line.userData.entity = i;
    line.renderOrder = 5;
    g.add(line);
  });
  if (active) {
    // extrémités libres en rouge : là où le contour n'est pas fermé
    const free = openEnds(entities);
    if (free.length) {
      const geo = new THREE.BufferGeometry().setFromPoints(free.map((p) => new THREE.Vector3(p[0], p[1], 0)));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xe53935, size: 9, sizeAttenuation: false, depthTest: false }));
      pts.renderOrder = 8;
      pts.raycast = () => {};
      pts.userData.openEnds = true;
      g.add(pts);
    }
  }
  if (showFill) {
    try {
      const shapes = sketchShapes(entities);
      if (shapes.length) {
        const m = new THREE.Mesh(new THREE.ShapeGeometry(shapes, 24),
          new THREE.MeshBasicMaterial({ color: active ? 0x64b5f6 : 0x81c784, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
        m.userData.fill = true;
        g.add(m);
      }
    } catch (err) { /* profil invalide : pas de remplissage */ }
  }
  return g;
}

// ---------------------------------------------------------------- éditeur interactif
const HINTS = {
  select: 'Cliquez sur un élément pour le sélectionner (Maj = multiple). Suppr pour effacer.',
  line: ['Cliquez le point de départ (ou tapez x;y puis Entrée)', 'Cliquez le point suivant ou tapez une longueur (ex. 50 ou 50<30). Clic sur le 1er point = fermer, Échap ou clic droit = terminer'],
  rect: ['Cliquez le premier coin (ou tapez x;y)', 'Cliquez le coin opposé ou tapez largeur;hauteur (ex. 80;40)'],
  crect: ['Cliquez le centre du rectangle', 'Cliquez un coin ou tapez largeur;hauteur'],
  circle: ['Cliquez le centre (ou tapez x;y)', 'Cliquez un point du cercle ou tapez le diamètre'],
  arc: ['Cliquez le centre de l\'arc', 'Cliquez le point de départ (rayon)', 'Cliquez le point d\'arrivée (sens trigonométrique) ou tapez l\'angle'],
  polygon: ['Cliquez le centre du polygone', 'Cliquez un sommet ou tapez le diamètre circonscrit'],
  fillet: 'Cliquez le coin à arrondir entre deux lignes — rayon actuel {s} mm (tapez une valeur puis Entrée pour le changer)',
  chamfer: 'Cliquez le coin à chanfreiner entre deux lignes — taille actuelle {s} mm (tapez une valeur puis Entrée pour la changer)',
  slot: ['Cliquez le centre du 1er arrondi', 'Cliquez le centre du 2e arrondi ou tapez l\'entraxe', 'Cliquez pour la largeur ou tapez-la'],
};

export class SketchEditor {
  constructor(app, obj) {
    this.app = app;
    this.obj = obj;
    this.tool = 'line';
    this.pts = [];
    this.cursor = [0, 0];
    this.selected = new Set();
    this.typed = '';
    this.polySides = 6;
    this.chainStart = null;
    this.preview = new THREE.Group();
    this.marker = new THREE.Mesh(new THREE.RingGeometry(1.2, 2, 4), new THREE.MeshBasicMaterial({ color: 0xff6d00, depthTest: false, side: THREE.DoubleSide }));
    this.marker.renderOrder = 10;
    this.marker.visible = false;
  }

  get entities() { return this.obj.params.entities; }

  hint() {
    const h = HINTS[this.tool];
    if (typeof h === 'string') return h.replace('{s}', fmt(this.cornerSize || 5));
    const t = h[Math.min(this.pts.length, h.length - 1)];
    return this.pts.length && this.tool !== 'line' ? t + ' — Échap ou clic droit : annuler' : t;
  }

  setTool(t) {
    this.tool = t;
    this.pts = [];
    this.chainStart = null;
    this.typed = '';
    this.app.updateSketchUI();
  }

  /** Coordonnées locales + accrochage */
  snap(local, ev) {
    const app = this.app;
    let best = null, bestD = 12; // pixels
    const tryPt = (p, kind) => {
      if (this.drag && dist(p, this.drag.cur) < 1e-9) return;
      const s = app.viewer.toScreen(this.toWorld(p));
      const d = Math.hypot(s.x - ev.clientX, s.y - ev.clientY);
      if (d < bestD) { bestD = d; best = { p: [p[0], p[1]], kind }; }
    };
    if (app.settings.snapPoints && !ev.shiftKey) {
      tryPt([0, 0], 'origine');
      // pas d'accroche sur l'élément en cours de déplacement (ses propres points bougent avec lui)
      this.entities.forEach((e, i) => { if (!this.drag || this.drag.i !== i) snapPoints(e).forEach((p) => tryPt(p, 'point')); });
      if (this.tool === 'line' && this.pts.length) tryPt(this.pts[0], 'point');
      if (this.chainStart) tryPt(this.chainStart, 'point');
    }
    if (best) return best;
    let p = [local.x, local.y];
    if (app.settings.snapGrid && !ev.shiftKey) {
      const g = app.settings.grid;
      p = [Math.round(p[0] / g) * g, Math.round(p[1] / g) * g];
    }
    // alignement horizontal / vertical en tracé de ligne
    if (this.tool === 'line' && this.pts.length && !ev.shiftKey) {
      const o = this.pts[this.pts.length - 1];
      const dx = p[0] - o[0], dy = p[1] - o[1];
      const ang = Math.abs(Math.atan2(dy, dx) / D2R);
      if (ang < 3 || ang > 177) p[1] = o[1];
      else if (Math.abs(ang - 90) < 3) p[0] = o[0];
    }
    return { p, kind: null };
  }

  toWorld(p) {
    return new THREE.Vector3(p[0], p[1], 0).applyMatrix4(this.app.worldMatrix(this.obj));
  }

  localFromEvent(ev) {
    const m = this.app.worldMatrix(this.obj);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(m);
    const o = new THREE.Vector3().setFromMatrixPosition(m);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, o);
    const ray = this.app.viewer.rayFromEvent(ev);
    const hit = new THREE.Vector3();
    if (!ray.intersectPlane(plane, hit)) return null;
    return hit.applyMatrix4(m.clone().invert());
  }

  onMove(ev) {
    const l = this.localFromEvent(ev);
    if (!l) return;
    const s = this.snap(l, ev);
    this.cursor = s.p;
    this.marker.visible = !!s.kind;
    if (s.kind) this.marker.position.copy(this.toWorld(s.p));
    this.app.setCoords(`X ${fmt(s.p[0])}  Y ${fmt(s.p[1])}`);
    this.drawPreview();
  }

  onClick(ev) {
    // écran tactile : pas de survol avant le toucher, le curseur est recalculé à la position du clic
    if (this.tool !== 'select' && this.tool !== 'fillet' && this.tool !== 'chamfer') this.onMove(ev);
    const p = this.cursor.slice();
    if (this.tool === 'select') return this.pick(ev);
    if (this.tool === 'fillet' || this.tool === 'chamfer') return this.cornerOp(ev, this.tool);
    this.addPoint(p);
  }

  addPoint(p) {
    const t = this.tool, P = this.pts;
    const ents = this.entities;
    const done = (e) => { ents.push(e); this.pts = []; this.app.sketchChanged(); };
    if (t === 'line') {
      if (P.length === 0) { P.push(p); this.chainStart = p; this.app.refreshHint(); return; }
      const a = P[P.length - 1];
      if (dist(a, p) < 1e-6) { this.app.toast('Segment de longueur nulle ignoré : cliquez un autre point', true); return; }
      ents.push({ type: 'line', a, b: p });
      if (this.chainStart && dist(p, this.chainStart) < 1e-6) { this.pts = []; this.chainStart = null; }
      else this.pts = [p];
      this.app.sketchChanged();
      return;
    }
    // refuse un point confondu avec le précédent (cercle, rectangle, arc… de taille nulle)
    if (P.length && dist(P[P.length - 1], p) < 1e-6) { this.app.toast(this.zeroMsg(), true); return; }
    if (t === 'rect' && P.length === 1 && (Math.abs(p[0] - P[0][0]) < 1e-6 || Math.abs(p[1] - P[0][1]) < 1e-6)) { this.app.toast('Rectangle de largeur ou de hauteur nulle : choisissez un autre coin', true); return; }
    if (t === 'crect' && P.length === 1 && (Math.abs(p[0] - P[0][0]) < 1e-6 || Math.abs(p[1] - P[0][1]) < 1e-6)) { this.app.toast('Rectangle de largeur ou de hauteur nulle : choisissez un autre coin', true); return; }
    if ((t === 'arc' || t === 'slot') && P.length === 2 && dist(P[0], p) < 1e-6) { this.app.toast(t === 'arc' ? 'Le point d\'arrivée ne peut pas être le centre de l\'arc' : 'Largeur nulle : cliquez à côté de l\'axe de l\'oblong', true); return; }
    P.push(p);
    if (t === 'rect' && P.length === 2) return done({ type: 'rect', x: P[0][0], y: P[0][1], w: P[1][0] - P[0][0], h: P[1][1] - P[0][1] });
    if (t === 'crect' && P.length === 2) {
      const w = 2 * Math.abs(P[1][0] - P[0][0]), h = 2 * Math.abs(P[1][1] - P[0][1]);
      return done({ type: 'rect', x: P[0][0] - w / 2, y: P[0][1] - h / 2, w, h });
    }
    if (t === 'circle' && P.length === 2) return done({ type: 'circle', c: P[0], r: dist(P[0], P[1]) });
    if (t === 'polygon' && P.length === 2) {
      return done({ type: 'polygon', c: P[0], r: dist(P[0], P[1]), n: this.polySides, rot: Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]) / D2R });
    }
    if (t === 'arc' && P.length === 3) {
      const r = dist(P[0], P[1]);
      const a0 = Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]) / D2R;
      const a1 = Math.atan2(P[2][1] - P[0][1], P[2][0] - P[0][0]) / D2R;
      return done({ type: 'arc', c: P[0], r, a0, a1 });
    }
    if (t === 'slot' && P.length === 3) {
      const r = segDist(P[2], P[0], P[1]);
      return done({ type: 'slot', a: P[0], b: P[1], r: Math.max(r, 0.01) });
    }
    this.app.refreshHint();
    this.drawPreview();
  }

  zeroMsg() {
    return { circle: 'Rayon nul : cliquez un point du cercle éloigné du centre', polygon: 'Taille nulle : cliquez un sommet éloigné du centre', arc: 'Rayon nul : cliquez le point de départ éloigné du centre',
      slot: 'Entraxe nul : utilisez plutôt un cercle', rect: 'Rectangle de taille nulle', crect: 'Rectangle de taille nulle' }[this.tool] || 'Point confondu avec le précédent';
  }

  /** Saisie clavier de valeurs (longueur, diamètre, x;y …) */
  applyTyped(txt) {
    txt = txt.trim().replace(/,/g, '.');
    if (!txt) return;
    if (this.tool === 'fillet' || this.tool === 'chamfer') {
      const v = parseFloat(txt);
      if (v > 0) { this.cornerSize = v; this.app.toast(`${this.tool === 'fillet' ? 'Rayon' : 'Chanfrein'} : ${v} mm — cliquez les coins`); this.app.refreshHint(); }
      else this.app.toast('Tapez une valeur positive (ex. 5) puis Entrée', true);
      return;
    }
    const P = this.pts, t = this.tool;
    const polar = txt.match(/^(-?\d*\.?\d+)\s*<\s*(-?\d*\.?\d+)$/);
    const parts = txt.split(/[;x*\s]+/).filter(Boolean);
    const nums = parts.map(Number);
    const bad = (m) => { this.app.toast(`Saisie « ${txt} » non comprise : ${m}`, true); };
    if (!polar && (!nums.length || nums.some((v) => !isFinite(v)))) return bad('tapez un nombre (ex. 50), x;y (ex. 20;10) ou longueur<angle (ex. 50<30)');
    if (P.length === 0) {
      if (nums.length >= 2 && !polar) this.addPoint([nums[0], nums[1]]);
      else bad('pour le premier point, tapez ses coordonnées x;y (ex. 0;0)');
      return;
    }
    if (polar && t !== 'line') return bad('la saisie longueur<angle n\'est possible que pour les lignes');
    if (t !== 'line' && !(t === 'arc' && P.length === 2) && nums[0] <= 0 && !(t === 'rect' && nums.length > 1)) return bad('la valeur doit être positive');
    const o = P[P.length - 1];
    const dirTo = () => {
      const dx = this.cursor[0] - o[0], dy = this.cursor[1] - o[1];
      const l = Math.hypot(dx, dy);
      return l < 1e-9 ? [1, 0] : [dx / l, dy / l];
    };
    if (t === 'line') {
      if (polar) {
        const L = +polar[1], a = +polar[2] * D2R;
        return this.addPoint([o[0] + L * Math.cos(a), o[1] + L * Math.sin(a)]);
      }
      if (nums.length >= 2) return this.addPoint([o[0] + nums[0], o[1] + nums[1]]);
      const d = dirTo();
      return this.addPoint([o[0] + d[0] * nums[0], o[1] + d[1] * nums[0]]);
    }
    if (t === 'rect' || t === 'crect') {
      const w = nums[0], h = nums.length > 1 ? nums[1] : nums[0];
      const sx = Math.sign(this.cursor[0] - o[0]) || 1, sy = Math.sign(this.cursor[1] - o[1]) || 1;
      return this.addPoint(t === 'rect' ? [o[0] + sx * w, o[1] + sy * h] : [o[0] + w / 2, o[1] + h / 2]);
    }
    if (t === 'circle' || t === 'polygon') {
      const d = dirTo();
      return this.addPoint([o[0] + d[0] * nums[0] / 2, o[1] + d[1] * nums[0] / 2]);
    }
    if (t === 'arc') {
      if (P.length === 1) { const d = dirTo(); return this.addPoint([o[0] + d[0] * nums[0], o[1] + d[1] * nums[0]]); }
      const c = P[0], r = dist(P[0], P[1]);
      const a = Math.atan2(P[1][1] - c[1], P[1][0] - c[0]) + nums[0] * D2R;
      return this.addPoint([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
    }
    if (t === 'slot') {
      if (P.length === 1) { const d = dirTo(); return this.addPoint([o[0] + d[0] * nums[0], o[1] + d[1] * nums[0]]); }
      const a = P[0], b = P[1];
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
      return this.addPoint([a[0] + Math.cos(ang) * nums[0] / 2, a[1] + Math.sin(ang) * nums[0] / 2]);
    }
  }

  cancel() {
    if (this.pts.length || this.chainStart) { this.pts = []; this.chainStart = null; this.drawPreview(); this.app.refreshHint(); return true; }
    return false;
  }

  pick(ev) {
    const l = this.localFromEvent(ev);
    if (!l) return;
    const p = [l.x, l.y];
    let best = -1, bestD = Infinity;
    const tolPx = 8;
    this.entities.forEach((e, i) => {
      const { pts, closed } = entityPolyline(e);
      const arr = closed ? [...pts, pts[0]] : pts;
      for (let k = 0; k < arr.length - 1; k++) {
        const d = segDist(p, arr[k], arr[k + 1]);
        if (d < bestD) { bestD = d; best = i; }
      }
    });
    const pxSize = this.app.viewer.worldPerPixel(this.toWorld(p));
    if (!ev.shiftKey) this.selected.clear();
    if (best >= 0 && bestD < tolPx * pxSize) {
      if (this.selected.has(best)) this.selected.delete(best); else this.selected.add(best);
    }
    this.app.sketchChanged(false);
  }


  // ------------------------------------------------------------ points, coins, contraintes
  /** Déplace un point et tous les points confondus (extrémités connectées) */
  movePoint(oldP, newP, tol = 1e-6) {
    const o = oldP.slice();
    for (const e of this.entities) {
      for (const k of ['a', 'b']) if (e[k] && (e.type === 'line' || e.type === 'slot') && dist(e[k], o) < tol) e[k] = newP.slice();
      if (e.type === 'poly') e.pts = e.pts.map((q) => (dist(q, o) < tol ? newP.slice() : q));
    }
  }

  /** Convertit rectangle / polygone en lignes indépendantes */
  explode(i) {
    const e = this.entities[i];
    if (!e || !(e.type === 'rect' || e.type === 'polygon' || (e.type === 'poly' && e.pts.length < 200))) return false;
    const { pts, closed } = entityPolyline(e);
    const lines = [];
    const n = closed ? pts.length : pts.length - 1;
    for (let k = 0; k < n; k++) lines.push({ type: 'line', a: pts[k].slice(), b: pts[(k + 1) % pts.length].slice(), construction: e.construction });
    this.entities.splice(i, 1, ...lines);
    return true;
  }

  findCorner(p, tol) {
    const near = [];
    this.entities.forEach((e, i) => { if (e.type === 'line') for (const k of ['a', 'b']) if (dist(e[k], p) < tol) near.push({ i, k }); });
    if (near.length >= 2) {
      const P = this.entities[near[0].i][near[0].k];
      const same = near.filter((n) => dist(this.entities[n.i][n.k], P) < 1e-6);
      if (same.length === 2) return { P: P.slice(), n1: same[0], n2: same[1] };
    }
    return null;
  }

  cornerOp(ev, kind) {
    const l = this.localFromEvent(ev);
    if (!l) return;
    const p = [l.x, l.y];
    const tol = 12 * this.app.viewer.worldPerPixel(this.toWorld(p));
    let c = this.findCorner(p, tol);
    const backup = JSON.stringify(this.entities);
    let exploded = false;
    // en cas d'échec, on rend le rectangle / polygone intact
    const fail = (msg) => { if (exploded) this.obj.params.entities = JSON.parse(backup); this.app.toast(msg, true); };
    if (!c) {
      // coin d'un rectangle / polygone : on le décompose en lignes
      const idx = this.entities.findIndex((e) => (e.type === 'rect' || e.type === 'polygon' || e.type === 'poly') && entityPolyline(e).pts.some((q) => dist(q, p) < tol));
      if (idx >= 0 && this.explode(idx)) { exploded = true; c = this.findCorner(p, tol); }
    }
    if (!c) return fail('Cliquez exactement sur un coin entre deux lignes (pas sur un arc ni un cercle)');
    const L1 = this.entities[c.n1.i], L2 = this.entities[c.n2.i];
    const o1 = c.n1.k === 'a' ? L1.b : L1.a, o2 = c.n2.k === 'a' ? L2.b : L2.a;
    const len1 = dist(c.P, o1), len2 = dist(c.P, o2);
    if (len1 < 1e-6 || len2 < 1e-6) return fail('Une des deux lignes est de longueur nulle');
    const u1 = [(o1[0] - c.P[0]) / len1, (o1[1] - c.P[1]) / len1], u2 = [(o2[0] - c.P[0]) / len2, (o2[1] - c.P[1]) / len2];
    const cosA = Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1]));
    const phi = Math.acos(cosA);
    if (phi < 1e-3 || phi > Math.PI - 1e-3) return fail('Les deux lignes sont alignées : pas de coin à traiter');
    const size = this.cornerSize || 5;
    const t = kind === 'fillet' ? size / Math.tan(phi / 2) : size;
    if (t > Math.min(len1, len2) + 1e-6) {
      const max = kind === 'fillet' ? Math.min(len1, len2) * Math.tan(phi / 2) : Math.min(len1, len2);
      return fail(`${kind === 'fillet' ? 'Rayon' : 'Chanfrein'} de ${fmt(size)} mm trop grand pour ces lignes (maximum ≈ ${fmt(Math.floor(max * 100 + 1e-6) / 100)} mm) : tapez une valeur plus petite puis Entrée`);
    }
    const T1 = Math.abs(t - len1) < 1e-6 ? o1.slice() : [c.P[0] + u1[0] * t, c.P[1] + u1[1] * t];
    const T2 = Math.abs(t - len2) < 1e-6 ? o2.slice() : [c.P[0] + u2[0] * t, c.P[1] + u2[1] * t];
    L1[c.n1.k] = T1; L2[c.n2.k] = T2;
    if (kind === 'chamfer') this.entities.push({ type: 'line', a: T1, b: T2 });
    else {
      const bx = u1[0] + u2[0], by = u1[1] + u2[1], bl = Math.hypot(bx, by);
      const dC = size / Math.sin(phi / 2);
      const C = [c.P[0] + (bx / bl) * dC, c.P[1] + (by / bl) * dC];
      let a1 = Math.atan2(T1[1] - C[1], T1[0] - C[0]) / D2R, a2 = Math.atan2(T2[1] - C[1], T2[0] - C[0]) / D2R;
      let sw = a2 - a1; while (sw <= 0) sw += 360;
      if (sw > 180) [a1, a2] = [a2, a1];
      this.entities.push({ type: 'arc', c: C, r: size, a0: a1, a1: a2 });
    }
    // une ligne entièrement consommée par le congé / chanfrein disparaît
    if (this.entities.some((e) => (e === L1 || e === L2) && dist(e.a, e.b) < 1e-6)) {
      this.obj.params.entities = this.entities.filter((e) => !((e === L1 || e === L2) && dist(e.a, e.b) < 1e-6));
      this.selected.clear();
    }
    this.app.sketchChanged();
  }

  /** Contraintes appliquées à la sélection (dans l'ordre de sélection) */
  constrain(kind) {
    const sel = [...this.selected].map((i) => this.entities[i]).filter(Boolean);
    const lines = sel.filter((e) => e.type === 'line');
    const rounds = sel.filter((e) => e.type === 'circle' || e.type === 'arc' || e.type === 'polygon');
    const setEnd = (e, nb) => { const old = e.b.slice(); e.b = nb; this.movePoint(old, nb); e.b = nb; };
    const ang = (e) => Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]);
    const len = (e) => dist(e.a, e.b);
    const need = (n, what) => { this.app.toast(`Sélectionnez ${n} ${what} (outil Sélection, Maj + clic)`, true); };
    switch (kind) {
      case 'H': case 'V':
        if (!lines.length) return need('une ou plusieurs', 'lignes');
        for (const e of lines) setEnd(e, kind === 'H' ? [e.b[0], e.a[1]] : [e.a[0], e.b[1]]);
        break;
      case 'parallel': case 'perp': {
        if (lines.length < 2) return need('deux', 'lignes');
        const a0 = ang(lines[0]);
        for (const e of lines.slice(1)) {
          let t = a0 + (kind === 'perp' ? Math.PI / 2 : 0);
          // garder le sens le plus proche de l'actuel
          const cur = ang(e);
          if (Math.cos(t - cur) < 0) t += Math.PI;
          const L = len(e);
          setEnd(e, [e.a[0] + L * Math.cos(t), e.a[1] + L * Math.sin(t)]);
        }
        break;
      }
      case 'equal':
        if (lines.length >= 2) {
          const L0 = len(lines[0]);
          for (const e of lines.slice(1)) { const t = ang(e); setEnd(e, [e.a[0] + L0 * Math.cos(t), e.a[1] + L0 * Math.sin(t)]); }
        } else if (rounds.length >= 2) {
          for (const e of rounds.slice(1)) e.r = rounds[0].r;
        } else return need('deux', 'lignes ou deux cercles');
        break;
      case 'concentric':
        if (rounds.length < 2) return need('deux', 'cercles / arcs');
        for (const e of rounds.slice(1)) e.c = rounds[0].c.slice();
        break;
    }
    this.app.sketchChanged();
  }

  // ------------------------------------------------------------ glisser des points à la souris
  grabbable() {
    const g = [];
    this.entities.forEach((e, i) => {
      if (e.type === 'line' || e.type === 'slot') { g.push({ i, k: 'a', p: e.a }); g.push({ i, k: 'b', p: e.b }); }
      if (e.type === 'circle' || e.type === 'arc' || e.type === 'polygon') g.push({ i, k: 'c', p: e.c });
      if (e.type === 'circle') g.push({ i, k: 'R', p: [e.c[0] + e.r, e.c[1]] });
      if (e.type === 'rect') rectPts(e).forEach((q, j) => g.push({ i, k: 'r' + j, p: q }));
    });
    return g;
  }

  onDown(ev) {
    if (this.tool !== 'select') return false;
    let best = null, bd = 10;
    for (const g of this.grabbable()) {
      const sc = this.app.viewer.toScreen(this.toWorld(g.p));
      const d = Math.hypot(sc.x - ev.clientX, sc.y - ev.clientY);
      if (d < bd) { bd = d; best = g; }
    }
    if (!best) return false;
    this.drag = { ...best, cur: best.p.slice(), moved: false };
    return true;
  }

  onDrag(ev) {
    const d = this.drag;
    const l = this.localFromEvent(ev);
    if (!d || !l) return;
    const np = this.snap(l, ev).p;
    if (dist(np, d.cur) < 1e-9) return;
    const e = this.entities[d.i];
    if (d.k === 'a' || d.k === 'b') {
      // pas de segment de longueur nulle
      if ((e.type === 'line' || e.type === 'slot') && dist(np, e[d.k === 'a' ? 'b' : 'a']) < 1e-6) return;
      this.movePoint(d.cur, np); e[d.k] = np.slice();
    } else if (d.k === 'c') e.c = np.slice();
    else if (d.k === 'R') {
      const r = dist(e.c, np);
      if (r < 1e-6) return;
      e.r = r;
    } else {
      const pts = rectPts(e), j = +d.k.slice(1), opp = pts[(j + 2) % 4];
      if (Math.abs(np[0] - opp[0]) < 1e-6 || Math.abs(np[1] - opp[1]) < 1e-6) return;
      e.x = Math.min(opp[0], np[0]); e.y = Math.min(opp[1], np[1]); e.w = Math.abs(np[0] - opp[0]); e.h = Math.abs(np[1] - opp[1]);
      d.k = 'r' + rectPts(e).findIndex((q) => dist(q, np) < 1e-6);
      if (d.k === 'r-1') d.k = 'r0';
    }
    d.cur = np.slice();
    d.moved = true;
    this.app.sketchChanged(false);
  }

  onUp() {
    const d = this.drag;
    this.drag = null;
    if (d && d.moved) this.app.sketchChanged(true);
    return !!(d && d.moved);
  }

  deleteSelected() {
    if (!this.selected.size) return false;
    const keep = this.entities.filter((_, i) => !this.selected.has(i));
    this.obj.params.entities = keep;
    this.selected.clear();
    this.app.sketchChanged();
    return true;
  }

  drawPreview() {
    const g = this.preview;
    while (g.children.length) { const c = g.children.pop(); c.geometry?.dispose(); }
    g.matrixAutoUpdate = false;
    g.matrix.copy(this.app.worldMatrix(this.obj));
    const P = this.pts, c = this.cursor, t = this.tool;
    let ent = null, label = '';
    if (P.length) {
      const o = P[P.length - 1];
      if (t === 'line') { ent = { type: 'line', a: o, b: c }; label = `L ${fmt(dist(o, c))}  ∠ ${fmt(Math.atan2(c[1] - o[1], c[0] - o[0]) / D2R)}°`; }
      if (t === 'rect') { ent = { type: 'rect', x: o[0], y: o[1], w: c[0] - o[0], h: c[1] - o[1] }; label = `${fmt(Math.abs(c[0] - o[0]))} × ${fmt(Math.abs(c[1] - o[1]))}`; }
      if (t === 'crect') { const w = 2 * Math.abs(c[0] - o[0]), h = 2 * Math.abs(c[1] - o[1]); ent = { type: 'rect', x: o[0] - w / 2, y: o[1] - h / 2, w, h }; label = `${fmt(w)} × ${fmt(h)}`; }
      if (t === 'circle') { ent = { type: 'circle', c: o, r: dist(o, c) }; label = `Ø ${fmt(2 * dist(o, c))}`; }
      if (t === 'polygon') { ent = { type: 'polygon', c: o, r: dist(o, c), n: this.polySides, rot: Math.atan2(c[1] - o[1], c[0] - o[0]) / D2R }; label = `Ø ${fmt(2 * dist(o, c))}  (${this.polySides} côtés)`; }
      if (t === 'arc') {
        if (P.length === 1) { ent = { type: 'line', a: o, b: c }; label = `R ${fmt(dist(o, c))}`; }
        else {
          const a0 = Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]) / D2R, a1 = Math.atan2(c[1] - P[0][1], c[0] - P[0][0]) / D2R;
          ent = { type: 'arc', c: P[0], r: dist(P[0], P[1]), a0, a1 };
          let sw = a1 - a0; while (sw <= 0) sw += 360;
          label = `R ${fmt(dist(P[0], P[1]))}  ${fmt(sw)}°`;
        }
      }
      if (t === 'slot') {
        if (P.length === 1) { ent = { type: 'line', a: o, b: c }; label = `Entraxe ${fmt(dist(o, c))}`; }
        else { const r = Math.max(segDist(c, P[0], P[1]), 0.01); ent = { type: 'slot', a: P[0], b: P[1], r }; label = `Largeur ${fmt(2 * r)}`; }
      }
    }
    if (this.drag && this.drag.moved) {
      // longueur / taille de l'élément pendant le déplacement d'un point
      const e = this.entities[this.drag.i];
      if (e?.type === 'line') label = `L ${fmt(dist(e.a, e.b))}  ∠ ${fmt(Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]) / D2R)}°`;
      else if (e?.type === 'circle') label = `Ø ${fmt(2 * e.r)}`;
      else if (e?.type === 'rect') label = `${fmt(Math.abs(e.w))} × ${fmt(Math.abs(e.h))}`;
      else if (e?.type === 'slot') label = `Entraxe ${fmt(dist(e.a, e.b))}`;
      else label = `X ${fmt(c[0])}  Y ${fmt(c[1])}`;
    }
    if (ent) {
      const { pts, closed } = entityPolyline(ent);
      const arr = pts.map((q) => new THREE.Vector3(q[0], q[1], 0));
      if (closed) arr.push(arr[0].clone());
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arr), new THREE.LineBasicMaterial({ color: 0xff6d00, depthTest: false }));
      line.renderOrder = 9;
      g.add(line);
    }
    this.app.setCursorLabel(label + (this.typed ? `   ⌨ ${this.typed}` : ''));
  }
}

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export const ENTITY_FIELDS = {
  line: [['a.0', 'X début'], ['a.1', 'Y début'], ['b.0', 'X fin'], ['b.1', 'Y fin']],
  rect: [['x', 'X coin'], ['y', 'Y coin'], ['w', 'Largeur'], ['h', 'Hauteur']],
  circle: [['c.0', 'X centre'], ['c.1', 'Y centre'], ['r', 'Rayon']],
  arc: [['c.0', 'X centre'], ['c.1', 'Y centre'], ['r', 'Rayon'], ['a0', 'Angle début (°)'], ['a1', 'Angle fin (°)']],
  polygon: [['c.0', 'X centre'], ['c.1', 'Y centre'], ['r', 'Rayon circonscrit'], ['n', 'Nombre de côtés'], ['rot', 'Rotation (°)']],
  poly: [],
  slot: [['a.0', 'X centre 1'], ['a.1', 'Y centre 1'], ['b.0', 'X centre 2'], ['b.1', 'Y centre 2'], ['r', 'Rayon']],
};
export const ENTITY_NAMES = { poly: 'Polyligne', line: 'Ligne', rect: 'Rectangle', circle: 'Cercle', arc: 'Arc', polygon: 'Polygone', slot: 'Oblong' };
