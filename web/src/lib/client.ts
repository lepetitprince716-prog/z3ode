import { useSyncExternalStore } from "react"
import { native } from "./native"
import type { AgentInfo, Ask, Chief, DictationEvent, Earlier, Item, Requests, ServerEvent, SessionMeta } from "../../../shared/protocol"

export type Thread = { items: Item[]; earlier: Earlier; asks: Ask[]; startedAt: number | null }
type State = { connected: boolean; agents: AgentInfo[]; sessions: SessionMeta[]; threads: Record<string, Thread>; chief: Chief | null }

let state: State = { connected: false, agents: [], sessions: [], threads: {}, chief: null }
const listeners = new Set<() => void>()
const statusListeners = new Set<(before: SessionMeta, after: SessionMeta) => void>()

const EMPTY: Thread = { items: [], earlier: 0, asks: [], startedAt: null }

type StateEvent = Exclude<ServerEvent, { t: "dictation" | "arrange" }>
let queued: StateEvent[] = []
let scheduled = false

function flush() {
  scheduled = false
  const events = queued
  queued = []
  state = events.reduce(reduce, state)
  for (const l of listeners) l()
}

let dictationListener: ((event: DictationEvent) => void) | null = null
export const onDictation = (listener: (event: DictationEvent) => void) => void (dictationListener = listener)

type Arrange = Extract<ServerEvent, { t: "arrange" }>
let arrangeListener: ((event: Arrange) => void) | null = null
export const onArrange = (listener: (event: Arrange) => void) => void (arrangeListener = listener)

function enqueue(event: ServerEvent) {
  if (event.t === "dictation") {
    dictationListener?.(event.event)
    return
  }
  if (event.t === "arrange") {
    arrangeListener?.(event)
    return
  }
  queued.push(event)
  if (scheduled) return
  scheduled = true
  // Animation frames stop while the window is hidden, and notifications must not.
  if (document.hidden) setTimeout(flush, 100)
  else requestAnimationFrame(flush)
}

function thread(s: State, key: string, change: (t: Thread) => Thread): State {
  const before = s.threads[key]
  if (!before) return s
  return { ...s, threads: { ...s.threads, [key]: change(before) } }
}

function reduce(s: State, e: StateEvent): State {
  switch (e.t) {
    case "chief":
      return { ...s, chief: e.chief }
    case "agents":
      return { ...s, agents: e.agents }
    case "sessions":
      return { ...s, sessions: e.sessions }
    case "session": {
      const before = s.sessions.find((x) => x.key === e.session.key)
      if (before) for (const l of statusListeners) l(before, e.session)
      const rest = s.sessions.filter((x) => x.key !== e.session.key)
      return { ...s, sessions: [...rest, e.session].sort((a, b) => b.updatedAt - a.updatedAt) }
    }
    case "items":
      return { ...s, threads: { ...s.threads, [e.key]: { items: e.items, earlier: e.earlier, asks: e.asks, startedAt: e.startedAt } } }
    case "item":
      return thread(s, e.key, (t) => {
        const i = t.items.findLastIndex((x) => x.id === e.item.id)
        return { ...t, items: i < 0 ? [...t.items, e.item] : t.items.with(i, e.item) }
      })
    case "delta":
      return thread(s, e.key, (t) => {
        const i = t.items.findLastIndex((x) => x.id === e.id)
        const item = t.items[i]
        return item && "text" in item ? { ...t, items: t.items.with(i, { ...item, text: item.text + e.text }) } : t
      })
    case "asks":
      return thread(s, e.key, (t) => ({ ...t, asks: e.asks }))
    case "turn":
      return thread(s, e.key, (t) => ({ ...t, startedAt: e.startedAt }))
    case "reply":
      return s
  }
}

const token = new URLSearchParams(location.hash.slice(1)).get("token") ?? ""
const pending = new Map<number, { resolve(v: never): void; reject(e: Error): void }>()
let socket: WebSocket | undefined
let next = 0
let failures = 0

export function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws?token=${token}`)
  socket = ws
  ws.onopen = () => {
    failures = 0
    state = { ...state, connected: true }
    void request("watch", { keys: kept() })
    for (const key of Object.keys(state.threads)) void request("open", { key })
    for (const l of listeners) l()
  }
  ws.onmessage = (message) => {
    const event = JSON.parse(message.data) as ServerEvent
    if (event.t !== "reply") return enqueue(event)
    const call = pending.get(event.id)
    pending.delete(event.id)
    if (event.error) call?.reject(new Error(event.error))
    else call?.resolve(event.result as never)
  }
  ws.onclose = () => {
    for (const { reject } of pending.values()) reject(new Error("连接断开了"))
    pending.clear()
    state = { ...state, connected: false }
    for (const l of listeners) l()
    if (++failures === 3) void native({ type: "serverLost" })
    setTimeout(connect, 1000)
  }
}

export function request<K extends keyof Requests>(method: K, params: Requests[K]["params"]): Promise<Requests[K]["result"]> {
  return new Promise((resolve, reject) => {
    if (socket?.readyState !== WebSocket.OPEN) return reject(new Error("还没连上，稍等一下再试"))
    const id = ++next
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

const RECENT = 4
const shown = new Map<string, number>()
/** Most recent last. */
let looked: string[] = []

const kept = () => {
  const recent = looked.filter((key) => !shown.has(key)).slice(-RECENT)
  return looked.filter((key) => shown.has(key) || recent.includes(key))
}

function follow() {
  looked = kept()
  state = { ...state, threads: Object.fromEntries(Object.entries(state.threads).filter(([key]) => looked.includes(key))) }
  if (state.connected) void request("watch", { keys: looked }).catch(() => {})
}

/** Conversations on screen and the last few before them stay in memory. */
export function openThread(key: string): Promise<null> {
  looked = [...looked.filter((k) => k !== key), key]
  follow()
  return request("open", { key })
}

export function holdThread(key: string): () => void {
  shown.set(key, (shown.get(key) ?? 0) + 1)
  return () => {
    const left = shown.get(key)! - 1
    if (left) shown.set(key, left)
    else shown.delete(key)
    follow()
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const useClient = <T>(select: (s: State) => T): T => useSyncExternalStore(subscribe, () => select(state))
export const useThread = (key: string) => useClient((s) => s.threads[key]) ?? EMPTY
export const useThreadLoaded = (key: string) => useClient((s) => key in s.threads)

export const onStatus = (l: (before: SessionMeta, after: SessionMeta) => void) => {
  statusListeners.add(l)
  return () => void statusListeners.delete(l)
}
