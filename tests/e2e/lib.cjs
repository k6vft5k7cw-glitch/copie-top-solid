// Outils communs de la suite de tests navigateur FormaCAD (Playwright, CommonJS)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const APP = path.join(ROOT, 'release', 'FormaCAD.html');
const APP_URL = 'file://' + APP;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'formacad-e2e-'));

/** Trouve Playwright : module local, NODE_PATH, puis installation globale (npm root -g) */
function loadPlaywright() {
  try { return require('playwright'); } catch { /* suite */ }
  try {
    const g = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return require(path.join(g, 'playwright'));
  } catch { /* suite */ }
  throw new Error('Playwright introuvable : installez-le (npm i -D playwright && npx playwright install chromium)');
}

// ------------------------------------------------------------------ validation des fichiers
/** Valide un DXF avec ezdxf (Python). Renvoie { ok, n, types, layers } ou { skipped } si ezdxf est absent. */
function checkDxf(file) {
  const py = `
import sys, json, ezdxf
from ezdxf import recover
doc, aud = recover.readfile(sys.argv[1])
msp = doc.modelspace()
types = {}
for e in msp: types[e.dxftype()] = types.get(e.dxftype(), 0) + 1
print(json.dumps({"n": len(msp), "types": types, "layers": [l.dxf.name for l in doc.layers], "errors": len(aud.errors)}))
`;
  try {
    const out = execFileSync('python3', ['-c', py, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const r = JSON.parse(out.trim().split('\n').pop());
    return { ok: r.errors === 0 && r.n > 0, ...r };
  } catch (e) {
    const msg = String(e.stderr || e.message);
    if (/No module named|not found|ENOENT/.test(msg)) return { skipped: true, ok: true, n: 0, types: {}, layers: [] };
    return { ok: false, error: msg.slice(-400), n: 0, types: {}, layers: [] };
  }
}

/** Relit un STEP avec occt-import-js (Node) : { ok, meshes, triangles } ou { skipped } */
let occtP = null;
async function checkStep(file) {
  const mod = path.join(ROOT, 'node_modules', 'occt-import-js', 'dist', 'occt-import-js.js');
  if (!fs.existsSync(mod)) return { skipped: true, ok: true };
  if (!occtP) occtP = require(mod)();
  const occt = await occtP;
  const r = occt.ReadStepFile(new Uint8Array(fs.readFileSync(file)), null);
  const tris = r.success ? r.meshes.reduce((a, m) => a + m.index.array.length / 3, 0) : 0;
  return { ok: r.success && r.meshes.length > 0 && tris > 0, meshes: r.success ? r.meshes.length : 0, triangles: tris };
}

// ------------------------------------------------------------------ page
/** Ouvre une nouvelle page FormaCAD propre (stockage vide). Les erreurs JS sont collectées dans page.errors. */
async function openApp(browser, ctxOpts = {}) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, ...ctxOpts });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push('pageerror : ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|net::ERR_|Failed to load resource/.test(m.text())) page.errors.push('console : ' + m.text()); });
  page.on('dialog', (d) => d.accept().catch(() => {})); // confirm() « remplacer le projet ? » etc.
  page.on('popup', (p) => p.close().catch(() => {})); // fenêtres d'impression
  await page.goto(APP_URL);
  await page.waitForFunction(() => window.app && window.app.viewer && document.querySelector('#ribbon .rbtn'));
  page.closeAll = () => context.close();
  return page;
}

/** Remet l'application à zéro (projet vide, mode normal) */
async function reset(page) {
  await page.evaluate(() => {
    const a = window.app;
    if (a.palette) a.palette.remove(), (a.palette = null);
    a.closeMenu();
    a.closeModal();
    if (a.mode !== 'normal') a.cancelMode();
    if (a.explode) { a.explode = 0; document.querySelector('#explodebar')?.remove(); }
    a.isolate = null;
    a.model.reset(); a.model.blobs.clear(); a.model.cache.clear();
    a.selection = []; a.undoStack = []; a.redoStack = []; a.docName = 'Sans titre';
    a.commit(false); a.tab = 'create'; a.refresh(); a.setStdView('iso');
    document.querySelector('#ai-panel')?.remove();
  });
}

/** Rectangle du canevas 3D */
const canvasBox = (page) => page.evaluate(() => app.viewer.renderer.domElement.getBoundingClientRect().toJSON());

/** Clic dans la vue 3D à une position relative (0..1) du canevas */
async function clickView(page, fx = 0.5, fy = 0.5, opts = {}) {
  const r = await canvasBox(page);
  const x = r.left + r.width * fx, y = r.top + r.height * fy;
  await clickAt(page, { x, y }, opts);
  return { x, y };
}

/** Position écran d'un point du monde [x,y,z] */
const toScreen = (page, p) => page.evaluate((p) => { const s = app.viewer.toScreen(new app.viewer.camera.position.constructor(...p)); return { x: s.x, y: s.y }; }, p);

/** Position écran d'un point local [x,y] de l'esquisse en cours */
const sketchToScreen = (page, p) => page.evaluate((p) => { const s = app.viewer.toScreen(app.editor.toWorld(p)); return { x: s.x, y: s.y }; }, p);

async function clickAt(page, { x, y }, opts = {}) {
  const { modifiers = [], ...o } = opts; // page.mouse.click ignore les touches de modification
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.move(x - 2, y - 2);
  await page.mouse.move(x, y);
  await page.mouse.click(x, y, o);
  for (const m of modifiers) await page.keyboard.up(m);
}

/**
 * Clic sur un bouton d'interface (attend qu'il soit visible puis déclenche « click »).
 * Les vrais clics souris de Playwright coûtent ~1 s chacun avec le rendu WebGL logiciel :
 * on les réserve à la vue 3D (clickView / clickAt).
 */
async function press(page, selector, init) {
  const l = typeof selector === 'string' ? page.locator(selector).first() : selector;
  await l.waitFor({ state: 'visible', timeout: 15000 });
  await l.dispatchEvent('click', init);
}

/** Bouton du ruban par son libellé (texte exact du <span>) */
async function ribbon(page, label, tab) {
  if (tab) await press(page, `#tabs button[data-tab="${tab}"]`);
  const b = page.locator('#ribbon .rbtn', { has: page.locator('span', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) }).first();
  await press(page, b);
}

/** Déclenche une action qui télécharge un fichier ; renvoie le chemin enregistré dans le dossier temporaire */
async function download(page, action, timeout = 30000) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout }), action()]);
  const f = path.join(TMP, `${Date.now().toString(36)}_${dl.suggestedFilename()}`);
  await dl.saveAs(f);
  return f;
}

/** Attend la fin d'un placement en cliquant au centre de la vue puis Échap */
async function placeAtCenter(page, fx = 0.5, fy = 0.5) {
  await page.waitForFunction(() => app.mode === 'place');
  const n = await page.evaluate(() => app.model.objects.length);
  await clickView(page, fx, fy);
  await page.waitForFunction((n) => app.model.objects.length > n, n);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => app.mode === 'normal');
  return page.evaluate(() => app.model.objects[app.model.objects.length - 1]);
}

/** Toasts affichés (texte) */
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('#toast > div')].map((d) => d.textContent));

function assert(cond, msg) { if (!cond) throw new Error(msg); }

module.exports = { press, ROOT, APP, APP_URL, TMP, loadPlaywright, checkDxf, checkStep, openApp, reset, canvasBox, clickView, toScreen, sketchToScreen, clickAt, ribbon, download, placeAtCenter, toasts, assert };

/** Remplit un champ (input) puis valide par Entrée (déclenche « change ») */
async function setField(page, selector, value) {
  const i = page.locator(selector).first();
  await i.fill(String(value));
  await i.press('Enter');
}

/** Volume (mm³) de la géométrie finale d'un objet */
const volumeOf = (page, id) => page.evaluate((id) => { const M = app.model; return M.constructor.volume(M.finalGeometry(M.get(id)).geom); }, id);

/** Boîte englobante monde d'un objet { min:[], max:[] } */
const bboxOf = (page, id) => page.evaluate((id) => {
  const M = app.model, o = M.get(id), g = M.finalGeometry(o).geom.clone().applyMatrix4(M.worldMatrix(o));
  g.computeBoundingBox(); const b = g.boundingBox; return { min: b.min.toArray(), max: b.max.toArray() };
}, id);

const close = (a, b, rel = 0.02) => Math.abs(a - b) <= Math.abs(b) * rel + 1e-6;

module.exports.setField = setField;
module.exports.volumeOf = volumeOf;
module.exports.bboxOf = bboxOf;
module.exports.close = close;
