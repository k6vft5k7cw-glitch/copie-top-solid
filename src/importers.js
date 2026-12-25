// Imports : STEP / IGES / BREP (noyau OpenCascade en WebAssembly), STL, OBJ, glTF/GLB, PLY, 3MF, DXF
import * as THREE from 'three';

let occtPromise = null;
async function getOcct() {
  if (!occtPromise) {
    occtPromise = (async () => {
      const [{ default: occtimportjs }, { default: b64 }] = await Promise.all([
        import('occt-import-js'),
        import('virtual:occt-wasm'),
      ]);
      const bin = atob(b64);
      const buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return occtimportjs({ wasmBinary: buf });
    })();
  }
  return occtPromise;
}

const MESH_EXT = { stl: 'STL', ply: 'PLY', obj: 'OBJ', glb: 'glTF', gltf: 'glTF', '3mf': '3MF' };
const MAX_SEPARATE = 50; // au-delà, les corps d'un assemblage sont fusionnés (interface plus fluide)

/** Renvoie { bodies: [{ name, position: Float32Array (non indexé), color }], unit? } ou { sketch: entities, name, unit? } pour un DXF */
export async function importFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const buf = await file.arrayBuffer();
  const base = file.name.replace(/\.[^.]+$/, '');
  if (!buf.byteLength) throw new Error('le fichier est vide (0 octet)');
  if (['step', 'stp', 'iges', 'igs', 'brep', 'brp'].includes(ext)) {
    const kind = ext.startsWith('st') ? 'STEP' : ext.startsWith('ig') ? 'IGES' : 'BREP';
    const occt = await getOcct();
    const data = new Uint8Array(buf);
    const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5 };
    let r;
    try { r = kind === 'STEP' ? occt.ReadStepFile(data, params) : kind === 'IGES' ? occt.ReadIgesFile(data, params) : occt.ReadBrepFile(data, params); } catch { r = null; }
    if (!r || !r.success) throw new Error(`fichier ${kind} illisible ou corrompu (vérifiez qu'il s'agit bien d'un fichier ${kind} complet)`);
    // un corps par pièce de l'arbre du fichier (chaque nœud qui porte des faces), nom de la pièce conservé
    const tri = (m) => {
      if (!m.index || !m.attributes?.position) return new Float32Array(0);
      const pos = m.attributes.position.array, idx = m.index.array;
      const out = new Float32Array(idx.length * 3);
      for (let i = 0; i < idx.length; i++) { out[3 * i] = pos[3 * idx[i]]; out[3 * i + 1] = pos[3 * idx[i] + 1]; out[3 * i + 2] = pos[3 * idx[i] + 2]; }
      return out;
    };
    const groups = [];
    const walk = (n) => { if (!n) return; if (n.meshes?.length) groups.push({ name: n.name, ids: n.meshes }); for (const c of n.children || []) walk(c); };
    walk(r.root);
    const used = new Set(groups.flatMap((g) => g.ids));
    r.meshes.forEach((m, i) => { if (!used.has(i)) groups.push({ name: m.name, ids: [i] }); });
    const bodies = groups.map((g, k) => {
      const parts = g.ids.map((i) => r.meshes[i]).filter(Boolean);
      const m0 = parts.find((m) => m.color);
      const c = m0 ? '#' + new THREE.Color(m0.color[0], m0.color[1], m0.color[2]).getHexString() : null;
      const nm = String(g.name || parts[0]?.name || '').replace(/\.(step|stp|iges|igs)$/i, '') || `${base} ${k + 1}`;
      return { name: nm, position: concat(parts.map(tri)), color: c };
    });
    return { bodies: checkBodies(mergeBodies(bodies, base), kind) };
  }
  if (MESH_EXT[ext]) {
    const kind = MESH_EXT[ext];
    let res;
    try {
      res = await readMesh(ext, buf, base);
    } catch (e) {
      throw new Error(`fichier ${kind} illisible ou corrompu` + (/[àéèç]/.test(e?.message || '') ? ' : ' + e.message : ''));
    }
    return { ...res, bodies: checkBodies(res.bodies, kind) };
  }
  if (ext === 'dxf') {
    const head = new TextDecoder().decode(buf.slice(0, 22));
    if (head.startsWith('AutoCAD Binary DXF')) throw new Error('DXF binaire non pris en charge : réenregistrez-le en DXF texte (ASCII)');
    const r = parseDxf(new TextDecoder().decode(buf));
    if (!r.entities.length) throw new Error('aucun élément 2D reconnu (lignes, arcs, cercles, polylignes, splines, ellipses)' + (r.skipped ? ' – ignorés : ' + r.skipped : ''));
    return { sketch: r.entities, name: base, unit: r.unit, skipped: r.skipped };
  }
  throw new Error(`format .${ext} non pris en charge (formats acceptés : STEP, IGES, BREP, STL, OBJ, glTF/GLB, PLY, 3MF, DXF, projet .fcad)`);
}

async function readMesh(ext, buf, base) {
  if (ext === 'stl') {
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    return { bodies: [fromGeometry(new STLLoader().parse(buf), base)] };
  }
  if (ext === 'ply') {
    const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
    return { bodies: [fromGeometry(new PLYLoader().parse(buf), base)] };
  }
  if (ext === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
    return { bodies: fromObject(new OBJLoader().parse(new TextDecoder().decode(buf)), base) };
  }
  if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
    // glTF : mètres et Y vers le haut -> mm et Z vers le haut
    const root = gltf.scene;
    root.scale.setScalar(1000);
    root.rotation.x = Math.PI / 2;
    return { bodies: fromObject(root, base), unit: 'm' };
  }
  // 3MF : l'unité est déclarée dans le modèle (millimètre par défaut)
  const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
  const root = new ThreeMFLoader().parse(buf);
  let unit = 'millimeter';
  try {
    const { unzipSync } = await import('three/addons/libs/fflate.module.js');
    const files = unzipSync(new Uint8Array(buf));
    const key = Object.keys(files).find((n) => /\.model$/i.test(n));
    const m = key && /<model[^>]*\sunit\s*=\s*["']([a-z]+)["']/i.exec(new TextDecoder().decode(files[key].subarray(0, 4000)));
    if (m) unit = m[1].toLowerCase();
  } catch { /* unité par défaut */ }
  const f = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[unit] || 1;
  if (f !== 1) root.scale.multiplyScalar(f);
  return { bodies: fromObject(root, base), unit: f !== 1 ? { micron: 'µm', centimeter: 'cm', inch: 'pouce', foot: 'pied', meter: 'm' }[unit] : null };
}

const concat = (arrs) => { if (arrs.length === 1) return arrs[0]; const out = new Float32Array(arrs.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };

/** Refuse les fichiers sans facette exploitable (sinon un « corps » vide apparaîtrait sans explication) */
function checkBodies(bodies, kind) {
  const ok = bodies.filter((b) => b.position && b.position.length >= 9 && b.position.every(Number.isFinite));
  if (!ok.length) {
    const nan = bodies.some((b) => b.position && b.position.length >= 9);
    throw new Error(nan ? `fichier ${kind} corrompu (coordonnées invalides)` : `aucune facette trouvée : fichier ${kind} vide, tronqué ou ne contenant que des courbes`);
  }
  return ok;
}

function fromGeometry(g, name) {
  const ng = g.index ? g.toNonIndexed() : g;
  return { name, position: new Float32Array(ng.getAttribute('position').array), color: null };
}

function fromObject(root, name) {
  root.updateMatrixWorld(true);
  const bodies = [];
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry?.getAttribute('position')) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    const col = mat && mat.color ? '#' + mat.color.getHexString() : null;
    bodies.push({ name: o.name || `${name} ${bodies.length + 1}`, position: new Float32Array(g.getAttribute('position').array), color: col });
  });
  return mergeBodies(bodies, name);
}

/** Un corps par pièce de l'assemblage (noms conservés) ; fusion au-delà de MAX_SEPARATE */
function mergeBodies(bodies, name) {
  bodies = bodies.filter((b) => b.position.length >= 9);
  if (bodies.length <= 1) return bodies.map((b) => ({ ...b, name }));
  if (bodies.length <= MAX_SEPARATE) {
    const seen = new Map();
    return bodies.map((b) => { const k = seen.get(b.name) || 0; seen.set(b.name, k + 1); return k ? { ...b, name: `${b.name} (${k + 1})` } : b; });
  }
  let n = 0;
  for (const b of bodies) n += b.position.length;
  const out = new Float32Array(n);
  let o = 0;
  for (const b of bodies) { out.set(b.position, o); o += b.position.length; }
  return [{ name, position: out, color: bodies.find((b) => b.color)?.color || null, count: bodies.length }];
}

// ---------------------------------------------------------------- DXF -> entités d'esquisse
// Codes $INSUNITS -> facteur vers le mm
const DXF_UNITS = { 1: [25.4, 'pouces'], 2: [304.8, 'pieds'], 4: [1, 'mm'], 5: [10, 'cm'], 6: [1000, 'm'], 8: [25.4e-6, 'micro-pouces'], 9: [0.0254, 'mils'], 10: [914.4, 'yards'], 13: [0.001, 'µm'], 14: [100, 'dm'] };

export function parseDxf(txt) {
  const lines = txt.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10);
    if (Number.isNaN(c)) { if (!lines[i].trim() && i === lines.length - 1) break; throw new Error('fichier DXF illisible (structure de codes invalide ligne ' + (i + 1) + ')'); }
    pairs.push([c, lines[i + 1].trim()]);
  }
  // découpe en enregistrements : [{ type, tags: [[code, valeur]…] }] par section
  const sections = {};
  let sec = null, rec = null;
  for (const [c, v] of pairs) {
    if (c === 0) {
      if (v === 'SECTION') { sec = null; rec = { type: 'SECTION', tags: [] }; continue; }
      if (v === 'ENDSEC') { sec = null; rec = null; continue; }
      if (v === 'EOF') break;
      rec = { type: v, tags: [] };
      if (sec) sections[sec].push(rec);
      continue;
    }
    if (rec && rec.type === 'SECTION' && c === 2) { sec = v; sections[sec] = sections[sec] || []; rec = null; continue; }
    if (rec) rec.tags.push([c, v]);
    else if (sec === 'HEADER' && sections.HEADER) sections.HEADER.push({ type: '', tags: [[c, v]] });
  }
  // unités
  let factor = 1, unit = null;
  const hdr = (sections.HEADER || []).flatMap((r) => r.tags);
  const ui = hdr.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
  if (ui >= 0 && hdr[ui + 1]) {
    const u = DXF_UNITS[parseInt(hdr[ui + 1][1], 10)];
    if (u && u[0] !== 1) [factor, unit] = u;
  }
  // blocs
  const blocks = new Map();
  let blk = null;
  for (const r of sections.BLOCKS || []) {
    if (r.type === 'BLOCK') { const g = groups(r.tags); blk = { base: [num(g, 10), num(g, 20)], recs: [] }; blocks.set(g[2]?.[0] ?? '', blk); continue; }
    if (r.type === 'ENDBLK') { blk = null; continue; }
    if (blk) blk.recs.push(r);
  }
  const skipped = new Map();
  const ents = [];
  convertRecords(sections.ENTITIES || [], blocks, ents, skipped, 0);
  const out = factor === 1 ? ents : ents.map((e) => xform(e, { a: factor, b: 0, c: 0, d: factor, tx: 0, ty: 0 }));
  const sk = [...skipped].filter(([t]) => !['ATTRIB', 'ATTDEF', 'VIEWPORT'].includes(t)).map(([t, n]) => `${t} ×${n}`).join(', ');
  return { entities: out, unit, skipped: sk || null };
}

const groups = (tags) => { const g = {}; for (const [c, v] of tags) (g[c] = g[c] || []).push(v); return g; };
const num = (g, c, d = 0) => { const v = g[c] != null ? parseFloat(g[c][0]) : d; return Number.isFinite(v) ? v : d; };

function convertRecords(recs, blocks, ents, skipped, depth) {
  let poly = null;
  for (const r of recs) {
    const g = groups(r.tags);
    // repère objet (OCS) : extrusion -Z = symétrie miroir en X (fréquent pour les arcs issus d'outils de symétrie)
    const flip = num(g, 230, 1) < 0;
    const fx = (x) => (flip ? -x : x);
    const mirror = (e) => (flip ? xform(e, { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }) : e);
    switch (r.type) {
      case 'LINE': ents.push({ type: 'line', a: [num(g, 10), num(g, 20)], b: [num(g, 11), num(g, 21)] }); break;
      case 'CIRCLE': ents.push({ type: 'circle', c: [fx(num(g, 10)), num(g, 20)], r: num(g, 40) }); break;
      case 'ARC': ents.push(mirror({ type: 'arc', c: [num(g, 10), num(g, 20)], r: num(g, 40), a0: num(g, 50), a1: num(g, 51) })); break;
      case 'LWPOLYLINE': {
        const pts = [], bul = [];
        for (const [c, v] of r.tags) {
          if (c === 10) { pts.push([parseFloat(v), 0]); bul.push(0); } else if (c === 20 && pts.length) pts[pts.length - 1][1] = parseFloat(v);
          else if (c === 42 && pts.length) bul[pts.length - 1] = parseFloat(v);
        }
        const closed = (parseInt(g[70]?.[0] || '0', 10) & 1) === 1;
        const tmp = [];
        pushPoly(tmp, pts, bul, closed);
        ents.push(...tmp.map(mirror));
        break;
      }
      case 'POLYLINE': {
        const fl = parseInt(g[70]?.[0] || '0', 10);
        if (fl & (16 | 64)) { inc(skipped, 'POLYLINE 3D/maillage'); poly = { skip: true }; break; }
        poly = { pts: [], bul: [], closed: (fl & 1) === 1, flip };
        break;
      }
      case 'VERTEX': if (poly && !poly.skip && !(parseInt(g[70]?.[0] || '0', 10) & 16)) { poly.pts.push([num(g, 10), num(g, 20)]); poly.bul.push(num(g, 42)); } break;
      case 'SEQEND':
        if (poly && !poly.skip) { const tmp = []; pushPoly(tmp, poly.pts, poly.bul, poly.closed); ents.push(...(poly.flip ? tmp.map((e) => xform(e, { a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 })) : tmp)); }
        poly = null;
        break;
      case 'SPLINE': { const e = splineEnt(r.tags, g); if (e) ents.push(e); else inc(skipped, 'SPLINE'); break; } // SPLINE et ELLIPSE : coordonnées déjà dans le repère général
      case 'ELLIPSE': ents.push(ellipseEnt(g)); break;
      case 'INSERT': {
        const b = blocks.get(g[2]?.[0]);
        if (!b || depth > 8) { inc(skipped, 'INSERT'); break; }
        const sub = [];
        convertRecords(b.recs, blocks, sub, skipped, depth + 1);
        const sx = num(g, 41, 1), sy = num(g, 42, 1), rot = (num(g, 50) * Math.PI) / 180;
        const cs = Math.cos(rot), sn = Math.sin(rot);
        const ix = num(g, 10), iy = num(g, 20);
        const cols = Math.max(1, parseInt(g[70]?.[0] || '1', 10)), rows = Math.max(1, parseInt(g[71]?.[0] || '1', 10));
        const dc = num(g, 44), dr = num(g, 45);
        for (let ci = 0; ci < cols; ci++) for (let ri = 0; ri < rows; ri++) {
          // p' = I + R·(S·(p - base) + décalage de réseau)
          const ox = ci * dc, oy = ri * dr;
          let T = { a: cs * sx, b: -sn * sy, c: sn * sx, d: cs * sy, tx: 0, ty: 0 };
          T.tx = ix + cs * (ox - sx * b.base[0]) - sn * (oy - sy * b.base[1]);
          T.ty = iy + sn * (ox - sx * b.base[0]) + cs * (oy - sy * b.base[1]);
          if (flip) T = { a: -T.a, b: -T.b, c: T.c, d: T.d, tx: -T.tx, ty: T.ty };
          for (const e of sub) ents.push(xform(e, T));
        }
        break;
      }
      default: inc(skipped, r.type);
    }
  }
}
const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);

/** Transformation affine 2D (x' = a·x + b·y + tx ; y' = c·x + d·y + ty) d'une entité d'esquisse */
function xform(e, T) {
  const P = (p) => [T.a * p[0] + T.b * p[1] + T.tx, T.c * p[0] + T.d * p[1] + T.ty];
  const det = T.a * T.d - T.b * T.c;
  const sx = Math.hypot(T.a, T.c), sy = Math.hypot(T.b, T.d);
  const similar = Math.abs(sx - sy) < 1e-9 * Math.max(1, sx) && Math.abs(T.a * T.b + T.c * T.d) < 1e-9 * Math.max(1, sx * sy);
  switch (e.type) {
    case 'line': return { ...e, a: P(e.a), b: P(e.b) };
    case 'poly': return { ...e, pts: e.pts.map(P) };
    case 'circle':
      if (similar) return { ...e, c: P(e.c), r: e.r * sx };
      return { type: 'poly', closed: true, pts: Array.from({ length: 72 }, (_, i) => P([e.c[0] + e.r * Math.cos((i * Math.PI) / 36), e.c[1] + e.r * Math.sin((i * Math.PI) / 36)])) };
    case 'arc': {
      if (similar) {
        const rot = (Math.atan2(T.c, T.a) * 180) / Math.PI;
        if (det > 0) return { ...e, c: P(e.c), r: e.r * sx, a0: e.a0 + rot, a1: e.a1 + rot };
        // symétrie : le sens de parcours s'inverse
        const ang = (t) => { const q = P([e.c[0] + Math.cos((t * Math.PI) / 180), e.c[1] + Math.sin((t * Math.PI) / 180)]); const c = P(e.c); return (Math.atan2(q[1] - c[1], q[0] - c[0]) * 180) / Math.PI; };
        return { ...e, c: P(e.c), r: e.r * sx, a0: ang(e.a1), a1: ang(e.a0) };
      }
      let a1 = e.a1;
      while (a1 <= e.a0) a1 += 360;
      const n = Math.max(8, Math.ceil((a1 - e.a0) / 3));
      return { type: 'poly', closed: false, pts: Array.from({ length: n + 1 }, (_, i) => { const t = ((e.a0 + ((a1 - e.a0) * i) / n) * Math.PI) / 180; return P([e.c[0] + e.r * Math.cos(t), e.c[1] + e.r * Math.sin(t)]); }) };
    }
    default: return e;
  }
}

function ellipseEnt(g) {
  const cx = num(g, 10), cy = num(g, 20), mx = num(g, 11), my = num(g, 21), ratio = num(g, 40, 1);
  let t0 = num(g, 41, 0), t1 = num(g, 42, 2 * Math.PI);
  const full = Math.abs(t1 - t0) < 1e-9 || Math.abs(Math.abs(t1 - t0) - 2 * Math.PI) < 1e-6;
  if (full) { t0 = 0; t1 = 2 * Math.PI; }
  while (t1 <= t0) t1 += 2 * Math.PI;
  const R = Math.hypot(mx, my), ux = mx / (R || 1), uy = my / (R || 1), r = R * ratio;
  const n = Math.max(16, Math.ceil(((t1 - t0) / (2 * Math.PI)) * 96));
  const pts = [];
  for (let i = 0; i <= (full ? n - 1 : n); i++) {
    const t = t0 + ((t1 - t0) * i) / n, a = R * Math.cos(t), b = r * Math.sin(t);
    pts.push([cx + a * ux - b * uy, cy + a * uy + b * ux]);
  }
  return { type: 'poly', closed: full, pts };
}

/** SPLINE : évaluation NURBS (de Boor) des points de contrôle, sinon polyligne par les points de passage */
function splineEnt(tags, g) {
  const deg = parseInt(g[71]?.[0] || '3', 10);
  const closed = (parseInt(g[70]?.[0] || '0', 10) & 1) === 1;
  const knots = (g[40] || []).map(Number), w = (g[41] || []).map(Number);
  const pts = (key) => { const out = []; for (const [c, v] of tags) { if (c === key) out.push([parseFloat(v), 0]); else if (c === key + 10 && out.length) out[out.length - 1][1] = parseFloat(v); } return out; };
  const cp = pts(10), fit = pts(11);
  if (cp.length > deg && knots.length === cp.length + deg + 1) {
    const lo = knots[deg], hi = knots[cp.length];
    const n = Math.min(2000, Math.max(24, cp.length * 12));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = lo + ((hi - lo) * i) / n;
      let k = deg;
      while (k < cp.length - 1 && t >= knots[k + 1]) k++;
      const d = [];
      for (let j = 0; j <= deg; j++) { const p = cp[k - deg + j], wj = w.length === cp.length ? w[k - deg + j] : 1; d.push([p[0] * wj, p[1] * wj, wj]); }
      for (let rr = 1; rr <= deg; rr++) for (let j = deg; j >= rr; j--) {
        const ii = k - deg + j, den = knots[ii + deg - rr + 1] - knots[ii];
        const al = den ? (t - knots[ii]) / den : 0;
        d[j] = [0, 1, 2].map((q) => (1 - al) * d[j - 1][q] + al * d[j][q]);
      }
      out.push([d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]);
    }
    const isClosed = closed || Math.hypot(out[0][0] - out[n][0], out[0][1] - out[n][1]) < 1e-6;
    if (isClosed) out.pop();
    return { type: 'poly', closed: isClosed, pts: out };
  }
  if (fit.length >= 3) {
    // points de passage seuls : courbe interpolée (Catmull-Rom) passant par chacun d'eux
    const c = new THREE.SplineCurve(fit.map((p) => new THREE.Vector2(p[0], p[1])));
    const out = c.getPoints(Math.min(2000, fit.length * 12)).map((v) => [v.x, v.y]);
    if (closed) out.pop();
    return { type: 'poly', closed, pts: out };
  }
  if (fit.length === 2) return { type: 'poly', closed: false, pts: fit };
  return null;
}

function pushPoly(ents, pts, bul, closed) {
  const n = pts.length;
  const segs = closed ? n : n - 1;
  for (let k = 0; k < segs; k++) {
    const a = pts[k], b = pts[(k + 1) % n], bg = bul[k] || 0;
    if (Math.abs(bg) < 1e-9) { ents.push({ type: 'line', a, b }); continue; }
    // arc défini par le renflement (bulge)
    const theta = 4 * Math.atan(bg);
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const r = d / (2 * Math.sin(theta / 2));
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const h = r * Math.cos(theta / 2);
    const nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d;
    const c = [mx + nx * h, my + ny * h];
    let a0 = (Math.atan2(a[1] - c[1], a[0] - c[0]) * 180) / Math.PI, a1 = (Math.atan2(b[1] - c[1], b[0] - c[0]) * 180) / Math.PI;
    if (bg < 0) [a0, a1] = [a1, a0];
    ents.push({ type: 'arc', c, r: Math.abs(r), a0, a1 });
  }
}
