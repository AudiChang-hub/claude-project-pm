// What of 'claude-code' the mod's drawing code uses, for a page drawn outside Claude Code (draw.mjs puts this in its
// place): an atom is its own name and first value, read and written through the made-up engine's $.state (tests/acme.ts),
// and an element is a plain object, as the engine hands it on.
type Atom<T> = { key: { plugin: string; key: string }; first: T }
type Kept = { state: { get: (key: { key: string }) => Promise<{ value: unknown }>; set: (key: { key: string }, value: unknown) => Promise<unknown> } }

export const atom = <T>(key: Atom<T>['key'], first: T): Atom<T> => ({ key, first })
export const read = async <T>($: Kept, one: Atom<T>): Promise<T> => ((await $.state.get(one.key)).value as T | undefined) ?? one.first
export const update = async <T>($: Kept, one: Atom<T>, change: (was: T) => T) => $.state.set(one.key, change(await read($, one)))

export const Fragment = 'Fragment'
export const h = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => (type === Fragment ? children : { type, props: props ?? {}, children })
