# LifeOS

**LifeOS** (`v0.2.0`) is an open-source, offline-first Android productivity app built with vanilla HTML, CSS, ES Modules JavaScript, IndexedDB, and Capacitor 9.

No accounts, no backend servers, no analytics or telemetry, and no network permission — all of your data stays strictly on your device with portable, schema-validated JSON backup and restore.

---

## Screenshots (v0.2.0)

<table>
  <tr>
    <td align="center" width="33%">
      <img src="promotional-screenshots/lifeos-v0.2.0-home-dashboard.jpg" alt="LifeOS v0.2.0 Home Dashboard with Daily Pulse, Plan Today, and Floating Glass Dock" width="260" /><br />
      <strong>Home &amp; Plan Today</strong>
    </td>
    <td align="center" width="33%">
      <img src="promotional-screenshots/lifeos-v0.2.0-tasks.jpg" alt="LifeOS v0.2.0 Tasks screen with overview metrics, filters, and priority tags" width="260" /><br />
      <strong>Tasks</strong>
    </td>
    <td align="center" width="33%">
      <img src="promotional-screenshots/lifeos-v0.2.0-habits.jpg" alt="LifeOS v0.2.0 Habits screen with consistency heatmap, streaks, and 7-day strip" width="260" /><br />
      <strong>Habits</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="promotional-screenshots/lifeos-v0.2.0-goals.jpg" alt="LifeOS v0.2.0 Goals screen with progress summary, categories, and target dates" width="260" /><br />
      <strong>Goals &amp; Progress</strong>
    </td>
    <td align="center" width="33%">
      <img src="promotional-screenshots/lifeos-v0.2.0-insights.jpg" alt="LifeOS v0.2.0 Insights screen with 7D/30D activity heatmap and progress trends" width="260" /><br />
      <strong>Insights</strong>
    </td>
    <td align="center" width="33%">
      <img src="promotional-screenshots/lifeos-v0.2.0-explore-tools.jpg" alt="LifeOS v0.2.0 Explore LifeOS menu with Study, Notes & Journal, Insights, Settings, Backup, and Telegram Support" width="260" /><br />
      <strong>Explore Tools &amp; Support</strong>
    </td>
  </tr>
</table>

---

## What's New in v0.2.0

- **Plan Today** — Focus the dashboard around up to **3 daily priorities** chosen from existing tasks, habits, and goals. Stores references in IndexedDB (`daily_plans`, schema v5) without duplicating records, prevents duplicates, syncs completions and undos live across the app, asks for confirmation before marking a goal complete, resets each local calendar day, and offers optional carry-over of unfinished tasks only.
- **Goal Linking** — Associate existing **tasks, habits, and study sessions** with goals via the non-destructive `goal_links` store (schema v6) without deleting originals when unlinking. Select one progress source per goal (**Manual**, **Milestones**, **Linked Tasks**, **Linked Habits**, or **Linked Study Time**) while viewing other linked activities as supporting context. Future-dated study sessions are excluded from calculations, deleted items remain visible until unlinked (and excluded from active totals), and reaching 100% never auto-completes a goal.
- **Redesigned Insights** — Client-side analytics built from your real LifeOS data with **Weekly** / **Monthly** views, compact overview metrics, an interactive **7D** / **30D** activity heatmap (tap any day to inspect activity), habit consistency and SVG charts, period comparisons, and empty-history handling.
- **Floating Glass Dock** — Capsule-shaped translucent navigation dock positioned above Android system bars with a sliding active indicator across **Home**, **Tasks**, **Habits**, **Goals**, and **More**. Supports dark and warm light themes, safe-area insets, reduced-motion preferences, and an opaque fallback when `backdrop-filter` is unsupported.
- **What's New Popup** — A frosted-glass highlights modal shown once per release (`0.2.0-visual-redesign`). Dismissal is stored locally in the existing IndexedDB `meta` store (`whats_new_seen_release`) with no schema migration required, supporting dark/light themes and reduced-motion preferences.
- **Telegram Community Support** — A single shared community link (`https://t.me/sahilmeerapps`) available from the What's New popup and at the bottom of the **`⋮` More menu → Support → Join Telegram Community** sheet for updates, upcoming features, and feedback. *(Links open externally only when tapped.)*
- **Layered Visual Redesign** — Deep dark canvas (`#0a0b10`), warm off-white light mode (`#f5f3ee`), three-tier directional surfaces, distinct module accents (violet, blue, emerald, amber, cyan, rose), tactile press feedback, and a compact Greeting Hero with a 4-metric Daily Pulse.

---

## Core Modules

- **Dashboard** — Greeting Hero with Daily Pulse metrics, **Plan Today**, today's habits, tasks & urgency, active goals, and 7-day productivity overview.
- **Tasks** — Priority levels (Low / Medium / High), due dates, categories, **Today** / **Upcoming** / **Done** / **All** views, search, filters, and sorting.
- **Habit Tracker** — Daily and selected-weekday schedules, streak tracking across scheduled days, check-in undo, completion rates, last-7-days strip, and 12-week history heatmap in habit details.
- **Study Tracker** — Timestamp-based focus timer (accurate across backgrounding and reloads), subjects/topics, manual session entry/editing, and daily/weekly targets. *(Accessible via **More → Study**.)*
- **Goals** — **Active** / **Completed** / **Archived** views, categories, sorting (**Recent** / **Target date** / **Progress**), milestones, and **Goal Linking** with selectable progress sources.
- **Notes & Journal** — Offline **Notes** (lightweight formatting, search, tags, pinning) and **Daily Journal** (one entry per local calendar day with month calendar grid). *(Accessible via **More → Notes & Journal**.)*
- **Insights** — Weekly and monthly analytics, interactive **7D** / **30D** activity heatmap, and SVG visualizations across tasks, habits, study sessions, goals, and journaling. *(Accessible via **More → Insights**.)*
- **Settings & Local Backup** — **Theme** (`Dark`, `Light`, `System`), **Accent Colour**, **Dashboard Sections** visibility, IndexedDB storage summary, and schema-validated JSON export/restore.

---

## Installation

1. Download the signed `v0.2.0` release APK (e.g., `app-release.apk`) from [GitHub Releases](https://github.com/sahillmeer/LifeOS/releases).
2. Open the APK on your Android device (Android 8.0 / API 26 or newer) and allow installation from your browser or file manager if prompted.
3. Optional — verify the APK signing certificate SHA-256 fingerprint before installing:

   ```text
   C4:B7:B6:9C:E3:40:D5:BF:0F:10:8D:59:DC:FC:97:DE:7F:59:66:32:81:16:D6:5F:4E:2E:5A:A8:61:37:1C:8A
   ```

   *(Package ID: `app.lifeos.mobile` · Release: `v0.2.0` · `versionCode`: `2`)*

---

## Upgrading from v0.1.0 (Important Signing Change)

`v0.1.0` was distributed as a **debug-signed** APK. Starting with **`v0.2.0`**, LifeOS is signed with a **permanent release keystore** so future updates can install in place.

Android blocks installing an APK over an existing copy signed with a different certificate. **Do not uninstall v0.1.0 before exporting your data.**

1. **Export a backup in v0.1.0:** Open **Data & Local Backup** (from the **More** menu or **Settings**) and export your JSON backup (`Export JSON Backup` / `Export Complete JSON Backup`). Save the `.json` file outside the app (for example, Downloads or your own storage).
2. **Verify the backup file:** Confirm the `.json` file was saved and is non-empty before removing the old app.
3. **Uninstall LifeOS v0.1.0:** Required once so Android accepts the new permanent release signature.
4. **Install LifeOS v0.2.0:** Install the release-signed `v0.2.0` APK.
5. **Restore your backup:** Open **More → Data & Local Backup → Restore from JSON File** (or **Settings → Import & Restore Backup**), select your `.json` file, and confirm **Restore Data**. Older `v0.1.0` backups remain compatible (`BACKUP_SCHEMA_VERSION = 1`) and migrate cleanly to IndexedDB `v6` (`daily_plans` and `goal_links` start empty until you add items).

Future releases (`v0.2.1+`) signed with the same release key will update in place without requiring uninstall or restore.

---

## Architecture & Privacy

```text
LifeOS/
├── .github/workflows/          # GitHub Actions CI (tests, syntax, debug APK)
├── android/                    # Capacitor 9 Android project (app.lifeos.mobile)
│   └── app/build.gradle        # Release signing loader, R8 config, version metadata
├── capacitor.config.json       # Capacitor 9, edge-to-edge & release WebView config
├── package.json                # Scripts & Capacitor 9 dependencies (v0.2.0)
├── promotional-screenshots/    # v0.2.0 promotional gallery images (.jpg)
├── www/                        # Self-contained offline web app (zero build step)
│   ├── index.html              # App shell with local-only Content Security Policy
│   ├── manifest.webmanifest    # PWA manifest (#0a0b10)
│   ├── sw.js                   # Offline shell cache (lifeos-shell-v18)
│   ├── styles/                 # Design tokens, base, layout, components
│   └── src/
│       ├── main.js             # Application bootstrapper
│       ├── core/               # db, migrations (v6), backup, community, router, platform
│       ├── shared/             # Accessible UI primitives & pure date/format utilities
│       ├── shell/              # Floating dock shell, quick actions, What's New, Support
│       └── modules/            # dashboard (Plan Today), tasks, habits, study,
│                               # goals (Goal Linking), notes, analytics (Insights), settings
└── tests/                      # Node built-in test suite (`node --test`, 88 tests)
```

### Privacy & Security Details

- **Permissions:** `android/app/src/main/AndroidManifest.xml` declares **zero** `<uses-permission>` entries (no `INTERNET`, location, camera, contacts, or external storage permissions). The merged release APK includes only AndroidX's internal `app.lifeos.mobile.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`.
- **Content Security Policy:** `www/index.html` restricts script, connect, and font sources to `'self'` (`object-src 'none'`; `img-src 'self' data: blob:`; `style-src 'self' 'unsafe-inline'`).
- **No Android auto-backup:** `android:allowBackup="false"` keeps app storage local to the device.
- **Release WebView hardening:** `webContentsDebuggingEnabled` is set to `false` in [capacitor.config.json](capacitor.config.json).
- **Private local export:** Android JSON exports write to private cache via `@capacitor/filesystem` and open the system share sheet via `@capacitor/share` using `FileProvider`.
- **IndexedDB schema:** `DB_VERSION = 6` across 12 object stores (`meta`, `settings`, `tasks`, `habits`, `habit_logs`, `study_subjects`, `study_sessions`, `goals`, `goal_milestones`, `notes`, `daily_plans`, `goal_links`), with `BACKUP_SCHEMA_VERSION = 1` and `APP_VERSION = '0.2.0'`.

---

## Development

### Prerequisites

- **Node.js 24+** (required by `@capacitor/cli` `>=24.0.0` and used by GitHub Actions CI)
- **JDK 21** & **Android SDK** (only needed for local Android builds; `minSdkVersion 26`, `compileSdkVersion 37`, `targetSdkVersion 37`)

### Install, Test & Lint

```bash
npm ci
npm test
find www tests -name "*.js" -print0 | xargs -0 -n1 node --check
```

### Local Web Preview

```bash
npm run dev
```

Open `http://localhost:3000` in a mobile viewport (`390×844`).

### Sync Web Assets to Android

```bash
npx cap sync android
```

---

## Building Android APKs

### Debug APK (Local or GitHub Actions)

[.github/workflows/android-debug.yml](.github/workflows/android-debug.yml) runs on pushes to `main`/`master`, pull requests, and manual **Actions → Build Android Debug APK → Run workflow** dispatches:

1. Installs dependencies (`npm ci`).
2. Runs `npm test` and JavaScript syntax checks (`node --check`).
3. Syncs web assets (`npx cap sync android`).
4. Sets up JDK 21 (`temurin`), Android SDK, and Gradle caching.
5. Runs `./gradlew assembleDebug --no-daemon --stacktrace` inside `android/`.
6. Uploads `android/app/build/outputs/apk/debug/app-debug.apk` as the **`lifeos-debug-apk`** artifact.

Locally, debug builds work **without** release credentials:

```bash
./android/gradlew -p android :app:assembleDebug --no-daemon
```

### Signed Release APK / AAB (Local)

Release signing reads credentials from `android/key.properties` (Git-ignored via `android/.gitignore`). Create it locally outside version control, pointing `storeFile` to a keystore stored **outside** the repository:

```properties
storeFile=/absolute/path/to/lifeos-release.keystore
storePassword=YOUR_STORE_PASSWORD
keyAlias=lifeos-release
keyPassword=YOUR_KEY_PASSWORD
```

Then build with R8 minification enabled:

```bash
npx cap sync android
./android/gradlew -p android :app:assembleRelease --no-daemon
# Or for an App Bundle:
./android/gradlew -p android :app:bundleRelease --no-daemon
```

Output: `android/app/build/outputs/apk/release/app-release.apk` (verify signature and alignment with `apksigner verify --verbose --print-certs` and `zipalign -c -v 4`).

> **Never commit** `.keystore`, `.jks`, `.p12`, `.pfx`, `.pem`, `key.properties`, or `keystore.properties` files. The Gradle build guard stops `:app:assembleRelease` and `:app:bundleRelease` when signing credentials are missing.

---

## Community & Support

- **Telegram Community:** [Join Telegram Community](https://t.me/sahilmeerapps) — updates, upcoming features, development news, and feedback.
- Also available inside the app under **`⋮` More menu → Support**.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for code conventions, module structure, accessibility standards, and testing guidelines.

## License

[MIT](LICENSE)
