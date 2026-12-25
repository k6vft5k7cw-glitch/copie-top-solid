// Chaudronnerie / tôlerie : 6 générateurs, développés (DXF validé par ezdxf), esquisse du développé
'use strict';
module.exports = {
  name: 'Chaudronnerie',
  async run(t) {
    const { L } = t;
    const page = t.page;
    const GEN = [['Tôle pliée', 'bent'], ['Virole', 'shell'], ['Tronc de cône', 'cone'], ['Coude segmenté', 'elbow'], ['Piquage', 'branch'], ['Carré-rond / trémie', 'transition']];
    const placed = {};

    await t.check('les 6 générateurs : pose par clic, solide non vide', async () => {
      const errs = [];
      let i = 0;
      for (const [lab, kind] of GEN) {
        await L.ribbon(page, lab, 'sheet');
        const o = await L.placeAtCenter(page, 0.15 + (i % 3) * 0.35, i < 3 ? 0.3 : 0.75);
        placed[kind] = o;
        if (o.type !== 'sheet' || o.params.kind !== kind) errs.push(`${lab} : ${o.type}/${o.params.kind}`);
        else if (!((await L.volumeOf(page, o.id)) > 0)) errs.push(`${lab} : volume nul`);
        i++;
      }
      L.assert(!errs.length, errs.join(' ; '));
    });

    await t.check('développé de chaque générateur : DXF valide (ezdxf), calque CONTOUR', async () => {
      const errs = [];
      for (const [lab, kind] of GEN) {
        const o = placed[kind];
        if (!o) { errs.push(lab + ' non posé'); continue; }
        await page.evaluate((id) => app.select([id]), o.id);
        await L.ribbon(page, 'Développé (DXF)', 'sheet');
        await page.waitForSelector('#modal:not(.hidden) .drawing-preview svg');
        const f = await L.download(page, () => L.press(page, '#modal button:has-text("Télécharger DXF")'));
        const r = L.checkDxf(f);
        if (!r.ok) errs.push(`${lab} : DXF invalide ${r.error || JSON.stringify(r)}`);
        else if (!r.skipped && !r.layers.includes('CONTOUR')) errs.push(`${lab} : pas de calque CONTOUR (${r.layers})`);
        await L.press(page, '#modal button:has-text("Fermer")');
      }
      L.assert(!errs.length, errs.join(' ; '));
    });

    await t.check('virole Ø300 ext. ép. 3 : longueur développée π × 297 = 933,05 mm', async () => {
      await page.evaluate((id) => app.select([id]), placed.shell.id);
      await L.ribbon(page, 'Développé (DXF)', 'sheet');
      const txt = await page.textContent('#modal .info');
      L.assert(/933,05/.test(txt), 'infos du développé : ' + txt.slice(0, 200));
      await L.press(page, '#modal button:has-text("Fermer")');
    });

    await t.check('tôle pliée en U 40/80/40, ép. 3, Ri 3, K 0,33 : flan 148,5 × 200', async () => {
      await page.evaluate((id) => app.select([id]), placed.bent.id);
      await L.ribbon(page, 'Développé (DXF)', 'sheet');
      const txt = await page.textContent('#modal .info');
      L.assert(/148,5 × 200|200 × 148,5/.test(txt), 'encombrement : ' + txt.slice(0, 120));
      // bouton « Créer une esquisse »
      await L.press(page, '#modal button:has-text("Créer une esquisse")');
      const sk = await page.evaluate(() => app.model.objects[app.model.objects.length - 1]);
      L.assert(sk.type === 'sketch' && sk.params.entities.length > 0, 'esquisse du développé absente');
    });

    await t.check('profil de tôle pliée modifié dans le panneau (Z : 30;90;50;-90;30)', async () => {
      await page.evaluate((id) => app.select([id]), placed.bent.id);
      await L.setField(page, '#hud [data-k="hud.profile"]', '30;90;50;-90;30');
      await page.waitForFunction((id) => app.model.get(id).params.profile === '30;90;50;-90;30', placed.bent.id);
      L.assert(await L.volumeOf(page, placed.bent.id) > 0, 'volume nul');
      const err = await page.evaluate((id) => app.model.errors.get('b' + id), placed.bent.id);
      L.assert(!err, err);
    });

    await t.check('profil invalide signalé sans planter (40;90)', async () => {
      await L.setField(page, '#hud [data-k="hud.profile"]', '40;90');
      await page.waitForFunction((id) => app.model.get(id).params.profile === '40;90', placed.bent.id);
      const err = await page.evaluate((id) => app.model.errors.get('b' + id) || '', placed.bent.id);
      L.assert(/Profil invalide/.test(err), 'erreur attendue, obtenu : ' + err);
      L.assert(await page.locator('#pane-tree .tree-row.err').count() >= 1, 'erreur non signalée dans l\'arbre');
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press('Control+z');
    });
  },
};
