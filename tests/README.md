# Tests automatiques de FormaCAD

La suite `tests/e2e/` pilote le vrai logiciel dans Chromium (Playwright) : elle clique,
tape au clavier, touche l'écran (iPhone 13 émulé), télécharge les fichiers produits et les
vérifie.

## Lancer la suite

```bash
npm ci                 # une fois
npm run build          # produit release/FormaCAD.html (le fichier testé, ouvert en file://)
npm run test:e2e       # toute la suite (≈ 5 min)
```

Un seul domaine ou quelques-uns : `node tests/e2e/run.cjs esquisse plans`
(domaines : `demarrage`, `esquisse`, `volumes`, `catalogue`, `chaudronnerie`, `atelier`,
`exports-imports`, `plans`, `interface`, `mobile`).

Chaque contrôle affiche `OK` ou `ÉCHEC` avec la raison ; un résumé termine la sortie.
Le code de sortie vaut 1 s'il y a au moins un échec (utilisable en intégration continue).

## Prérequis

- **Playwright + Chromium** : `require('playwright')` local, sinon l'installation globale
  (`npm root -g`) est utilisée automatiquement. Sinon : `npm i -D playwright && npx playwright install chromium`.
- **Python 3 + ezdxf** (`pip install ezdxf`) : valide tous les DXF produits (développés, plans,
  imbrication, esquisses). Sans ezdxf, ces validations sont sautées.
- **occt-import-js** (dans `node_modules` après `npm ci`) : relit les STEP exportés avec OpenCascade.

## Fichiers

- Les fichiers exportés pendant les tests vont dans un dossier temporaire (`os.tmpdir()/formacad-e2e-*`),
  supprimé si tout passe (option `--garder` pour le conserver). En cas d'échec, une capture d'écran
  `echec_<domaine>_<n>.png` y est enregistrée.
- `tests/e2e/lib.cjs` : outils communs (ouverture de l'appli, clics dans la vue 3D, téléchargements,
  validation DXF / STEP). Un fichier par domaine exporte `{ name, run(t) }` ; chaque contrôle s'écrit
  `await t.check('libellé', async () => { … })`. Toute erreur JavaScript de la page pendant un contrôle
  le fait échouer.
