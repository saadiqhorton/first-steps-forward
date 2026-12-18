# Releasing

FSF is published to npm as `@dezignerdrugz/first-steps-forward`. The package is staged from this repository by
`scripts/package.mjs` and contains only what the Node server needs at runtime.
The root `package.json` is a private development manifest.

**Version bumps go through a pull request.** Do not push a release commit straight to `main`.
`npm run package` and `npm run release` each check that GitHub CI completed with
`success` on a push to `main` for the exact HEAD commit. Both commands use
`GITHUB_TOKEN` first, then `GH_TOKEN`, then `gh auth token`. The token needs read
access to Actions. Run `gh auth login` to set up the GitHub CLI fallback.

**PR CI also gates earlier failures.** The `Earlier PR failures` job blocks when a test failed
on commit X and later passed on the same SHA (retry / re-run hide), unless that test is in
`ci/flake-ledger.json`. A failure on X that later passes on a different commit Y clears only
when the PR body includes `<!-- earlier-failure-fixed: <test name> @ <sha> -->` and that sha
is a commit on this PR after X. The job reads the body from the `PR_BODY` env var (same as
the PR description job) and re-runs on `pull_request` `edited`.

1. Open a PR that bumps `version` in the root `package.json` (and the matching root entries in
   `package-lock.json`). npm never accepts the same version twice.
   Bump `desktop/package.json` and its lock to the same version: FSF and FSF Desktop release
   together, and the installer names and `latest*.yml` take the version from there.
   Merge only after CI on the PR is green, then wait for the push-to-`main` CI run to finish
   successfully on the merge commit.
2. Start from a clean checkout of the successful commit. Install dependencies as
   [CI](../.github/workflows/ci.yml) does, then build and pack:

   ```sh
   npm ci
   npm install --no-save --no-package-lock node-pty@npm:@lydell/node-pty@1.2.0-beta.18
   (cd desktop && npm ci)
   npm run package
   ```

   Packaging builds the app, stages
   it in `.pack/stage`, and writes `.pack/dezignerdrugz-first-steps-forward-<version>.tgz` alongside a
   `.tgz.json` receipt containing the source commit and the tarball's SHA-256 digest.
   The package also ships FSF's own tracked source as `self-source/` (about +1.4 MB packed), which
   Customize FSF copies and later re-applies kept changes onto; packaging fails if it holds a
   `.env*`, `.pem`, `.key`, `settings.local.json` or `remote-token` file (`scripts/self-source.mjs`).
   `self-source/` is built from `git ls-files`, so commit everything that belongs in the release
   before running `npm run package`.

3. Optionally try the tarball the way users will run it:

   ```sh
   npx --yes --package ./.pack/dezignerdrugz-first-steps-forward-<version>.tgz fsf
   ```

4. Publish from the same HEAD using your existing npm user config or environment-based
   npm authentication.

   ```sh
   npm run release
   ```

   Release checks main CI again and validates the tarball receipt before uploading the
   verified bytes. Rebuild with `npm run package` if either artifact is missing or stale.
   Direct root `npm publish` runs `prepublishOnly` before the registry version check and
   exits with instructions to use `npm run release`. The root manifest stays private.
   For interactive npm authentication, run release in your own terminal so you can approve
   the publish in the browser. After the upload, npm
   processes the package for a few minutes before the new version is installable; until then
   `npm view @dezignerdrugz/first-steps-forward` may show a `0.0.0-stage` placeholder.

The `README.md` in the package is the package's page on npmjs.com, so keep it about using FSF.
That page only changes when a new version is published.

## Desktop app

FSF Desktop (`desktop/`) is released with the same version number as FSF. It is built per OS, on
its own OS (GitHub builds Linux and Windows for you, below) and is unsigned for now.

1. Make sure `desktop/package.json` has the release version and the change is committed and pushed.
2. Push the version tag: `git tag v<version> && git push origin v<version>`. The **Desktop release**
   workflow (`.github/workflows/desktop-release.yml`) builds the Linux AppImage and tarball and the
   Windows installer on GitHub's machines (`npm run dist:linux` / `dist:win`, which never publish
   themselves), fails if the tag doesn't match `desktop/package.json`, then attaches every installer
   and every `latest*.yml` to that tag's GitHub Release, creating it if needed. Installed apps then
   offer the update (About, Check now). If the build itself needed a fix after the tag was pushed,
   run the workflow from the Actions tab on `main` with the same tag: it builds `main` and replaces
   the files (the tag must still match `desktop/package.json`).
3. To build by hand instead: `npm run desktop:dist` on each system (the DMG needs macOS, NSIS needs
   Windows or Wine), then `gh release upload v<version> --repo saadiqhorton/first-steps-forward
desktop/release/FSF-Desktop-* desktop/release/latest*.yml`. The updater needs each OS's
   `latest*.yml` next to its installers, in a published (non-draft, non-prerelease) release.
4. AUR (Arch, Omarchy): `packaging/aur/fsf-desktop-bin` installs the Linux tarball
   `FSF-Desktop-<version>-linux-x64.tar.gz` from the GitHub Release. Once it is attached (step 2),
   from that folder: set `pkgver` (and `pkgrel=1`) in `PKGBUILD`, run `updpkgsums` (it downloads
   the release asset and writes the real sha256; the other sources are local files), then
   `makepkg --printsrcinfo > .SRCINFO`, test with `makepkg -f` and `pacman -U` on a spare
   machine, commit the folder here, and push `PKGBUILD`, `.SRCINFO`, `fsf-desktop.desktop`,
   `fsf-desktop.sh`, `fsf-desktop.png` and `LICENSE` to `ssh://aur@aur.archlinux.org/fsf-desktop-bin.git`
   (your AUR account). The tarball is not byte-reproducible, so upload the one you checksummed.
5. Run `npm run package` and `npm run release` before pushing the tag so the
   `@dezignerdrugz/first-steps-forward` version that desktop users are told about is already installable.
