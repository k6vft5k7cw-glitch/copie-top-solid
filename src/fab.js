// Fabrication : contours de découpe, compensation d'outil, G-code (laser / plasma / oxycoupage / fraisage), imbrication
import ClipperLib from 'clipper-lib';
import { findLoops, entityPolyline, loopInLoop } from './sketch.js';
import { BASIC, roundRectPts, circlePts } from './shapes.js';

const SC = 1000; // précision Clipper : µm

function area(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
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
const centroid = (pts) => { let x = 0, y = 0; for (const p of pts) { x += p[0]; y += p[1]; } return [x / pts.length, y / pts.length]; };

/** Contours fermés d'un profil, classés extérieur / trou (règle pair-impair) ; parent = plus petit contour contenant (indice) */
export function profileLoops(entities) {
  const loops = findLoops(entities.filter((e) => !e.construction)).map((pts) => ({ pts, a: Math.abs(area(pts)), depth: 0, parent: -1 }));
  loops.sort((a, b) => b.a - a.a);
  for (let i = 0; i < loops.length; i++) {
    let d = 0;
    for (let j = 0; j < i; j++) if (loopInLoop(loops[i].pts, loops[j].pts)) { d++; loops[i].parent = j; }
    loops[i].depth = d;
  }
  return loops.map((l) => ({ pts: l.pts, hole: l.depth % 2 === 1, area: l.a, depth: l.depth, parent: l.parent }));
}

/** Profil 2D (entités d'esquisse) et épaisseur d'un objet du projet, ou null */
export function objectProfile(o, model, sheetFlat) {
  const r = baseProfile(o, model, sheetFlat);
  if (!r || !r.thickness || o.type === 'sheet' || !model?.children) return r;
  // perçages débouchants enfants (outil « Perçage » en enlèvement, axe vertical) : ajoutés au profil comme trous
  const m360 = (a) => Math.abs(((((a || 0) % 360) + 540) % 360) - 180) < 0.5;
  const extra = [];
  for (const c of model.children(o.id)) {
    if (c.type !== 'hole' || c.role !== 'cut' || !c.pos || !c.rot || !m360(c.rot[0]) || !m360(c.rot[1])) continue;
    if (!(c.params.through || c.pos[2] - c.params.depth <= 1e-6) || !(c.params.d > 0)) continue;
    extra.push({ type: 'circle', c: [c.pos[0], c.pos[1]], r: c.params.d / 2 });
  }
  return extra.length ? { ...r, entities: [...r.entities, ...extra] } : r;
}
function baseProfile(o, model, sheetFlat) {
  const p = o.params;
  if (o.type === 'sketch') return { entities: p.entities, thickness: null };
  if (o.type === 'extrude' && model.get(p.sketch)) return { entities: model.get(p.sketch).params.entities, thickness: p.h };
  if (o.type === 'sheet') { try { const f = sheetFlat(p); return { entities: f.entities, thickness: p.e }; } catch { return null; } }
  if (o.type === 'plate') {
    const ents = [{ type: 'poly', pts: roundRectPts(p.l, p.w, p.r), closed: true }];
    if (p.hd > 0) { const x = p.l / 2 - p.m, y = p.w / 2 - p.m; for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) ents.push({ type: 'circle', c: [sx * x, sy * y], r: p.hd / 2 }); }
    return { entities: ents, thickness: p.h };
  }
  if (o.type === 'box') return { entities: [{ type: 'rect', x: -p.l / 2, y: -p.w / 2, w: p.l, h: p.w }], thickness: p.h };
  if (o.type === 'cylinder') return { entities: [{ type: 'circle', c: [0, 0], r: p.d / 2 }], thickness: p.h };
  if (o.type === 'tube') return { entities: [{ type: 'circle', c: [0, 0], r: p.de / 2 }, { type: 'circle', c: [0, 0], r: p.di / 2 }], thickness: p.h };
  return null;
}

/** Décale un contour fermé de d (mm, >0 vers l'extérieur) ; renvoie des contours */
export function offsetLoop(pts, d) {
  if (Math.abs(d) < 1e-6) return [pts];
  const path = pts.map(([x, y]) => ({ X: Math.round(x * SC), Y: Math.round(y * SC) }));
  if (ClipperLib.Clipper.Area(path) < 0) path.reverse();
  const co = new ClipperLib.ClipperOffset(2, 0.01 * SC);
  co.AddPath(path, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const sol = new ClipperLib.Paths();
  co.Execute(sol, d * SC);
  return sol.map((pth) => pth.map((q) => [q.X / SC, q.Y / SC]));
}

// ---- outils géométriques pour les amorces
function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
function segX(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * Amorce (lead-in) dans la chute : départ au milieu d'un côté, perpendiculaire au contour, côté chute
 * (à gauche du sens de parcours : extérieur en sens horaire, trous en sens trigo).
 * Le segment d'amorce ne doit croiser aucune trajectoire et son point de perçage doit être dans la chute
 * (règle pair-impair sur toutes les trajectoires) et assez loin des autres contours ; sinon on raccourcit.
 */
function placeLead(p, all, L) {
  const pts = p.pts, n = pts.length;
  const cands = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    cands.push({ i, len, s: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], nrm: [-(b[1] - a[1]) / len, (b[0] - a[0]) / len] });
  }
  // côtés les plus longs d'abord (départ sur une partie droite), puis le plus en bas à gauche
  cands.sort((u, v) => (Math.round(v.len * 10) - Math.round(u.len * 10)) || (u.s[0] + u.s[1] - v.s[0] - v.s[1]));
  const pick = cands.slice(0, 24);
  for (const f of [1, 0.6, 0.35, 0.2, 0.1]) {
    const len = L * f;
    for (const c of pick) {
      const e = [c.s[0] + c.nrm[0] * len, c.s[1] + c.nrm[1] * len];
      const s0 = [c.s[0] + c.nrm[0] * 1e-3, c.s[1] + c.nrm[1] * 1e-3];
      const bx = [Math.min(s0[0], e[0]) - len, Math.min(s0[1], e[1]) - len, Math.max(s0[0], e[0]) + len, Math.max(s0[1], e[1]) + len];
      let ok = true, cnt = 0;
      for (const q of all) {
        if (inside(e, q.pts)) cnt++;
        const B = q.bb;
        if (B[0] > bx[2] || B[2] < bx[0] || B[1] > bx[3] || B[3] < bx[1]) continue;
        const m = q.pts.length;
        for (let j = 0; j < m && ok; j++) {
          const u = q.pts[j], v = q.pts[(j + 1) % m];
          if (q === p && (j === c.i)) continue;
          if (segX(s0, e, u, v) || segDist(e, u, v) < len * 0.45) ok = false;
        }
        if (!ok) break;
      }
      if (!ok || cnt % 2 === 1) continue;
      p.pts = [c.s, ...pts.slice(c.i + 1), ...pts.slice(0, c.i + 1)];
      return e;
    }
  }
  return null;
}

/**
 * Trajectoires de découpe / contournage.
 * opts : comp (rayon de compensation : demi-saignée ou rayon outil), lead (amorçage mm), drillMax (Ø max percé en G81, fraisage)
 * Renvoie { paths: [{pts, hole, lead:[x,y]|null}], drills: [{c:[x,y], d}], warnings: [texte] } dans l'ordre d'exécution :
 * chaque contour est découpé après tous ceux qu'il contient (trous avant le contour extérieur, îlot avant le trou qui l'entoure),
 * pièces et trous enchaînés au plus proche voisin.
 */
export function toolpaths(entities, { comp = 0, lead = 0, drillMax = 0, offset = [0, 0] } = {}) {
  const loops = profileLoops(entities);
  const drills = [], warnings = [];
  const circles = entities.filter((e) => e.type === 'circle' && !e.construction);
  const nodes = loops.map((l) => ({ ...l, paths: [], kids: [] }));
  nodes.forEach((nd) => { if (nd.parent >= 0) nodes[nd.parent].kids.push(nd); });
  let tooSmall = 0;
  for (const l of nodes) {
    if (l.hole && drillMax > 0) {
      const c = circles.find((e) => Math.abs(Math.PI * e.r * e.r - l.area) / l.area < 0.02 && inside(e.c, l.pts));
      if (c && 2 * c.r <= drillMax + 1e-6) { drills.push({ c: [c.c[0] + offset[0], c.c[1] + offset[1]], d: 2 * c.r }); continue; }
    }
    const off = offsetLoop(l.pts, l.hole ? -comp : comp).filter((q) => q.length >= 3 && Math.abs(area(q)) > 1e-4);
    if (!off.length) { tooSmall++; continue; }
    for (const pts of off) {
      // sens : extérieur en sens horaire, trous en sens trigo (fraisage en avalant avec broche M3) ; la chute est à gauche
      let q = pts.map(([x, y]) => [x + offset[0], y + offset[1]]);
      const a = area(q);
      if ((!l.hole && a > 0) || (l.hole && a < 0)) q = q.reverse();
      // point de départ (sans amorce) : le plus proche du bas-gauche
      let k = 0, best = Infinity;
      q.forEach((pp, i) => { const sm = pp[0] + pp[1]; if (sm < best - 1e-9) { best = sm; k = i; } });
      q = [...q.slice(k), ...q.slice(0, k)];
      l.paths.push({ pts: q, hole: l.hole, lead: null });
    }
  }
  if (tooSmall) warnings.push(`${tooSmall} contour(s) plus petit(s) que l'outil / la saignée : non découpé(s)`);
  const all = nodes.flatMap((nd) => nd.paths);
  for (const p of all) p.bb = bbox(p.pts);
  if (lead > 0) {
    let none = 0;
    for (const p of all) { p.lead = placeLead(p, all, lead); if (!p.lead) none++; }
    if (none) warnings.push(`${none} contour(s) sans amorce possible dans la chute : perçage sur le contour`);
  }
  for (const p of all) delete p.bb;
  // ordre d'exécution
  const out = [];
  let cur = [0, 0];
  const startOf = (nd) => { const p = nd.paths[0]; return p ? p.lead || p.pts[0] : (nd.kids[0] ? startOf(nd.kids[0]) : nd.pts[0]); };
  // plus proche voisin : f = point d'arrivée (amorce), g = position en fin de découpe
  const endOf = (nd) => (nd.paths[0] ? nd.paths[0].pts[0] : startOf(nd));
  const nearest = (list, f, g) => {
    const rest = list.slice(), res = [];
    let c = cur;
    while (rest.length) {
      let bi = 0, bd = Infinity;
      rest.forEach((x, i) => { const s = f(x); const d = Math.hypot(s[0] - c[0], s[1] - c[1]); if (d < bd) { bd = d; bi = i; } });
      const x = rest.splice(bi, 1)[0];
      res.push(x);
      c = g(x);
    }
    return res;
  };
  const emit = (nd) => {
    for (const k of nearest(nd.kids, startOf, endOf)) emit(k);
    for (const p of nearest(nd.paths, (p) => p.lead || p.pts[0], (p) => p.pts[0])) { out.push(p); cur = p.pts[0]; }
  };
  for (const r of nearest(nodes.filter((nd) => nd.parent < 0), startOf, endOf)) emit(r);
  return { paths: out, drills, warnings };
}

const n3 = (v) => (Math.round(v * 1000) / 1000).toFixed(3);

/**
 * G-code ISO (LinuxCNC / Mach / GRBL ; G4 P en secondes).
 * o : { process: 'laser'|'plasma'|'oxy'|'mill', feed, on, off, pierce (s), zTravel, zCut (découpe thermique, 0 = Z géré par la machine),
 *       safeZ, depth, stepDown, spindle, plungeFeed, name }
 */
export function gcode(tp, o) {
  const L = [];
  const mill = o.process === 'mill';
  const feed = Math.max(1, o.feed || 0);
  L.push(`(FormaCAD - ${String(o.name || 'programme').replace(/[()]/g, '')})`);
  L.push(`(Procede : ${{ laser: 'Laser', plasma: 'Plasma', oxy: 'Oxycoupage', mill: 'Fraisage 2D' }[o.process]} - unites mm)`);
  L.push('G21 G90 G17 G40 G49 G80');
  let len = 0, rapid = 0, plunge = 0, cur = [0, 0];
  const go = (p) => { rapid += Math.hypot(p[0] - cur[0], p[1] - cur[1]); cur = p; };
  const cut = (p) => { len += Math.hypot(p[0] - cur[0], p[1] - cur[1]); cur = p; };
  const passes = mill ? Math.max(1, Math.ceil(o.depth / Math.max(0.05, o.stepDown) - 1e-9)) : 1;
  if (mill) {
    const pf = Math.max(1, o.plungeFeed || 0);
    L.push(`G0 Z${n3(o.safeZ)}`, `S${Math.round(o.spindle)} M3`);
    for (const d of tp.drills) {
      L.push(`(Percage D${n3(d.d)})`);
      L.push(`G0 X${n3(d.c[0])} Y${n3(d.c[1])}`);
      go(d.c);
      const zr = Math.min(2, o.safeZ);
      L.push(`G98 G81 X${n3(d.c[0])} Y${n3(d.c[1])} Z${n3(-o.depth - 0.5)} R${n3(zr)} F${Math.round(pf)}`, 'G80');
      plunge += zr + o.depth + 0.5;
    }
    for (const p of tp.paths) {
      L.push(`(${p.hole ? 'Contour interieur' : 'Contour exterieur'})`);
      const s = p.pts[0];
      L.push(`G0 X${n3(s[0])} Y${n3(s[1])}`);
      go(s);
      L.push(`G0 Z${n3(Math.min(o.safeZ, 1))}`);
      for (let k = 1; k <= passes; k++) {
        const z = -Math.min(o.depth, (o.depth * k) / passes);
        L.push(`G1 Z${n3(z)} F${Math.round(pf)}`);
        plunge += o.depth / passes + (k === 1 ? Math.min(o.safeZ, 1) : 0);
        for (let i = 1; i <= p.pts.length; i++) { const q = p.pts[i % p.pts.length]; L.push(`G1 X${n3(q[0])} Y${n3(q[1])}${i === 1 ? ' F' + Math.round(feed) : ''}`); cut(q); }
      }
      L.push(`G0 Z${n3(o.safeZ)}`);
    }
    L.push('M5', `G0 Z${n3(o.safeZ)}`, 'G0 X0 Y0', 'M30');
    go([0, 0]);
  } else {
    const zT = o.zTravel > 0 ? o.zTravel : 0, zC = zT ? Math.max(0, Math.min(o.zCut || 0, zT)) : 0;
    if (zT) L.push(`G0 Z${n3(zT)}`);
    for (const p of tp.paths) {
      L.push(`(${p.hole ? 'Contour interieur' : 'Contour exterieur'})`);
      const start = p.lead || p.pts[0];
      L.push(`G0 X${n3(start[0])} Y${n3(start[1])}`);
      go(start);
      if (zT) L.push(`G0 Z${n3(zC)}`);
      L.push(o.on);
      if (o.pierce > 0) L.push(`G4 P${n3(o.pierce)}`);
      if (p.lead) { L.push(`G1 X${n3(p.pts[0][0])} Y${n3(p.pts[0][1])} F${Math.round(feed)}`); cut(p.pts[0]); }
      for (let i = 1; i <= p.pts.length; i++) { const q = p.pts[i % p.pts.length]; L.push(`G1 X${n3(q[0])} Y${n3(q[1])}${i === 1 && !p.lead ? ' F' + Math.round(feed) : ''}`); cut(q); }
      L.push(o.off);
      if (zT) L.push(`G0 Z${n3(zT)}`);
    }
    L.push('G0 X0 Y0', 'M30');
    go([0, 0]);
  }
  // temps : coupe à l'avance programmée, rapides ≈ 10 m/min, plongées, temporisations de perçage
  const t = len / feed + rapid / 10000 + (mill ? plunge / Math.max(1, o.plungeFeed || 0) : tp.paths.length * (o.pierce || 0) / 60);
  return { text: L.join('\n') + '\n', length: len, rapid, minutes: t, pierces: tp.paths.length, drills: tp.drills.length, passes, warnings: tp.warnings || [] };
}

// ------------------------------------------------------------------ imbrication (par rectangles englobants)
/**
 * parts : [{ name, loops:[{pts,hole}], qty }]
 * sheet : { W, H, gap, margin, rotate }
 * Algorithme : rangement en étagères (hauteurs décroissantes), rotation 90° si utile.
 * Renvoie { sheets: [{ items: [{ part, x, y, rot }] }], used (surface pièces), sheetArea, unplaced }
 */
export function nest(parts, opts) {
  // deux stratégies d'orientation (grand côté horizontal / vertical) : on garde la meilleure
  const score = (r) => [r.unplaced.length, r.sheets.length, r.lastTop];
  let best = null;
  for (const tall of opts.rotate === false ? [false] : [false, true]) {
    const r = nestPass(parts, opts, tall);
    if (!best || cmp(score(r), score(best)) < 0) best = r;
  }
  delete best.lastTop;
  return best;
}
const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

function nestPass(parts, { W, H, gap = 5, margin = 10, rotate = true }, tall) {
  const items = [];
  for (const p of parts) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const l of p.loops) for (const [x, y] of l.pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    const area = p.loops.reduce((a, l) => a + (l.hole ? -1 : 1) * Math.abs(area_(l.pts)), 0);
    for (let k = 0; k < p.qty; k++) items.push({ part: p, w: maxX - minX, h: maxY - minY, ox: minX, oy: minY, area });
  }
  const uw = W - 2 * margin, uh = H - 2 * margin;
  const unplaced = [];
  // orientation : la plus grande dimension à l'horizontale si elle tient
  for (const it of items) {
    it.rot = false;
    if (rotate && (tall ? it.w > it.h : it.h > it.w) && it.h <= uw && it.w <= uh) it.rot = true;
    if (rotate && (it.w > uw || it.h > uh) && it.h <= uw && it.w <= uh) it.rot = true;
  }
  const dims = (it) => (it.rot ? [it.h, it.w] : [it.w, it.h]);
  items.sort((a, b) => dims(b)[1] - dims(a)[1] || dims(b)[0] - dims(a)[0]);
  const sheets = [];
  let cur = null;
  const newSheet = () => { cur = { items: [], shelves: [] }; sheets.push(cur); };
  for (const it of items) {
    const [w, h] = dims(it);
    if (w > uw + 1e-6 || h > uh + 1e-6) { unplaced.push(it); continue; }
    let placed = false;
    for (const sh of sheets) {
      for (const s of sh.shelves) {
        // dans une bande existante : orientation qui remplit le mieux la hauteur de la bande (rotation 90° si permise)
        const opts = [[it.rot, w, h]];
        if (rotate) opts.push([!it.rot, h, w]);
        opts.sort((a, b) => b[2] - a[2]);
        const o = opts.find(([, ww, hh]) => hh <= s.h + 1e-6 && s.x + ww <= uw + 1e-6);
        if (o) { sh.items.push({ ...it, rot: o[0], x: margin + s.x, y: margin + s.y }); s.x += o[1] + gap; placed = true; break; }
      }
      if (placed) break;
      const top = sh.shelves.length ? sh.shelves[sh.shelves.length - 1].y + sh.shelves[sh.shelves.length - 1].h + gap : 0;
      if (top + h <= uh + 1e-6) { sh.shelves.push({ y: top, h, x: w + gap }); sh.items.push({ ...it, x: margin, y: margin + top }); placed = true; break; }
    }
    if (!placed) { newSheet(); cur.shelves.push({ y: 0, h, x: w + gap }); cur.items.push({ ...it, x: margin, y: margin }); }
  }
  const used = sheets.reduce((a, s) => a + s.items.reduce((b, i) => b + i.area, 0), 0);
  const last = sheets[sheets.length - 1], ls = last ? last.shelves[last.shelves.length - 1] : null;
  return { sheets, used, sheetArea: W * H, unplaced, lastTop: ls ? ls.y + ls.h : 0 };
}
const area_ = (p) => area(p);

/** Coordonnées d'un contour de pièce imbriquée */
export function placedLoop(item, pts) {
  return pts.map(([x, y]) => {
    const lx = x - item.ox, ly = y - item.oy;
    return item.rot ? [item.x + (item.h - ly), item.y + lx] : [item.x + lx, item.y + ly];
  });
}

export { entityPolyline };

/** Réglages par défaut des procédés (saignée / Ø fraise en mm, avances mm/min, temporisation s, hauteurs Z mm : 0 = gérées par la machine) */
export const CAM_DEFAULTS = {
  laser: { comp: 0.3, feed: 3000, on: 'M3', off: 'M5', pierce: 0.3, lead: 3, zTravel: 0, zCut: 0 },
  plasma: { comp: 1.6, feed: 2500, on: 'M3', off: 'M5', pierce: 0.6, lead: 5, zTravel: 10, zCut: 1.5 },
  oxy: { comp: 2, feed: 500, on: 'M3', off: 'M5', pierce: 15, lead: 8, zTravel: 0, zCut: 0 },
  mill: { comp: 6, feed: 800, spindle: 12000, plungeFeed: 200, safeZ: 5, stepDown: 1.5, drillMax: 0 },
};
