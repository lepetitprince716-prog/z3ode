import { ChevronRight } from "lucide-react"
import { useEffect, useState } from "react"
import type { Device, SessionMeta } from "../../../shared/protocol"
import { request } from "../lib/client"

const REFRESH_MS = 60_000

const until = (at: string | null) => (at ? `，预计到 ${new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : "")

type Line = { name: string; summary: string; jobs: string[] }

function describe(d: Device): Line {
  if (d.state !== "ok") return { name: d.name, summary: d.state === "asleep" ? "睡着" : "连不上", jobs: [] }
  const jobs = [...d.running.map((r) => `${r.title}${until(r.until)}`), ...d.queued.map((q) => `在排：${q.title}`)]
  const load = d.gpu === null ? "" : `GPU ${d.gpu}%`
  return { name: d.name, summary: jobs.length ? load : (d.gpu ?? 0) >= 10 ? `没登记，但 ${load}` : "空着", jobs }
}

export function Devices({ sessions }: { sessions: SessionMeta[] }) {
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [error, setError] = useState("")
  const [open, setOpen] = useState(() => localStorage.getItem("devices") !== "closed")

  useEffect(() => {
    const load = () =>
      request("devices", {})
        .then((found) => {
          setDevices(found)
          setError("")
        })
        .catch((e: Error) => setError(e.message))
    void load()
    const timer = setInterval(() => !document.hidden && void load(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  const here = sessions.filter((s) => s.status !== "idle" && !s.chief)
  const lines: Line[] = [
    { name: "这台 Mac", summary: here.length ? `${here.length} 个会话` : "空着", jobs: here.map((s) => s.title) },
    ...(devices ?? []).map(describe),
  ]
  const busy = lines.filter((l) => l.jobs.length).length
  const toggle = () => {
    localStorage.setItem("devices", open ? "closed" : "open")
    setOpen(!open)
  }
  return (
    <section aria-label="设备" className="shrink-0 px-2 pb-1">
      <button aria-expanded={open} onClick={toggle} className="row text-muted-foreground">
        <ChevronRight className={`transition-transform ${open ? "rotate-90" : ""}`} />
        设备
        <span className="ml-auto text-[12px]">{busy ? `${busy} 台在干活` : "都空着"}</span>
      </button>
      {open && (
        <dl className="max-h-[24vh] overflow-y-auto pr-2 pb-1 pl-8 text-[13px]">
          {lines.map((l) => (
            <div key={l.name} className="flex gap-3 py-0.5">
              <dt className="w-17 shrink-0">{l.name}</dt>
              <dd className="min-w-0 flex-1">
                {l.jobs.map((job, i) => (
                  <p key={i} title={job} className="truncate">
                    {job}
                  </p>
                ))}
                {(!l.jobs.length || l.summary.startsWith("GPU")) && <p className="text-muted-foreground">{l.summary}</p>}
              </dd>
            </div>
          ))}
          {!devices && !error && <p className="text-muted-foreground">正在问别的设备…</p>}
          {error && <p className="text-destructive">别的设备没问到：{error}</p>}
        </dl>
      )}
    </section>
  )
}
