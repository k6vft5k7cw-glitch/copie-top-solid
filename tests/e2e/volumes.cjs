// Volumes : 8 primitives, extrusion / poche / révolution, perçages, booléens, répétitions,
// annuler / rétablir, poignées 3D, mesure, soudure, contact face / face, vue éclatée
'use strict';
const { typed } = require('./esquisse.cjs');

module.exports = {
  name: 'Volumes et assemblage',
  async run(t) {
    const { L } = t;
    const page = t.page;
    const PI = Math.PI;
    const last = () => page.evaluate(() => app.model.objects[app.model.objects.length - 1]);
    const top = async (o, dx = 0, dy = 0, z) => L.toScreen(page, [o.pos[0] + dx, o.pos[1] + dy, z]);

    const EXPECT = {
      Bloc: 100 * 60 * 20, Cylindre: PI * 400 * 50, Tube: PI * (400 - 225) * 50, 'Cône': (PI * 400 * 50) / 3,
      'Sphère': (4 / 3) * PI * 8000, Tore: 2 * PI * PI * 30 * 25, 'Coin / rampe': ((100 * 40) / 2) * 50,
      'Plaque percée': (120 * 80 - (4 - PI) * 25 - 4 * PI * 20.25) * 8,
    };

    await t.check('les 8 volumes paramétrés : pose par clic et volume exact', async () => {
      const labels = await page.$$eval('#ribbon .rgroup', (gs) => [...gs].find((g) => g.querySelector('.gname').textContent === 'Volumes paramétrés').querySelectorAll('.rbtn span').length);
      L.assert(labels === 8, labels + ' volumes dans le ruban');
      let i = 0;
      const errs = [];
      for (const [lab, v] of Object.entries(EXPECT)) {
        await L.ribbon(page, lab, 'create');
        const o = await L.placeAtCenter(page, 0.2 + (i % 4) * 0.2, i < 4 ? 0.35 : 0.7);
        const vol = await L.volumeOf(page, o.id);
        if (!L.close(vol, v, 0.02)) errs.push(`${lab} : ${vol.toFixed(0)} au lieu de ${v.toFixed(0)}`);
        i++;
      }
      L.assert(!errs.length, errs.join(' ; '));
      L.assert(await page.evaluate(() => app.model.objects.length) === 8, 'nombre d\'objets');
    });

    await t.check('cote modifiée dans la bulle (HUD) : bloc 100 → 200 mm', async () => {
      const box = await page.evaluate(() => app.model.objects.find((o) => o.type === 'box'));
      await page.evaluate((id) => app.select([id]), box.id);
      await L.setField(page, '#hud [data-k="hud.l"]', '200');
      await page.waitForFunction((id) => app.model.get(id).params.l === 200, box.id);
      L.assert(L.close(await L.volumeOf(page, box.id), 240000, 1e-3), 'volume après modification');
    });

    await t.check('extrusion d\'un rectangle 100×60, hauteur 20 → 30', async () => {
      await L.reset(page);
      await page.keyboard.press('s');
      await L.press(page, '#modal .choice button:has-text("Dessus")');
      await page.keyboard.press('r');
      await typed(page, '-50;-30');
      await typed(page, '100;60');
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => app.mode === 'normal');
      await L.ribbon(page, 'Extruder', 'create');
      const o = await last();
      L.assert(o.type === 'extrude' && o.params.h === 20, JSON.stringify(o.params));
      L.assert(L.close(await L.volumeOf(page, o.id), 120000, 1e-3), 'volume extrusion');
      await L.setField(page, '#hud [data-k="hud.h"]', '30');
      await page.waitForFunction((id) => app.model.get(id).params.h === 30, o.id);
      L.assert(L.close(await L.volumeOf(page, o.id), 180000, 1e-3), 'volume après hauteur 30');
    });

    await t.check('poche Ø20 profondeur 10 depuis une esquisse décalée à Z=30', async () => {
      await page.keyboard.press('s');
      await L.setField(page, '#modal .field input', '30');
      await L.press(page, '#modal .choice button:has-text("Dessus")');
      await page.keyboard.press('c');
      await typed(page, '0;0');
      await typed(page, '20');
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => app.mode === 'normal');
      await L.ribbon(page, 'Poche', 'create');
      const p = await last();
      L.assert(p.role === 'cut' && p.params.h === 10, 'poche : ' + JSON.stringify(p));
      const ex = await page.evaluate(() => app.model.objects.find((o) => o.type === 'extrude' && !o.role).id);
      const v = await L.volumeOf(page, ex);
      L.assert(L.close(v, 180000 - PI * 100 * 10, 2e-3), `volume après poche ${v.toFixed(0)}`);
    });

    await t.check('révolution d\'un rectangle sur le plan de face (bague)', async () => {
      await L.reset(page);
      await page.keyboard.press('s');
      await L.press(page, '#modal .choice button:has-text("Face")');
      await page.mouse.move(...Object.values(await L.sketchToScreen(page, [80, 80]))); // le rectangle tapé s'oriente vers la souris
      await page.keyboard.press('r');
      await typed(page, '10;0');
      await typed(page, '20;40');
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => app.mode === 'normal');
      await L.ribbon(page, 'Révolution', 'create');
      const o = await last();
      L.assert(o.type === 'revolve', o.type);
      const v = await L.volumeOf(page, o.id);
      L.assert(L.close(v, PI * (900 - 100) * 40, 0.01), `volume ${v.toFixed(0)} attendu ${(PI * 800 * 40).toFixed(0)}`);
    });

    let box;
    await t.check('perçage simple débouchant Ø10 (touche H, clic sur la face)', async () => {
      await L.reset(page);
      await L.ribbon(page, 'Bloc', 'create');
      box = await L.placeAtCenter(page);
      await page.keyboard.press('h');
      const dlg = page.locator('#modal');
      await dlg.locator('select').nth(1).selectOption('simple');
      await L.setField(page, '#modal .field:has-text("Diamètre") input', '10');
      await L.press(page, '#modal button:has-text("Placer les trous")');
      await page.waitForFunction(() => app.mode === 'place');
      await L.clickAt(page, await top(box, 0, 0, 20));
      await page.waitForFunction(() => app.model.objects.some((o) => o.type === 'hole'));
      await page.keyboard.press('Escape');
      const h = await last();
      L.assert(h.parent === box.id && h.role === 'cut' && h.params.kind === 'simple', JSON.stringify(h));
      const v = await L.volumeOf(page, box.id);
      L.assert(L.close(v, 120000 - PI * 25 * 20, 2e-3), `volume ${v.toFixed(0)}`);
    });

    await t.check('perçage lamé M8 (Ø9 / Ø15 × 8,6) et fraisé (Ø9 / Ø18)', async () => {
      const v0 = await L.volumeOf(page, box.id);
      for (const [kind, dx, D2, h2] of [['lamage', 30, 15, 8.6], ['fraisage', -30, 18, 0]]) {
        await page.keyboard.press('h');
        await page.locator('#modal select').nth(1).selectOption(kind);
        await L.setField(page, '#modal .field:has-text("Diamètre") input', '9');
        await L.setField(page, '#modal .field:has-text("Ø lamage") input', String(D2));
        if (h2) await L.setField(page, '#modal .field:has-text("Profondeur du lamage") input', String(h2));
        await L.press(page, '#modal button:has-text("Placer les trous")');
        await page.waitForFunction(() => app.mode === 'place');
        const n = await page.evaluate(() => app.model.objects.length);
        await L.clickAt(page, await top(box, dx, 0, 20));
        await page.waitForFunction((n) => app.model.objects.length > n, n);
        await page.keyboard.press('Escape');
        const h = await last();
        L.assert(h.params.kind === kind && h.parent === box.id, JSON.stringify(h.params));
      }
      const v = await L.volumeOf(page, box.id);
      const lam = PI * 20.25 * 20 + PI * (56.25 - 20.25) * 8.6;
      const fr = PI * 20.25 * 20 + (PI * 4.5 / 3) * (81 + 9 * 4.5 + 20.25) - PI * 20.25 * 4.5;
      L.assert(L.close(v0 - v, lam + fr, 0.02), `matière enlevée ${(v0 - v).toFixed(0)} attendu ${(lam + fr).toFixed(0)}`);
    });

    let cyl;
    await t.check('booléen Soustraire (sélection Maj+clic dans l\'arbre)', async () => {
      await L.reset(page);
      await L.ribbon(page, 'Bloc', 'create');
      box = await L.placeAtCenter(page);
      await L.ribbon(page, 'Cylindre', 'create');
      cyl = await L.placeAtCenter(page, 0.8, 0.8);
      await page.evaluate(({ b, c }) => app.select([c]), { b: box.id, c: cyl.id });
      await L.setField(page, '#props [data-k="pos0"]', String(box.pos[0]));
      await L.setField(page, '#props [data-k="pos1"]', String(box.pos[1]));
      await L.setField(page, '#props [data-k="pos2"]', '-15');
      await L.press(page, '#pane-tree .tree-row:has-text("Bloc")');
      await L.press(page, '#pane-tree .tree-row:has-text("Cylindre")', { shiftKey: true });
      L.assert((await page.evaluate(() => app.selection.length)) === 2, 'sélection multiple dans l\'arbre');
      await L.ribbon(page, 'Soustraire', 'modify');
      const c = await page.evaluate((id) => app.model.get(id), cyl.id);
      L.assert(c.role === 'cut' && c.parent === box.id, JSON.stringify(c));
      const v = await L.volumeOf(page, box.id);
      L.assert(L.close(v, 120000 - PI * 400 * 20, 0.01), `volume ${v.toFixed(0)}`);
      const wp = await L.bboxOf(page, cyl.id);
      L.assert(Math.abs(wp.min[2] + 15) < 0.01, 'le cylindre a bougé en devenant enfant : ' + JSON.stringify(wp));
    });

    await t.check('annuler / rétablir (Ctrl+Z, Ctrl+Y, boutons rapides)', async () => {
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Control+z');
      L.assert((await page.evaluate((id) => app.model.get(id).role, cyl.id)) === null, 'Ctrl+Z n\'annule pas le booléen');
      await page.keyboard.press('Control+y');
      L.assert((await page.evaluate((id) => app.model.get(id).role, cyl.id)) === 'cut', 'Ctrl+Y ne rétablit pas');
      await L.press(page, '#quick button[title^="Annuler"]');
      L.assert((await page.evaluate((id) => app.model.get(id).role, cyl.id)) === null, 'bouton Annuler');
      await L.press(page, '#quick button[title^="Rétablir"]');
      L.assert((await page.evaluate((id) => app.model.get(id).role, cyl.id)) === 'cut', 'bouton Rétablir');
    });

    await t.check('booléens Détacher, Unir et Intersection', async () => {
      await L.press(page, '#pane-tree .tree-row:has-text("Cylindre")');
      await L.ribbon(page, 'Détacher', 'modify');
      L.assert((await page.evaluate((id) => app.model.get(id).role, cyl.id)) === null, 'Détacher');
      const inter = PI * 400 * 20;
      for (const [btn, exp] of [['Unir', 120000 + PI * 400 * 50 - inter], ['Intersection', inter]]) {
        await page.evaluate(({ b, c }) => app.select([b, c]), { b: box.id, c: cyl.id });
        await L.ribbon(page, btn, 'modify');
        const v = await L.volumeOf(page, box.id);
        L.assert(L.close(v, exp, 0.01), `${btn} : ${v.toFixed(0)} attendu ${exp.toFixed(0)}`);
        await page.evaluate((c) => { app.select([c]); }, cyl.id);
        await L.ribbon(page, 'Détacher', 'modify');
      }
    });

    await t.check('répétitions linéaire (4 × 50 mm) et circulaire (6 × 60°)', async () => {
      await page.evaluate((id) => app.model.remove(id), cyl.id);
      await page.evaluate((b) => { app.commit(); app.select([b]); }, box.id);
      await L.ribbon(page, 'Répétition linéaire', 'modify');
      await L.press(page, '#modal button:has-text("Créer")');
      let r = await page.evaluate(() => app.model.objects.filter((o) => o.type === 'box').map((o) => o.pos[0]).sort((a, b) => a - b));
      L.assert(r.length === 4 && Math.abs(r[3] - r[0] - 150) < 1e-6, 'linéaire : ' + r);
      await page.evaluate((b) => app.select([b]), box.id);
      await L.ribbon(page, 'Répétition circulaire', 'modify');
      await L.press(page, '#modal button:has-text("Créer")');
      r = await page.evaluate(() => app.model.objects.filter((o) => o.type === 'box').length);
      L.assert(r === 9, 'circulaire : ' + r + ' blocs (attendu 4 + 5)');
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
      r = await page.evaluate(() => app.model.objects.filter((o) => o.type === 'box').length);
      L.assert(r === 1, 'annuler les répétitions : ' + r);
    });

    await t.check('poignée 3D : étirer la hauteur du bloc à la souris', async () => {
      await page.evaluate((b) => app.select([b]), box.id);
      await page.waitForFunction(() => app.handles && app.handles.length === 3);
      const h = await L.toScreen(page, [box.pos[0], box.pos[1], 20]);
      const up = await L.toScreen(page, [box.pos[0], box.pos[1], 45]);
      await page.mouse.move(h.x, h.y); await page.mouse.down();
      await page.mouse.move(h.x, (h.y + up.y) / 2, { steps: 5 });
      await page.mouse.move(up.x, up.y, { steps: 5 }); await page.mouse.up();
      const p = await page.evaluate((id) => app.model.get(id).params.h, box.id);
      L.assert(p > 35 && p < 55, 'hauteur après étirement : ' + p);
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Control+z');
      L.assert((await page.evaluate((id) => app.model.get(id).params.h, box.id)) === 20, 'annulation de l\'étirement');
    });

    await t.check('mesure de distance (D) entre deux sommets : 100 mm', async () => {
      await page.evaluate(() => app.select([]));
      await page.keyboard.press('d');
      L.assert(await page.evaluate(() => app.mode === 'measure'), 'mode mesure');
      const [x, y] = box.pos; // clics à 1 mm à l'intérieur de la face : accroche au sommet voisin
      await L.clickAt(page, await L.toScreen(page, [x - 49, y - 29, 20]));
      await L.clickAt(page, await L.toScreen(page, [x + 49, y - 29, 20]));
      const txt = await page.textContent('#measureLabel');
      L.assert(/^100 mm/.test(txt.trim()), 'mesure : ' + txt);
      await page.keyboard.press('Escape');
    });

    await t.check('cordon de soudure (W) entre deux sommets', async () => {
      await page.keyboard.press('w');
      const [x, y] = box.pos;
      await L.clickAt(page, await L.toScreen(page, [x - 49, y - 29, 20]));
      await L.clickAt(page, await L.toScreen(page, [x - 49, y + 29, 20]));
      await page.waitForFunction(() => app.model.objects.some((o) => o.type === 'weld'));
      await page.keyboard.press('Escape');
      const w = await page.evaluate(() => app.model.objects.find((o) => o.type === 'weld'));
      L.assert(Math.abs(w.params.L - 60) < 0.01 && w.params.a === 4, JSON.stringify(w.params));
      L.assert(await L.volumeOf(page, w.id) > 0, 'cordon sans volume');
    });

    await t.check('contact face / face (A) : un bloc posé sur un autre', async () => {
      const b2 = await page.evaluate((b) => { const o = app.model.add({ type: 'box', params: { l: 40, w: 30, h: 10, r: 0 }, pos: [b.pos[0] + 90, b.pos[1], 40] }); app.commit(); app.refresh(); return o; }, box);
      await page.evaluate(() => app.select([]));
      await page.keyboard.press('f');
      await page.keyboard.press('a');
      L.assert(await page.evaluate(() => app.mode === 'align'), 'mode contact');
      await L.clickAt(page, await L.toScreen(page, [b2.pos[0], b2.pos[1], 50]));
      await L.clickAt(page, await L.toScreen(page, [box.pos[0] + 20, box.pos[1], 20]));
      await page.waitForFunction(() => app.mode === 'normal');
      const bb = await L.bboxOf(page, b2.id);
      L.assert(Math.abs(bb.min[2] - 20) < 0.05, 'bloc non plaqué sur la face : ' + JSON.stringify(bb));
    });

    await t.check('vue éclatée (X) et isoler (Q)', async () => {
      await page.evaluate(() => app.select([]));
      const before = await page.evaluate(() => app.viewer.world.children.map((g) => g.position.toArray()));
      await page.keyboard.press('x');
      const r = await page.evaluate((before) => ({ e: app.explode, bar: !!document.querySelector('#explodebar'), moved: app.viewer.world.children.reduce((a, g, i) => a + g.position.distanceTo(new g.position.constructor(...before[i])), 0) > 5 }), before);
      L.assert(r.e > 0 && r.bar && r.moved, 'vue éclatée : ' + JSON.stringify(r));
      await page.keyboard.press('x');
      await page.waitForFunction(() => !app.explode && !document.querySelector('#explodebar'), null, { timeout: 3000 }).catch(() => { throw new Error('vue éclatée non refermée'); });
      await L.press(page, '#pane-tree .tree-row:has-text("Bloc")');
      await page.keyboard.press('q');
      const vis = await page.evaluate(() => app.viewer.world.children.filter((g) => g.visible).length);
      L.assert(vis === 1, 'isoler : ' + vis + ' groupes visibles');
      await page.keyboard.press('q');
    });
  },
};
