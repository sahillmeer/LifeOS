# Contributing to LifeOS

Thank you for helping build **LifeOS**! This project prioritizes simplicity, offline reliability, accessibility, and clean modular JavaScript so anyone can inspect and contribute without fighting complex tooling.

---

## Project Conventions

### 1. Vanilla ES Modules (Zero Build Step)

- All browser code lives under `www/src/` using standard ES Modules (`import` / `export`).
- Do **not** introduce runtime npm dependencies inside `www/`.
- Use relative `.js` file extensions in all imports (e.g., `import { createEl } from '../../shared/utils/dom.js';`).

### 2. Module Isolation

Each productivity feature lives in its own folder under `www/src/modules/<feature>/`:

```text
www/src/modules/<feature>/
├── index.js      # Route lifecycle: mount(container, ctx), unmount(), module metadata
├── service.js    # Business logic & IndexedDB queries (no direct DOM manipulation)
└── view.js       # Accessible DOM rendering using shared/ui & shared/utils/dom
```

- Cross-module communication goes through `core/event-bus.js` or read-only service exports.
- Never manipulate another module's IndexedDB object store directly outside its `service.js` (except `core/backup.js`).

### 3. Security & Privacy

- **Never** use `innerHTML` with untrusted or user-entered text. Use `textContent` or helpers in `www/src/shared/utils/dom.js`.
- **Never** add network requests, analytics SDKs, or external CDNs. Keep all fonts, icons, and assets local.

### 4. Accessibility & Mobile Ergonomics

- Interactive controls must have a minimum `48px × 48px` hit area (`--touch-min`).
- Preserve visible focus rings (`:focus-visible`) and keyboard navigation.
- Modals and bottom sheets must trap focus, close on `Escape`, and restore focus on close.
- Support `prefers-reduced-motion: reduce`.

### 5. Documentation & Testing

- Document public functions and modules with JSDoc (`/** ... */`).
- Add unit tests under `tests/` using `node:test` and `node:assert/strict`.
- Run `npm test` before submitting a pull request.
