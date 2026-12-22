/**
 * The new look's fonts, inlined into its own lazy chunk (a .js file, so the service worker precaches it and it works
 * offline), the same way as the readable font (src/ui/calmFont.ts). Classic screens never load them.
 */
import head from '@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-600-normal.woff2?inline'
import t400 from '@fontsource/figtree/files/figtree-latin-400-normal.woff2?inline'
import t600 from '@fontsource/figtree/files/figtree-latin-600-normal.woff2?inline'

let loaded = false

export function loadHomeFonts(): void {
  if (loaded || typeof FontFace !== 'function' || !document.fonts) return
  loaded = true
  for (const [family, src, weight] of [['Bricolage Grotesque', head, '600'], ['Figtree', t400, '400'], ['Figtree', t600, '600']] as const) {
    const face = new FontFace(family, `url(${src}) format('woff2')`, { weight, style: 'normal', display: 'swap' })
    document.fonts.add(face)
    void face.load().catch(() => {})
  }
}
