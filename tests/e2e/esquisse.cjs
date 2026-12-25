// Esquisse 2D : tous les outils au clavier, congé, chanfrein, contraintes, cotes cliquables
'use strict';

/** Tape une saisie d'esquisse puis Entrée (focus retiré des boutons pour éviter un clic involontaire) */
async function typed(page, txt) {
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.keyboard.type(txt);
  await page.keyboard.press('Enter');
}
const ents = (page) => page.evaluate(() => JSON.parse(JSON.stringify(app.editor.entities)));
const near = (a, b, tol = 1e-3) => Math.abs(a - b) < tol;

module.exports = {
  name: 'Esquisse 2D',
  typed,
  async run(t) {
    const { L } = t;
    const page = t.page;

    await t.check('touche S → plan Dessus → mode esquisse', async () => {
      await page.keyboard.press('s');
      await L.press(page, '#modal .choice button:has-text("Dessus")');
      await page.waitForFunction(() => app.mode === 'sketch' && app.editor.tool === 'line');
      const r = await page.evaluate(() => ({ banner: !document.querySelector('#sketchbanner').classList.contains('hidden'), ribbon: [...document.querySelectorAll('#ribbon .rbtn span')].map((s) => s.textContent) }));
      L.assert(r.banner, 'bandeau esquisse absent');
      for (const b of ['Ligne', 'Rectangle', 'Cercle', 'Arc', 'Polygone', 'Oblong', 'Congé', 'Chanfrein', 'Extruder', 'Terminer']) L.assert(r.ribbon.includes(b), 'bouton absent : ' + b);
    });

    await t.check('rectangle au clavier (R, 0;0, 120;80)', async () => {
      await page.keyboard.press('r');
      await typed(page, '0;0');
      await typed(page, '120;80');
      const e = (await ents(page)).pop();
      L.assert(e.type === 'rect' && near(Math.abs(e.w), 120) && near(Math.abs(e.h), 80), JSON.stringify(e));
    });

    await t.check('rectangle centré (Maj+R, 0;200, 40;20)', async () => {
      await page.keyboard.press('Shift+R');
      L.assert(await page.evaluate(() => app.editor.tool === 'crect'), 'outil ' + await page.evaluate(() => app.editor.tool));
      await typed(page, '0;200');
      await typed(page, '40;20');
      const e = (await ents(page)).pop();
      L.assert(e.type === 'rect' && near(e.w, 40) && near(e.h, 20) && near(e.x, -20) && near(e.y, 190), JSON.stringify(e));
    });

    await t.check('cercle au clavier (C, centre 200;0, Ø50)', async () => {
      await page.keyboard.press('c');
      await typed(page, '200;0');
      await typed(page, '50');
      const e = (await ents(page)).pop();
      L.assert(e.type === 'circle' && near(e.r, 25) && near(e.c[0], 200) && near(e.c[1], 0), JSON.stringify(e));
    });

    await t.check('polygone au clavier (P, 6 côtés, Ø40)', async () => {
      await page.keyboard.press('p');
      await typed(page, '-150;150');
      await typed(page, '40');
      const e = (await ents(page)).pop();
      L.assert(e.type === 'polygon' && near(e.r, 20) && e.n === 6, JSON.stringify(e));
    });

    await t.check('oblong au clavier (O, entraxe 60, largeur 20)', async () => {
      await page.keyboard.press('o');
      await typed(page, '-200;0');
      await typed(page, '60');
      await typed(page, '20');
      const e = (await ents(page)).pop();
      const Ls = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      L.assert(e.type === 'slot' && near(Ls, 60) && near(e.r, 10), JSON.stringify(e));
    });

    await t.check('arc au clavier (A, R30, 90°)', async () => {
      await page.keyboard.press('a');
      await typed(page, '0;-200');
      await typed(page, '30');
      await typed(page, '90');
      const e = (await ents(page)).pop();
      let sw = e.a1 - e.a0; while (sw <= 0) sw += 360;
      L.assert(e.type === 'arc' && near(e.r, 30) && near(sw, 90, 0.01), JSON.stringify(e));
    });

    await t.check('lignes au clavier (L, dx;dy, longueur<angle) et fermeture du contour', async () => {
      await page.keyboard.press('l');
      await typed(page, '300;300');
      await typed(page, '100;0');
      await typed(page, '100<135'); // vers (329.3, 370.7)
      const p = await page.evaluate(() => app.editor.pts[0]);
      L.assert(near(p[0], 400 - 100 / Math.SQRT2, 0.01) && near(p[1], 300 + 100 / Math.SQRT2, 0.01), 'saisie polaire : ' + p);
      await typed(page, `${-(100 - 100 / Math.SQRT2)};${-100 / Math.SQRT2}`); // retour au point de départ
      const r = await page.evaluate(() => ({ pts: app.editor.pts.length, lines: app.editor.entities.filter((e) => e.type === 'line').length }));
      L.assert(r.lines === 3 && r.pts === 0, `contour non fermé (${r.lines} lignes, ${r.pts} point en attente)`);
      await page.keyboard.press('Escape');
    });

    await t.check('contours fermés détectés (rectangles, cercle, polygone, oblong, triangle)', async () => {
      const txt = await page.textContent('#props');
      const m = /(\d+) contour\(s\) fermé/.exec(txt);
      L.assert(m && +m[1] === 6, 'contours détectés : ' + (m ? m[1] : 'aucun'));
    });

    await t.check('cote cliquable : Ø50 → 64 au clavier', async () => {
      await page.keyboard.press('f');
      const b = page.locator('#skdims .skdim', { hasText: 'Ø50' }).first();
      await b.click();
      const inp = page.locator('#skdims input.skdim-in');
      await inp.fill('64');
      await inp.press('Enter');
      await page.waitForFunction(() => app.editor.entities.some((e) => e.type === 'circle' && Math.abs(e.r - 32) < 1e-6));
      const ok = await page.locator('#skdims .skdim', { hasText: 'Ø64' }).count();
      L.assert(ok === 1, 'cote non mise à jour');
    });

    await t.check('congé G (R10) sur un coin de rectangle', async () => {
      await page.keyboard.press('g');
      await typed(page, '10');
      const rect = (await ents(page)).find((e) => e.type === 'rect' && near(Math.abs(e.w), 120));
      const cx = rect.x + rect.w, cy = rect.y + rect.h; // coin opposé à l'origine
      await L.clickAt(page, await L.sketchToScreen(page, [cx, cy]));
      const E = await ents(page);
      const arc = E.find((e) => e.type === 'arc' && near(e.r, 10));
      L.assert(arc, 'pas d\'arc de congé');
      L.assert(!E.some((e) => e.type === 'rect' && near(Math.abs(e.w), 120)), 'rectangle non décomposé');
    });

    await t.check('chanfrein J (5 mm) sur un autre coin', async () => {
      await page.keyboard.press('j');
      await typed(page, '5');
      const before = (await ents(page)).length;
      await L.clickAt(page, await L.sketchToScreen(page, [120, 0]));
      const E = await ents(page);
      L.assert(E.length === before + 1, 'pas de ligne de chanfrein');
      const c = E[E.length - 1];
      L.assert(c.type === 'line' && near(Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]), 5 * Math.SQRT2, 1e-3), JSON.stringify(c));
      const txt = await page.textContent('#props');
      L.assert(/6 contour\(s\) fermé/.test(txt), 'le contour congé + chanfrein n\'est plus fermé');
    });

    await t.check('contraintes Horizontal, Perpendiculaire, Égal, Concentrique', async () => {
      await page.keyboard.press('l');
      await typed(page, '500;0'); await typed(page, '160;28'); await page.keyboard.press('Escape');
      await typed(page, '500;100'); await typed(page, '120;100'); await page.keyboard.press('Escape');
      await page.keyboard.press('c');
      await typed(page, '720;0'); await typed(page, '20');
      await typed(page, '730;5'); await typed(page, '30');
      await page.keyboard.press('Escape');
      await page.keyboard.press('f');
      const E0 = await ents(page);
      const i1 = E0.findIndex((e) => e.type === 'line' && near(e.a[0], 500) && near(e.a[1], 0));
      const i2 = E0.findIndex((e) => e.type === 'line' && near(e.a[0], 500) && near(e.a[1], 100));
      const mid = (e) => [e.a[0] * 0.8 + e.b[0] * 0.2, e.a[1] * 0.8 + e.b[1] * 0.2]; // hors de la cote affichée au milieu
      // sélection à la souris (outil Sélection, activé par Échap), puis bouton du ruban
      L.assert(await page.evaluate(() => app.editor.tool === 'select'), 'Échap ne revient pas à l\'outil Sélection');
      // les cotes affichées recouvrent les petites lignes à l'écran : on les masque pour cliquer sur les traits
      await L.ribbon(page, 'Masquer cotes');
      const sp = await L.sketchToScreen(page, mid(E0[i1]));
      await L.clickAt(page, sp);
      const dbg = await page.evaluate(([i, sp]) => ({ sel: [...app.editor.selected], el: document.elementFromPoint(sp.x, sp.y)?.outerHTML.slice(0, 80), cv: app.viewer.renderer.domElement.getBoundingClientRect().toJSON() }), [i1, sp]);
      L.assert(dbg.sel.length === 1 && dbg.sel[0] === i1, 'sélection de la ligne par clic impossible ' + JSON.stringify({ i1, sp, ...dbg }));
      await L.ribbon(page, 'Horizontal');
      let E = await ents(page);
      L.assert(near(E[i1].b[1], E[i1].a[1]), 'horizontal : ' + JSON.stringify(E[i1]));
      await L.clickAt(page, await L.sketchToScreen(page, mid(E[i2])), { modifiers: ['Shift'] });
      L.assert(await page.evaluate(() => app.editor.selected.size === 2), 'sélection multiple (Maj) impossible');
      await L.ribbon(page, 'Perpendic.');
      E = await ents(page);
      const d2 = [E[i2].b[0] - E[i2].a[0], E[i2].b[1] - E[i2].a[1]], d1 = [E[i1].b[0] - E[i1].a[0], E[i1].b[1] - E[i1].a[1]];
      L.assert(near(d1[0] * d2[0] + d1[1] * d2[1], 0, 1e-6), 'perpendiculaire : ' + JSON.stringify([d1, d2]));
      await L.ribbon(page, 'Égal');
      E = await ents(page);
      L.assert(near(Math.hypot(...d1), Math.hypot(E[i2].b[0] - E[i2].a[0], E[i2].b[1] - E[i2].a[1]), 1e-6), 'égal (lignes)');
      // cercles : Égal + Concentrique via la sélection de l'éditeur
      const ic = E.map((e, i) => (e.type === 'circle' && e.c[0] >= 700 ? i : -1)).filter((i) => i >= 0);
      await page.evaluate((ic) => { app.editor.selected = new Set(ic); app.editor.constrain('equal'); app.editor.selected = new Set(ic); app.editor.constrain('concentric'); }, ic);
      E = await ents(page);
      L.assert(near(E[ic[0]].r, E[ic[1]].r) && near(E[ic[0]].c[0], E[ic[1]].c[0]) && near(E[ic[0]].c[1], E[ic[1]].c[1]), 'égal/concentrique cercles');
      await L.ribbon(page, 'Afficher cotes');
      L.assert(await page.locator('#skdims .skdim').count() > 5, 'cotes non réaffichées');
    });

    await t.check('glisser un point à la souris (outil Sélection)', async () => {
      const E = await ents(page);
      const i = E.findIndex((e) => e.type === 'line' && near(e.a[0], 500) && near(e.a[1], 0));
      const s = await L.sketchToScreen(page, E[i].b);
      const target = await L.sketchToScreen(page, [E[i].b[0] + 20, E[i].b[1] + 20]);
      await page.mouse.move(s.x, s.y); await page.mouse.down();
      await page.mouse.move((s.x + target.x) / 2, (s.y + target.y) / 2, { steps: 4 });
      await page.mouse.move(target.x, target.y, { steps: 4 }); await page.mouse.up();
      const e = (await ents(page))[i];
      L.assert(!near(e.b[0], E[i].b[0], 1) || !near(e.b[1], E[i].b[1], 1), 'point non déplacé');
    });

    await t.check('construction et suppression (Suppr)', async () => {
      const n = (await ents(page)).length;
      await page.evaluate(() => { app.editor.selected = new Set([app.editor.entities.length - 1]); });
      await L.ribbon(page, 'Construction');
      L.assert(await page.evaluate(() => app.editor.entities[app.editor.entities.length - 1].construction === true), 'construction non basculée');
      await page.evaluate(() => { app.editor.selected = new Set([app.editor.entities.length - 1]); document.activeElement?.blur?.(); });
      await page.keyboard.press('Delete');
      L.assert((await ents(page)).length === n - 1, 'suppression non effectuée');
    });

    await t.check('annuler / rétablir en esquisse (Ctrl+Z / Ctrl+Y)', async () => {
      const n = (await ents(page)).length;
      await page.keyboard.press('Control+z');
      L.assert((await ents(page)).length === n + 1, 'Ctrl+Z sans effet');
      await page.keyboard.press('Control+y');
      L.assert((await ents(page)).length === n, 'Ctrl+Y sans effet');
    });

    await t.check('outil ligne à la souris (clics, aimantation grille)', async () => {
      await page.keyboard.press('l');
      const n = (await ents(page)).length;
      await L.clickAt(page, await L.sketchToScreen(page, [0.8, 300.6]));
      await L.clickAt(page, await L.sketchToScreen(page, [60.9, 300.4]));
      await page.keyboard.press('Escape');
      const E = await ents(page);
      L.assert(E.length === n + 1, 'ligne non créée');
      const e = E[E.length - 1];
      L.assert(near(e.a[0] % 5, 0) && near(e.a[1], 300) && near(e.b[1], 300), 'aimantation : ' + JSON.stringify(e));
    });

    await t.check('Entrée termine l\'esquisse', async () => {
      await page.keyboard.press('Escape');
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => app.mode === 'normal');
      const r = await page.evaluate(() => app.model.objects.filter((o) => o.type === 'sketch').length);
      L.assert(r === 1, 'esquisses : ' + r);
    });

    await t.check('extrusion de l\'esquisse : tous les contours, volume cohérent', async () => {
      await L.ribbon(page, 'Extruder', 'create');
      await page.waitForFunction(() => app.model.objects.some((o) => o.type === 'extrude'));
      const r = await page.evaluate(() => { const o = app.model.objects.find((x) => x.type === 'extrude'); return { h: o.params.h, v: app.model.constructor.volume(app.model.finalGeometry(o).geom) }; });
      // rectangle 120×80 (- congé - chanfrein) + rect 40×20 + cercle Ø64 + hexagone Ø40 + oblong + triangle
      const expect = (120 * 80 - (100 - Math.PI * 25) - 12.5 + 800 + Math.PI * 32 * 32 + 1.5 * Math.sqrt(3) * 400 + (60 * 20 + Math.PI * 100) + 100 * 100 / Math.SQRT2 / 2 + Math.PI * 100) * 20; // + cercle Ø20 restant
      L.assert(r.h === 20 && Math.abs(r.v - expect) / expect < 0.02, `volume ${r.v.toFixed(0)} attendu ≈ ${expect.toFixed(0)}`);
    });
  },
};
