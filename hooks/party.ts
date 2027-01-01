// The small creature's party hat and its three still fireworks (T-210), and the free places they are put in: neither ever
// lies over a session's circle, the creature's face, its z's, a word or the other. Pure; organism.ts draws them on the
// two days of the New Year (newyear.ts). Nothing here moves.

/** What is in the way: an ellipse, or a box (x0, y0, x1, y1). */
export type Oval = { x: number; y: number; rx: number; ry: number }
export type Box = readonly [number, number, number, number]
/** A dot of what is drawn, `r` wide around. */
type Dot = readonly [x: number, y: number, r: number]
type Field = { width: number; height: number; ovals: readonly Oval[]; boxes: readonly Box[] }

const TAU = Math.PI * 2
const n2 = (v: number) => (Math.round(v * 100) / 100).toString()
/** The field's cut corners (organism.ts's frame), upper left and lower right. */
const CUT = 14.5

/** Whether every dot lies in the field and at least `gap` off all that is in the way. */
function isFree(dots: readonly Dot[], gap: number, { width, height, ovals, boxes }: Field): boolean {
  // Each dot by index, not destructured: every place in the field is tried, and that is slow on the engine of Claude Code 2.1.358.
  return dots.every(dot => {
    const x = dot[0]
    const y = dot[1]
    const r = dot[2]
    const off = r + gap
    if (x < off + 1 || y < off + 1 || x > width - 1 - off || y > height - 1 - off) return false
    const slant = CUT + off * Math.SQRT2
    if (x + y < slant || width - x + (height - y) < slant) return false

    return (
      ovals.every(o => Math.hypot((x - o.x) / (o.rx + off), (y - o.y) / (o.ry + off)) >= 1) &&
      boxes.every(b => x < b[0] - off || x > b[2] + off || y < b[1] - off || y > b[3] + off)
    )
  })
}

// ── The hat ──

/** Drawn at half the field's scale, its brim's middle at 0 0, its tip up. */
const HAT_SCALE = 2
const HAT_ART =
  '<path d="M-6.5 0 L0 -15 L6.5 0 Q0 2.6 -6.5 0Z" fill="#e4572e"/><path d="M-4.6 -4.4 L3.1 -7.9 L4.4 -4.9 L-5.9 -1.4Z" fill="#ffd166"/><circle cx="0" cy="-15.4" r="2.3" fill="#fff3d0"/>'
/** The hat as dots, close enough together that nothing in the way slips between them. */
const HAT_DOTS: Dot[] = [
  [0, -15.4, 2.3],
  [0, 1.3, 0],
  ...Array.from({ length: 16 }, (_, row) => row).flatMap(row => {
    const half = 6.5 * (1 - row / 15)

    return Array.from({ length: 9 }, (_, i): Dot => [half * (i / 4 - 1), -row, 0])
  }),
]
/** Where on the rim it likes to sit, from straight up to the left, and how far either way it may move. */
const HAT_AT = 0.74
const HAT_FROM = 0.3
const HAT_TO = 1.3
/** It leans a little less than the rim does there. */
const HAT_LEAN = 0.896
/** How it is tried, best first: its size, how far out on the rim's radius it sits (pulled down over the head), and its side. */
const HAT_TRIES = [[1, 0.85], [0.7], [0.55, 0.45]].flatMap(sizes => [1, -1].flatMap(side => sizes.flatMap(size => [1, 0.87, 0.75].map(out => ({ size, out, side })))))

export type Hat = { svg: string; dots: Dot[] }
/** The hat on the upper left of the rim (`head`): as near to its own place and as large as is free, on the right where the left is taken; null where none is. */
export function hatOn(head: Oval, field: Field): Hat | null {
  const places = Array.from({ length: 30 }, (_, i) => HAT_AT + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.04).filter(at => at >= HAT_FROM && at <= HAT_TO)
  for (const { size, out, side } of HAT_TRIES)
    for (const at of places) {
      const x = head.x - Math.sin(at) * head.rx * out * side
      const y = head.y - Math.cos(at) * head.ry * out
      const lean = -at * HAT_LEAN * side
      const k = HAT_SCALE * size
      const cos = Math.cos(lean) * k
      const sin = Math.sin(lean) * k
      const dots = HAT_DOTS.map((dot): Dot => [x + dot[0] * cos - dot[1] * sin, y + dot[0] * sin + dot[1] * cos, dot[2] * k])
      if (!isFree(dots, 1.5, field)) continue

      return { svg: `<g data-part="hat" transform="translate(${n2(x)} ${n2(y)}) rotate(${n2((lean * 360) / TAU)}) scale(${n2(k)})">${HAT_ART}</g>`, dots }
    }

  return null
}

// ── The fireworks ──

/** Each one's own place, how far its rays reach, its color and how many rays it has. */
const FIREWORKS = [
  { x: 46, y: 20, r: 12.6, color: '#ffd166', rays: 10 },
  { x: 17, y: 94, r: 9.2, color: '#ff8fa3', rays: 8 },
  { x: 176, y: 132, r: 16, color: '#7ee0ff', rays: 10 },
] as const
const SPARK = 1.4
const FIREWORK_SIZES = [1, 0.8, 0.65]
/** From one place that is looked at to the next. */
const STEP = 4

type Ray = { cos: number; sin: number; to: number }
/** Every other ray is shorter; the spark is a little past its end. */
const raysOf = (n: number): Ray[] => Array.from({ length: n }, (_, i) => ({ cos: Math.cos((TAU * i) / n + 0.2), sin: Math.sin((TAU * i) / n + 0.2), to: i % 2 ? 1 : 0.72 }))
const reachOf = (r: number) => r * 1.18 + SPARK

function fireworkAt(x: number, y: number, r: number, color: string, rays: Ray[]): string {
  const lines = rays.map(({ cos, sin, to }) => `M${n2(x + cos * r * 0.35)} ${n2(y + sin * r * 0.35)}L${n2(x + cos * r * to)} ${n2(y + sin * r * to)}`).join('')
  const sparks = rays.map(({ cos, sin, to }) => `<circle cx="${n2(x + cos * r * (to + 0.18))}" cy="${n2(y + sin * r * (to + 0.18))}" r="${SPARK}"/>`).join('')

  return `<g data-part="firework" fill="${color}"><path d="${lines}" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>${sparks}</g>`
}

/** The fireworks, each in its own place or the free one nearest to it, smaller where it has to be; one that finds none is left out. */
export function fireworksIn(field: Field): string {
  const ovals = [...field.ovals]
  let svg = ''
  for (const one of FIREWORKS) {
    const rays = raysOf(one.rays)
    const place = (): [number, number, number] | null => {
      // In its own place it may come closer to the rest: there its rays are looked at one by one.
      const own = rays.flatMap(({ cos, sin, to }) => [0, 0.5, to].map((far): Dot => [one.x + cos * one.r * far, one.y + sin * one.r * far, 0.9]).concat([[one.x + cos * one.r * (to + 0.18), one.y + sin * one.r * (to + 0.18), SPARK]]))
      if (isFree(own, 0.8, { ...field, ovals })) return [one.x, one.y, one.r]
      const around = { ...field, ovals }
      for (const size of FIREWORK_SIZES) {
        let spot: [number, number] | null = null
        let near = Infinity
        for (let y = STEP; y < field.height; y += STEP)
          for (let x = STEP; x < field.width; x += STEP) {
            const far = Math.hypot(x - one.x, y - one.y)
            if (far < near && isFree([[x, y, reachOf(one.r * size)]], 3, around)) [near, spot] = [far, [x, y]]
          }
        if (spot) return [...spot, one.r * size]
      }

      return null
    }
    const found = place()
    if (!found) continue
    const [x, y, r] = found
    svg += fireworkAt(x, y, r, one.color, rays)
    ovals.push({ x, y, rx: reachOf(r), ry: reachOf(r) })
  }

  return svg
}
