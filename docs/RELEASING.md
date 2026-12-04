# Releasing

ADE is published to npm as `@dezignerdrugz/ade`. The package is staged from this repository by
`scripts/package.mjs`, not from the root `package.json` (that is the Lovable development
manifest), and contains only what the Node server needs at runtime.

1. Bump `version` in the root `package.json` (and the matching root entries in
   `package-lock.json`). npm never accepts the same version twice.
   Bump `desktop/package.json` and its lock to the same version: ADE and ADE Desktop release
   together, and the installer names and `latest*.yml` take the version from there.
2. Build and pack:

   ```sh
   npm run package
   ```

   This builds the app, stages it in `.pack/stage`, and writes `.pack/dezignerdrugz-ade-<version>.tgz`.
   The package also ships ADE's own tracked source as `self-source/` (about +1.4 MB packed), which
   Customize ADE copies and later re-applies kept changes onto; packaging fails if it holds a
   `.env*`, `.pem`, `.key`, `settings.local.json` or `remote-token` file (`scripts/self-source.mjs`).
   `self-source/` is built from `git ls-files`, so **commit everything that belongs in the release
   before running `npm run package`**: untracked files are left out silently, and the packaged ADE
   would be missing them.

3. Optionally try the tarball the way users will run it:

   ```sh
   npx --yes --package ./.pack/dezignerdrugz-ade-<version>.tgz ade
   ```

4. Publish, signed in to npm as `dezignerdrugz` (`npm login`):

   ```sh
   npm publish .pack/dezignerdrugz-ade-<version>.tgz --access public
   ```

   Run this in your own terminal. npm asks you to approve the publish in the browser (two-factor
   authentication), and it cannot do that from a non-interactive shell. After the upload, npm
   processes the package for a few minutes before the new version is installable; until then
   `npm view @dezignerdrugz/ade` may show a `0.0.0-stage` placeholder.

The `README.md` in the package is the package's page on npmjs.com, so keep it about using ADE.
That page only changes when a new version is published.

## Desktop app

ADE Desktop (`desktop/`) is released with the same version number as ADE. It is built per OS, on
that OS (the DMG needs macOS, NSIS from Linux needs Wine), and is unsigned for now.

1. Make sure `desktop/package.json` has the release version and the change is committed.
2. Build on each system:

   ```sh
   npm run desktop:dist      # Linux: AppImage + tar.gz, in desktop/release/
   ```

   On Windows and macOS, run `npm run desktop:dist` there (or `npm run dist:win` /
   `npm run dist:mac` inside `desktop/`). Each build writes the installers and its update file:
   `latest-linux.yml`, `latest.yml` (Windows) and `latest-mac.yml`. The dist scripts pass
   `--publish never`, so nothing is uploaded.
   Delete older versions from `desktop/release/` first, so the upload below picks up only this one.
3. Publish to GitHub Releases of `saadiqhorton/first-steps-forward` (the `publish` block in
   `desktop/electron-builder.yml`; the app's updater reads it). Either let electron-builder
   upload, with `GH_TOKEN` set to a token that can write releases, from `desktop/`:

   ```sh
   npm run build && node scripts/run.mjs --test-tmp electron-builder --linux --x64 --publish always
   ```

   (likewise `--win` or `--mac --universal` on those systems), or create the release by hand and
   attach every installer plus every `latest*.yml` from `desktop/release/`:

   ```sh
   gh release create v<version> --repo saadiqhorton/first-steps-forward --title "ADE <version>" \
     desktop/release/ADE-Desktop-* desktop/release/latest*.yml
   ```

   The updater needs the `latest*.yml` for each OS next to its installers, in a published
   (non-draft, non-prerelease) release, or in-app updates will not find it.
4. AUR (Arch, Omarchy): `packaging/aur/ade-desktop-bin` installs the Linux tarball
   `ADE-Desktop-<version>-linux-x64.tar.gz` from the GitHub Release. After uploading it (step 3),
   from that folder: set `pkgver` (and `pkgrel=1`) in `PKGBUILD`, run `updpkgsums` (it downloads
   the release asset and writes the real sha256; the other sources are local files), then
   `makepkg --printsrcinfo > .SRCINFO`, test with `makepkg -f` and `pacman -U` on a spare
   machine, commit the folder here, and push `PKGBUILD`, `.SRCINFO`, `ade-desktop.desktop`,
   `ade-desktop.sh`, `ade-desktop.png` and `LICENSE` to `ssh://aur@aur.archlinux.org/ade-desktop-bin.git`
   (your AUR account). The tarball is not byte-reproducible, so upload the one you checksummed.
5. Order: commit, `npm run package`, `npm publish` (above), then the GitHub Release, so the
   `@dezignerdrugz/ade` version that desktop users are told about is already installable.
