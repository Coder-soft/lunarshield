# Contributing / adding a new launcher version

Lunar Client ships often. The patcher is designed so a new build either works
or refuses loudly; it never silently under-patches.

## Workflow

1. Get the new AppImage and run:

   ```bash
   node bin/lunarshield.mjs inspect --appimage ~/Downloads/"Lunar Client-X.Y.Z-ow.AppImage"
   ```

2. Read the `Patch readiness` section. For every `MISSING` rule, find the
   corresponding code in the extracted tree:

   - cache for inspect lives at `~/.cache/lunarshield/inspect/<hash>/app`.
   - search for a nearby stable string, e.g. `allow-analytics-collection`,
     `OwAdViewEvent`, `renderOverwolfPerformanceAd`, `cornerExempt`,
     `o923049`, `ads-optimization`.

3. Add a new `alternatives` entry to the rule in `src/rules.mjs`. Prefer a
   narrow anchor (include the surrounding `getPath()` / `transformSet()` code)
   so unrelated occurrences cannot be replaced.

4. Re-run `inspect`. When every required rule resolves, run:

   ```bash
   node bin/lunarshield.mjs patch --appimage ... --force
   node -e "require('node:child_process').execFileSync('node',['--check',process.argv[1]])" <patched main.js>
   ```

   `node --check` on `dist-electron/electron/main.js` and
   `dist/assets/theme-wrapper.js` catches a broken replacement immediately.

5. Boot it once (ideally under Xvfb) and look for:
   - `Invalid Sentry Dsn: http://127.0.0.1:9/0`
   - `ERR_BLOCKED_BY_CLIENT` for `content.overwolf.com/monsdk/...`
   - `[Metadata] Layout metadata fetched successfully`

6. Record the build in the README table and open a PR.

## Rule conventions

- `required: true` means "abort if this cannot be applied". Only use it for
  things that are part of the guarantee.
- `match: 'any'` across several files means "at least one", which is useful
  when Lunar moves a module between `main.js`, `consts2.js`, and the renderer.
- `kind: 'regex'` should be anchored to stable tokens. `$1` back-references
  are supported.
- Every rule needs a `title` describing the user-visible effect.

## Test

```bash
npm test
```

The tests validate rule structure and the ASAR reader; they do not require a
local AppImage.
