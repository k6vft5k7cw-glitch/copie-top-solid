#!/usr/bin/env node
// Lanceur de la suite de tests navigateur FormaCAD
//   node tests/e2e/run.cjs                 → tous les domaines
//   node tests/e2e/run.cjs esquisse plans  → seulement ces domaines
//   --garder                               → conserve les fichiers exportés même si tout passe
// Teste release/FormaCAD.html ouvert en file:// (construisez d'abord : npm run build)
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('./lib.cjs');

const DOMAINS = ['demarrage', 'esquisse', 'volumes', 'catalogue', 'chaudronnerie', 'atelier', 'exports-imports', 'plans', 'interface', 'mobile'];

(async () => {
  if (!fs.existsSync(L.APP)) {
    console.error(`Fichier introuvable : ${L.APP}\nConstruisez d'abord le logiciel : npm run build`);
    process.exit(2);
  }
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const list = args.length ? DOMAINS.filter((d) => args.some((a) => d.startsWith(a))) : DOMAINS;
  if (!list.length) { console.error('Domaines connus : ' + DOMAINS.join(', ')); process.exit(2); }

  const { chromium } = L.loadPlaywright();
  const browser = await chromium.launch();
  const results = [];
  const t0 = Date.now();
  console.log(`FormaCAD – tests navigateur sur ${L.APP_URL}\nFichiers temporaires : ${L.TMP}\n`);

  for (const d of list) {
    const mod = require(path.join(__dirname, d + '.cjs'));
    console.log(`▶ ${mod.name || d}`);
    let page = null;
    const t = {
      browser,
      L,
      get page() { return page; },
      /** Change la page suivie par les contrôles (erreurs JS, captures d'écran) ; renvoie l'ancienne */
      usePage(p) { const old = page; page = p; return old; },
      openApp: (opts) => L.openApp(browser, opts),
      async check(name, fn, { timeout = 60000 } = {}) {
        const pg = page;
        const e0 = pg ? pg.errors.length : 0;
        const s = Date.now();
        let err = null;
        let timer;
        try {
          await Promise.race([fn(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`délai dépassé (${timeout / 1000} s)`)), timeout); })]);
        } catch (e) { err = e; }
        clearTimeout(timer);
        const newErr = pg ? pg.errors.slice(e0) : [];
        if (!err && newErr.length) err = new Error('erreur JavaScript : ' + newErr.join(' | '));
        const ms = Date.now() - s;
        results.push({ domain: d, name, ok: !err, ms, msg: err ? String(err.message || err).split('\n')[0] : '' });
        if (err) {
          console.log(`  ÉCHEC  ${name} — ${String(err.message || err).split('\n')[0].slice(0, 300)}`);
          if (pg) { const shot = path.join(L.TMP, `echec_${d}_${results.length}.png`); await pg.screenshot({ path: shot }).catch(() => {}); }
          if (pg) await L.reset(pg).catch(() => {});
        } else console.log(`  OK     ${name} (${(ms / 1000).toFixed(1)} s)`);
        return !err;
      },
    };
    try {
      page = await L.openApp(browser);
      await mod.run(t);
    } catch (e) {
      results.push({ domain: d, name: '(domaine interrompu)', ok: false, msg: String(e.message || e) });
      console.log(`  ÉCHEC  domaine interrompu — ${e.message}`);
    }
    if (page) await page.closeAll().catch(() => {});
    console.log('');
  }
  await browser.close();

  const ko = results.filter((r) => !r.ok);
  console.log('─'.repeat(70));
  console.log(`Résumé : ${results.length - ko.length} OK, ${ko.length} ÉCHEC sur ${results.length} contrôles en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  for (const d of list) {
    const r = results.filter((x) => x.domain === d), k = r.filter((x) => !x.ok).length;
    console.log(`  ${k ? 'ÉCHEC' : 'OK   '}  ${d.padEnd(16)} ${r.length - k}/${r.length}`);
  }
  if (ko.length) {
    console.log('\nÉchecs :');
    for (const r of ko) console.log(`  - [${r.domain}] ${r.name} : ${r.msg}`);
    console.log(`\nCaptures d'écran des échecs : ${L.TMP}`);
  }
  if (!ko.length && !process.argv.includes('--garder')) fs.rmSync(L.TMP, { recursive: true, force: true });
  process.exit(ko.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
