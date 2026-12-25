// Téléphone (iPhone 13, écran tactile) : mise en page, toucher pour sélectionner, catalogue,
// saisie de cote en esquisse, appui long → menu contextuel
'use strict';

/** Toucher bref (CDP) à une position écran */
async function tap(page, { x, y }) { await page.touchscreen.tap(x, y); }

/** Appui long (touchStart, attente, touchEnd) via le protocole Chrome */
async function longPress(page, { x, y }, ms = 800) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Élément visible, dans l'écran, et non recouvert à son centre */
const reachable = (page, sel) => page.evaluate((sel) => {
  const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent !== null);
  if (!e) return 'introuvable';
  e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // barre défilante acceptée
  const r = e.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return 'taille nulle';
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return `hors écran (${Math.round(cx)}, ${Math.round(cy)})`;
  const top = document.elementFromPoint(cx, cy);
  return top === e || e.contains(top) ? 'ok' : 'recouvert par ' + (top?.id || top?.className || top?.tagName);
}, sel);

module.exports = {
  name: 'Téléphone (iPhone 13)',
  async run(t) {
    const { L } = t;
    const { devices } = L.loadPlaywright();
    const page = await t.openApp({ ...devices['iPhone 13'] });
    const desktop = t.usePage(page); // les contrôles de ce domaine suivent la page tactile

    try {
      await t.check('démarrage sans erreur, sans défilement horizontal', async () => {
        L.assert(!page.errors.length, page.errors.join(' | '));
        const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, touch: navigator.maxTouchPoints }));
        L.assert(r.touch > 0, 'écran tactile non émulé');
        L.assert(r.sw <= r.iw + 1, `la page déborde en largeur (${r.sw} px pour un écran de ${r.iw} px)`);
      });

      await t.check('vue 3D utilisable (au moins 60 % de la largeur et 35 % de la hauteur)', async () => {
        const r = await page.evaluate(() => { const b = app.viewer.renderer.domElement.getBoundingClientRect(); return { w: b.width, h: b.height, iw: innerWidth, ih: innerHeight, top: b.top }; });
        L.assert(r.w >= r.iw * 0.6 && r.h >= r.ih * 0.35, `vue 3D trop petite : ${Math.round(r.w)}×${Math.round(r.h)} sur un écran ${r.iw}×${r.ih}`);
      });

      await t.check('boutons essentiels atteignables (onglets, ruban, « Voir un exemple »)', async () => {
        const errs = [];
        for (const sel of ['#tabs button[data-tab="create"]', '#tabs button[data-tab="export"]', '#ribbon .rbtn', '#welcome button']) {
          const r = await reachable(page, sel);
          if (r !== 'ok') errs.push(`${sel} : ${r}`);
        }
        L.assert(!errs.length, errs.join(' ; '));
      });

      await t.check('toucher une pièce pour la sélectionner', async () => {
        await tap(page, await page.locator('#welcome button:has-text("Voir un exemple")').boundingBox().then((b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })));
        await page.waitForFunction(() => app.model.objects.length === 14);
        const p = await page.evaluate(() => app.model.objects.find((o) => o.name === 'Platine').id);
        const s = await L.toScreen(page, [-55, -30, 20]);
        await tap(page, s);
        await page.waitForTimeout(300);
        const sel = await page.evaluate(() => app.selection);
        L.assert(sel.length === 1 && sel[0] === p, 'sélection après toucher : ' + JSON.stringify(sel) + ' (point ' + JSON.stringify(s) + ')');
      });

      await t.check('catalogue au doigt : chercher, toucher une taille, poser', async () => {
        await L.reset(page);
        const tabSel = '#mobnav button[data-sheet="lib"]';
        const r = await reachable(page, tabSel);
        L.assert(r === 'ok', 'onglet Catalogue : ' + r);
        await page.tap(tabSel);
        await page.fill('#libsearch', '6204');
        const chip = page.locator('#liblist .chip', { hasText: /^6204$/ }).first();
        await chip.waitFor({ state: 'visible' });
        const rc = await reachable(page, '#liblist .chip');
        L.assert(rc === 'ok', 'taille du catalogue non touchable : ' + rc);
        await chip.tap({ timeout: 8000 });
        await page.waitForFunction(() => app.mode === 'place');
        const box = await L.canvasBox(page);
        const n = await page.evaluate(() => app.model.objects.length);
        await tap(page, { x: box.left + box.width * 0.5, y: box.top + box.height * 0.5 });
        await page.waitForFunction((n) => app.model.objects.length > n, n, { timeout: 5000 }).catch(() => { throw new Error('toucher dans la vue ne pose pas le composant'); });
      });

      await t.check('esquisse au doigt : rectangle par deux touchers puis saisie d\'une cote', async () => {
        await L.reset(page);
        await page.evaluate(() => app.createSketch(new (app.viewer.camera.position.constructor)(1, 0, 0), new (app.viewer.camera.position.constructor)(0, 1, 0), new (app.viewer.camera.position.constructor)(0, 0, 1), new (app.viewer.camera.position.constructor)(), null, 'Esquisse'));
        await page.waitForFunction(() => app.mode === 'sketch');
        const rb = page.locator('#ribbon .rbtn', { has: page.locator('span', { hasText: /^Rectangle$/ }) }).first();
        await rb.tap();
        L.assert(await page.evaluate(() => app.editor.tool === 'rect'), 'outil rectangle non activé au toucher');
        await tap(page, await L.sketchToScreen(page, [-40, -20]));
        await tap(page, await L.sketchToScreen(page, [40, 20]));
        const e = await page.evaluate(() => app.editor.entities[0]);
        L.assert(e && e.type === 'rect' && Math.abs(Math.abs(e.w) - 80) < 6, 'rectangle au toucher : ' + JSON.stringify(e));
        // les cotes se modifient avec l'outil Sélection (pendant un tracé elles ne captent pas les touchers)
        await page.locator('#ribbon .rbtn', { has: page.locator('span', { hasText: /^Sélection$/ }) }).first().tap();
        const dim = page.locator('#skdims .skdim').first();
        await dim.tap();
        const inp = page.locator('#skdims input.skdim-in');
        await inp.waitFor({ state: 'visible', timeout: 3000 });
        const mode = await inp.getAttribute('inputmode');
        await inp.fill('100');
        await inp.press('Enter');
        await page.waitForFunction(() => { const e = app.editor.entities[0]; return Math.abs(Math.abs(e.w) - 100) < 1e-6 || Math.abs(Math.abs(e.h) - 100) < 1e-6; });
        L.assert(mode === 'decimal', 'le champ de cote n\'ouvre pas le clavier numérique (inputmode="' + mode + '")');
      });

      await t.check('appui long dans la vue → menu contextuel', async () => {
        await page.evaluate(() => { if (app.mode !== 'normal') app.cancelMode(); app.loadExample(); });
        const s = await L.toScreen(page, [-55, -30, 20]);
        await longPress(page, s);
        await page.waitForSelector('.ctxmenu', { timeout: 3000 }).catch(() => { throw new Error('aucun menu après un appui long'); });
        const r = await page.evaluate(() => { const b = document.querySelector('.ctxmenu').getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, iw: innerWidth, ih: innerHeight }; });
        L.assert(r.l >= 0 && r.t >= 0 && r.r <= r.iw && r.b <= r.ih, 'menu hors de l\'écran : ' + JSON.stringify(r));
      });
    } finally {
      t.usePage(desktop);
      await page.closeAll();
    }
  },
};
