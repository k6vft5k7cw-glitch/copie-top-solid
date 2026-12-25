// Exports : DXF (2D esquisses, mise en plan, 3D), SVG, STL, OBJ, GLB, PLY, STEP
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { entityPolyline } from './sketch.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const f = (v) => (Math.abs(v) < 1e-9 ? 0 : +v.toFixed(5)).toString();

// =============================================================== DXF (R12, compatible avec tous les logiciels)
export class DxfWriter {
  constructor() {
    this.ents = [];
    this.layers = new Map([['0', 7]]);
  }
  layer(name, color = 7) { if (!this.layers.has(name)) this.layers.set(name, color); return name; }
  push(...pairs) { for (let i = 0; i < pairs.length; i += 2) this.ents.push(pairs[i], pairs[i + 1]); }
  line(a, b, layer = '0') { this.push(0, 'LINE', 8, layer, 10, f(a[0]), 20, f(a[1]), 30, f(a[2] || 0), 11, f(b[0]), 21, f(b[1]), 31, f(b[2] || 0)); }
  circle(c, r, layer = '0') { this.push(0, 'CIRCLE', 8, layer, 10, f(c[0]), 20, f(c[1]), 30, 0, 40, f(r)); }
  arc(c, r, a0, a1, layer = '0') { this.push(0, 'ARC', 8, layer, 10, f(c[0]), 20, f(c[1]), 30, 0, 40, f(r), 50, f(a0), 51, f(a1)); }
  polyline(pts, closed, layer = '0') {
    this.push(0, 'POLYLINE', 8, layer, 66, 1, 10, 0, 20, 0, 30, 0, 70, closed ? 1 : 0);
    for (const p of pts) this.push(0, 'VERTEX', 8, layer, 10, f(p[0]), 20, f(p[1]), 30, 0);
    this.push(0, 'SEQEND', 8, layer);
  }
  text(p, h, txt, layer = '0') { this.push(0, 'TEXT', 8, layer, 10, f(p[0]), 20, f(p[1]), 30, 0, 40, f(h), 1, String(txt).replace(/[\r\n]/g, ' ')); }
  face3d(a, b, c, layer = '0') {
    this.push(0, '3DFACE', 8, layer, 10, f(a[0]), 20, f(a[1]), 30, f(a[2]), 11, f(b[0]), 21, f(b[1]), 31, f(b[2]),
      12, f(c[0]), 22, f(c[1]), 32, f(c[2]), 13, f(c[0]), 23, f(c[1]), 33, f(c[2]));
  }
  toString() {
    const o = [];
    const P = (...a) => { for (let i = 0; i < a.length; i += 2) o.push(String(a[i]), String(a[i + 1])); };
    P(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$DWGCODEPAGE', 3, 'ANSI_1252', 9, '$INSUNITS', 70, 4, 9, '$MEASUREMENT', 70, 1, 0, 'ENDSEC');
    P(0, 'SECTION', 2, 'TABLES');
    P(0, 'TABLE', 2, 'LTYPE', 70, 2);
    P(0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0);
    P(0, 'LTYPE', 2, 'DASHED', 70, 0, 3, '__ __ __', 72, 65, 73, 2, 40, 6, 49, 4, 49, -2);
    P(0, 'ENDTAB');
    P(0, 'TABLE', 2, 'LAYER', 70, this.layers.size);
    for (const [n, c] of this.layers) P(0, 'LAYER', 2, n, 70, 0, 62, c, 6, /CACHE|HIDDEN|AXE/.test(n) ? 'DASHED' : 'CONTINUOUS');
    P(0, 'ENDTAB', 0, 'ENDSEC');
    P(0, 'SECTION', 2, 'ENTITIES');
    for (let i = 0; i < this.ents.length; i++) o.push(String(this.ents[i]));
    P(0, 'ENDSEC', 0, 'EOF');
    // caractères non ASCII (accents, °, Ø…) en séquences \U+XXXX : lisibles par AutoCAD, LibreCAD, ezdxf quel que soit l'encodage
    return o.join('\r\n').replace(/[^\x00-\x7f]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')) + '\r\n';
  }
}

/** Entités natives d'une esquisse vers DXF (cercles et arcs exacts) */
export function sketchToDxf(dxf, entities, layer = 'CONTOUR', offset = [0, 0]) {
  const L = dxf.layer(layer, 7), LC = dxf.layer('CONSTRUCTION', 8);
  const tr = (p) => [p[0] + offset[0], p[1] + offset[1]];
  for (const e of entities) {
    const ly = e.layer ? dxf.layer(e.layer, e.layer === 'PLIAGE' ? 1 : 8) : e.construction ? LC : L;
    if (e.type === 'line') dxf.line(tr(e.a), tr(e.b), ly);
    else if (e.type === 'circle') dxf.circle(tr(e.c), e.r, ly);
    else if (e.type === 'arc') dxf.arc(tr(e.c), e.r, e.a0, e.a1, ly);
    else {
      const { pts, closed } = entityPolyline(e);
      dxf.polyline(pts.map(tr), closed, ly);
    }
  }
}

// =============================================================== Mise en plan (projections avec lignes cachées)
export const VIEWS = {
  'Face': { dir: new THREE.Vector3(0, -1, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1) },
  'Dessus': { dir: new THREE.Vector3(0, 0, 1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0) },
  'Droite': { dir: new THREE.Vector3(1, 0, 0), u: new THREE.Vector3(0, 1, 0), v: new THREE.Vector3(0, 0, 1) },
  'Gauche': { dir: new THREE.Vector3(-1, 0, 0), u: new THREE.Vector3(0, -1, 0), v: new THREE.Vector3(0, 0, 1) },
  'Dessous': { dir: new THREE.Vector3(0, 0, -1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, -1, 0) },
  'Arrière': { dir: new THREE.Vector3(0, 1, 0), u: new THREE.Vector3(-1, 0, 0), v: new THREE.Vector3(0, 0, 1) },
  'Isométrique': { dir: new THREE.Vector3(1, -1, 1).normalize(), u: new THREE.Vector3(1, 1, 0).normalize(), v: new THREE.Vector3(-1, 1, 2).normalize() },
};

/** Arêtes vives (+ silhouettes si dir) d'une géométrie, robuste aux jonctions en T */
export function featureEdges(geom, { angle = 25, dir = null } = {}) {
  const cosT = Math.cos((angle * Math.PI) / 180);
  const segs3 = [];
  const b = { geom };
  const g = mergeVertices(b.geom.clone().deleteAttribute('normal'), 1e-4);
  const pos = g.getAttribute('position'), idx = g.index.array;
  const nTri = idx.length / 3;
  const normals = new Float32Array(nTri * 3);
  const degen = new Uint8Array(nTri);
  const a = new THREE.Vector3(), bb = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < nTri; t++) {
    a.fromBufferAttribute(pos, idx[3 * t]); bb.fromBufferAttribute(pos, idx[3 * t + 1]); c.fromBufferAttribute(pos, idx[3 * t + 2]);
    n.subVectors(c, bb).cross(a.clone().sub(bb));
    const maxE = Math.max(a.distanceToSquared(bb), bb.distanceToSquared(c), c.distanceToSquared(a));
    if (n.length() < 1e-6 * maxE || maxE < 1e-12) { degen[t] = 1; continue; } // triangle dégénéré
    n.normalize();
    normals[3 * t] = n.x; normals[3 * t + 1] = n.y; normals[3 * t + 2] = n.z;
  }
  const edges = new Map();
  for (let t = 0; t < nTri; t++) {
    if (degen[t]) continue;
    for (let k = 0; k < 3; k++) {
      const i0 = idx[3 * t + k], i1 = idx[3 * t + ((k + 1) % 3)];
      const key = i0 < i1 ? i0 + '_' + i1 : i1 + '_' + i0;
      const e = edges.get(key);
      if (e) e.push(t); else edges.set(key, [i0, i1, t]);
    }
  }
  const nn = (t) => new THREE.Vector3(normals[3 * t], normals[3 * t + 1], normals[3 * t + 2]);
  // index spatial des arêtes pour traiter les jonctions en T (résultats de booléens)
  const all = [...edges.values()];
  g.computeBoundingBox();
  const cell = Math.max(1e-3, g.boundingBox.getSize(new THREE.Vector3()).length() / 64);
  const grid = new Map();
  const P = (i) => new THREE.Vector3().fromBufferAttribute(pos, i);
  const ck = (x, y, z) => x + ',' + y + ',' + z;
  for (const e of all) {
    const a0 = P(e[0]), a1 = P(e[1]);
    const lo = a0.clone().min(a1).divideScalar(cell).floor(), hi = a0.clone().max(a1).divideScalar(cell).floor();
    if ((hi.x - lo.x + 1) * (hi.y - lo.y + 1) * (hi.z - lo.z + 1) > 4096) continue;
    for (let x = lo.x; x <= hi.x; x++) for (let y = lo.y; y <= hi.y; y++) for (let z = lo.z; z <= hi.z; z++) {
      const k = ck(x, y, z);
      let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(e);
    }
  }
  const tol = cell * 1e-3;
  const neighbourNormal = (e) => {
    // cherche une autre arête colinéaire contenant le milieu de e
    const a0 = P(e[0]), a1 = P(e[1]);
    const mid = a0.clone().lerp(a1, 0.37);
    const c = mid.clone().divideScalar(cell).floor();
    const cand = grid.get(ck(c.x, c.y, c.z)) || [];
    const seg = new THREE.Line3(), cp = new THREE.Vector3();
    for (const o of cand) {
      if (o === e) continue;
      const t = o[2];
      if (t === e[2]) continue;
      seg.set(P(o[0]), P(o[1]));
      seg.closestPointToPoint(mid, true, cp);
      if (cp.distanceTo(mid) > tol) continue;
      const d1 = a1.clone().sub(a0).normalize(), d2 = seg.delta(new THREE.Vector3()).normalize();
      if (Math.abs(d1.dot(d2)) < 0.9999) continue;
      return nn(t);
    }
    return null;
  };
  for (const e of all) {
    let keep = false;
    if (e.length === 3) {
      const n2 = neighbourNormal(e);
      if (!n2) keep = true; // vrai bord libre
      else {
        const n1 = nn(e[2]);
        keep = n1.dot(n2) < cosT || (dir && Math.sign(n1.dot(dir)) !== Math.sign(n2.dot(dir)));
      }
    } else {
      for (let i = 2; i < e.length && !keep; i++) for (let j = i + 1; j < e.length && !keep; j++) {
        const n1 = nn(e[i]), n2 = nn(e[j]);
        if (n1.dot(n2) < cosT) keep = true; // arête vive
        else if (dir && Math.sign(n1.dot(dir)) !== Math.sign(n2.dot(dir))) keep = true; // silhouette
      }
    }
    if (keep) segs3.push([new THREE.Vector3().fromBufferAttribute(pos, e[0]), new THREE.Vector3().fromBufferAttribute(pos, e[1])]);
  }
  // fusion des segments colinéaires qui se recouvrent ou se prolongent (arêtes redécoupées par les booléens)
  return mergeCollinear(segs3.map(([p, q]) => [p.x, p.y, p.z, q.x, q.y, q.z]), 3, cell * 1e-3)
    .map((s) => [new THREE.Vector3(s[0], s[1], s[2]), new THREE.Vector3(s[3], s[4], s[5])]);
}

/**
 * Fusionne les segments colinéaires (dimension 2 ou 3) qui se recouvrent ou se touchent.
 * segs : [[x1,y1,(z1),x2,y2,(z2)]…] ; tol : tolérance de position.
 */
export function mergeCollinear(segs, dim = 2, tol = 1e-4) {
  // deux passes avec des grilles décalées d'une demi-case : les segments à cheval sur une limite de case sont aussi fusionnés
  const merged = mergePass(mergePass(segs, dim, tol, 0), dim, tol, 0.5);
  // miettes : segments très courts posés sur un segment plus long (direction trop bruitée pour la fusion)
  const short = 50 * tol, c = short;
  const len = (s) => Math.hypot(...s.slice(dim).map((v, i) => v - s[i]));
  const grid = new Map();
  const cellsOf = (s, cb) => {
    const lo = [], hi = [];
    for (let i = 0; i < dim; i++) { lo.push(Math.floor((Math.min(s[i], s[dim + i]) - tol) / c)); hi.push(Math.floor((Math.max(s[i], s[dim + i]) + tol) / c)); }
    let n = 1; for (let i = 0; i < dim; i++) n *= hi[i] - lo[i] + 1;
    if (n > 64) return false;
    const rec = (i, key) => { if (i === dim) return cb(key.join(',')); for (let k = lo[i]; k <= hi[i]; k++) rec(i + 1, [...key, k]); };
    rec(0, []);
    return true;
  };
  const isShort = merged.map((s) => len(s) < short);
  if (!isShort.some(Boolean)) return merged;
  merged.forEach((s, i) => { if (!isShort[i]) cellsOf(s, (k) => (grid.get(k) || grid.set(k, []).get(k)).push(s)); });
  const distTo = (p, s) => {
    const d = s.slice(dim).map((v, i) => v - s[i]), l2 = d.reduce((a, v) => a + v * v, 0);
    const t = Math.max(0, Math.min(1, d.reduce((a, v, i) => a + v * (p[i] - s[i]), 0) / (l2 || 1)));
    return Math.hypot(...p.map((v, i) => v - (s[i] + t * d[i])));
  };
  return merged.filter((s, i) => {
    if (!isShort[i]) return true;
    const a = s.slice(0, dim), b = s.slice(dim), m = a.map((v, k) => (v + b[k]) / 2);
    const key = m.map((v) => Math.floor(v / c)).join(',');
    for (const o of grid.get(key) || []) if (distTo(a, o) < tol * 5 && distTo(b, o) < tol * 5) return false;
    return true;
  });
}
function mergePass(segs, dim, tol, shift) {
  const lines = new Map(), out = [];
  const qd = 2e-4, qp = Math.max(tol * 20, 1e-4);
  for (const s of segs) {
    const a = s.slice(0, dim), b = s.slice(dim);
    let d = b.map((v, i) => v - a[i]);
    const L = Math.hypot(...d);
    if (L < tol) continue;
    d = d.map((v) => v / L);
    let k0 = 0; for (let i = 1; i < dim; i++) if (Math.abs(d[i]) > Math.abs(d[k0]) + 1e-9) k0 = i; // signe fixé par la plus grande composante
    if (d[k0] < 0) d = d.map((v) => -v);
    const ta = a.reduce((acc, v, i) => acc + v * d[i], 0), tb = b.reduce((acc, v, i) => acc + v * d[i], 0);
    const foot = a.map((v, i) => v - ta * d[i]); // point de la droite le plus proche de l'origine
    const key = d.map((v) => Math.round(v / qd + shift)).join(',') + '|' + foot.map((v) => Math.round(v / qp + shift)).join(',');
    let l = lines.get(key);
    if (!l) lines.set(key, (l = { d, foot, iv: [] }));
    l.iv.push([Math.min(ta, tb), Math.max(ta, tb)]);
  }
  for (const { d, foot, iv } of lines.values()) {
    iv.sort((x, y) => x[0] - y[0]);
    let [c0, c1] = iv[0];
    const emit = () => out.push([...foot.map((v, i) => v + c0 * d[i]), ...foot.map((v, i) => v + c1 * d[i])]);
    for (let i = 1; i < iv.length; i++) {
      if (iv[i][0] <= c1 + tol) c1 = Math.max(c1, iv[i][1]);
      else { emit(); [c0, c1] = iv[i]; }
    }
    emit();
  }
  return out;
}
/**
 * Calcule les arêtes vives + silhouettes de chaque corps, projetées dans le plan de vue.
 * Renvoie { visible: [[x1,y1,x2,y2]...], hidden: [...], bbox }
 */
export function projectView(bodies, viewName, { hidden = true, angle = 25 } = {}) {
  const V = VIEWS[viewName];
  const dir = V.dir.clone().normalize(); // vers l'observateur
  const cosT = Math.cos((angle * Math.PI) / 180);
  const meshes = bodies.map((b) => {
    const g = b.geom.clone();
    g.computeBoundsTree();
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  });
  const segs3 = [];
  for (const b of bodies) for (const s of featureEdges(b.geom, { angle, dir })) segs3.push(s);
  const ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  const box = new THREE.Box3();
  for (const b of bodies) { b.geom.computeBoundingBox(); box.union(b.geom.boundingBox); }
  const far = box.isEmpty() ? 1000 : box.getSize(new THREE.Vector3()).length() * 2 + 10;
  const eps = box.isEmpty() ? 0.01 : Math.max(1e-3, box.getSize(new THREE.Vector3()).length() * 2e-4);
  const isHidden = (p) => {
    const o = p.clone().addScaledVector(dir, far);
    ray.set(o, dir.clone().negate());
    ray.far = far - eps;
    for (const m of meshes) if (ray.intersectObject(m, false).length) return true;
    return false;
  };
  const proj = (p) => [p.dot(V.u), p.dot(V.v)];
  const visible = [], hid = [];
  for (const [p, q] of segs3) {
    const len = p.distanceTo(q);
    const n = Math.min(8, Math.max(1, Math.ceil(len / (far / 60))));
    let prevHidden = null, start = p;
    for (let i = 0; i < n; i++) {
      const s0 = p.clone().lerp(q, i / n), s1 = p.clone().lerp(q, (i + 1) / n);
      const h = hidden ? isHidden(s0.clone().lerp(s1, 0.5)) : false;
      if (prevHidden === null) { prevHidden = h; start = s0; }
      else if (h !== prevHidden) {
        (prevHidden ? hid : visible).push([...proj(start), ...proj(s0)]);
        start = s0; prevHidden = h;
      }
      if (i === n - 1) (prevHidden ? hid : visible).push([...proj(start), ...proj(s1)]);
    }
  }
  meshes.forEach((m) => m.geometry.disposeBoundsTree?.());
  const pb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const s of [...visible, ...hid]) {
    pb.minX = Math.min(pb.minX, s[0], s[2]); pb.maxX = Math.max(pb.maxX, s[0], s[2]);
    pb.minY = Math.min(pb.minY, s[1], s[3]); pb.maxY = Math.max(pb.maxY, s[1], s[3]);
  }
  if (!isFinite(pb.minX)) Object.assign(pb, { minX: 0, minY: 0, maxX: 1, maxY: 1 });
  const vis = mergeCollinear(dedupe(visible), 2, eps * 0.1);
  return { visible: vis, hidden: mergeCollinear(removeCovered(dedupe(hid), vis), 2, eps * 0.1), bbox: pb };
}

/** Supprime les traits cachés superposés à un trait visible */
function removeCovered(hidden, visible) {
  const tol = 1e-3;
  const onSeg = (x, y, s) => {
    const dx = s[2] - s[0], dy = s[3] - s[1], l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return false;
    const t = ((x - s[0]) * dx + (y - s[1]) * dy) / l2;
    if (t < -1e-6 || t > 1 + 1e-6) return false;
    return Math.hypot(s[0] + t * dx - x, s[1] + t * dy - y) < tol;
  };
  return hidden.filter((h) => {
    for (const v of visible) {
      if (onSeg(h[0], h[1], v) && onSeg(h[2], h[3], v)) return false;
    }
    return true;
  });
}

function dedupe(segs) {
  const seen = new Set(), out = [];
  for (const s of segs) {
    if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 1e-4) continue;
    const r = s.map((v) => v.toFixed(3));
    const k1 = r.join(','), k2 = [r[2], r[3], r[0], r[1]].join(',');
    if (seen.has(k1) || seen.has(k2)) continue;
    seen.add(k1);
    out.push(s);
  }
  return out;
}

/** Disposition des vues sur une planche (méthode européenne, ISO 128 méthode E) */
export function layoutDrawing(bodies, viewNames, opts = {}) {
  const res = {};
  // pas de traits cachés sur la vue isométrique (usage courant, plus lisible)
  for (const v of viewNames) res[v] = v === 'Isométrique' ? { ...projectView(bodies, v, { ...opts, hidden: true }), hidden: [] } : projectView(bodies, v, opts);
  return arrangeViews(res, viewNames, opts.gap ?? 30);
}

/** Place les vues calculées avec un écart donné (unités modèle) */
function arrangeViews(res, viewNames, gap) {
  const W = (v) => res[v].bbox.maxX - res[v].bbox.minX, H = (v) => res[v].bbox.maxY - res[v].bbox.minY;
  const placed = [];
  const has = (v) => viewNames.includes(v);
  // vue de face en haut à gauche, vue de dessus EN DESSOUS, vue de gauche À DROITE (projection européenne)
  const place = (v, x, y) => placed.push({ name: v, ox: x - res[v].bbox.minX, oy: y - res[v].bbox.minY, data: res[v], w: W(v), h: H(v) });
  const main = has('Face') ? 'Face' : viewNames[0];
  const topH = has('Dessus') && main !== 'Dessus' ? H('Dessus') + gap : 0;
  place(main, 0, topH);
  if (topH) place('Dessus', 0, 0);
  let xr = W(main) + gap;
  for (const side of ['Gauche', 'Droite']) if (has(side) && side !== main) { place(side, xr, topH); xr += W(side) + gap; }
  const extras = viewNames.filter((v) => !placed.find((p) => p.name === v));
  const nBase = placed.length;
  for (const v of extras) { place(v, xr, topH); xr += W(v) + gap; }
  const bounds = () => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of placed) { minX = Math.min(minX, p.ox + p.data.bbox.minX); minY = Math.min(minY, p.oy + p.data.bbox.minY); maxX = Math.max(maxX, p.ox + p.data.bbox.maxX); maxY = Math.max(maxY, p.oy + p.data.bbox.maxY); }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  };
  // variante plus compacte : vue isométrique (ou vue libre) dans le coin libre, à droite de la vue de dessus
  if (topH && extras.length === 1) {
    const row = bounds(), v = extras[0];
    const saved = placed.splice(nBase);
    place(v, W('Dessus') + gap * 1.5, H('Dessus') - H(v)); // haut aligné sur la vue de dessus
    const quad = bounds();
    // garde la variante la plus proche du format paysage (≈ √2)
    if (Math.max(quad.w / 1.414, quad.h) >= Math.max(row.w / 1.414, row.h)) { placed.splice(nBase); placed.push(...saved); }
  }
  const bb = bounds();
  for (const p of placed) { p.ox -= bb.minX; p.oy -= bb.minY; }
  return { views: placed, width: bb.w, height: bb.h, res, names: viewNames };
}

export const PAPERS = { 'A4': [297, 210], 'A3': [420, 297], 'A2': [594, 420], 'A1': [841, 594], 'A0': [1189, 841] };
export const SCALES = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500];
const fmtDim = (v) => (Math.round(v * 100) / 100).toString().replace('.', ',');
export const scaleLabel = (s) => (s >= 1 ? `${s}:1` : `1:${Math.round(1 / s)}`);

/**
 * Primitives de la planche (coordonnées papier en mm, Y vers le haut).
 * opts : hidden, dims, title, paper ('A4'…'A0' ou 'Aucun'), fields {societe, auteur, matiere, indice, masse}, bom [{rep, qty, name, mat, mass}]
 */
export function drawingPrims(layout, opts = {}) {
  const { hidden = true, dims = true, title = '', paper = 'A3', fields = {}, bom = null } = opts;
  const prims = [];
  const line = (a, b, layer) => prims.push({ t: 'line', a, b, layer });
  const text = (p, h, txt, layer, anchor = 'start') => prims.push({ t: 'text', p, h, txt: String(txt ?? ''), layer, anchor });
  const rect = (x0, y0, x1, y1, layer) => { line([x0, y0], [x1, y0], layer); line([x1, y0], [x1, y1], layer); line([x1, y1], [x0, y1], layer); line([x0, y1], [x0, y0], layer); };
  let PW, PH, s, ox, oy, th;
  const bomRows = bom && bom.length ? bom : null;
  if (paper === 'Aucun' || !PAPERS[paper]) {
    s = 1;
    if (layout.res) layout = arrangeViews(layout.res, layout.names, Math.max(30, Math.max(2.5, Math.min(10, layout.width / 80)) * 7));
    const m = Math.max(20, layout.width * 0.08);
    th = Math.max(2.5, Math.min(10, layout.width / 80));
    PW = layout.width + 2 * m; PH = layout.height + 2 * m + (title ? m : 0);
    ox = m; oy = m + (title ? m : 0);
    if (title) text([m, m * 0.5], th * 1.4, title, 'TEXTE');
  } else {
    [PW, PH] = PAPERS[paper];
    th = paper === 'A4' ? 2.5 : 3.5;
    const tbW = 180, tbH = 36, rowH = 6;
    const fx0 = 20, fy0 = 10, fx1 = PW - 10, fy1 = PH - 10;
    // nomenclature limitée à la hauteur du cadre (une ligne réservée pour le renvoi au CSV)
    const maxRows = Math.max(1, Math.min(30, Math.floor((fy1 - fy0 - tbH) / rowH) - 2));
    const bomH = bomRows ? (Math.min(bomRows.length, maxRows) + 1) * rowH : 0;
    // écart entre vues en mm papier (place pour les cotes et les noms de vues), converti à chaque échelle
    const gapP = Math.max(20, th * 7);
    const lay = (k) => (layout.res ? arrangeViews(layout.res, layout.names, gapP / k) : layout);
    // zone A : au-dessus du cartouche (+ nomenclature), toute la largeur ; zone B : à gauche du cartouche, toute la hauteur
    const zones = [
      { x: fx0 + 10, y: fy0 + tbH + bomH + 15, w: fx1 - fx0 - 20, h: fy1 - fy0 - tbH - bomH - 25 },
      { x: fx0 + 10, y: fy0 + 15, w: fx1 - fx0 - tbW - 25, h: fy1 - fy0 - 25 },
    ].filter((z) => z.w > 20 && z.h > 20);
    let best = null;
    for (const z of zones) {
      const k = SCALES.find((kk) => { const l = lay(kk); return l.width * kk <= z.w && l.height * kk <= z.h; });
      if (k && (!best || k > best.k)) best = { k, z };
    }
    if (opts.scale > 0) {
      // échelle imposée par l'utilisateur : zone où elle tient, sinon la première
      const k = opts.scale, l = lay(k);
      best = { k, z: zones.find((z) => l.width * k <= z.w && l.height * k <= z.h) || zones[0] };
    }
    if (!best || !best.z) best = { k: best?.k || SCALES[SCALES.length - 1], z: zones[0] || { x: fx0 + 10, y: fy0 + 15, w: fx1 - fx0 - 20, h: fy1 - fy0 - 25 } };
    s = best.k;
    layout = lay(s);
    ox = best.z.x + (best.z.w - layout.width * s) / 2;
    oy = best.z.y + Math.max(0, (best.z.h - layout.height * s) / 2);
    rect(fx0, fy0, fx1, fy1, 'CADRE');
    rect(5, 5, PW - 5, PH - 5, 'CADRE');
    // cartouche
    const x0 = fx1 - tbW, y0 = fy0, y1 = fy0 + tbH;
    rect(x0, y0, fx1, y1, 'CADRE');
    line([x0, y0 + 24], [fx1, y0 + 24], 'CADRE');
    line([x0, y0 + 12], [fx1, y0 + 12], 'CADRE');
    for (const x of [45, 90, 135]) line([x0 + x, y0], [x0 + x, y0 + 12], 'CADRE');
    line([x0 + 120, y0 + 12], [x0 + 120, y0 + 24], 'CADRE');
    {
      const t = title || 'Sans titre', room = tbW - 6 - (fields.masse ? fields.masse.length * 2.8 * 0.6 + 4 : 0);
      const hT = Math.max(2.5, Math.min(6, room / (t.length * 0.6)));
      text([x0 + 3, y0 + 28], hT, hT > 2.5 ? t : t.slice(0, Math.floor(room / 1.5)), 'TEXTE');
    }
    text([x0 + 3, y0 + 18.5], 2.5, 'Société', 'TEXTE'); text([x0 + 3, y0 + 14], 3.2, fields.societe || '', 'TEXTE');
    text([x0 + 123, y0 + 18.5], 2.5, 'Matière', 'TEXTE'); text([x0 + 123, y0 + 14], 3.2, fields.matiere || '', 'TEXTE');
    const cells = [['Dessiné par', fields.auteur || ''], ['Date', fields.date || ''], ['Échelle', scaleLabel(s)], ['Format / Indice', `${paper}  ind. ${fields.indice || 'A'}`]];
    cells.forEach(([k, v], i) => { text([x0 + i * 45 + 2, y0 + 8.5], 2.3, k, 'TEXTE'); text([x0 + i * 45 + 2, y0 + 3], 3.2, v, 'TEXTE'); });
    if (fields.masse) text([fx1 - 3, y0 + 28], 2.8, fields.masse, 'TEXTE', 'end');
    // nomenclature au-dessus du cartouche
    if (bomRows) {
      const cols = [[0, 'Rep.'], [12, 'Qté'], [24, 'Désignation'], [118, 'Matière / norme'], [160, 'Masse']];
      const rows = bomRows.slice(0, maxRows);
      const by0 = y1;
      rect(x0, by0, fx1, by0 + (rows.length + 1) * rowH, 'CADRE');
      for (const [cx] of cols.slice(1)) line([x0 + cx, by0], [x0 + cx, by0 + (rows.length + 1) * rowH], 'CADRE');
      // en-tête en bas (convention : la nomenclature se lit de bas en haut)
      cols.forEach(([cx, lab]) => text([x0 + cx + 1.5, by0 + 1.8], 2.5, lab, 'TEXTE'));
      rows.forEach((r, i) => {
        const yy = by0 + (i + 1) * rowH;
        line([x0, yy], [fx1, yy], 'CADRE');
        const vals = [r.rep, r.qty, r.name, r.mat, r.mass];
        cols.forEach(([cx], k) => text([x0 + cx + 1.5, yy + 1.8], 2.5, String(vals[k]).slice(0, k === 2 ? 42 : 20), 'TEXTE'));
      });
      if (bomRows.length > maxRows) text([x0 + 1.5, by0 + (rows.length + 1) * rowH + 2], 2.5, `… ${bomRows.length - maxRows} lignes de plus (voir export CSV)`, 'TEXTE');
    }
  }
  const P = (v, x, y) => [ox + (x + v.ox) * s, oy + (y + v.oy) * s];
  for (const v of layout.views) {
    for (const q of v.data.visible) line(P(v, q[0], q[1]), P(v, q[2], q[3]), 'VISIBLE');
    if (hidden) for (const q of v.data.hidden) line(P(v, q[0], q[1]), P(v, q[2], q[3]), 'CACHE');
    const b = v.data.bbox;
    const [lx, ly] = P(v, b.minX, b.minY);
    text([lx, ly - th * 2.4], th, v.name.toUpperCase(), 'TEXTE');
    if (dims && v.name !== 'Isométrique') {
      const off = th * 2.2;
      const [ax, ay] = P(v, b.minX, b.maxY), [bx] = P(v, b.maxX, b.maxY);
      const y = ay + off;
      line([ax, y], [bx, y], 'COTES'); line([ax, ay + 1], [ax, y + 1.5], 'COTES'); line([bx, ay + 1], [bx, y + 1.5], 'COTES');
      // cote courte : flèches à l'extérieur et texte décalé à droite (pas de chevauchement)
      const tx = fmtDim(b.maxX - b.minX), aw = bx - ax < 7 ? -2.5 : 2.5;
      line([ax, y], [ax + aw, y + 0.8], 'COTES'); line([ax, y], [ax + aw, y - 0.8], 'COTES'); line([bx, y], [bx - aw, y + 0.8], 'COTES'); line([bx, y], [bx - aw, y - 0.8], 'COTES');
      if (aw < 0) line([ax - 4, y], [ax, y], 'COTES');
      if (bx - ax < tx.length * th * 0.9 * 0.6 + 6) { line([bx, y], [bx + 4, y], 'COTES'); text([bx + 4.5, y + 0.8], th * 0.9, tx, 'COTES'); }
      else text([(ax + bx) / 2, y + 0.8], th * 0.9, tx, 'COTES', 'middle');
      const [cx, cy] = P(v, b.maxX, b.minY), [, dy] = P(v, b.maxX, b.maxY);
      const x = cx + off;
      line([x, cy], [x, dy], 'COTES'); line([cx + 1, cy], [x + 1.5, cy], 'COTES'); line([cx + 1, dy], [x + 1.5, dy], 'COTES');
      const av = dy - cy < 7 ? -2.5 : 2.5;
      line([x, cy], [x + 0.8, cy + av], 'COTES'); line([x, cy], [x - 0.8, cy + av], 'COTES'); line([x, dy], [x + 0.8, dy - av], 'COTES'); line([x, dy], [x - 0.8, dy - av], 'COTES');
      if (av < 0) { line([x, cy - 4], [x, cy], 'COTES'); line([x, dy], [x, dy + 4], 'COTES'); }
      text([x + 1.2, (cy + dy) / 2], th * 0.9, fmtDim(b.maxY - b.minY), 'COTES');
    }
  }
  // symboles de soudure (ISO 2553) sur la première vue orthogonale
  if (opts.welds && opts.welds.length) {
    const v = layout.views.find((x) => x.name !== 'Isométrique');
    if (v) {
      const Vw = VIEWS[v.name];
      opts.welds.forEach((w, i) => {
        const [px, py] = P(v, w.mid.dot(Vw.u), w.mid.dot(Vw.v));
        const k = 1 + (i % 4) * 0.45;
        const ex = px + 10 * k, ey = py + 10 * k;
        line([px, py], [ex, ey], 'SOUDURE');
        line([px, py], [px + 2.2, py + 0.9], 'SOUDURE'); line([px, py], [px + 0.9, py + 2.2], 'SOUDURE');
        line([ex, ey], [ex + 26, ey], 'SOUDURE');
        // triangle du cordon d'angle sous la ligne de référence (côté flèche)
        line([ex + 9, ey], [ex + 9, ey - 3.5], 'SOUDURE'); line([ex + 9, ey - 3.5], [ex + 12.5, ey], 'SOUDURE');
        text([ex + 1, ey - 3.2], 2.5, `a${w.a}`, 'SOUDURE');
        text([ex + 14, ey - 3.2], 2.5, `${Math.round(w.L)}`, 'SOUDURE');
      });
    }
  }
  return { prims, W: PW, H: PH, scale: s, paper: PAPERS[paper] ? paper : null };
}

export function drawingToDxf(layout, opts = {}) {
  const { prims } = drawingPrims(layout, opts);
  const dxf = new DxfWriter();
  const col = { VISIBLE: 7, CACHE: 8, COTES: 1, TEXTE: 3, CADRE: 5, SOUDURE: 6 };
  for (const p of prims) {
    const ly = dxf.layer(p.layer, col[p.layer] || 7);
    if (p.t === 'line') dxf.line(p.a, p.b, ly);
    else {
      const w = p.txt.length * p.h * 0.6;
      const x = p.anchor === 'middle' ? p.p[0] - w / 2 : p.anchor === 'end' ? p.p[0] - w : p.p[0];
      dxf.text([x, p.p[1]], p.h, p.txt, ly);
    }
  }
  return dxf.toString();
}

export function drawingToSvg(layout, opts = {}) {
  const { prims, W, H, paper } = drawingPrims(layout, opts);
  const base = paper ? 0.18 : Math.max(0.25, W / 900);
  const sty = {
    VISIBLE: `stroke="#111" stroke-width="${base * 2.6}" stroke-linecap="round"`,
    CACHE: `stroke="#777" stroke-width="${base * 1.3}" stroke-dasharray="${base * 10} ${base * 6}"`,
    COTES: `stroke="#c62828" stroke-width="${base * 1.1}"`,
    CADRE: `stroke="#222" stroke-width="${base * 2.2}"`,
    SOUDURE: `stroke="#6a1b9a" stroke-width="${base * 1.3}"`,
  };
  const groups = {};
  const texts = [];
  for (const p of prims) {
    if (p.t === 'line') (groups[p.layer] = groups[p.layer] || []).push(`M${p.a[0].toFixed(3)} ${(H - p.a[1]).toFixed(3)}L${p.b[0].toFixed(3)} ${(H - p.b[1]).toFixed(3)}`);
    else texts.push(`<text x="${p.p[0].toFixed(2)}" y="${(H - p.p[1]).toFixed(2)}" font-size="${p.h}" text-anchor="${p.anchor}" font-family="Arial" fill="${p.layer === 'SOUDURE' ? '#6a1b9a' : p.layer === 'COTES' ? '#c62828' : p.layer === 'TEXTE' && p.h < 3 ? '#555' : '#111'}">${esc(p.txt)}</text>`);
  }
  const paths = Object.entries(groups).map(([k, d]) => `<path d="${d.join('')}" fill="none" ${sty[k] || sty.VISIBLE}/>`).join('');
  const size = opts.forScreen ? 'width="100%" height="100%"' : `width="${W}mm" height="${H}mm"`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>${paths}${texts.join('')}</svg>`;
}

export function sketchToSvg(entities) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const polys = entities.map((e) => { const p = entityPolyline(e); for (const q of p.pts) { minX = Math.min(minX, q[0]); minY = Math.min(minY, q[1]); maxX = Math.max(maxX, q[0]); maxY = Math.max(maxY, q[1]); } return { ...p, e }; });
  if (!isFinite(minX)) { minX = minY = 0; maxX = maxY = 1; }
  const m = 5, W = maxX - minX + 2 * m, H = maxY - minY + 2 * m;
  const d = polys.map(({ pts, closed, e }) => `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${(p[0] - minX + m).toFixed(4)} ${(maxY - p[1] + m).toFixed(4)}`).join('')}${closed ? 'Z' : ''}" stroke="${e.construction ? '#999' : '#000'}" ${e.construction ? 'stroke-dasharray="2 1"' : ''} stroke-width="0.2" fill="none"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">${d}</svg>`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// =============================================================== Formats 3D
export function toDxf3D(bodies) {
  const dxf = new DxfWriter();
  for (const b of bodies) {
    const ly = dxf.layer(b.name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 30) || 'CORPS', 7);
    const p = b.geom.getAttribute('position').array;
    for (let i = 0; i < p.length; i += 9) dxf.face3d([p[i], p[i + 1], p[i + 2]], [p[i + 3], p[i + 4], p[i + 5]], [p[i + 6], p[i + 7], p[i + 8]], ly);
  }
  return dxf.toString();
}

export function toSTL(bodies) {
  let n = 0;
  for (const b of bodies) n += b.geom.getAttribute('position').count / 3;
  const buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf);
  const header = 'FormaCAD STL binaire (mm)';
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i));
  dv.setUint32(80, n, true);
  let o = 84;
  const a = new THREE.Vector3(), b2 = new THREE.Vector3(), c = new THREE.Vector3(), nn = new THREE.Vector3();
  for (const b of bodies) {
    const p = b.geom.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b2.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      nn.subVectors(c, b2).cross(a.clone().sub(b2)).normalize();
      for (const v of [nn, a, b2, c]) { dv.setFloat32(o, v.x, true); dv.setFloat32(o + 4, v.y, true); dv.setFloat32(o + 8, v.z, true); o += 12; }
      dv.setUint16(o, 0, true); o += 2;
    }
  }
  return buf;
}

export function toOBJ(bodies) {
  const out = ['# FormaCAD - unites : mm'];
  let base = 1;
  for (const b of bodies) {
    const g = mergeVertices(b.geom.clone().deleteAttribute('normal'), 1e-5);
    const p = g.getAttribute('position'), idx = g.index.array;
    out.push(`o ${b.name.replace(/\s+/g, '_')}`);
    for (let i = 0; i < p.count; i++) out.push(`v ${f(p.getX(i))} ${f(p.getY(i))} ${f(p.getZ(i))}`);
    for (let i = 0; i < idx.length; i += 3) out.push(`f ${idx[i] + base} ${idx[i + 1] + base} ${idx[i + 2] + base}`);
    base += p.count;
  }
  return out.join('\n') + '\n';
}

export function toPLY(bodies) {
  const verts = [], faces = [];
  let base = 0;
  for (const b of bodies) {
    const g = mergeVertices(b.geom.clone().deleteAttribute('normal'), 1e-5);
    const p = g.getAttribute('position'), idx = g.index.array;
    const col = new THREE.Color(b.color);
    const rgb = [col.r, col.g, col.b].map((v) => Math.round(v * 255)).join(' ');
    for (let i = 0; i < p.count; i++) verts.push(`${f(p.getX(i))} ${f(p.getY(i))} ${f(p.getZ(i))} ${rgb}`);
    for (let i = 0; i < idx.length; i += 3) faces.push(`3 ${idx[i] + base} ${idx[i + 1] + base} ${idx[i + 2] + base}`);
    base += p.count;
  }
  return ['ply', 'format ascii 1.0', 'comment FormaCAD (mm)', `element vertex ${verts.length}`, 'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue', `element face ${faces.length}`, 'property list uchar int vertex_indices', 'end_header', ...verts, ...faces].join('\n') + '\n';
}

export async function toGLB(bodies) {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const scene = new THREE.Scene();
  for (const b of bodies) {
    const m = new THREE.Mesh(b.geom, new THREE.MeshStandardMaterial({ color: b.color, metalness: 0.3, roughness: 0.5 }));
    m.name = b.name;
    m.scale.setScalar(0.001); // glTF en mètres
    m.rotation.x = -Math.PI / 2; // glTF : Y vers le haut
    const g = new THREE.Group(); g.add(m); scene.add(g);
  }
  return new Promise((res, rej) => new GLTFExporter().parse(scene, res, rej, { binary: true }));
}

/** 3MF (impression 3D : unités mm, une pièce par corps, couleurs) */
export async function to3MF(bodies) {
  const { zipSync, strToU8 } = await import('three/addons/libs/fflate.module.js');
  const hex = (c) => '#' + new THREE.Color(c ?? 0x888888).getHexString().toUpperCase();
  const mats = bodies.map((b, i) => `<base name="${esc(b.name || 'Corps ' + (i + 1))}" displaycolor="${hex(b.color)}"/>`).join('');
  const objs = [], items = [];
  bodies.forEach((b, i) => {
    const g = mergeVertices(b.geom.clone().deleteAttribute('normal').deleteAttribute('uv'), 1e-5);
    const p = g.getAttribute('position'), idx = g.index.array;
    const vs = [], ts = [];
    for (let k = 0; k < p.count; k++) vs.push(`<vertex x="${f(p.getX(k))}" y="${f(p.getY(k))}" z="${f(p.getZ(k))}"/>`);
    for (let k = 0; k < idx.length; k += 3) {
      if (idx[k] === idx[k + 1] || idx[k + 1] === idx[k + 2] || idx[k] === idx[k + 2]) continue; // triangles dégénérés interdits en 3MF
      ts.push(`<triangle v1="${idx[k]}" v2="${idx[k + 1]}" v3="${idx[k + 2]}"/>`);
    }
    const id = i + 2;
    objs.push(`<object id="${id}" type="model" name="${esc(b.name || 'Corps ' + (i + 1))}" pid="1" pindex="${i}"><mesh><vertices>${vs.join('')}</vertices><triangles>${ts.join('')}</triangles></mesh></object>`);
    items.push(`<item objectid="${id}"/>`);
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="fr-FR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">FormaCAD</metadata><resources><basematerials id="1">${mats}</basematerials>${objs.join('')}</resources><build>${items.join('')}</build></model>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model),
  });
}

/**
 * Topologie d'un corps pour le STEP : soudure des sommets, réparation des jonctions en T (résultats de booléens),
 * regroupement des triangles coplanaires en faces planes et séparation en coques fermées (composantes connexes).
 * Renvoie { P(i) → Vector3, shells: [[{ loops: [[i…]], n }…]…] }
 */
function stepTopology(geom) {
  const g = mergeVertices(geom.clone().deleteAttribute('normal').deleteAttribute('uv'), 1e-4);
  const p = g.getAttribute('position'), idx = g.index ? g.index.array : [...Array(p.count).keys()];
  const P = (i) => new THREE.Vector3().fromBufferAttribute(p, i);
  const ek = (a, c) => (a < c ? a + '_' + c : c + '_' + a);
  const tris = [];
  for (let t = 0; t < idx.length; t += 3) {
    const [i0, i1, i2] = [idx[t], idx[t + 1], idx[t + 2]];
    if (i0 === i1 || i1 === i2 || i0 === i2) continue;
    const A = P(i0), n = P(i1).sub(A).cross(P(i2).sub(A));
    if (n.lengthSq() < 1e-14) continue;
    n.normalize();
    tris.push({ v: [i0, i1, i2], n, d: n.dot(A) });
  }
  // jonctions en T : un sommet posé au milieu d'une arête libre d'un triangle voisin → on l'insère dans le contour du triangle
  const use = new Map();
  for (const t of tris) for (let k = 0; k < 3; k++) { const key = ek(t.v[k], t.v[(k + 1) % 3]); use.set(key, (use.get(key) || 0) + 1); }
  const open = [...use.entries()].filter(([, c]) => c === 1).map(([k]) => k.split('_').map(Number));
  const ins = new Map(); // "a_b" orienté a<b → sommets intérieurs triés depuis a
  if (open.length) {
    const vs = new Set(); for (const [a, c] of open) { vs.add(a); vs.add(c); }
    g.computeBoundingBox();
    const diag = g.boundingBox.getSize(new THREE.Vector3()).length() || 1;
    const tol = Math.max(1e-4, diag * 1e-7);
    const cell = Math.max(tol * 10, diag / 200);
    const grid = new Map();
    const ck = (x, y, z) => x + ',' + y + ',' + z;
    for (const i of vs) { const q = P(i).divideScalar(cell).floor(); const k = ck(q.x, q.y, q.z); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
    const seg = new THREE.Line3(), cp = new THREE.Vector3();
    for (const [a, c] of open) {
      const A = P(a), C = P(c);
      const lo = A.clone().min(C).subScalar(tol).divideScalar(cell).floor(), hi = A.clone().max(C).addScalar(tol).divideScalar(cell).floor();
      if ((hi.x - lo.x + 1) * (hi.y - lo.y + 1) * (hi.z - lo.z + 1) > 20000) continue;
      seg.set(A, C);
      const L2 = A.distanceToSquared(C);
      const found = [];
      for (let x = lo.x; x <= hi.x; x++) for (let y = lo.y; y <= hi.y; y++) for (let z = lo.z; z <= hi.z; z++) {
        for (const i of grid.get(ck(x, y, z)) || []) {
          if (i === a || i === c) continue;
          const V = P(i);
          const tt = V.clone().sub(A).dot(C.clone().sub(A)) / L2;
          if (tt <= 1e-6 || tt >= 1 - 1e-6) continue;
          seg.closestPointToPoint(V, true, cp);
          if (cp.distanceTo(V) < tol) found.push([tt, i]);
        }
      }
      if (found.length) { found.sort((x, y) => x[0] - y[0]); ins.set(a + '_' + c, found.map((x) => x[1])); }
    }
  }
  // contour de chaque triangle (avec les sommets insérés)
  for (const t of tris) {
    const poly = [];
    for (let k = 0; k < 3; k++) {
      const a = t.v[k], c = t.v[(k + 1) % 3];
      poly.push(a);
      const l = a < c ? ins.get(a + '_' + c) : ins.get(c + '_' + a);
      if (l) poly.push(...(a < c ? l : [...l].reverse()));
    }
    t.poly = poly;
  }
  // union-find : coques (toute arête partagée) et faces planes (arête partagée + coplanaire)
  const mk = (n) => { const par = [...Array(n).keys()]; const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; }; return { find, join: (i, j) => { par[find(i)] = find(j); } }; };
  const shellUF = mk(tris.length), faceUF = mk(tris.length);
  const owner = new Map();
  tris.forEach((t, ti) => {
    const m = t.poly.length;
    for (let k = 0; k < m; k++) {
      const key = ek(t.poly[k], t.poly[(k + 1) % m]);
      const o = owner.get(key);
      if (o === undefined) { owner.set(key, ti); continue; }
      shellUF.join(ti, o);
      const u = tris[o];
      if (u.n.dot(t.n) > 0.999999 && Math.abs(u.d - t.d) < 1e-4) faceUF.join(ti, o);
    }
  });
  const groups = new Map();
  tris.forEach((t, ti) => { const r = faceUF.find(ti); (groups.get(r) || groups.set(r, []).get(r)).push(t); });
  const shells = new Map();
  for (const grp of groups.values()) {
    const sh = shellUF.find(tris.indexOf(grp[0]));
    const faces = shells.get(sh) || shells.set(sh, []).get(sh);
    const single = () => grp.forEach((t) => faces.push({ loops: [t.poly], n: t.n }));
    if (grp.length === 1) { single(); continue; }
    // contour du groupe : arêtes orientées présentes une seule fois
    const cnt = new Map();
    for (const t of grp) for (let k = 0; k < t.poly.length; k++) { const key = ek(t.poly[k], t.poly[(k + 1) % t.poly.length]); cnt.set(key, (cnt.get(key) || 0) + 1); }
    const next = new Map();
    let fail = false;
    for (const t of grp) for (let k = 0; k < t.poly.length; k++) {
      const a = t.poly[k], c = t.poly[(k + 1) % t.poly.length];
      if (cnt.get(ek(a, c)) === 1) { if (next.has(a)) fail = true; next.set(a, c); }
    }
    const loops = [], seen = new Set();
    for (const s0 of next.keys()) {
      if (fail || seen.has(s0)) continue;
      const loop = [s0]; seen.add(s0);
      let cur = next.get(s0), guard = 0;
      while (cur !== s0) { if (cur === undefined || seen.has(cur) || ++guard > 1e6) { fail = true; break; } loop.push(cur); seen.add(cur); cur = next.get(cur); }
      if (!fail) loops.push(loop);
    }
    const n = grp[0].n;
    const area = (lp) => { let s2 = 0; for (let i = 0; i < lp.length; i++) s2 += P(lp[i]).cross(P(lp[(i + 1) % lp.length])).dot(n); return s2 / 2; };
    // faces percées (plusieurs contours) : triangles, plus robuste à la relecture
    if (fail || loops.length !== 1 || loops[0].length < 3 || area(loops[0]) <= 0) { single(); continue; }
    faces.push({ loops, n });
  }
  return { P, shells: [...shells.values()] };
}

/**
 * STEP AP214 en B-rep à facettes (lisible par SolidWorks, FreeCAD, Fusion, TopSolid, CATIA…).
 * Un corps = une pièce nommée et colorée ; plusieurs corps = un assemblage (une pièce par corps).
 */
export function toSTEP(bodies, filename = 'formacad.step') {
  let id = 0;
  const L = [];
  const E = (s) => { id++; L.push(`#${id}=${s};`); return id; };
  const now = new Date().toISOString().slice(0, 19);
  const ctxGeom = (() => {
    const lu = E('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const au = E('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const su = E('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
    const unc = E(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${lu},'distance_accuracy_value','confusion accuracy')`);
    return E(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lu},#${au},#${su}))REPRESENTATION_CONTEXT('Context3D','3D Context with 1E-05 uncertainty'))`);
  })();
  const appCtx = E("APPLICATION_CONTEXT('automotive design')");
  E(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appCtx})`);
  const prodCtx = E(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
  const pdCtx = E(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
  const origin = E("CARTESIAN_POINT('',(0.,0.,0.))");
  const dz = E("DIRECTION('',(0.,0.,1.))"), dx = E("DIRECTION('',(1.,0.,0.))");
  const ax = E(`AXIS2_PLACEMENT_3D('',#${origin},#${dz},#${dx})`);
  const nf = (v) => { const s = (Math.abs(v) < 1e-12 ? 0 : v).toPrecision(10); return s.includes('.') || s.includes('e') ? s.replace('e', 'E') : s + '.'; };
  const dirCache = new Map();
  const dirE = (v) => { const k = `${nf(v.x)},${nf(v.y)},${nf(v.z)}`; let d = dirCache.get(k); if (!d) { d = E(`DIRECTION('',(${k}))`); dirCache.set(k, d); } return d; };
  const product = (name) => {
    const prod = E(`PRODUCT('${stepStr(name)}','${stepStr(name)}','',(#${prodCtx}))`);
    E(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${prod}))`);
    const pdf = E(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
    const pd = E(`PRODUCT_DEFINITION('design','',#${pdf},#${pdCtx})`);
    return { pd, pds: E(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`) };
  };
  const styled = [];
  const parts = bodies.map((b) => {
    const { P, shells } = stepTopology(b.geom);
    const pid = new Map();
    const pt = (i) => { let e = pid.get(i); if (!e) { const v = P(i); e = E(`CARTESIAN_POINT('',(${nf(v.x)},${nf(v.y)},${nf(v.z)}))`); pid.set(i, e); } return e; };
    const breps = shells.map((faces) => {
      const fs = faces.map(({ loops, n }) => {
        const pl = E(`PLANE('',#${E(`AXIS2_PLACEMENT_3D('',#${pt(loops[0][0])},#${dirE(n)},$)`)})`);
        const bounds = loops.map((lp, i) => E(`${i === 0 ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',#${E(`POLY_LOOP('',(${lp.map((v) => '#' + pt(v)).join(',')}))`)},.T.)`));
        return E(`FACE_SURFACE('',(${bounds.map((x) => '#' + x).join(',')}),#${pl},.T.)`);
      });
      return E(`FACETED_BREP('${stepStr(b.name)}',#${E(`CLOSED_SHELL('',(${fs.map((x) => '#' + x).join(',')}))`)})`);
    });
    const rep = E(`FACETED_BREP_SHAPE_REPRESENTATION('${stepStr(b.name)}',(#${ax}${breps.map((x) => ',#' + x).join('')}),#${ctxGeom})`);
    if (b.color != null) {
      const c = new THREE.Color(b.color);
      const col = E(`COLOUR_RGB('',${nf(c.r)},${nf(c.g)},${nf(c.b)})`);
      const sty = E(`PRESENTATION_STYLE_ASSIGNMENT((#${E(`SURFACE_STYLE_USAGE(.BOTH.,#${E(`SURFACE_SIDE_STYLE('',(#${E(`SURFACE_STYLE_FILL_AREA(#${E(`FILL_AREA_STYLE('',(#${E(`FILL_AREA_STYLE_COLOUR('',#${col})`)}))`)})`)}))`)})`)}))`);
      for (const br of breps) styled.push(E(`STYLED_ITEM('color',(#${sty}),#${br})`));
    }
    return { rep, name: b.name };
  });
  if (styled.length) E(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled.map((x) => '#' + x).join(',')}),#${ctxGeom})`);
  if (parts.length === 1) {
    const { pds } = product(parts[0].name);
    E(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${parts[0].rep})`);
  } else {
    // assemblage : une pièce par corps, placées à l'identité (les corps sont déjà en coordonnées monde)
    const root = product(String(filename).replace(/\.ste?p$/i, ''));
    const rootRep = E(`SHAPE_REPRESENTATION('',(#${ax}),#${ctxGeom})`);
    E(`SHAPE_DEFINITION_REPRESENTATION(#${root.pds},#${rootRep})`);
    parts.forEach((pt, i) => {
      const { pd, pds } = product(pt.name);
      E(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${pt.rep})`);
      const nauo = E(`NEXT_ASSEMBLY_USAGE_OCCURRENCE('${i + 1}','${stepStr(pt.name)}','',#${root.pd},#${pd},$)`);
      const nauoShape = E(`PRODUCT_DEFINITION_SHAPE('','',#${nauo})`);
      const idt = E(`ITEM_DEFINED_TRANSFORMATION('','',#${ax},#${ax})`);
      const rr = E(`(REPRESENTATION_RELATIONSHIP('','',#${pt.rep},#${rootRep})REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${idt})SHAPE_REPRESENTATION_RELATIONSHIP())`);
      E(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${rr},#${nauoShape})`);
    });
  }
  return ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('FormaCAD export'),'2;1');",
    `FILE_NAME('${stepStr(filename)}','${now}',('FormaCAD'),(''),'FormaCAD','FormaCAD','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", 'ENDSEC;', 'DATA;', ...L, 'ENDSEC;', 'END-ISO-10303-21;'].join('\n') + '\n';
}

// chaîne STEP (ISO 10303-21) : caractères non ASCII encodés en \X2\hhhh\X0\ (accents conservés)
const stepStr = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]+/g, (m) => '\\X2\\' + [...m].map((c) => { const u = c.codePointAt(0); return u > 0xffff ? '003F' : u.toString(16).toUpperCase().padStart(4, '0'); }).join('') + '\\X0\\');
