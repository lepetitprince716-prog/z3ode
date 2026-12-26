import { useState } from "react"
import { type Dragged, endDrag, useDragged } from "./drag"
import type { Side } from "./layout"

const EDGE = 0.28
const AREA: Record<Side, string> = {
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
  up: "inset-x-0 top-0 h-1/2",
  down: "inset-x-0 bottom-0 h-1/2",
  center: "inset-0",
}

function sideAt(e: React.DragEvent): Side {
  const box = e.currentTarget.getBoundingClientRect()
  const x = (e.clientX - box.left) / box.width
  const y = (e.clientY - box.top) / box.height
  const [distance, side] = (
    [
      [x, "left"],
      [1 - x, "right"],
      [y, "up"],
      [1 - y, "down"],
    ] as [number, Side][]
  ).sort((a, b) => a[0] - b[0])[0]!
  return distance < EDGE ? side : "center"
}

export function DropZone({ onDrop }: { onDrop(dragged: Dragged, side: Side): void }) {
  const dragged = useDragged()
  const [side, setSide] = useState<Side | null>(null)
  if (!dragged) return null
  return (
    <div
      className="absolute inset-0 z-20"
      onDragOver={(e) => {
        e.preventDefault()
        setSide(sideAt(e))
      }}
      onDragLeave={() => setSide(null)}
      onDrop={(e) => {
        e.preventDefault()
        onDrop(dragged, sideAt(e))
        setSide(null)
        endDrag()
      }}
    >
      {side && <div className={`pointer-events-none absolute m-2 rounded-xl bg-foreground/15 ${AREA[side]}`} />}
    </div>
  )
}
