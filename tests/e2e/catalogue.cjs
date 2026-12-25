// Catalogue de composants normalisés : géométrie de toutes les tailles, recherche, pose, accroche dans les trous
'use strict';
module.exports = {
  name: 'Catalogue',
  async run(t) {
    const { L } = t;
    const page = t.page;

    await t.check('335 composants : géométrie valide (triangles, pas de NaN, volume > 0)', async () => {
      const r = await page.evaluate(() => {
        const cmds = app.commandList().filter((c) => c.group.startsWith('Catalogue'));
        const bad = [];
        let tris = 0;
        for (const c of cmds) {
          try {
            c.fn();
            const spec = app.place && app.place.spec;
            if (!spec) { bad.push(`${c.label} : pas de placement`); continue; }
            const g = app.model.baseGeometry(spec);
            const pos = g && g.getAttribute('position');
            if (!pos || pos.count < 3) { bad.push(`${c.label} : géométrie vide`); continue; }
            const a = pos.array;
            let nan = false;
            for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { nan = true; break; }
            const v = app.model.constructor.volume(g);
            if (nan) bad.push(`${c.label} : coordonnées NaN`);
            else if (!(v > 0)) bad.push(`${c.label} : volume ${v.toFixed(1)}`);
            tris += pos.count / 3;
          } catch (e) { bad.push(`${c.label} : ${e.message}`); } finally { app.cancelMode(); }
        }
        return { n: cmds.length, bad, tris };
      });
      L.assert(r.n >= 335, `${r.n} composants dans la palette (attendu ≥ 335)`);
      L.assert(!r.bad.length, `${r.bad.length} composant(s) en défaut : ${r.bad.slice(0, 12).join(' | ')}`);
    }, { timeout: 180000 });

    await t.check('recherche « 6204 » dans le catalogue puis pose du roulement', async () => {
      await L.reset(page);
      await L.press(page, '.paneltabs button[data-pane="lib"]');
      await page.fill('#libsearch', '6204');
      const chip = page.locator('#liblist .chip', { hasText: /^6204$/ }).first();
      await L.press(page, chip);
      const o = await L.placeAtCenter(page);
      L.assert(o.type === 'part' && o.params.size === '6204', JSON.stringify(o.params));
      const v = await L.volumeOf(page, o.id);
      const ring = Math.PI / 4 * (47 * 47 - 20 * 20) * 14; // encombrement 20×47×14
      L.assert(v > ring * 0.3 && v < ring, `volume ${v.toFixed(0)} hors de l'encombrement ${ring.toFixed(0)}`);
    });

    await t.check('changement de taille dans la bulle (M8 → M10) d\'une vis CHC', async () => {
      await page.fill('#libsearch', 'chc M8');
      await L.press(page, page.locator('#liblist .chip', { hasText: /^M8$/ }));
      const o = await L.placeAtCenter(page, 0.3, 0.6);
      L.assert(o.params.family === 'iso4762', 'famille ' + o.params.family);
      await page.selectOption('#hud [data-k="hud.size"]', 'M10');
      await page.waitForFunction((id) => app.model.get(id).params.size === 'M10', o.id);
      const name = await page.evaluate((id) => app.model.displayName(app.model.get(id)), o.id);
      L.assert(/M10/.test(name), 'nom affiché : ' + name);
    });

    await t.check('vis CHC M8 accrochée automatiquement dans un trou lamé de l\'exemple', async () => {
      await page.evaluate(() => { app.model.reset(); app.loadExample(); });
      await page.evaluate(() => app.libSearch('chc M8'));
      await L.press(page, page.locator('#liblist .chip', { hasText: /^M8$/ }));
      await page.waitForFunction(() => app.mode === 'place');
      const hole = await page.evaluate(() => { const h = app.model.objects.find((o) => o.type === 'hole' && o.params.kind === 'lamage' && o.params.d === 9); const p = new app.viewer.camera.position.constructor().setFromMatrixPosition(app.model.worldMatrix(h)); return p.toArray(); });
      const s = await L.toScreen(page, hole);
      await page.mouse.move(s.x + 30, s.y + 30);
      await page.mouse.move(s.x + 4, s.y + 3, { steps: 3 });
      const label = await page.textContent('#cursorLabel');
      L.assert(/trou/i.test(label), 'pas d\'indication « Dans le trou » : ' + label);
      const n = await page.evaluate(() => app.model.objects.length);
      await page.mouse.click(s.x + 4, s.y + 3);
      await page.waitForFunction((n) => app.model.objects.length > n, n);
      await page.keyboard.press('Escape');
      const o = await page.evaluate(() => app.model.objects[app.model.objects.length - 1]);
      const d = Math.hypot(o.pos[0] - hole[0], o.pos[1] - hole[1]);
      L.assert(d < 0.01 && Math.abs(o.pos[2] - (hole[2] - 8.6)) < 0.01, `vis mal placée : ${o.pos} (trou ${hole})`);
    });

    await t.check('liens vers les catalogues fabricants présents', async () => {
      const n = await page.locator('#liblist .lib-online a[href^="http"]').count();
      L.assert(n >= 3, n + ' liens');
    });
  },
};
