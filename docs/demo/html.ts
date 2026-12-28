// A tree the mod drew, as HTML: each element and prop as the desktop app shows it, near enough for a picture. The looks
// of the classes are in pane.css. An element or a prop this does not know stops it, so that a picture never leaves out
// something the mod draws.
type Element = { type: string; props: Record<string, unknown>; children: unknown }

const GAP: Record<string, number> = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 }
/** A cell of the app's layout, in px. */
const CELL = 8
const THEME = ['claude', 'success', 'warning', 'error', 'permission', 'suggestion', 'planMode', 'inactive']
const SIDES: Record<string, string[]> = { paddingX: ['padding-left', 'padding-right'], paddingY: ['padding-top', 'padding-bottom'], marginTop: ['margin-top'], columnGap: ['column-gap'], rowGap: ['row-gap'] }
const FLEX: Record<string, string> = { flexDirection: 'flex-direction', flexGrow: 'flex-grow', flexShrink: 'flex-shrink', flexWrap: 'flex-wrap', alignItems: 'align-items', justifyContent: 'justify-content' }
const KNOWN: Record<string, string[]> = {
  Box: [...Object.keys(SIDES), ...Object.keys(FLEX), 'width', 'backgroundColor', 'borderStyle', 'borderColor', 'borderDimColor'],
  Text: ['size', 'weight', 'bold', 'color', 'backgroundColor', 'dimColor', 'mono', 'tabular', 'wrap'],
  Button: ['label', 'plain', 'dimColor', 'variant', 'onPress'],
  Link: ['href'],
  Svg: ['source', 'alt', 'width', 'height', 'isInteractive'],
}

const escape = (text: string) => text.replace(/[&<>"]/g, one => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[one]!)
const color = (name: unknown) => (THEME.includes(String(name)) ? `var(--${name})` : String(name))
const px = (value: unknown) => `${typeof value === 'number' ? value * CELL : GAP[String(value)]}px`
const styled = (tag: string, name: string, styles: string[], inside: string) => `<${tag}${name && ` class="${name}"`}${styles.length ? ` style="${styles.join(';')}"` : ''}>${inside}</${tag}>`

function box(p: Element['props'], inside: string): string {
  const styles: string[] = []
  for (const [prop, value] of Object.entries(p)) {
    if (value === undefined) continue
    if (FLEX[prop]) styles.push(`${FLEX[prop]}:${value}`)
    for (const side of SIDES[prop] ?? []) styles.push(`${side}:${px(value)}`)
  }
  if (p.width !== undefined) styles.push(`width:${px(p.width)}`)
  if (p.backgroundColor) styles.push(`background:${color(p.backgroundColor)}`)
  if (p.borderColor) styles.push(`border-color:${color(p.borderColor)}`)

  return styled('div', ['box', p.borderStyle && 'edge', p.backgroundColor && 'fill'].filter(Boolean).join(' '), styles, inside)
}

function text(p: Element['props'], inside: string, isInText: boolean): string {
  const names = [p.size, (p.weight === 'semibold' || p.bold) && 'semibold', p.weight === 'medium' && 'medium', p.dimColor && !p.color && 'dim', p.mono && 'mono', p.tabular && 'tabular', !isInText && (String(p.wrap).startsWith('truncate') ? 'cut' : 'wrap')]

  const styles = [p.color && `color:${color(p.color)}`, p.backgroundColor && `background:${color(p.backgroundColor)}`].filter(Boolean) as string[]

  return styled(isInText ? 'span' : 'div', names.filter(Boolean).join(' '), styles, inside)
}

export function toHtml(one: unknown, isInText = false): string {
  if (one === null || one === undefined || typeof one === 'boolean') return ''
  if (typeof one === 'string' || typeof one === 'number') return escape(String(one))
  if (Array.isArray(one)) return one.map(child => toHtml(child, isInText)).join('')
  const { type, props: p, children } = one as Element
  const strange = Object.keys(p).filter(prop => prop !== 'key' && !KNOWN[type]?.includes(prop))
  if (!KNOWN[type] || strange.length) throw new Error(`html.ts does not know <${type} ${strange.join(' ')}>`)
  if (type === 'Svg') {
    const size = [p.width && `width:${p.width}px`, p.height && `height:${p.height}px`, p.width && 'flex:none'].filter(Boolean) as string[]

    return `<img alt="${escape(String(p.alt ?? ''))}" style="${size.join(';')}" src="data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(String(p.source))))}">`
  }
  const isText = type === 'Text' || type === 'Link' || type === 'Button'
  // A button that holds Texts shows them in one line, and its label is only read out; any other shows its label.
  const isHolding = type === 'Button' && [children].flat(3).some(child => !!child && typeof child === 'object')
  if (type === 'Button' && !isHolding) return styled('span', p.plain ? `plain${p.dimColor ? ' dim' : ''}` : `button ${p.variant ?? 'secondary'}`, [], escape(String(p.label ?? '')))
  const inside = toHtml(children, isText)
  if (type === 'Text') return text(p, inside, isInText)
  if (type === 'Link') return styled('span', 'link', [], inside)

  return type === 'Button' ? styled('div', 'press', [], inside) : box(p, inside)
}
