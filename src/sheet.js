// Chaudronnerie / tôlerie : volumes 3D en tôle et leurs développés à plat (fibre neutre)
import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { clean, merge, creased, prism, makeShape, circlePts } from './shapes.js';

const D2R = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- outils géométriques
/** Solide fermé à partir d'anneaux fermés de même nombre de points, reliés cycliquement */
export function ringsSolid(rings) {
  const R = rings.length, n = rings[0].length;
  const pos = [];
  const push = (...vs) => { for (const v of vs) pos.push(v.x, v.y, v.z); };
  for (let r = 0; r < R; r++) {
    const A = rings[r], B = rings[(r + 1) % R];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      push(A[i], A[j], B[j]);
      push(A[i], B[j], B[i]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  orient(g);
  return creased(g, 35);
}

/** Retourne les triangles si le volume signé est négatif (normales vers l'extérieur) */
function orient(g) {
  const p = g.getAttribute('position').array;
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
  }
  if (v < 0) {
    for (let i = 0; i < p.length; i += 9) {
      for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
    }
  }
}

/** Surface réglée (génératrices bas→haut, boucle fermée) épaissie de e de part et d'autre */
function ruledSolid(rulings, e) {
  const n = rulings.length, h = e / 2;
  // normale de la facette entre les génératrices i et i+1 (même sens pour toutes)
  const faceN = (i) => {
    const [B, T] = rulings[i], [Bn, Tn] = rulings[(i + 1) % n];
    const along = Bn.clone().sub(B).add(Tn.clone().sub(T));
    const nn = along.cross(T.clone().add(Tn).sub(B).sub(Bn));
    return nn.lengthSq() > 1e-18 ? nn.normalize() : null;
  };
  const fN = rulings.map((_, i) => faceN(i));
  for (let k = 0; k < n; k++) if (!fN[k]) { for (let j = 1; j < n; j++) { const c = fN[(k - j + n) % n] || fN[(k + j) % n]; if (c) { fN[k] = c.clone(); break; } } }
  // décalage horizontal (les bords restent dans les plans bas et haut) tel que la distance à chaque facette voisine vaille e/2
  const offset = (nL, nR) => {
    const det = nL.x * nR.y - nL.y * nR.x;
    if (Math.abs(det) > 1e-3) {
      const o = V((h * nR.y - h * nL.y) / det, (h * nL.x - h * nR.x) / det, 0);
      if (o.length() < 6 * e) return o; // onglet (pli vif)
    }
    const m = nL.clone().add(nR).normalize();
    const hz = Math.hypot(m.x, m.y);
    if (hz < 0.05) return V(0, 0, h / (m.z || 1)); // surface presque horizontale
    return V(m.x, m.y, 0).normalize().multiplyScalar(h / Math.max(0.2, hz));
  };
  const offs = rulings.map((_, i) => offset(fN[(i - 1 + n) % n], fN[i]));
  // un sommet partagé par plusieurs génératrices (éventail) : côté concave = onglet unique entre la première et la dernière
  // facette (pas de repli), côté convexe = décalage propre à chaque génératrice (arrondi, épaisseur exacte)
  const shared = (k) => {
    const idx = new Map();
    rulings.forEach((r, i) => { if (!idx.has(r[k])) idx.set(r[k], []); idx.get(r[k]).push(i); });
    const plus = offs.slice(), minus = offs.slice();
    for (const [, list] of idx) {
      if (list.length < 2) continue;
      let m, sg = 0;
      if (list.length === n) { // sommet de cône : décalage vertical moyen
        const mz = fN.reduce((a, v) => a + v.z, 0) / n;
        m = V(0, 0, Math.abs(mz) > 0.05 ? h / mz : 0);
      } else {
        m = offset(fN[(list[0] - 1 + n) % n], fN[list[list.length - 1]]);
        const o = 1 - k, P0 = rulings[list[0]][o], P1 = rulings[list[list.length - 1]][o], Pm = rulings[list[list.length >> 1]][o];
        sg = Math.sign(Pm.clone().sub(P0.clone().add(P1).multiplyScalar(0.5)).dot(m));
      }
      for (const i of list) { if (sg <= 0) plus[i] = m; if (sg >= 0) minus[i] = m; }
    }
    return [plus, minus];
  };
  const [pB, mB] = shared(0), [pT, mT] = shared(1);
  const ob = [], ot = [], it = [], ib = [];
  rulings.forEach(([B, T], i) => {
    ob.push(B.clone().add(pB[i])); ot.push(T.clone().add(pT[i]));
    it.push(T.clone().sub(mT[i])); ib.push(B.clone().sub(mB[i]));
  });
  return ringsSolid([ob, ot, it, ib]);
}

/** Déplie une bande de génératrices (surface réglée développable) dans le plan */
function unfoldRulings(rulings) {
  const fb = [], ft = [];
  const place = (pa, pb, da, db, avoid) => {
    const d = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    if (da < 1e-9) return pa.slice();
    if (db < 1e-9) return pb.slice();
    const a = (da * da - db * db + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, da * da - a * a));
    const ux = (pb[0] - pa[0]) / d, uy = (pb[1] - pa[1]) / d;
    const mx = pa[0] + a * ux, my = pa[1] + a * uy;
    const c1 = [mx - h * uy, my + h * ux], c2 = [mx + h * uy, my - h * ux];
    const side = (c) => (pb[0] - pa[0]) * (c[1] - pa[1]) - (pb[1] - pa[1]) * (c[0] - pa[0]);
    if (!avoid) return c2;
    return Math.sign(side(c1)) !== Math.sign(side(avoid)) ? c1 : c2;
  };
  const [B0, T0] = rulings[0];
  fb.push([0, 0]); ft.push([0, B0.distanceTo(T0)]);
  let prevB = null;
  for (let i = 0; i + 1 < rulings.length; i++) {
    const [Bi, Ti] = rulings[i], [Bn, Tn] = rulings[i + 1];
    const tn = place(fb[i], ft[i], Bi.distanceTo(Tn), Ti.distanceTo(Tn), prevB);
    ft.push(tn);
    const bn = Bi.distanceTo(Bn) < 1e-9 ? fb[i].slice() : place(fb[i], tn, Bi.distanceTo(Bn), Tn.distanceTo(Bn), ft[i]);
    fb.push(bn);
    prevB = fb[i];
  }
  return { fb, ft };
}

function dedupePts(pts, tol = 1e-6) {
  const out = [];
  for (const p of pts) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > tol) out.push(p);
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < tol) out.pop();
  return out;
}

function normalizeFlat(entities, texts = []) {
  let minX = Infinity, minY = Infinity;
  const each = (p) => { minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]); };
  for (const e of entities) {
    if (e.type === 'poly') e.pts.forEach(each);
    else if (e.type === 'line') { each(e.a); each(e.b); }
    else if (e.type === 'arc' || e.type === 'circle') each([e.c[0] - e.r, e.c[1] - e.r]);
  }
  const sh = (p) => [p[0] - minX, p[1] - minY];
  for (const e of entities) {
    if (e.type === 'poly') e.pts = e.pts.map(sh);
    else if (e.type === 'line') { e.a = sh(e.a); e.b = sh(e.b); }
    else if (e.c) e.c = sh(e.c);
  }
  for (const t of texts) t.p = sh(t.p);
  return { entities, texts };
}

/** Diamètres moyens (fibre neutre) selon la cote donnée */
function radii(D, e, ref) {
  const o = ref === 'Intérieur' ? D / 2 + e : ref === 'Fibre neutre' ? D / 2 + e / 2 : D / 2;
  return { ro: o, ri: o - e, rm: o - e / 2 };
}

/** Rayons moyens d'un tronc de cône : les diamètres sont cotés dans les plans bas / haut, où la paroi inclinée
 *  d'un angle φ sur la verticale occupe une largeur horizontale e / cos φ (sommet : rayon nul) */
function coneRadii(p) {
  const c = p.H / Math.hypot(p.H, (p.D1 - p.D2) / 2) || 1;
  const k = p.ref === 'Intérieur' ? -1 : p.ref === 'Fibre neutre' ? 0 : 1;
  const rm = (D) => Math.max(0, D / 2 - (k * p.e) / (2 * c));
  return { a: rm(p.D1), b: rm(p.D2), cosPhi: c };
}

/** Retrait extérieur d'un pli (DIN 6935) : cotes à l'intersection des faces extérieures jusqu'à 90° de pli,
 *  à la tangente extérieure au-delà (pli aigu, ourlet) */
export function bendSetback(a, Ri, e) {
  const t = Math.min(Math.abs(a), 180);
  return t <= 90 ? (Ri + e) * Math.tan((t * D2R) / 2) : Ri + e;
}

/** Facteur K (position de la fibre neutre Ri + K·e) d'après DIN 6935 : k = 0,65 + 0,5·log10(r/s), K = k/2, plafonné à 0,5 */
export function dinK(Ri, e) {
  if (!(Ri > 0) || !(e > 0)) return 0.3;
  return Math.max(0, Math.min(0.5, (0.65 + 0.5 * Math.log10(Ri / e)) / 2));
}

const fmt2 = (v) => String(Math.round(v * 100) / 100).replace('.', ',');

const P = (k, label, def, extra = {}) => ({ k, label, def, unit: 'mm', min: 0, ...extra });
const REF = { k: 'ref', label: 'Cotes données à', def: 'Extérieur', options: ['Extérieur', 'Intérieur', 'Fibre neutre'] };
const E = P('e', 'Épaisseur tôle', 3, { min: 0.1 });
const ELBOW_ENDS = { k: 'ends', label: 'Extrémités', def: 'Bouts droits (demi-segments)', options: ['Bouts droits (demi-segments)', 'Segments entiers'] };

// ---------------------------------------------------------------- générateurs
export const SHEET = {
  // ------------------------------------------------------------ tôle pliée
  bent: {
    label: 'Tôle pliée', icon: 'bent',
    params: [
      { k: 'profile', label: 'Profil (long;angle;long…)', def: '40;90;80;90;40', unit: '', text: true },
      P('W', 'Largeur', 200), E, P('Ri', 'Rayon intérieur de pliage', 3), { k: 'K', label: 'Facteur K', def: 0.33, unit: '', min: 0, step: 0.01 },
    ],
    help: 'Longueurs = cotes extérieures (hors-tout) de chaque aile, comme DIN 6935 : jusqu\'à 90° de pli jusqu\'à l\'intersection des faces extérieures, au-delà (pli aigu, ourlet 180°) jusqu\'à la tangente extérieure du pli. Angles en degrés : positif = pli vers le haut, négatif = vers le bas (90 = équerre).',
    parse(p) {
      const v = String(p.profile).replace(/,/g, '.').split(/[;\s]+/).filter(Boolean).map(Number);
      if (v.length < 1 || v.length % 2 === 0 || v.some((x) => !Number.isFinite(x))) throw new Error('Profil invalide : alternez longueur;angle;longueur… (ex. 40;90;80)');
      const L = [], A = [];
      v.forEach((x, i) => (i % 2 ? A : L).push(x));
      const e = p.e, Ri = p.Ri;
      if (A.some((a) => Math.abs(a) > 180)) throw new Error('Angle de pli : entre -180° et 180°');
      if (!(e > 0) || !(Ri >= 0)) throw new Error('Épaisseur et rayon intérieur doivent être positifs');
      const sb = A.map((a) => bendSetback(a, Ri, e));
      const straight = L.map((l, i) => l - (i > 0 ? sb[i - 1] : 0) - (i < A.length ? sb[i] : 0));
      if (straight.some((s) => s < -1e-6)) throw new Error('Aile trop courte pour ce rayon de pliage');
      const ba = A.map((a) => Math.abs(a) * D2R * (Ri + p.K * e));
      return { L, A, straight: straight.map((s) => Math.max(0, s)), ba };
    },
    build(p) {
      const { A, straight } = this.parse(p);
      const Rm = p.Ri + p.e / 2;
      const pts = [];
      let x = 0, y = 0, h = 0;
      const add = () => pts.push([x, y, h]);
      add();
      straight.forEach((s, i) => {
        x += s * Math.cos(h); y += s * Math.sin(h); add();
        if (i < A.length) {
          const a = A[i] * D2R, sg = Math.sign(a) || 1;
          const cx = x - sg * Rm * Math.sin(h), cy = y + sg * Rm * Math.cos(h);
          const n = Math.max(2, Math.ceil(Math.abs(A[i]) / 6));
          const h0 = h;
          for (let k = 1; k <= n; k++) {
            h = h0 + (a * k) / n;
            x = cx + sg * Rm * Math.sin(h); y = cy - sg * Rm * Math.cos(h); add();
          }
        }
      });
      const left = pts.map(([px, py, ph]) => [px - Math.sin(ph) * p.e / 2, py + Math.cos(ph) * p.e / 2]);
      const right = pts.map(([px, py, ph]) => [px + Math.sin(ph) * p.e / 2, py - Math.cos(ph) * p.e / 2]);
      const outline = dedupePts([...left, ...right.reverse()]);
      return prism(makeShape(outline), p.W).rotateX(Math.PI / 2).translate(0, p.W / 2, 0);
    },
    flat(p) {
      const { L, A, straight, ba } = this.parse(p);
      const total = straight.reduce((a, b) => a + b, 0) + ba.reduce((a, b) => a + b, 0);
      const ents = [{ type: 'poly', pts: [[0, 0], [total, 0], [total, p.W], [0, p.W]], closed: true }];
      const texts = [];
      let x = 0;
      straight.forEach((s, i) => {
        x += s;
        if (i < A.length) {
          const xc = x + ba[i] / 2;
          ents.push({ type: 'line', a: [xc, 0], b: [xc, p.W], construction: true, layer: 'PLIAGE' });
          texts.push({ p: [xc + 1, p.W / 2], h: Math.max(2.5, p.W / 40), txt: `Pli ${i + 1} : ${Math.abs(A[i])}° ${A[i] >= 0 ? 'haut' : 'bas'} Ri${p.Ri}`, layer: 'PLIAGE' });
          x += ba[i];
        }
      });
      const info = [
        ['Longueur développée', total], ['Largeur', p.W],
        ...A.map((a, i) => [`Pli ${i + 1} : ${a}° – longueur d'arc (BA)`, ba[i]]),
        ['Somme des cotes extérieures', L.reduce((a, b) => a + b, 0)],
        ...(A.length ? [['Facteur K DIN 6935 pour Ri/e = ' + fmt2(p.Ri / p.e), fmt2(dinK(p.Ri, p.e)) + (Math.abs(dinK(p.Ri, p.e) - p.K) > 0.03 ? ` (saisi : ${fmt2(p.K)})` : '')],
        ['Rayon intérieur conseillé', `Ri ≥ e = ${fmt2(p.e)} mm (acier doux)${p.Ri < p.e ? ' – ATTENTION : Ri < e, risque de criques' : ''}`],
        ['Ouverture de Vé usuelle (≈ 8 × e)', `${fmt2(8 * p.e)} mm`]] : []),
      ];
      return { entities: ents, texts, info };
    },
  },

  // ------------------------------------------------------------ virole
  shell: {
    label: 'Virole', icon: 'tube',
    params: [P('D', 'Diamètre', 300), REF, E, P('H', 'Hauteur', 400)],
    build(p) {
      const { ro, ri } = radii(p.D, p.e, p.ref);
      return prism(makeShape(circlePts(ro, 96), [circlePts(ri, 96)]), p.H);
    },
    flat(p) {
      const { rm } = radii(p.D, p.e, p.ref);
      const L = 2 * Math.PI * rm;
      return { entities: [{ type: 'poly', pts: [[0, 0], [L, 0], [L, p.H], [0, p.H]], closed: true }], texts: [], info: [['Longueur développée (π × Dm)', L], ['Hauteur', p.H], ['Diamètre moyen', 2 * rm]] };
    },
  },

  // ------------------------------------------------------------ tronc de cône
  cone: {
    label: 'Tronc de cône', icon: 'cone',
    params: [P('D1', 'Diamètre bas', 400), P('D2', 'Diamètre haut', 200), REF, E, P('H', 'Hauteur', 250), P('ex', 'Excentration (cône oblique)', 0, { min: -1e6 })],
    rulings(p, n = 144) {
      const { a, b } = coneRadii(p);
      const r = [], apex = b < 1e-9 ? V(p.ex, 0, p.H) : null; // cône complet : sommet unique
      for (let i = 0; i < n; i++) {
        const t = -Math.PI / 2 + (i / n) * Math.PI * 2;
        r.push([V(a * Math.cos(t), a * Math.sin(t), 0), apex || V(p.ex + b * Math.cos(t), b * Math.sin(t), p.H)]);
      }
      return r;
    },
    build(p) { return ruledSolid(this.rulings(p), p.e); },
    flat(p) {
      const { a, b } = coneRadii(p);
      if (Math.abs(p.ex) < 1e-9 && Math.abs(a - b) > 1e-6) {
        // cône droit : secteur d'anneau exact (arcs)
        const g = Math.hypot(p.H, a - b);
        const big = Math.max(a, b), small = Math.min(a, b);
        const L1 = (big * g) / (big - small), L2 = L1 - g;
        const th = (2 * Math.PI * big) / L1 / D2R;
        if (th >= 359.9) throw new Error('Cône trop plat : le développé dépasse un tour, faites-le en 2 parties');
        const a0 = 90 - th / 2, a1 = 90 + th / 2;
        const pt = (R, ang) => [R * Math.cos(ang * D2R), R * Math.sin(ang * D2R)];
        const ents = [
          { type: 'arc', c: [0, 0], r: L1, a0, a1 },
          { type: 'line', a: pt(L1, a1), b: pt(L2, a1) },
          { type: 'line', a: pt(L2, a0), b: pt(L1, a0) },
        ];
        if (L2 > 1e-6) ents.push({ type: 'arc', c: [0, 0], r: L2, a0, a1 });
        return { ...normalizeFlat(ents), info: [['Rayon extérieur du développé', L1], ['Rayon intérieur du développé', L2], ['Angle du secteur (°)', th],
          ['Corde du secteur (traçage)', 2 * L1 * Math.sin((th * D2R) / 2)], ['Génératrice', g], ['Diamètres moyens (fibre neutre)', `Ø${fmt2(2 * a)} / Ø${fmt2(2 * b)} mm`]] };
      }
      const r = this.rulings(p);
      r.push(r[0]);
      const { fb, ft } = unfoldRulings(r);
      const pts = dedupePts([...fb, ...ft.slice().reverse()]);
      return { ...normalizeFlat([{ type: 'poly', pts, closed: true }]), info: [['Génératrice la plus longue', Math.max(...r.map(([B, T]) => B.distanceTo(T)))], ['Génératrice la plus courte', Math.min(...r.map(([B, T]) => B.distanceTo(T)))]] };
    },
  },

  // ------------------------------------------------------------ coude segmenté
  elbow: {
    label: 'Coude segmenté', icon: 'elbow',
    params: [P('D', 'Diamètre', 200), REF, E, P('R', 'Rayon de cintrage (axe)', 300), P('A', 'Angle total', 90, { unit: '°' }),
      { k: 'N', label: 'Nombre de segments (viroles)', def: 4, min: 1, step: 1, unit: '' }, ELBOW_ENDS],
    help: 'Bouts droits : 2 demi-segments aux extrémités, coupées d\'équerre pour se raccorder à un tube droit (4 segments à 90° = 2 demis de 15° + 2 entiers de 30°). Segments entiers : tous identiques, extrémités coupées en biais.',
    build(p) { return elbowSolid(p, 72); },
    flat(p) {
      const { rm } = radii(p.D, p.e, p.ref);
      const { N, half, al } = elbowPieces(p), g = al / 2;
      const n = 144;
      const piece = (hTop, hBot, x0) => {
        const top = [], bot = [];
        for (let i = 0; i <= n; i++) {
          const f = (i / n) * Math.PI * 2, c = p.R + rm * Math.cos(f);
          top.push([x0 + rm * f, c * hTop]); bot.push([x0 + rm * f, -c * hBot]);
        }
        return { type: 'poly', pts: dedupePts([...bot, ...top.reverse()]), closed: true };
      };
      const t = Math.tan(g), L = 2 * Math.PI * rm, ents = [], texts = [];
      const full = N - (half ? 2 : 0);
      if (full > 0) { ents.push(piece(t, t, 0)); texts.push({ p: [0, -(p.R + rm) * t - 12], h: 6, txt: `SEGMENT ENTIER x${full}` }); }
      if (half) {
        const x0 = full > 0 ? L + 40 : 0;
        ents.push(piece(t, 0, x0));
        texts.push({ p: [x0, -12], h: 6, txt: 'DEMI-SEGMENT x2 (bout droit en bas)' });
      }
      const info = [
        ['Découpe', half ? `${full > 0 ? full + ' segment(s) entier(s) + ' : ''}2 demi-segments` : `${N} segments identiques`],
        ['Angle de coupe entre segments (°)', (al / D2R)],
        ['Longueur développée (π × Dm)', L],
        ['Génératrice extrados (segment entier)', 2 * (p.R + rm) * t], ['Génératrice intrados (segment entier)', 2 * (p.R - rm) * t],
        ['Nombre de soudures circulaires (entre segments)', N - 1],
        ['Surface de tôle, tous segments', `${fmt2((2 * Math.PI * rm * 2 * p.R * t * (half ? N - 1 : N)) / 1e6)} m² (fibre neutre)`],
      ];
      return { ...normalizeFlat(ents, texts), info };
    },
  },

  // ------------------------------------------------------------ piquage
  branch: {
    label: 'Piquage', icon: 'branch',
    params: [P('Dp', 'Ø tube principal', 300), P('Lp', 'Longueur tube principal', 600), P('d', 'Ø piquage', 150), REF, E,
      P('H', 'Hauteur piquage / axe principal', 300), P('ex', 'Excentration', 0, { min: -1e6 }), P('al', 'Angle piquage / tube principal', 90, { unit: '°', min: 10 })],
    help: 'Piquage posé sur le tube principal (coupe sur le Ø extérieur du tube principal, trou au Ø intérieur du piquage). Angle 90° = piquage d\'équerre ; H = hauteur du centre de l\'extrémité du piquage au-dessus de l\'axe principal.',
    dims(p) {
      const M = radii(p.Dp, p.e, p.ref), b = radii(p.d, p.e, p.ref);
      const al = (p.al ?? 90) * D2R;
      if (!(al >= 10 * D2R && al <= 170 * D2R)) throw new Error('Angle du piquage : entre 10° et 170°');
      if (Math.abs(p.ex) + b.ro > M.ro + 1e-6) throw new Error('Le piquage déborde du tube principal (diamètre + excentration trop grands)');
      const sa = Math.sin(al), ca = Math.cos(al);
      if (p.H <= M.ro + b.ro * Math.abs(ca) + 1e-6) throw new Error('La hauteur du piquage doit dépasser le dessus du tube principal');
      // repère du piquage : axe d, normales n1 (dans le plan XZ) et Y ; origine sur l'axe principal, décalée de ex en Y
      const d = V(-ca, 0, sa), n1 = V(sa, 0, ca), Y = V(0, 1, 0), O = V(0, p.ex, 0);
      const S = p.H / sa; // abscisse de l'extrémité du piquage le long de son axe
      // abscisse sur l'axe du piquage où la génératrice (rayon rho, angle f) coupe le Ø extérieur du tube principal
      const sCut = (rho, f) => {
        const y = p.ex + rho * Math.sin(f);
        return (Math.sqrt(Math.max(0, M.ro * M.ro - y * y)) - rho * Math.cos(f) * ca) / sa;
      };
      const at = (rho, f, s) => O.clone().addScaledVector(d, s).addScaledVector(n1, rho * Math.cos(f)).addScaledVector(Y, rho * Math.sin(f));
      return { M, b, sa, ca, d, n1, Y, O, S, sCut, at };
    },
    build(p) {
      const { M, b, S, sCut, at, n1, Y, d, O } = this.dims(p);
      const n = 96, rings = [[], [], [], []];
      for (let i = 0; i < n; i++) {
        const f = (i / n) * Math.PI * 2;
        for (const [k, rho, top] of [[0, b.ro, false], [1, b.ro, true], [2, b.ri, true], [3, b.ri, false]]) rings[k].push(at(rho, f, top ? S : sCut(rho, f)));
      }
      const br = ringsSolid(rings);
      const main = clean(prism(makeShape(circlePts(M.ro, 96), [circlePts(M.ri, 96)]), p.Lp).translate(0, 0, -p.Lp / 2).rotateY(Math.PI / 2));
      const tool = clean(prism(makeShape(circlePts(b.ri, 64)), S).applyMatrix4(new THREE.Matrix4().makeBasis(n1, Y, d).setPosition(O)));
      let g = main;
      try {
        const ev = new Evaluator(); ev.attributes = ['position', 'normal']; ev.useGroups = false;
        const A = new Brush(main), B = new Brush(tool);
        A.updateMatrixWorld(); B.updateMatrixWorld();
        g = clean(ev.evaluate(A, B, SUBTRACTION).geometry);
      } catch { /* trou non calculé */ }
      return merge([g, br]);
    },
    flat(p) {
      const { M, b, S, sCut, ca, sa } = this.dims(p);
      const n = 144, cut = [];
      for (let i = 0; i <= n; i++) {
        const f = (i / n) * Math.PI * 2;
        cut.push([b.rm * f, sCut(b.rm, f)]);
      }
      const Lb = 2 * Math.PI * b.rm;
      const minS = Math.min(...cut.map((q) => q[1])), maxS = Math.max(...cut.map((q) => q[1]));
      const brEnt = { type: 'poly', pts: dedupePts([...cut, [Lb, S], [0, S]]).map((q) => [q[0], q[1] - minS]), closed: true };
      // tube principal développé (fibre neutre) avec le trou au Ø intérieur du piquage
      const W = 2 * Math.PI * M.rm, ox = Lb + 40;
      const hole = [];
      for (let i = 0; i < n; i++) {
        const f = (i / n) * Math.PI * 2, y = p.ex + b.ri * Math.sin(f);
        const x = -sCut(b.ri, f) * ca + b.ri * Math.cos(f) * sa;
        hole.push([ox + p.Lp / 2 + x, W / 2 + M.rm * Math.asin(Math.max(-1, Math.min(1, y / M.ro)))]);
      }
      if (hole.some((q) => q[0] < ox || q[0] > ox + p.Lp)) throw new Error('Le trou du piquage dépasse la longueur du tube principal');
      const ents = [brEnt,
        { type: 'poly', pts: [[ox, 0], [ox + p.Lp, 0], [ox + p.Lp, W], [ox, W]], closed: true },
        { type: 'poly', pts: hole, closed: true },
        { type: 'line', a: [ox, W / 2], b: [ox + p.Lp, W / 2], construction: true, layer: 'AXE' }];
      const texts = [{ p: [0, -12], h: 6, txt: 'PIQUAGE' }, { p: [ox, -12], h: 6, txt: 'TUBE PRINCIPAL (génératrice du dessus en pointillé)' }];
      return { entities: ents, texts, info: [['Piquage : longueur développée (π × Dm)', Lb], ['Piquage : génératrice la plus longue', S - minS], ['Piquage : génératrice la plus courte', S - maxS],
        ['Tube principal : développé (π × Dm)', W], ['Tube principal : longueur', p.Lp]] };
    },
  },

  // ------------------------------------------------------------ transitions
  transition: {
    label: 'Transition carré-rond', icon: 'hopper',
    params: [P('a', 'Rectangle bas : longueur (X)', 400), P('b', 'Rectangle bas : largeur (Y)', 300), { k: 'top', label: 'Forme du haut', def: 'Rond', options: ['Rond', 'Rectangle'] },
      P('D', 'Ø haut (si rond)', 200), P('c', 'Rect. haut : longueur (si rect.)', 150), P('d2', 'Rect. haut : largeur (si rect.)', 100),
      P('H', 'Hauteur', 300), P('ex', 'Décalage du haut en X', 0, { min: -1e6 }), P('ey', 'Décalage du haut en Y', 0, { min: -1e6 }), E],
    help: 'Cotes à la fibre neutre (milieu de l\'épaisseur). Les lignes de pliage / roulage sont sur le calque PLIAGE.',
    rulings(p, nArc = 12) {
      const a = p.a / 2, b = p.b / 2;
      const C = [V(a, b, 0), V(-a, b, 0), V(-a, -b, 0), V(a, -b, 0)];
      const M = V(a, 0, 0);
      const r = [];
      if (p.top === 'Rectangle') {
        const c = p.c / 2, d = p.d2 / 2;
        const T = [V(c, d, p.H), V(-c, d, p.H), V(-c, -d, p.H), V(c, -d, p.H)].map((v) => v.add(V(p.ex, p.ey, 0)));
        r.push([M, V(p.ex + c, p.ey, p.H)]);
        for (let k = 0; k < 4; k++) r.push([C[k], T[k]]);
        r.push([M, V(p.ex + c, p.ey, p.H)]);
        return { r, folds: [1, 2, 3, 4] };
      }
      const R = p.D / 2;
      const c = (t) => V(p.ex + R * Math.cos(t), p.ey + R * Math.sin(t), p.H);
      r.push([M, c(0)]);
      const folds = [];
      for (let k = 0; k < 4; k++) {
        for (let j = 0; j <= nArc; j++) {
          if (j === 0 || j === nArc) folds.push(r.length);
          r.push([C[k], c(((k + j / nArc) * Math.PI) / 2)]);
        }
      }
      r.push([M, c(Math.PI * 2)]);
      return { r, folds };
    },
    build(p) {
      const { r } = this.rulings(p);
      return ruledSolid(r.slice(0, -1), p.e);
    },
    flat(p) {
      const { r, folds } = this.rulings(p, 24);
      const { fb, ft } = unfoldRulings(r);
      const pts = dedupePts([...fb, ...ft.slice().reverse()]);
      const ents = [{ type: 'poly', pts, closed: true }];
      for (const i of folds) ents.push({ type: 'line', a: fb[i], b: ft[i], construction: true, layer: 'PLIAGE' });
      const lens = r.map(([B, T]) => B.distanceTo(T));
      return { ...normalizeFlat(ents), info: [['Génératrice la plus longue', Math.max(...lens)], ['Génératrice la plus courte', Math.min(...lens)], ['Joint de soudure', 'au milieu du côté X+']] };
    },
  },
};

/** Découpage du coude : N viroles, avec ou sans demi-segments d'extrémité ; al = angle d'un segment entier */
function elbowPieces(p) {
  const half = p.ends !== 'Segments entiers';
  let N = Math.max(1, Math.round(p.N));
  if (half && N < 2) N = 2;
  if (!(p.A > 0 && p.A <= 360)) throw new Error('Angle total du coude : entre 0 et 360°');
  const al = (p.A / (half ? N - 1 : N)) * D2R;
  if (al >= Math.PI * 0.999) throw new Error('Angle par segment trop grand : augmentez le nombre de segments');
  // pièces : [angle où l'axe du segment est tangent au cercle de cintrage, plan de coupe début, plan de coupe fin]
  const pcs = [];
  if (half) {
    pcs.push([0, 0, al / 2]);
    for (let k = 0; k < N - 2; k++) pcs.push([al / 2 + (k + 0.5) * al, al / 2 + k * al, al / 2 + (k + 1) * al]);
    pcs.push([p.A * D2R, p.A * D2R - al / 2, p.A * D2R]);
  } else for (let k = 0; k < N; k++) pcs.push([(k + 0.5) * al, k * al, (k + 1) * al]);
  return { N, half, al, pcs };
}

/** Coude segmenté (ou lisse si N grand) : axe dans le plan XY, centre de cintrage à l'origine */
export function elbowSolid(p, n = 72) {
  const { ro, ri } = radii(p.D, p.e, p.ref);
  if (p.R <= ro) throw new Error('Le rayon de cintrage doit être supérieur au rayon du tube');
  const { pcs } = elbowPieces(p);
  const parts = [];
  for (const [th, c0, c1] of pcs) {
    const Mx = p.R * Math.cos(th), My = p.R * Math.sin(th);
    const T = V(-Math.sin(th), Math.cos(th), 0), Nr = V(Math.cos(th), Math.sin(th), 0), Z = V(0, 0, 1);
    const t0 = Math.tan(c0 - th), t1 = Math.tan(c1 - th);
    const rings = [[], [], [], []];
    for (let i = 0; i < n; i++) {
      const f = (i / n) * Math.PI * 2;
      for (const [idx, rho, tt] of [[0, ro, t0], [1, ro, t1], [2, ri, t1], [3, ri, t0]]) {
        const t = (p.R + rho * Math.cos(f)) * tt;
        rings[idx].push(V(Mx, My, 0).addScaledVector(Nr, rho * Math.cos(f)).addScaledVector(Z, rho * Math.sin(f)).addScaledVector(T, t));
      }
    }
    parts.push(ringsSolid(rings));
  }
  // posé : départ du coude centré sur l'origine, tube vertical au départ
  return merge(parts).translate(-p.R, 0, 0).rotateX(Math.PI / 2);
}

export const SHEET_DEFAULTS = (kind) => ({ kind, ...Object.fromEntries(SHEET[kind].params.map((q) => [q.k, q.def])) });

/** Anciens documents : le coude sans « ends » était en segments entiers (géométrie conservée) */
function migrate(p) {
  if (p.kind === 'elbow' && p.ends == null) p.ends = 'Segments entiers';
  return p;
}

export function buildSheet(p) {
  const def = SHEET[p.kind];
  if (!def) return null;
  migrate(p);
  return clean(def.build(p));
}

export function sheetLabel(p) {
  const d = SHEET[p.kind];
  if (!d) return 'Tôle';
  switch (p.kind) {
    case 'bent': return `Tôle pliée ép.${p.e}`;
    case 'shell': return `Virole Ø${p.D} H${p.H}`;
    case 'cone': return `Tronc de cône Ø${p.D1}/Ø${p.D2}`;
    case 'elbow': return `Coude ${p.A}° Ø${p.D} (${p.N} seg.)`;
    case 'branch': return `Piquage Ø${p.d} sur Ø${p.Dp}`;
    case 'transition': return p.top === 'Rectangle' ? `Trémie ${p.a}x${p.b} → ${p.c}x${p.d2}` : `Carré-rond ${p.a}x${p.b} → Ø${p.D}`;
  }
  return d.label;
}

/** Développé : { entities (format esquisse), texts, info, area } */
export function sheetFlat(p) {
  migrate(p);
  const f = SHEET[p.kind].flat(p);
  return f;
}
