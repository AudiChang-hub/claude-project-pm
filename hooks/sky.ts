// The PM's band above the prompt (T-88): how wide its picture may be. Since T-92 the picture is the project's creature
// (hooks/organism.ts); the galaxy and the cosmic timeline are the web board's alone.
//
// The desktop app draws a live Svg (isInteractive, which the motion needs) in a frame: a frame given no width and height
// is 300 × 150 px whatever its picture says, and the picture is scaled down into it. The band's picture gives its own
// size, as wide as the band's room.

/** One Svg the band draws: its key, markup and words, and its box in CSS pixels. */
export type SkyLeaf = { key: string; source: string; alt: string; width: number; height: number }

/**
 * How wide the band's picture may be from the band's `bodyColumns`: the desktop app counts a cell as its font's `1ch`,
 * about 7.5 to 8.5 px; 7.2 a cell keeps the picture inside the column, so it is drawn at its own size (its words at 11
 * px and more) and never scaled down.
 */
export const bandWidth = (bodyColumns: number) => Math.max(360, Math.min(1200, Math.floor(bodyColumns * 7.2)))
