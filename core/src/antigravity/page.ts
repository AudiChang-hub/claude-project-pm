/**
 * The board's page as one HTML text (T-199): the web board's own index.html, app.css and app.js, with the bridge to the
 * app that shows it (src/panel/bridge.js) and the narrow layout (src/panel/panel.css). Nothing in it is loaded from elsewhere.
 */
import { PANEL } from '../panel/assets.generated'
import { ASSETS } from '../web/assets.generated'

const body = (assets: Record<string, { body: string }>, name: string) => assets[name]!.body
const script = (text: string) => `<script>${text.replace(/<\/script/gi, '<\\/script')}</script>`

/** `html` with `mark` replaced; a page that lost one of its marks would be a broken board, so it is an error at once. */
function put(html: string, mark: RegExp, text: string): string {
  if (!mark.test(html)) throw new Error(`the board page has no ${mark}`)

  return html.replace(mark, () => text)
}

export function boardPage(): string {
  let html = body(ASSETS, '/index.html')
  html = put(html, /<link rel="icon"[^>]*>/, '')
  html = put(html, /<link rel="stylesheet"[^>]*>/, `<style>${body(ASSETS, '/app.css')}\n${body(PANEL, '/panel.css')}</style>`)

  return put(html, /<script src="\/app\.js"><\/script>/, script(body(PANEL, '/bridge.js')) + script(body(ASSETS, '/app.js')))
}
