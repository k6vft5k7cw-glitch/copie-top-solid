// Démarrage : page d'accueil, exemple, absence d'erreur au chargement
'use strict';
module.exports = {
  name: 'Démarrage',
  async run(t) {
    const { L } = t;
    const page = t.page;

    await t.check('chargement sans erreur JavaScript', async () => {
      L.assert(page.errors.length === 0, 'erreurs au démarrage : ' + page.errors.join(' | '));
      const title = await page.title();
      L.assert(/FormaCAD/.test(title), 'titre inattendu : ' + title);
    });

    await t.check('accueil : 6 boutons, onglets et ruban', async () => {
      const r = await page.evaluate(() => ({
        visible: !document.querySelector('#welcome').classList.contains('hidden'),
        buttons: [...document.querySelectorAll('#welcome .grid button span')].map((s) => s.textContent),
        tabs: [...document.querySelectorAll('#tabs button')].map((b) => b.textContent),
        ribbon: document.querySelectorAll('#ribbon .rbtn').length,
        webgl: !!app.viewer.renderer.getContext(),
      }));
      L.assert(r.visible, 'écran d\'accueil masqué');
      L.assert(r.buttons.length === 6, 'boutons d\'accueil : ' + r.buttons.join(', '));
      for (const b of ['Dessiner une esquisse', 'Poser un bloc', 'Catalogue', 'Importer', 'Voir un exemple']) L.assert(r.buttons.includes(b), 'bouton manquant : ' + b);
      L.assert(r.tabs.join('|') === 'Créer|Chaudronnerie|Atelier|Modifier|Outils|Plan & Export|Aide', 'onglets : ' + r.tabs.join('|'));
      L.assert(r.ribbon > 5 && r.webgl, 'ruban ou WebGL absent');
    });

    await t.check('accueil « Poser un bloc » puis clic dans la vue', async () => {
      await L.press(page, '#welcome button:has-text("Poser un bloc")');
      const o = await L.placeAtCenter(page);
      L.assert(o.type === 'box', 'type ' + o.type);
      const hidden = await page.evaluate(() => document.querySelector('#welcome').classList.contains('hidden'));
      L.assert(hidden, 'l\'accueil reste affiché');
    });

    await t.check('« Voir un exemple » : 14 objets, géométrie valide', async () => {
      await L.reset(page);
      await L.press(page, '#welcome button:has-text("Voir un exemple")');
      await page.waitForFunction(() => app.model.objects.length === 14);
      const r = await page.evaluate(() => {
        const M = app.model;
        const solids = M.objects.filter((o) => M.isSolid(o) && !o.role);
        const vols = solids.map((o) => app.model.constructor.volume(M.finalGeometry(o).geom));
        return { n: M.objects.length, solids: solids.length, vols, errs: [...M.errors.values()], tree: document.querySelectorAll('#pane-tree .tree-row').length, name: app.docName };
      });
      L.assert(r.n === 14, r.n + ' objets');
      L.assert(r.solids === 9, r.solids + ' pièces (attendu 9 : platine, 4 vis, roulement, arbre, pignon, écrou)');
      L.assert(r.vols.every((v) => v > 1), 'volume nul : ' + r.vols.join(', '));
      L.assert(!r.errs.length, 'erreurs de reconstruction : ' + r.errs.join(' | '));
      L.assert(r.tree === 14, 'arbre : ' + r.tree + ' lignes');
    });

    await t.check('exemple : la platine percée a moins de matière que le bloc brut', async () => {
      const r = await page.evaluate(() => {
        const M = app.model, p = M.objects.find((o) => o.name === 'Platine');
        return { base: M.constructor.volume(M.baseGeometry(p)), final: M.constructor.volume(M.finalGeometry(p).geom) };
      });
      L.assert(r.final < r.base * 0.97, `booléens non appliqués : ${r.final} / ${r.base}`);
    });

    await t.check('sélection par clic dans l\'arbre et panneau de propriétés', async () => {
      await L.press(page, '#pane-tree .tree-row:has-text("Platine")');
      const r = await page.evaluate(() => ({ sel: app.selObjs().map((o) => o.name), props: document.querySelector('#props').textContent, hud: !document.querySelector('#hud').classList.contains('hidden') }));
      L.assert(r.sel[0] === 'Platine', 'sélection : ' + r.sel);
      L.assert(/Aluminium/.test(r.props), 'propriétés sans matériau');
      L.assert(r.hud, 'bulle de cotes absente');
    });

    await t.check('reprise du dernier projet (sauvegarde automatique)', async () => {
      const p2 = await t.openApp();
      try {
        await p2.evaluate(() => { app.loadExample(); });
        await p2.reload();
        await p2.waitForFunction(() => window.app && document.querySelector('#welcome .grid'));
        await L.press(p2, '#welcome button:has-text("Reprendre")');
        await p2.waitForFunction(() => app.model.objects.length === 14);
        L.assert(!p2.errors.length, p2.errors.join(' | '));
      } finally { await p2.closeAll(); }
    });
  },
};
