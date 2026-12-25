// Interface : palette Ctrl+K, menu clic droit, guides pas à pas, thème sombre, assistant IA, aide, vues
'use strict';
module.exports = {
  name: 'Interface',
  async run(t) {
    const { L } = t;
    const page = t.page;

    await t.check('palette Ctrl+K : « bride DN100 » puis Entrée → pose de la bride', async () => {
      await page.keyboard.press('Control+k');
      await page.waitForSelector('#palette input');
      await page.keyboard.type('bride DN100');
      await page.waitForFunction(() => document.querySelectorAll('#palette .pal-list button').length > 0);
      const first = await page.textContent('#palette .pal-list button.on');
      L.assert(/DN100/.test(first) && /bride/i.test(first), 'première proposition : ' + first);
      await page.keyboard.press('Enter');
      const o = await L.placeAtCenter(page);
      L.assert(o.type === 'part' && /DN100/.test(o.params.size), JSON.stringify(o.params));
    });

    await t.check('palette : commande « Calculateurs » et recherche sans résultat', async () => {
      await page.keyboard.press('Control+k');
      await page.keyboard.type('zzzz');
      await page.waitForSelector('#palette .pal-empty');
      await page.fill('#palette input', 'calculateurs');
      await page.waitForFunction(() => /Calculateurs/.test(document.querySelector('#palette .pal-list button.on')?.textContent || ''));
      await page.keyboard.press('Enter');
      await page.waitForSelector('#modal:not(.hidden) .calc-tabs');
      await page.keyboard.press('Escape');
      L.assert(await page.evaluate(() => document.querySelector('#modal').classList.contains('hidden')), 'Échap ne ferme pas la fenêtre');
    });

    await t.check('menu clic droit dans le vide : actions générales', async () => {
      await L.reset(page);
      await L.clickView(page, 0.1, 0.9, { button: 'right' }); // hors de la carte d'accueil
      await page.waitForSelector('.ctxmenu');
      const items = await page.$$eval('.ctxmenu button span', (s) => s.map((x) => x.textContent));
      for (const it of ['Nouvelle esquisse', 'Poser un bloc', 'Catalogue de composants', 'Tout afficher']) L.assert(items.includes(it), 'absent : ' + it + ' (' + items + ')');
      await page.keyboard.press('Escape');
      L.assert(!(await page.$('.ctxmenu')), 'menu non refermé par Échap');
    });

    await t.check('menu clic droit sur une pièce : Dupliquer', async () => {
      await L.ribbon(page, 'Bloc', 'create');
      const o = await L.placeAtCenter(page);
      await page.evaluate(() => app.select([])); // sinon les flèches de déplacement captent le clic au centre
      const s = await L.toScreen(page, [o.pos[0] + 20, o.pos[1] + 10, 20]);
      await L.clickAt(page, s, { button: 'right' });
      await page.waitForSelector('.ctxmenu');
      const items = await page.$$eval('.ctxmenu button span', (x) => x.map((y) => y.textContent));
      for (const it of ['Esquisser sur cette face', 'Percer ici…', 'Dupliquer', 'Supprimer', 'Programme de découpe (G-code)']) L.assert(items.includes(it), 'absent : ' + it + ' (' + items + ')');
      await L.press(page, '.ctxmenu button:has-text("Dupliquer")');
      L.assert(await page.evaluate(() => app.model.objects.filter((x) => x.type === 'box').length) === 2, 'duplication');
    });

    await t.check('menu clic droit : esquisser sur la face du dessus', async () => {
      const o = await page.evaluate(() => app.model.objects[0]);
      await page.evaluate(() => app.select([]));
      await L.clickAt(page, await L.toScreen(page, [o.pos[0] + 10, o.pos[1] + 5, 20]), { button: 'right' });
      await L.press(page, '.ctxmenu button:has-text("Esquisser sur cette face")');
      await page.waitForFunction(() => app.mode === 'sketch');
      const sk = await page.evaluate(() => ({ z: app.model.worldMatrix(app.editor.obj).elements[14], on: app.editor.obj.params.onBody }));
      L.assert(Math.abs(sk.z - 20) < 1e-6 && sk.on === o.id, 'esquisse sur face : ' + JSON.stringify(sk));
      await page.evaluate(() => app.exitSketch());
    });

    await t.check('guide « Ma première pièce » avec « Faire pour moi » jusqu\'au bout', async () => {
      await L.reset(page);
      await L.ribbon(page, 'Pas à pas', 'help');
      await L.press(page, '#modal .exp-grid button:has-text("Ma première pièce")');
      await page.waitForSelector('#coach');
      const doIt = () => L.press(page, '#coach button:has-text("Faire pour moi")');
      const next = () => L.press(page, '#coach button:has-text("Suivant")');
      await doIt(); await L.press(page, '#modal .choice button:has-text("Dessus")'); await next();
      await doIt(); await next();
      await doIt(); await next();
      L.assert(await page.evaluate(() => app.model.objects.some((o) => o.type === 'extrude')), 'pas d\'extrusion après l\'étape 3');
      await doIt(); await page.waitForSelector('#modal:not(.hidden) h2:has-text("Perçage")'); await L.press(page, '#modal button:has-text("Annuler")'); await next();
      await doIt(); await page.waitForSelector('#modal:not(.hidden) h2:has-text("Mise en plan")'); await L.press(page, '#modal button:has-text("Fermer")');
      await L.press(page, '#coach button:has-text("Terminer")');
      L.assert(!(await page.$('#coach')), 'bulle du guide non fermée');
      const v = await page.evaluate(() => { const o = app.model.objects.find((x) => x.type === 'extrude'); return app.model.constructor.volume(app.model.finalGeometry(o).geom); });
      L.assert(L.close(v, 120 * 80 * 20, 1e-3), 'volume de la plaque du guide : ' + v);
    });

    await t.check('les 5 guides s\'ouvrent et « Faire pour moi » ne plante pas', async () => {
      const n = await page.evaluate(() => app.tutorials().length);
      L.assert(n === 5, n + ' guides');
      for (let i = 1; i < n; i++) {
        await L.reset(page);
        await page.evaluate((i) => app.startCoach(i), i);
        const steps = await page.evaluate((i) => app.tutorials()[i].steps.length, i);
        for (let k = 0; k < steps; k++) {
          await L.press(page, '#coach button:has-text("Faire pour moi")');
          await page.evaluate(() => { if (!document.querySelector('#modal').classList.contains('hidden')) app.closeModal(); if (app.mode === 'place') app.cancelMode(); });
          if (k < steps - 1) await L.press(page, '#coach button:has-text("Suivant")');
        }
        const err = await page.evaluate(() => [...document.querySelectorAll('#toast .err')].map((d) => d.textContent).join(' '));
        L.assert(!err, `guide ${i + 1} : ${err}`);
        await L.press(page, '#coach button:has-text("Terminer")');
      }
    });

    await t.check('thème sombre : bascule et mémorisation après rechargement', async () => {
      await L.ribbon(page, 'Thème clair / sombre', 'help');
      L.assert(await page.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'thème non appliqué');
      const bg = await page.evaluate(() => getComputedStyle(document.querySelector('#right')).backgroundColor);
      const p2 = await t.openApp();
      await p2.evaluate(() => { localStorage.setItem('formacad.theme', 'dark'); });
      await p2.reload();
      await p2.waitForFunction(() => window.app);
      const dark = await p2.evaluate(() => document.documentElement.dataset.theme);
      await p2.closeAll();
      L.assert(dark === 'dark', 'thème non mémorisé');
      await L.ribbon(page, 'Thème clair / sombre', 'help');
      const bg2 = await page.evaluate(() => getComputedStyle(document.querySelector('#right')).backgroundColor);
      L.assert(bg !== bg2, 'couleurs identiques en clair et en sombre : ' + bg);
    });

    await t.check('assistant IA sans compte : panneau et encadré de clé API', async () => {
      await L.press(page, '#ai-btn');
      await page.waitForSelector('#ai-panel');
      await page.waitForSelector('#ai-panel .ai-key', { timeout: 10000 });
      const r = await page.evaluate(() => {
        const k = document.querySelector('#ai-panel .ai-key');
        return { txt: k.textContent, link: k.querySelector('a[href*="claude.ai"]')?.href, input: !!k.querySelector('input'), ta: !!document.querySelector('#ai-panel textarea') };
      });
      L.assert(r.link && r.input && r.ta, 'encadré de clé incomplet : ' + JSON.stringify({ ...r, txt: r.txt.slice(0, 80) }));
      L.assert(/Clé API Anthropic/.test(r.txt), 'texte : ' + r.txt.slice(0, 100));
      // une demande sans clé ne plante pas et réaffiche l'aide
      await page.fill('#ai-panel textarea', 'Fais un bloc de 100 x 50 x 10');
      await page.press('#ai-panel textarea', 'Enter');
      await page.waitForFunction(() => /clé API/.test(document.querySelector('#ai-panel').textContent));
      await L.press(page, '#ai-panel .ai-head button:has-text("✕")');
      L.assert(!(await page.$('#ai-panel')), 'panneau non fermé');
    });

    await t.check('aide : raccourcis, vues standard et barre de vue', async () => {
      await L.ribbon(page, 'Raccourcis', 'help');
      L.assert(/Ctrl\+K/.test(await page.textContent('#modal .box')), 'raccourcis incomplets');
      await L.press(page, '#modal .actions button');
      await page.evaluate(() => app.loadExample());
      const dirs = {};
      for (const [k, v] of [['7', 'top'], ['1', 'front'], ['3', 'right'], ['0', 'iso']]) {
        await page.keyboard.press(k);
        dirs[v] = await page.evaluate(() => app.viewer.camera.position.clone().sub(app.viewer.controls.target).normalize().toArray().map((x) => Math.round(x * 100) / 100));
      }
      L.assert(dirs.top[2] > 0.99 && dirs.front[1] < -0.99 && dirs.right[0] > 0.99, 'vues : ' + JSON.stringify(dirs));
      for (const b of ['vb-ortho', 'vb-wire', 'vb-grid']) { await L.press(page, '#' + b); await L.press(page, '#' + b); }
    });

    await t.check('nouveau projet (bouton rapide) avec confirmation', async () => {
      await L.press(page, '#quick button[title="Nouveau projet"]');
      await page.waitForFunction(() => app.model.objects.length === 0);
      L.assert(await page.evaluate(() => !document.querySelector('#welcome').classList.contains('hidden')), 'accueil non réaffiché');
    });
  },
};
