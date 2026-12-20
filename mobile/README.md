# Kontak Mobile (Android & iOS)

Wrapper natif **Capacitor** autour de Kontak (`https://kontak.klirline.com`) pour obtenir de vrais appels entrants sur écran verrouillé :
- **Android** : Firebase Cloud Messaging (**FCM HTTP v1** haute priorité) + notification `CATEGORY_CALL` avec `Full-Screen Intent` + écran natif `IncomingCallActivity` (sonnerie système en boucle + vibreur + boutons **Asepte** / **Refize**).
- **iOS** : **PushKit (VoIP)** + **CallKit** (écran d'appel natif iPhone, même verrouillé).

## Prérequis serveur (déjà intégrés en v30)
1. Appliquer la migration D1 `migrations/0008_device_tokens.sql` sur la base distante avant ou lors du déploiement.
2. Les push natifs restent désactivés proprement tant que les secrets FCM / APNs ne sont pas ajoutés sur le Worker Cloudflare.

---

## Étape manuelle 1 : Android (Firebase FCM)

1. Dans la [console Firebase](https://console.firebase.google.com/), crée (ou ouvre) un projet Firebase pour Kontak et ajoute une application Android avec l'ID de package :
   - `com.klirline.kontak`
2. Télécharge le fichier `google-services.json` et place-le ici :
   - `mobile/android/app/google-services.json` *(config client Firebase, versionnée dans le dépôt ; le secret GitHub Actions `ANDROID_GOOGLE_SERVICES_JSON`, s'il est défini, la remplace en CI)*
3. Dans Firebase → **Paramètres du projet → Comptes de service**, génère une clé privée JSON et configure ces 3 secrets sur le Worker Cloudflare (via `npx wrangler secret put <NOM>`) :
   - `FCM_PROJECT_ID` (ex: `kontak-xxxx`)
   - `FCM_CLIENT_EMAIL` (`client_email` du JSON)
   - `FCM_PRIVATE_KEY` (`private_key` PKCS8 PEM du JSON)
4. Compile l'APK ou l'AAB :
   ```bash
   cd mobile
   npm ci
   npx cap sync android
   cd android && ./gradlew assembleDebug
   ```
   *(En CI GitHub Actions, un APK debug de test est compilé automatiquement même sans `google-services.json`.)*

---

## Étape manuelle 2 : iOS (Apple Developer + PushKit / CallKit)

1. Un compte **Apple Developer** (99 USD/an) et un Mac avec **Xcode** sont nécessaires.
2. Installe les dépendances et ouvre le workspace Xcode :
   ```bash
   cd mobile
   npm ci
   npx cap sync ios
   cd ios/App && pod install
   open App.xcworkspace
   ```
3. Dans Xcode (**Signing & Capabilities** sur la cible `App`) :
   - Sélectionne ton équipe Apple Developer et le Bundle ID `com.klirline.kontak`.
   - Active **Push Notifications**.
   - Active **Background Modes** : `Voice over IP`, `Audio, AirPlay, and Picture in Picture`, `Remote notifications`.
4. Dans le portail [Apple Developer → Certificates, Identifiers & Profiles → Keys](https://developer.apple.com/account/resources/authkeys/list), crée une clé **APNs** (`.p8`) et configure ces secrets sur le Worker Cloudflare :
   - `APNS_KEY_ID` (ID de la clé à 10 caractères)
   - `APNS_TEAM_ID` (Team ID Apple à 10 caractères)
   - `APNS_PRIVATE_KEY` (contenu du fichier `.p8`)
   - `APNS_BUNDLE_ID` (`com.klirline.kontak`, optionnel car valeur par défaut)
