# Brand assets

The First Steps Forward logo: the brush-lettered `fsf` mark and the full brush wordmark, each with a round dot at the upper right. Colours are the design tokens in `src/styles.css` (light theme): ink `#13110f`, paper cream `#f2edde`, amber `#d98514`, teal-deep `#0e4c49`.

| File                                               | Use                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `fsf-mark-ink`                                     | Mark for light backgrounds: ink letters, amber dot, transparent                                              |
| `fsf-mark-cream`                                   | Mark for dark backgrounds: cream letters, amber dot, transparent                                             |
| `fsf-mark-mono-ink`, `fsf-mark-mono-cream`         | One-colour mark, dot included                                                                                |
| `fsf-wordmark-ink`, `fsf-wordmark-cream`           | Full name "first steps forward" for light / dark backgrounds                                                 |
| `fsf-wordmark-mono-ink`, `fsf-wordmark-mono-cream` | One-colour wordmark                                                                                          |
| `fsf-wordmark-amber-tile`                          | Wordmark on amber, teal dot (alternate colourway)                                                            |
| `fsf-icon-dark`                                    | Full-bleed app icon tile: cream mark on ink                                                                  |
| `fsf-app-icon`                                     | The same tile inset to the macOS icon grid (824 px on a 1024 px canvas). `desktop/build/icon.png` is its PNG |
| `fsf-icon-amber`                                   | Alternate app icon: ink mark on an amber tile, teal dot                                                      |
| `social-preview`                                   | GitHub social preview, 1280 x 640                                                                            |

Each SVG is the source; the PNG beside it is a render (transparent where the SVG has no background). The favicon set lives in `public/`: `favicon.svg`, `favicon.ico` (16, 32, 48) and `apple-touch-icon.png` (180).

The letterforms are vector traces (potrace) of generated brush-lettering references, recoloured to the tokens. To swap a wordmark, replace the `<path>` in its SVG and re-render the PNG with `rsvg-convert`. No font is embedded.
