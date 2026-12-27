# Kontak v33

Messagerie temps réel et appels audio/vidéo (WebRTC), en créole haïtien.
Servie par **Cloudflare Workers** : un Worker (`src/worker.js`), un Durable Object
`KontakRoom` pour les WebSockets, une base **D1** (`kontak`), un bucket **R2** privé
(`kontak-media`, notes vocales et photos) et les fichiers statiques de `public/`.

Production : https://kontak.pipoxdavensonazor.workers.dev

## Identité visuelle (v27)

Logo carré (K blanc et point vert `#1EBB62` sur fond marine `#0C1C36`), favicon SVG + ICO,
`apple-touch-icon` 180px, icônes PWA 192/512 (`any`) et `maskable-512.png` (zone sûre).
Les couleurs et la forme du K sont reprises de l’ancien `icon-512.png` (qui n’était pas carré).
Pour régénérer les fichiers : `python3 scripts/generate-icons.py`.

## Interface (v28)

Le numéro de version n’est plus affiché dans l’interface (il reste dans le cache
du service worker, `console` et `GET /version`). La barre de connexion n’apparaît
qu’en cas de problème, en créole simple. Les pastilles marketing (« Mòd SAT », etc.),
le pied de page technique et le bouton TURN ont été retirés ; TURN reste actif
côté serveur. Langue, contraste et mode « Rezo fèb » sont dans le menu Paramèt.

## Appels natifs Android & iOS (v30)

- Migration D1 `0008_device_tokens.sql` et module `src/native-push.js` (FCM HTTP v1 haute priorité pour Android + APNs VoIP PushKit pour iOS, 100 % Web Crypto).
- Bridge Capacitor dans `public/app.js` + sonnerie téléphonique multi-harmoniques dans l'app web.
- Projet mobile natif dans `mobile/` (`mobile/android` + `mobile/ios`, voir `mobile/README.md`).

## Mot-symbole (v29)

Le nom s’affiche en un seul mot, **Kontak** (« tak » reste vert). L’espace visible
entre « Kon » et « tak » venait du `gap` flex du bandeau ; le mot est maintenant
dans un seul élément `.wordmark`.




## Démarrer en local

```sh
npm ci
npm run vapid:gen -- --dotenv > .dev.vars   # clés de test, fichier ignoré par git
npm run db:migrate:local
npm run dev                                  # wrangler dev sur http://localhost:8787
```

## Tests

```sh
npm test            # vitest + @cloudflare/vitest-plugin (runtime Workers, D1 local)
```

La CI GitHub Actions (`.github/workflows/ci.yml`) lance `npm ci`, les tests,
`npm audit --audit-level=high` et `wrangler deploy --dry-run`.

## Secrets requis (jamais dans le dépôt)

| Nom | Rôle | Obligatoire |
| --- | --- | --- |
| `VAPID_PUBLIC` | clé publique Web Push (base64url) | oui, sinon `/vapid` répond 503 et pas de notifications |
| `VAPID_JWK` | clé privée VAPID au format JWK (JSON) | oui |
| `TURN_KEY_ID` / `TURN_API_TOKEN` | relais TURN Cloudflare Calls (Realtime) | non : sans eux, `/turn` donne STUN seul |
| `ALLOWED_ORIGINS` | origines WebSocket en plus du domaine du Worker (liste séparée par des virgules) | non |
| `BIRD_ACCESS_KEY` | clé API Bird (`sms:write`) pour envoyer le SMS de vérification | non : sans elle, la vérification SMS est désactivée en production |

```sh
npm run vapid:gen                       # imprime une nouvelle paire, n'écrit rien
npx wrangler secret put VAPID_PUBLIC    # coller la valeur
npx wrangler secret put VAPID_JWK
```

Changer la paire VAPID est sans risque : l'application compare la clé du serveur à celle
de son abonnement et se réabonne toute seule ; les abonnements morts (404/410) sont supprimés.

## Déployer

```sh
npm test