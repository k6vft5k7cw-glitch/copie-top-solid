// Atelier : G-code laser / plasma / oxycoupage / fraisage, imbrication, calculateurs
'use strict';
const fs = require('fs');

/** Analyse rapide d'un programme G-code */
function parseNc(txt) {
  const lines = txt.split('\n');
  const xs = [], ys = [];
  for (const l of lines) {
    if (!/^G1 /.test(l)) continue;
    const x = /X(-?[\d.]+)/.exec(l), y = /Y(-?[\d.]+)/.exec(l);
    if (x) xs.push(+x[1]); if (y) ys.push(+y[1]);
  }
  return {
    lines, xs, ys,
    count: (re) => lines.filter((l) => re.test(l)).length,
    comments: lines.filter((l) => /^\(Contour/.test(l)),
  };
}

module.exports = {
  name: 'Atelier (CN, imbrication, calculs)',
  async run(t) {
    const { L } = t;
    const page = t.page;
    let plate;

    const openCam = async (proc) => {
      await page.evaluate((id) => app.select([id]), plate.id);
      await L.ribbon(page, proc === 'mill' ? 'Programme fraisage' : 'Programme découpe', 'fab');
      await page.waitForSelector('#modal:not(.hidden) .cam-prev svg');
      if (proc !== 'mill' && proc !== 'laser') {
        await page.locator('#modal .cam-opts select').first().selectOption(proc);
        await page.waitForFunction((p) => document.querySelector('#modal .cam-opts select').value === p && document.querySelector('#modal .cam-prev svg'), proc);
      }
      const f = await L.download(page, () => L.press(page, '#modal button:has-text("Télécharger le G-code")'));
      await L.press(page, '#modal button:has-text("Fermer")');
      return { f, nc: parseNc(fs.readFileSync(f, 'utf8')) };
    };

    await t.check('G-code laser d\'une plaque percée : 5 contours, trous d\'abord, saignée compensée', async () => {
      await page.evaluate(() => localStorage.removeItem('formacad.cam'));
      await L.ribbon(page, 'Plaque percée', 'create');
      plate = await L.placeAtCenter(page);
      const { f, nc } = await openCam('laser');
      L.assert(/_laser\.nc$/.test(f), 'nom du fichier : ' + f);
      L.assert(nc.lines[2].startsWith('G21 G90'), 'en-tête : ' + nc.lines[2]);
      L.assert(nc.count(/^M3$/) === 5 && nc.count(/^M5$/) === 5, `allumages ${nc.count(/^M3$/)} / extinctions ${nc.count(/^M5$/)}`);
      L.assert(nc.comments.length === 5 && nc.comments.slice(0, 4).every((c) => /interieur/.test(c)) && /exterieur/.test(nc.comments[4]), 'ordre des contours : ' + nc.comments.join(','));
      const maxX = Math.max(...nc.xs);
      L.assert(Math.abs(maxX - 60.15) < 0.05, `X maxi ${maxX} (attendu 60,15 : bord + demi-saignée 0,15)`);
      L.assert(nc.lines[nc.lines.length - 2] === 'M30', 'fin de programme M30 absente');
    });

    await t.check('G-code plasma et oxycoupage (saignées 1,6 / 2 mm)', async () => {
      for (const [proc, half] of [['plasma', 0.8], ['oxy', 1.0]]) {
        const { f, nc } = await openCam(proc);
        L.assert(new RegExp(`_${proc}\\.nc$`).test(f), 'nom : ' + f);
        const maxX = Math.max(...nc.xs);
        L.assert(Math.abs(maxX - (60 + half)) < 0.05, `${proc} : X maxi ${maxX}, attendu ${60 + half}`);
        L.assert(nc.count(/^G4 P/) === 5, `${proc} : temporisations de perçage ${nc.count(/^G4 P/)}`);
      }
    });

    await t.check('G-code fraisage : fraise Ø6, 6 passes de 1,5 sur 8 mm, broche S12000', async () => {
      const { f, nc } = await openCam('mill');
      L.assert(/_fraisage\.nc$/.test(f), 'nom : ' + f);
      L.assert(nc.count(/^S12000 M3$/) === 1, 'broche');
      const zs = nc.lines.filter((l) => /^G1 Z/.test(l));
      L.assert(zs.length === 5 * 6, `${zs.length} plongées (attendu 5 contours × 6 passes)`);
      L.assert(Math.min(...zs.map((l) => +/Z(-?[\d.]+)/.exec(l)[1])) === -8, 'profondeur finale');
      const maxX = Math.max(...nc.xs);
      L.assert(Math.abs(maxX - 63) < 0.05, `X maxi ${maxX} (attendu 63 : bord + rayon d'outil)`);
    });

    await t.check('imbrication : 12 plaques sur une tôle 3000 × 1500, DXF valide et G-code', async () => {
      await page.evaluate(() => app.select([]));
      await L.ribbon(page, 'Imbrication', 'fab');
      await page.waitForSelector('#modal:not(.hidden) .cam-prev svg');
      await L.setField(page, '#modal .nest-list input[type="text"]', '12');
      await page.waitForFunction(() => /12/.test(document.querySelector('#modal .info').textContent));
      const info = await page.textContent('#modal .info');
      L.assert(/Tôles nécessaires\s*1/.test(info) && /Pièces placées\s*12/.test(info), 'statistiques : ' + info);
      const f = await L.download(page, () => L.press(page, '#modal button:has-text("Télécharger le DXF")'));
      const r = L.checkDxf(f);
      L.assert(r.ok, 'DXF imbrication invalide : ' + (r.error || JSON.stringify(r)));
      if (!r.skipped) L.assert(r.layers.includes('CONTOUR') && r.layers.includes('TOLE'), 'calques : ' + r.layers);
      const g = await L.download(page, () => L.press(page, '#modal button:has-text(".nc")'));
      const nc = parseNc(fs.readFileSync(g, 'utf8'));
      L.assert(nc.count(/^M3$/) === 12 * 5, `contours découpés : ${nc.count(/^M3$/)} (attendu 60)`);
      await L.press(page, '#modal button:has-text("Fermer")');
    });

    const CALC = [
      ['Ajustements ISO', /jeu de 7 à 41 µm/, 'Ø25 H7/g6'],
      ['Usinage', /tr\/min/, 'conditions de coupe'],
      ['Poutre (RDM)', /Contrainte maxi[\s\S]*MPa/, 'poutre'],
      ['Boulons / soudure', /Taux d'utilisation[\s\S]*%/, 'boulons'],
      ['Transmission', /1.476 mm/, 'courroie D200/d100/entraxe 500 → 1476 mm'],
      ['Roulements / ressorts', /3.417 h/, '6204 C=13,5 kN P=2 kN 1500 tr/min → 3417 h'],
      ['Vérins / hydraulique', /1,18 kN/, 'vérin Ø50 à 6 bar → 1,18 kN'],
      ['Pliage', /76,18 mm/, 'pli 50/30 à 90°, e=2, Ri=2, K=0,33 → 76,18 mm'],
      ['Masse', /11,775 kg/, 'tôle acier 1000×500×3 → 11,775 kg'],
      ['Perçage / taraudage', /M8[\s\S]*6,8/, 'M8 → foret 6,8'],
    ];
    await t.check('calculateurs : les 10 onglets donnent les valeurs de référence', async () => {
      await page.evaluate(() => { app.select([]); document.activeElement?.blur?.(); });
      await page.keyboard.press('c');
      await page.waitForSelector('#modal:not(.hidden) .calc-tabs');
      const errs = [];
      for (const [tab, re, what] of CALC) {
        await L.press(page, `#modal .calc-tabs button:text-is("${tab}")`);
        await page.waitForSelector(`#modal .calc-tabs button.on:text-is("${tab}")`);
        const txt = await page.evaluate(() => document.querySelector('#modal .box').textContent);
        if (/hors plage|errbox/.test(txt)) errs.push(`${tab} : erreur affichée`);
        if (!re.test(txt)) errs.push(`${tab} (${what}) : ${re} introuvable`);
      }
      L.assert(!errs.length, errs.join(' ; '));
    });

    await t.check('calculateur d\'ajustement : saisie Ø hors plage signalée', async () => {
      await L.press(page, '#modal .calc-tabs button:text-is("Ajustements ISO")');
      await page.locator('#modal .field input').first().fill('900');
      await page.locator('#modal .field input').first().dispatchEvent('input');
      L.assert(await page.locator('#modal .errbox').count() === 1, 'pas de message d\'erreur');
      await L.press(page, '#modal .actions button:has-text("Fermer")');
    });
  },
};
