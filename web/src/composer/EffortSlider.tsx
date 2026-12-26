import { useEffect, useRef } from "react"
import { effortLabel } from "../lib/labels"

const THUMB = 20
/** Long enough that a pointer passing over the track on its way to the models changes nothing. */
const REST_MS = 110
const EASE_MS = 38

export function EffortSlider({ levels, value, onChange }: { levels: string[]; value: string; onChange(level: string): void }) {
  const last = Math.max(1, levels.length - 1)
  const index = Math.max(0, levels.indexOf(value))
  const root = useRef<HTMLDivElement>(null)
  const motion = useRef({ at: index / last, goal: index / last, frame: 0, time: 0, following: false, rest: 0, x: 0 })
  const current = useRef({ index, levels, onChange })
  current.current = { index, levels, onChange }

  const paint = () => {
    const track = root.current
    if (!track) return
    const x = motion.current.at * (track.clientWidth - THUMB)
    track.style.setProperty("--x", `${x}px`)
  }

  const moveTo = (goal: number) => {
    const m = motion.current
    m.goal = goal
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) m.at = goal
    if (m.frame) return
    m.time = performance.now()
    const tick = (now: number) => {
      m.at += (m.goal - m.at) * (1 - Math.exp(-(now - m.time) / EASE_MS))
      m.time = now
      if (Math.abs(m.goal - m.at) < 0.0005) m.at = m.goal
      paint()
      m.frame = m.at === m.goal ? 0 : requestAnimationFrame(tick)
    }
    m.frame = requestAnimationFrame(tick)
  }

  const follow = () => {
    const box = root.current!.getBoundingClientRect()
    const share = Math.min(1, Math.max(0, (motion.current.x - box.left - THUMB / 2) / (box.width - THUMB)))
    moveTo(share)
    const now = current.current
    const next = Math.round(share * last)
    if (next !== now.index) now.onChange(now.levels[next]!)
  }

  useEffect(() => {
    if (!motion.current.following) moveTo(index / last)
  }, [index, last])

  useEffect(() => {
    paint()
    const m = motion.current
    return () => {
      cancelAnimationFrame(m.frame)
      m.frame = 0
      clearTimeout(m.rest)
    }
  }, [])

  const start = () => {
    clearTimeout(motion.current.rest)
    motion.current.following = true
    follow()
  }

  return (
    <div className="px-2 pt-2 pb-1">
      <div className="flex justify-between">
        <span>思考</span>
        <span className="text-(--tint)">{effortLabel(value)}</span>
      </div>
      <div
        className="effort"
        onPointerEnter={(e) => {
          motion.current.x = e.clientX
          motion.current.rest = window.setTimeout(start, REST_MS)
        }}
        onPointerMove={(e) => {
          motion.current.x = e.clientX
          if (motion.current.following) follow()
        }}
        onPointerDown={(e) => {
          motion.current.x = e.clientX
          start()
        }}
        onPointerLeave={() => {
          clearTimeout(motion.current.rest)
          motion.current.following = false
          moveTo(current.current.index / last)
        }}
      >
        <input
          type="range"
          aria-label="思考"
          min={0}
          max={levels.length - 1}
          value={index}
          aria-valuetext={effortLabel(value)}
          onChange={(e) => onChange(levels[Number(e.target.value)]!)}
        />
        <div ref={root} aria-hidden className="effort-track">
          <b />
          {levels.map((l) => (
            <i key={l} />
          ))}
          <span />
        </div>
      </div>
    </div>
  )
}
