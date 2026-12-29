# Loup-Garou — Thiercelieux en local

Une adaptation locale et non officielle du Loup-Garou de Thiercelieux. Le Mac héberge la partie et les téléphones servent d’interfaces web : aucun appareil n’a besoin d’installer une application.

## Ce qui est inclus

- QR code affiché sur le Mac pour rejoindre la partie depuis le même Wi-Fi.
- Synchronisation temps réel par WebSocket, avec heartbeat, reconnexion et rechargement HTTP de secours.
- Un seul écran maître : contrôles de partie et lecture audio. Les autres écrans restent des écrans publics ou des interfaces joueur.
- Profils avec photo externalisée, code privé à 4 chiffres avec verrouillage anti-bruteforce et journal privé.
- Configuration du nombre de joueurs et des cartes, avec 15 cartes et des rôles spéciaux uniques par défaut.
- Élection du maire avant la première nuit et départage des égalités du village par le maire vivant.
- Vote individuel ou résultat global annoncé et confirmé par le maître après la discussion de table.
- Moteur de règles côté serveur : Voleur, Cupidon, loups, Petite Fille, Voyante, Sorcière, Chasseur, votes et victoires.
- Mode passe-téléphone pour jouer avec un seul appareil.
- Narration publique reformulée par Mistral LLM et voix Mistral TTS, avec repli local si l’API est indisponible.
- Persistance locale de la partie et de la configuration après redémarrage, avec récupération des sauvegardes corrompues.
- Suppression des écrans obsolètes et purge automatique des anciens MP3.

## Démarrage sur le Mac

Prérequis : **Node.js 22 ou supérieur**, un Mac et les téléphones sur le même réseau Wi-Fi privé.

```bash
npm ci
npm run build
npm start
```

Ouvrez ensuite **http://localhost:3000/host** sur le Mac.

1. Dans la console Mac, collez votre clé API Mistral. Les modèles par défaut sont `mistral-small-latest`, `voxtral-mini-tts-3-0` et la voix française Julien `voice_3159`.
2. Scannez le QR code avec un téléphone. Les deux appareils doivent être sur le même Wi-Fi ; aucun tunnel ni exposition Internet n’est créé.
3. Dans la console Mac, désignez le téléphone qui sera l’écran maître. Vous pouvez aussi ouvrir l’interface dans un onglet du Mac et en faire le maître.
4. Ajoutez les profils depuis n’importe quel écran. Transmettez à chaque joueur son code à 4 chiffres, puis chaque joueur revendique son profil sur son téléphone.
5. Réglez le nombre de joueurs et les cartes, puis lancez la partie depuis l’écran maître.

Pour une partie avec **un seul téléphone**, activez « Mode passe-téléphone » dans le salon. Le maître pourra alors voir les informations privées et saisir les actions de chaque profil. Ce mode retire volontairement le secret entre les joueurs et le maître.

### Si le QR code contient la mauvaise adresse

Le serveur détecte en priorité les interfaces `en0`, `en1`, `wlan0` et `eth0`. Vous pouvez forcer l’URL :

```bash
PUBLIC_URL=http://192.168.1.20:3000 npm start
```

Le port se change avec `PORT`. Le serveur écoute sur `0.0.0.0` par défaut pour accepter les téléphones du réseau local. N’ouvrez pas ce port sur Internet et n’utilisez pas de reverse proxy public.

## Configuration Mistral

La clé se règle dans `/host`, uniquement depuis le Mac. Elle est utilisée côté serveur pour :

- `POST https://api.mistral.ai/v1/chat/completions` : reformulation des textes publics de narration ;
- `POST https://api.mistral.ai/v1/audio/speech` : génération du MP3 dans la voix configurée.

Variables d’environnement facultatives : `MISTRAL_API_KEY`, `MISTRAL_LLM_MODEL`, `MISTRAL_TTS_MODEL`, `MISTRAL_TTS_VOICE_ID`. Elles ont la priorité sur le fichier de configuration au démarrage. Un fichier `.env` local est chargé s’il existe ; voir `.env.example`.

La configuration est enregistrée dans `data/config.json` avec des permissions `0600`. **Le fichier n’est pas chiffré au repos** : protégez la session de votre Mac. Le dossier `data/` est ignoré par Git. La clé n’est jamais envoyée aux téléphones ni retournée par l’API.

Sans clé, la partie reste jouable : les textes déterministes sont affichés et l’écran maître peut utiliser la synthèse vocale du navigateur. Si Mistral LLM échoue, le texte de secours est conservé ; si Mistral TTS échoue, la voix navigateur peut prendre le relais. Les narrations dépassées par une nouvelle étape sont abandonnées au lieu d’être jouées en retard, et les MP3 orphelins sont purgés.

## Paquet de cartes par défaut

Le salon commence avec **13 joueurs et 15 cartes**, donc deux cartes écartées :

| Carte | Quantité |
|---|---:|
| Chasseur | 1 |
| Cupidon | 1 |
| Simple Loup-Garou | 2 |
| Petite Fille | 1 |
| Simple Villageois | 7 |
| Sorcière | 1 |
| Voleur | 1 |
| Voyante | 1 |

Le nombre de joueurs est configurable de 6 à 18. Le paquet doit contenir le nombre de profils, plus zéro, une ou deux cartes écartées. Seuls les Loups-Garous et les Villageois peuvent être empilés ; chaque rôle spécial est limité à une carte. Après la distribution, le village élit son maire avant la première nuit. En cas d’égalité au vote du village, le maire vivant choisit entre les joueurs ex æquo. Toutes les adaptations de règles sont documentées dans [docs/LIBERTIES.md](docs/LIBERTIES.md).

## Confidentialité et réseau

- Les rôles, journaux privés, tokens et hashes de PIN ne sont sérialisés que pour le client concerné.
- Les PIN sont hashés avec `scrypt` asynchrone ; ils ne sont jamais stockés en clair. Cinq échecs déclenchent un verrouillage progressif, et le reset du PIN est réservé au salon.
- L’audio n’est accessible que par le client maître authentifié.
- La console `/host` et ses API sont réservées aux connexions loopback du Mac, avec validation de l’en-tête `Host` contre le DNS rebinding et un en-tête personnalisé contre les mutations CSRF.
- Un profil peut être réattribué à un nouvel écran avec son PIN lorsque l’ancien écran est hors ligne ; des pings WebSocket protocole détectent les sockets morts.
- Les photos sont compressées dans le navigateur puis stockées dans `data/photos/`, pas dans `game.json`. Elles sont servies par une route authentifiée avec cache HTTP et ETag ; les anciennes photos base64 sont migrées automatiquement.
- Les écrans peuvent être supprimés depuis le maître ou `/host`. Les anciens écrans non réclamés et hors ligne sont purgés au démarrage.
- Une sauvegarde illisible est renommée en `game.json.corrupt` et remplacée par un état neuf ; un avertissement reste visible dans `/host`.
- Les tokens et hashes sont eux aussi dans `data/game.json`, en `0600`. Ce mécanisme protège du secret entre joueurs, pas d’un attaquant ayant accès au fichier ou au Wi-Fi.

Utilisez uniquement un Wi-Fi privé de confiance. Le code de salon n’est pas une authentification forte et l’application n’est pas conçue pour être exposée sur Internet.

## Vérification

```bash
npm run check
npm test
npm run build
```

Les tests couvrent les transitions de nuit, les pouvoirs, les amoureux, le Chasseur, les votes, la confidentialité de sérialisation, les routes maître, les PIN, le mode un téléphone, la persistance et les appels Mistral simulés. Aucun test ne consomme de crédit API.

## Structure

- `src/engine.ts` : machine à états et règles, indépendantes de Mistral.
- `src/server.ts` : HTTP, WebSockets, authentification et console Mac.
- `src/narrator.ts` : file LLM/TTS et replis.
- `src/serialize.ts` : séparation stricte public/privé.
- `src/storage.ts` : persistance atomique locale.
- `public/` : interfaces vanilla JS sans build ni CDN.
- `test/` : tests Node.

## Limites actuelles

Application web locale, pas une application native App Store. Pas de minuteur automatique, de chat vocal, de matchmaking Internet ni de nouveaux rôles au-delà des huit cartes demandées. Le maître peut passer les actions non soumises ou fermer un vote pour débloquer un joueur déconnecté, sans effacer les actions déjà reçues. La partie est rythmée par le maître, tandis que les transitions se font automatiquement lorsque toutes les actions requises sont reçues.

Les textes de cartes sont des résumés originaux. La page Fandom fournie n’a pas pu être lue automatiquement ; aucune image ou description n’y a été copiée. Ce projet est une adaptation de fan, sans affiliation avec les éditeurs du jeu.
