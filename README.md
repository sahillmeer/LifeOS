# LifeOS

**LifeOS** is an open-source, offline-first Android productivity application built with vanilla HTML, CSS, ES Modules JavaScript, IndexedDB, and Capacitor 9.

No accounts, no cloud servers, no telemetry, and zero unnecessary Android permissions — all user data stays strictly on your device with portable JSON backup and restore.

---

## Features

- **Dashboard** — Today's date & summary, pending/overdue tasks, daily habit checklist, active goal progress, and 7-day productivity overview.
- **Tasks** — Priority levels (Low/Medium/High), due dates, categories, Today/Upcoming/Completed/All views, filters, and sorting.
- **Habit Tracker** — Daily and selected-weekday schedules, accurate streak tracking across scheduled days, check-in undo, completion rates, and a 12-week activity heatmap.
- **Study Tracker** — Timestamp-based study timer (accurate across backgrounding and reloads), subjects/topics, manual session entry/editing, and daily/weekly targets.
- **Goals** — Active/Completed/Archived views, milestone-driven or manual percentage progress, overdue detection, and deadline sorting.
- **Notes & Journal** — Offline notes with lightweight formatting, search, tags, pinning, and a one-entry-per-local-day journal with calendar grid.
- **Productivity Analytics** — Client-side daily, weekly, and monthly summaries and SVG visualizations across tasks, habits, study sessions, goals, and journaling.
- **Settings & Local Backup** — Dark, Light, and System themes, accent color presets, dashboard customization, IndexedDB storage summary, and schema-validated JSON export/import (via browser download or Android share sheet).

---

## Architecture & Privacy

```text
lifeos/
├── .github/workflows/        # GitHub Actions Android debug APK build workflow
├── android/                  # Generated Capacitor 9 Android project (package: app.lifeos.mobile)
├── capacitor.config.json     # Capacitor 9 & SystemBars edge-to-edge configuration
├── package.json              # Scripts & Capacitor 9 dependencies
├── www/                      # Self-contained offline web app
│   ├── index.html            # App shell with strict local-only Content Security Policy
│   ├── manifest.webmanifest  # PWA manifest
│   ├── sw.js                 # Offline cache for browser usage
│   ├── styles/               # Design tokens, base reset, layout, UI components
│   └── src/
│       ├── main.js           # Application bootstrapper
│       ├── core/             # IndexedDB client, migrations, router, registry, backup, platform
│       ├── shared/           # Accessible UI primitives & pure date/format utilities
│       ├── shell/            # Bottom-nav shell, quick-add actions, backup sheet
│       └── modules/          # Dashboard, Tasks, Habits, Study, Goals, Notes, Analytics, Settings
└── tests/                    # Node built-in test suite (`node --test`)
```

### Privacy & Minimal Android Permissions

- `android/app/src/main/AndroidManifest.xml` requests **no network (`INTERNET`), location, camera, contacts, or external storage permissions**.
- Backup exports on Android write JSON files to the app's private cache via `@capacitor/filesystem` and invoke the system chooser via `@capacitor/share` using `FileProvider`.

---

## Development

### Prerequisites

- Node.js 20+ (tested on Node 26)
- JDK 21 & Android SDK (only needed for local Android compilation; automated APK builds run in GitHub Actions)

### Run Tests & Syntax Checks

```bash
npm test
find www tests -name "*.js" -print0 | xargs -0 -n1 node --check
```

### Preview in Browser

```bash
npm run dev
```

Open `http://localhost:3000` in a mobile viewport (`390×844`).

### Sync Web Changes to Android

```bash
npx cap sync android
```

---

## Building the Android Debug APK (GitHub Actions)

Because on-device Android development environments do not include a local JDK or Android SDK, [.github/workflows/android-debug.yml](.github/workflows/android-debug.yml) automates building `app-debug.apk` cleanly:

1. Installs dependencies with `npm ci`.
2. Runs the full unit test suite (`npm test`) and JavaScript syntax checks.
3. Syncs `www/` and Capacitor plugins via `npx cap sync android`.
4. Configures JDK 21 (`temurin`), Android SDK licenses, and Gradle caching.
5. Builds `./gradlew assembleDebug` inside `android/`.
6. Uploads `android/app/build/outputs/apk/debug/app-debug.apk` as the **`lifeos-debug-apk`** workflow artifact.

You can trigger a build manually anytime via **Actions → Build Android Debug APK → Run workflow**.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for code conventions, module structure, accessibility standards, and testing guidelines.

## License

[MIT](LICENSE)
