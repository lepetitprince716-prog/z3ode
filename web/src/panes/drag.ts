import { useSyncExternalStore } from "react"

/** A session on its way to a pane. A null key stands for a new conversation. */
export type Dragged = { session: string | null }

let current: Dragged | null = null
const listeners = new Set<() => void>()
const set = (next: Dragged | null) => {
  current = next
  for (const l of listeners) l()
}

export const useDragged = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => current
  )

export const dragSource = (session: string | null) => ({
  draggable: true,
  onDragStart(e: React.DragEvent) {
    e.dataTransfer.effectAllowed = "move"
    e.dataTransfer.setData("text/plain", session ?? "new")
    // Changing the page during dragstart makes WebKit cancel the drag.
    setTimeout(() => set({ session }))
  },
  onDragEnd: () => set(null),
})

export const endDrag = () => set(null)
