# Ganitha Run bundled runtime

This is the editable game runtime used by the learning app. Its source assets are committed under public/. Native projects, Blender sources, downloaded original scans, node_modules, build outputs and authoring artifacts are excluded. Dependencies and package-lock.json retain the original versions.

Run from the app repository:

```sh
npm ci --prefix game
npm test --prefix game
node scripts/build-game.mjs
```

The build type-checks, bundles and validates the shipped asset budget before replacing backend/public/games/ganitha-run. It never installs dependencies implicitly. Runtime development uses `npm run dev --prefix game`. The app host and API must also run for account sync.

For local automated gameplay diagnostics, `node scripts/build-game.mjs --playtest` enables the game's test hooks. The default command explicitly disables these hooks even when a parent environment sets VITE_PLAYTEST. Rebuild without the flag before distributing the game. The staged build-manifest.json records this mode.

The asset licence ledger, asset manifest and CREDITS.md are included locally for the build gate and attribution. art/layouts contains fixtures used by the runtime tests. The unused contact-shadow prototype test and Blender-only authoring test are excluded; all production runtime tests are retained. Two legacy level fixtures now resolve to this copy's public/data rather than a parent authoring folder.

IMPORT.json records the imported file hashes before these documented portability adaptations. Reimporting refuses to overwrite an existing game/ directory so later development changes are preserved.
