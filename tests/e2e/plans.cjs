// Mise en plan (A4 / A3 / A0 / sans cadre), nomenclature + CSV, ZIP des développés, propriétés physiques
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

module.exports = {
  name: 'Plans et nomenclature',
  async run(t) {
    const { L } = t;
    const page = t.page;

    await t.check('mise en plan de l\'exemple : aperçu avec vues, cotes et cartouche', async () => {
      await page.evaluate(() => app.loadExample());
      await L.ribbon(page, 'Plan 2D (DXF / PDF)', 'export');
      await page.waitForSelector('#modal:not(.hidden) .drawing-preview svg', { timeout: 30000 });
      const svg = await page.innerHTML('#modal .drawing-preview');
      L.assert(svg.length > 5000 && /Exemple/.test(svg), 'aperçu SVG incomplet (' + svg.length + ' car.)');
    });

    for (const [paper, label, re] of [['A4', 'A4', /A4 paysage – échelle 1:\d+(,\d+)?/], ['A3', 'A3', /A3 paysage – échelle/], ['A0', 'A0', /A0 paysage – échelle/], ['Aucun', 'sans cadre', /Échelle 1:1 \(sans cadre\)/]]) {
      await t.check(`plan ${label} : échelle normalisée et DXF valide (ezdxf)`, async () => {
        await page.selectOption('#modal .drawing-opts select', paper);
        await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#modal .drawing-opts .note').textContent), re.source);
        const sc = await page.textContent('#modal .drawing-opts .note');
        const f = await L.download(page, () => L.press(page, '#modal button:has-text("Télécharger DXF")'));
        const r = L.checkDxf(f);
        L.assert(r.ok, 'DXF invalide : ' + (r.error || JSON.stringify(r)));
        if (!r.skipped) L.assert(r.n > 100 && (r.types.TEXT || r.types.MTEXT), `${r.n} entités, types ${JSON.stringify(r.types)} (${sc})`);
        if (paper === 'A4') {
          const m = /1:(\d+)/.exec(sc);
          L.assert(m && [1, 2, 5, 10, 20].includes(+m[1]), 'échelle non normalisée : ' + sc);
        }
      }, { timeout: 90000 });
    }

    await t.check('plan : téléchargement SVG et impression / PDF sans erreur', async () => {
      const f = await L.download(page, () => L.press(page, '#modal button:has-text("Télécharger SVG")'));
      L.assert(/<svg/.test(fs.readFileSync(f, 'utf8')), 'SVG invalide');
      await L.press(page, '#modal button:has-text("Imprimer / PDF")');
      await page.waitForTimeout(300);
      await L.press(page, '#modal button:has-text("Fermer")');
    });

    await t.check('nomenclature de l\'exemple : 6 lignes, 4 vis CHC, masse totale', async () => {
      await L.ribbon(page, 'Nomenclature', 'tools');
      await page.waitForSelector('#modal:not(.hidden) table.tbl');
      const rows = await page.$$eval('#modal table.tbl:first-of-type tr', (trs) => trs.slice(1).map((tr) => [...tr.children].map((td) => td.textContent)));
      L.assert(rows.length === 6, rows.length + ' lignes : ' + rows.map((r) => r[2]).join(' | '));
      L.assert(rows.some((r) => r[1] === '4' && /M8/.test(r[2]) && /4762/.test(r[3])), 'ligne des 4 vis CHC M8 absente');
      const total = await page.textContent('#modal .box');
      const m = /Masse totale : ([\d,]+) kg/.exec(total);
      L.assert(m && +m[1].replace(',', '.') > 0.3 && +m[1].replace(',', '.') < 5, 'masse totale : ' + (m && m[1]));
    });

    await t.check('nomenclature CSV (Excel) : en-tête, séparateur « ; », décimales à virgule', async () => {
      const f = await L.download(page, () => L.press(page, '#modal button:has-text("Exporter CSV")'));
      const txt = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
      const lines = txt.split('\r\n');
      L.assert(/Nomenclature/.test(lines[0]) && /"Rep";"Qté";"Désignation"/.test(lines[2]), 'en-tête CSV : ' + lines.slice(0, 3).join(' / '));
      const data = lines.slice(3).filter((l) => /^\d+;/.test(l));
      L.assert(data.length === 6, data.length + ' lignes de données');
      L.assert(data.every((l) => l.split(';').length === 6 && /\d,\d|;0$/.test(l)), 'colonnes / décimales : ' + data[0]);
      await L.press(page, '#modal button:has-text("Fermer")');
    });

    await t.check('propriétés physiques : volume, masse, encombrement', async () => {
      await L.ribbon(page, 'Propriétés physiques', 'tools');
      const txt = await page.textContent('#modal .box');
      L.assert(/Encombrement global : [\d,]+ × [\d,]+ × [\d,]+ mm/.test(txt), txt.slice(-200));
      await L.press(page, '#modal .actions button');
    });

    await t.check('ZIP des développés : un DXF valide par tôle, classés par épaisseur', async () => {
      await L.reset(page);
      await page.evaluate(() => {
        for (const [kind, e] of [['shell', 3], ['bent', 2], ['transition', 1.5]]) {
          app.placeSheet(kind); const p = { ...app.place.spec.params, e }; app.cancelMode();
          app.model.add({ type: 'sheet', params: p });
        }
        app.commit(); app.refresh();
      });
      const f = await L.download(page, () => L.ribbon(page, 'Tous les développés (ZIP)', 'export'));
      const dir = path.join(L.TMP, 'zip_' + Date.now());
      const names = JSON.parse(execFileSync('python3', ['-c', 'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);z.extractall(sys.argv[2]);print(json.dumps(z.namelist()))', f, dir], { encoding: 'utf8' }));
      L.assert(names.length === 3, 'fichiers : ' + names);
      for (const ep of ['ep3mm/', 'ep2mm/', 'ep1,5mm/']) L.assert(names.some((n) => n.startsWith(ep)), `dossier ${ep} absent : ${names}`);
      for (const n of names) { const r = L.checkDxf(path.join(dir, n)); L.assert(r.ok, `${n} invalide : ${r.error || JSON.stringify(r)}`); }
    });
  },
};
