// Exports STEP / STL / OBJ / GLB / PLY / DXF 3D / DXF esquisse, imports correspondants, projet .fcad
'use strict';
const fs = require('fs');

module.exports = {
  name: 'Exports et imports',
  async run(t) {
    const { L } = t;
    const page = t.page;
    const files = {};
    let refVol = 0;

    const buildScene = () => page.evaluate(() => {
      const M = app.model;
      M.add({ type: 'plate', name: 'Plaque', params: { l: 120, w: 80, h: 8, r: 5, hd: 9, m: 10, edge: 'Aucun', er: 1 } });
      M.add({ type: 'cylinder', name: 'Axe', params: { d: 30, h: 60, c: 0 }, pos: [120, 0, 0] });
      app.docName = 'essai export';
      app.commit(); app.refresh(); app.fitView();
      return M.worldBodies().reduce((a, b) => a + M.constructor.volume(b.geom), 0);
    });
    const importedVol = (ids) => page.evaluate((ids) => ids.reduce((a, id) => a + app.model.constructor.volume(app.model.finalGeometry(app.model.get(id)).geom), 0), ids);
    /** Importe un fichier via le sélecteur de fichiers ; renvoie les ids créés */
    const importFile = async (f) => {
      const n = await page.evaluate(() => app.model.nextId);
      await page.setInputFiles('#fileInput', f);
      await page.waitForFunction((n) => app.model.nextId > n || [...document.querySelectorAll('#toast .err')].length, n, { timeout: 30000 });
      const err = await page.evaluate(() => [...document.querySelectorAll('#toast .err')].map((d) => d.textContent).join(' '));
      L.assert(!err, err);
      return page.evaluate((n) => app.model.objects.filter((o) => o.id >= n).map((o) => o.id), n);
    };

    await t.check('scène de test (plaque percée + cylindre)', async () => {
      refVol = await buildScene();
      L.assert(refVol > 70000, 'volume de référence ' + refVol);
    });

    for (const [btn, ext, check] of [
      ['STEP', 'step', async (f) => {
        const txt = fs.readFileSync(f, 'utf8');
        L.assert(/^ISO-10303-21;/.test(txt) && /END-ISO-10303-21;\s*$/.test(txt), 'en-tête / fin STEP');
        const r = await L.checkStep(f);
        L.assert(r.ok, 'STEP illisible par OpenCascade : ' + JSON.stringify(r));
        if (!r.skipped) L.assert(r.meshes === 2, `${r.meshes} corps relus (attendu 2)`);
      }],
      ['STL', 'stl', (f) => {
        const b = fs.readFileSync(f);
        const ascii = b.slice(0, 5).toString() === 'solid' && /facet/.test(b.slice(0, 400).toString());
        const n = ascii ? (b.toString().match(/facet normal/g) || []).length : b.readUInt32LE(80);
        if (!ascii) L.assert(b.length === 84 + 50 * n, `taille STL binaire incohérente (${b.length} pour ${n} triangles)`);
        L.assert(n > 100, n + ' triangles');
      }],
      ['OBJ', 'obj', (f) => {
        const txt = fs.readFileSync(f, 'utf8');
        const v = (txt.match(/^v /gm) || []).length, fc = (txt.match(/^f /gm) || []).length;
        L.assert(v > 100 && fc > 100, `OBJ : ${v} sommets, ${fc} faces`);
      }],
      ['GLB', 'glb', (f) => {
        const b = fs.readFileSync(f);
        L.assert(b.toString('ascii', 0, 4) === 'glTF' && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length, 'en-tête GLB invalide');
      }],
      ['PLY', 'ply', (f) => {
        const txt = fs.readFileSync(f, 'latin1');
        const m = /element vertex (\d+)[\s\S]*element face (\d+)/.exec(txt);
        L.assert(txt.startsWith('ply') && m && +m[1] > 100 && +m[2] > 100, 'en-tête PLY : ' + txt.slice(0, 120));
      }],
      ['DXF 3D', 'dxf', (f) => {
        const r = L.checkDxf(f);
        L.assert(r.ok, 'DXF 3D invalide : ' + (r.error || JSON.stringify(r)));
        if (!r.skipped) L.assert((r.types['3DFACE'] || 0) > 100, 'faces 3D : ' + JSON.stringify(r.types));
      }],
    ]) {
      await t.check(`export ${btn}`, async () => {
        await page.evaluate(() => app.select([]));
        const f = await L.download(page, () => L.ribbon(page, btn, 'export'));
        L.assert(f.endsWith('.' + ext), 'extension : ' + f);
        L.assert(/essai_export/.test(f), 'nom du fichier : ' + f);
        files[btn] = f;
        await check(f);
      });
    }

    for (const fmt of ['STEP', 'STL', 'OBJ', 'GLB', 'PLY']) {
      await t.check(`import ${fmt} : volume relu = volume exporté`, async () => {
        L.assert(files[fmt], 'pas de fichier exporté');
        const ids = await importFile(files[fmt]);
        L.assert(ids.length >= 1, 'aucun corps importé');
        const v = await importedVol(ids);
        L.assert(L.close(v, refVol, 0.02), `volume importé ${v.toFixed(0)} / exporté ${refVol.toFixed(0)}`);
        const types = await page.evaluate((ids) => ids.map((id) => app.model.get(id).type), ids);
        L.assert(types.every((x) => x === 'mesh'), 'types : ' + types);
        await page.evaluate((ids) => { for (const id of ids) app.model.remove(id); app.commit(); app.refresh(); }, ids);
      }, { timeout: 90000 });
    }

    await t.check('import STEP : unités et position conservées (boîte englobante)', async () => {
      const ids = await importFile(files.STEP);
      const bb = await page.evaluate((ids) => {
        const M = app.model, box = new (app.viewer.camera.position.constructor)();
        let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        for (const id of ids) { const g = M.finalGeometry(M.get(id)).geom.clone().applyMatrix4(M.worldMatrix(M.get(id))); g.computeBoundingBox(); const b = g.boundingBox; mn = mn.map((v, i) => Math.min(v, b.min.getComponent(i))); mx = mx.map((v, i) => Math.max(v, b.max.getComponent(i))); }
        void box; return { mn, mx };
      }, ids);
      const ok = Math.abs(bb.mn[0] + 60) < 0.1 && Math.abs(bb.mx[0] - 135) < 0.1 && Math.abs(bb.mx[2] - 60) < 0.1;
      L.assert(ok, 'boîte englobante : ' + JSON.stringify(bb));
      await page.evaluate((ids) => { for (const id of ids) app.model.remove(id); app.commit(); app.refresh(); }, ids);
    });

    await t.check('export DXF d\'esquisse puis import DXF (cercles, arcs, lignes)', async () => {
      await L.reset(page);
      await page.evaluate(() => {
        const o = app.model.add({ type: 'sketch', name: 'Profil', params: { entities: [
          { type: 'rect', x: 0, y: 0, w: 100, h: 50 }, { type: 'circle', c: [25, 25], r: 10 },
          { type: 'arc', c: [70, 25], r: 12, a0: 0, a1: 180 }, { type: 'line', a: [58, 25], b: [82, 25] },
          { type: 'slot', a: [10, 60], b: [60, 60], r: 5 } ] } });
        app.commit(); app.select([o.id]);
      });
      const f = await L.download(page, () => L.ribbon(page, 'DXF esquisse', 'export'));
      const r = L.checkDxf(f);
      L.assert(r.ok, 'DXF invalide : ' + (r.error || JSON.stringify(r)));
      if (!r.skipped) L.assert(r.types.CIRCLE === 1 && r.types.ARC >= 1 && (r.types.POLYLINE || 0) + (r.types.LWPOLYLINE || 0) >= 2, 'entités DXF : ' + JSON.stringify(r.types));
      files.DXF = f;
      const ids = await importFile(f);
      const sk = await page.evaluate((id) => app.model.get(id), ids[0]);
      L.assert(sk.type === 'sketch' && sk.params.entities.length >= 5, `import DXF : ${sk.type}, ${sk.params.entities.length} entités`);
      const circ = sk.params.entities.find((e) => e.type === 'circle');
      L.assert(circ && Math.abs(circ.r - 10) < 1e-6 && Math.abs(circ.c[0] - 25) < 1e-6, 'cercle relu : ' + JSON.stringify(circ));
      const loops = await page.evaluate((id) => document.querySelector('#props').textContent, ids[0]);
      void loops;
    });

    await t.check('export SVG d\'esquisse', async () => {
      const f = await L.download(page, () => L.ribbon(page, 'SVG esquisse', 'export'));
      const txt = fs.readFileSync(f, 'utf8');
      L.assert(/<svg[\s\S]*<\/svg>/.test(txt) && /mm"/.test(txt), 'SVG : ' + txt.slice(0, 100));
    });

    await t.check('projet .fcad : Ctrl+S puis réouverture identique', async () => {
      await L.reset(page);
      await page.evaluate(() => app.loadExample());
      const before = await page.evaluate(() => app.model.snapshot());
      await page.evaluate(() => document.activeElement?.blur?.());
      const f = await L.download(page, () => page.keyboard.press('Control+s'));
      L.assert(f.endsWith('.fcad'), 'extension ' + f);
      await L.reset(page);
      await page.setInputFiles('#fileInput', f);
      await page.waitForFunction(() => app.model.objects.length === 14);
      const after = await page.evaluate(() => app.model.snapshot());
      L.assert(after === before, 'projet relu différent');
      const name = await page.textContent('#docname');
      L.assert(/support_de_pignon|Exemple/.test(name), 'nom du document : ' + name);
    });

    await t.check('projet .fcad avec corps importé (maillage conservé)', async () => {
      await L.reset(page);
      await importFile(files.STL);
      const f = await L.download(page, () => page.evaluate(() => app.saveProject()));
      await L.reset(page);
      await page.setInputFiles('#fileInput', f);
      await page.waitForFunction(() => app.model.objects.length === 1);
      const v = await page.evaluate(() => app.model.constructor.volume(app.model.finalGeometry(app.model.objects[0]).geom));
      L.assert(L.close(v, refVol, 0.02), 'volume du maillage relu : ' + v);
    });

    await t.check('import d\'un fichier non pris en charge : message d\'erreur clair', async () => {
      const n0 = page.errors.length;
      const f = require('path').join(L.TMP, 'inconnu.xyz');
      fs.writeFileSync(f, 'rien');
      await page.setInputFiles('#fileInput', f);
      await page.waitForFunction(() => [...document.querySelectorAll('#toast .err')].some((d) => /non pris en charge/.test(d.textContent)));
      page.errors.length = n0; // l'erreur est volontairement journalisée dans la console
    });
  },
};
