import { homedir } from "node:os"
import type { Device } from "../../shared/protocol"

/** Which machines there are is the user's business, so it is read from a file of theirs. */
const SETTINGS = `${homedir()}/Library/Application Support/z3ode/devices.json`
const FRESH_MS = 60_000
const ANSWER_MS = 45_000

type Settings = { command: string[]; names?: Record<string, string> }
type Booking = { title: string; who: string; until: string | null }
type Report = { boxes: Record<string, { state: string; gpu_pct?: number; active?: { id: string }[]; holders: Booking[]; queue: Booking[] }> }

let known: { at: number; devices: Promise<Device[]> } | null = null

/** Bookings tend to start with the name of the device, which is shown already. */
function shortTitle(title: string, names: string[]): string {
  const name = names.find((n) => title.toLowerCase().startsWith(n.toLowerCase()) && /^\s*[:：]/.test(title.slice(n.length)))
  return name === undefined ? title : shortTitle(title.slice(name.length).replace(/^\s*[:：]\s*/, ""), names)
}

export function toDevices(report: Report, names: Record<string, string> = {}): Device[] {
  const all = [...Object.keys(report.boxes), ...Object.values(names), ...Object.values(names).map((n) => n.replaceAll(" ", ""))]
  const job = (b: Booking) => ({ title: shortTitle(b.title, all), who: b.who, until: b.until })
  return Object.entries(report.boxes).map(([id, box]) => ({
    name: names[id] ?? id,
    state: box.state === "ok" ? "ok" : box.state === "asleep" ? "asleep" : "down",
    gpu: box.gpu_pct ?? null,
    running: [...box.holders.map(job), ...(box.active ?? []).map((a) => ({ title: a.id, who: "", until: null }))],
    queued: box.queue.map(job),
  }))
}

async function ask(): Promise<Device[]> {
  const file = Bun.file(SETTINGS)
  if (!(await file.exists())) return []
  const { command, names } = (await file.json()) as Settings
  const process = Bun.spawn(command, { stdout: "pipe", stderr: "ignore", timeout: ANSWER_MS })
  return toDevices(JSON.parse(await new Response(process.stdout).text()), names)
}

export function devices(): Promise<Device[]> {
  if (!known || Date.now() - known.at > FRESH_MS) {
    known = { at: Date.now(), devices: ask() }
    known.devices.catch(() => (known = null))
  }
  return known.devices
}
