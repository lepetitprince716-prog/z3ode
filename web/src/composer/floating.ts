import { useSyncExternalStore } from "react"

const TWICE_MS = 400

/** Where the input hangs, as shares of the free space, so that it stays in view when the window shrinks. */
type Floating = { open: boolean; x: number; y: number }

const saved = JSON.parse(localStorage.getItem("composer") ?? "null") as { x: number; y: number } | null
let state: Floating = { open: false, x: saved?.x ?? 0.5, y: saved?.y ?? 0.18 }
let spaceAt = 0
const listeners = new Set<() => void>()
const set = (change: Partial<Floating>) => {
  state = { ...state, ...change }
  for (const l of listeners) l()
}

export const useFloating = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state
  )

export const isComposerOpen = () => state.open
export const openComposer = () => set({ open: true })
export const closeComposer = () => set({ open: false })

export function moveComposer(x: number, y: number) {
  const inside = (n: number) => Math.min(1, Math.max(0, n))
  set({ x: inside(x), y: inside(y) })
  localStorage.setItem("composer", JSON.stringify({ x: state.x, y: state.y }))
}

/** True for the second of two quick presses. */
export function pressSpace(): boolean {
  const now = performance.now()
  const twice = now - spaceAt < TWICE_MS
  spaceAt = twice ? 0 : now
  return twice
}

const TYPING = "input,textarea,select,[contenteditable],[role=dialog],[role=menu],[role=listbox],[data-slot=popover-content]"

/** Space belongs to the input unless something else that takes keys has the focus. */
export function onSpace(e: KeyboardEvent, enter: () => void): boolean {
  if (e.key !== " " || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return false
  const target = e.target as Element
  if (target.closest(TYPING) || target.matches("button:focus-visible,a:focus-visible") || document.querySelector("[role=dialog],[role=menu]"))
    return false
  e.preventDefault()
  pressSpace()
  enter()
  return true
}
