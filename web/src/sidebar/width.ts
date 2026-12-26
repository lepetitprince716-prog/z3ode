import { useState } from "react"

type Edge = { name: string; side: "left" | "right"; least: number; most: number; initial: number }

export function useWidth({ name, side, least, most, initial }: Edge) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(name)) || initial)
  const change = (next: number) => {
    const fitted = Math.min(most, Math.max(least, next))
    localStorage.setItem(name, String(fitted))
    setWidth(fitted)
  }
  const wider = side === "left" ? "ArrowRight" : "ArrowLeft"
  const narrower = side === "left" ? "ArrowLeft" : "ArrowRight"
  const handle = {
    role: "separator",
    "aria-label": "侧栏宽度",
    "aria-orientation": "vertical" as const,
    "aria-valuenow": width,
    "aria-valuemin": least,
    "aria-valuemax": most,
    tabIndex: 0,
    onDoubleClick: () => change(initial),
    onKeyDown(e: React.KeyboardEvent) {
      if (e.key === narrower) change(width - 16)
      if (e.key === wider) change(width + 16)
    },
    onPointerDown: (e: React.PointerEvent) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove(e: React.PointerEvent) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) change(side === "left" ? e.clientX : window.innerWidth - e.clientX)
    },
  }
  return { width, handle }
}
