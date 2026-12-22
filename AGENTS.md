# GE-Automotive Agent Instructions

## Mandatory Release & GitHub Actions Verification

Whenever pushing code changes to `GE-Automotive`, **do not stop at `git push origin main`**. GlassExpense's 1-click addon updater pulls from GitHub Releases built by `.github/workflows/release.yml`, which triggers on `v*` tags:

1. **Bump `"version"`** in both `ge-addon.json` and `package.json` (semver patch/minor/major).
2. **Verify build & archive locally**, then clean up local release tarballs so they are not committed:
   ```bash
   npm run lint && npm run package:release
   rm -f ge-automotive-v<version>.tar.gz ge-automotive-v<version>.tar.gz.sha256
   ```
3. **Commit & push `main`**, then create and push the matching annotated tag `v<version>`:
   ```bash
   git tag -a v<version> -m "v<version>: <summary>"
   git push origin main
   git push origin v<version>
   ```
4. **Verify GitHub Actions bundled the release** and published both `.tar.gz` and `.sha256` assets:
   ```bash
   gh run list -R BryansGlizzy/GE-Automotive --workflow=release.yml --limit 3
   gh run watch -R BryansGlizzy/GE-Automotive --exit-status
   gh release view v<version> -R BryansGlizzy/GE-Automotive --json tagName,assets
   ```
