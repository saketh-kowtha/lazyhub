# lazyhub brand

Logo option A, "Hammock": two commit dots joined by a branch line that sags between them.

| File | Use |
|---|---|
| `mark.svg` | The mark alone, 32 px and up |
| `mark-16.svg` | The mark at 16 px (thicker line, larger dots) |
| `logo-dark.svg` | Mark and wordmark for dark backgrounds |
| `logo-light.svg` | Mark and wordmark for light backgrounds |
| `logo.svg` | Mark and wordmark that follows the viewer's color scheme |

The wordmark is a `<text>` element, not outlined paths. Viewers without Martian Mono fall back to the
system monospace font (`ui-monospace, SF Mono, Menlo, Consolas`). Outline the text before using a file
where the font must be exact (print, app stores).

## Colors

| Name | Hex | Use |
|---|---|---|
| Ink | `#0d1117` | Mark background |
| Green | `#7ee787` | Dots, branch line, "hub" on dark |
| Green (light) | `#2ea043` | "hub" on light |
| Text (dark) | `#e6edf3` | "lazy" on dark |
| Text (light) | `#1f2328` | "lazy" on light |

## Wordmark

"lazy" in regular weight and "hub" in weight 800, both in Martian Mono, lower case. The mark is always
the dark rounded square, on light and dark pages alike.

## Clear space and size

Leave at least one dot diameter (about a quarter of the mark's height) clear on every side. Use the full
logo at 120 px wide or more; below that use the mark alone. Use `mark-16.svg` at 16 px.

## Do and don't

- Do keep the dark square behind the dots, even on dark pages.
- Do keep "hub" green and "lazy" neutral.
- Don't recolor the dots, flip the sag, add effects, or stretch the mark.
- Don't set the wordmark in another font or in capitals.

## Terminal form

Terminals cannot show images, so the TUI draws `o‿o lazyhub`: the mark glyph and "hub" in the theme's
success color, "lazy" in the normal text color. Where Unicode is off (`[ui].icons = "ascii"`, or
`TERM=linux`) the glyph becomes `o_o lazyhub`. When the space is narrower than 11 columns the glyph is
dropped first and the word `lazyhub` stays. The code is `src/components/Brand.jsx`; the ASCII mapping is
`GLYPH_MAP` in `src/theme/terminal.js`.
