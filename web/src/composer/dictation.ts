import { useSyncExternalStore } from "react"
import { type AgentInfo, DICTATING, type DictatingAgent, type DictationEvent } from "../../../shared/protocol"
import { onDictation, request } from "../lib/client"
import { folderName } from "../lib/labels"
import { native } from "../lib/native"
import { readDraft, saveDraft } from "./drafts"

export type Language = "zh-CN" | "en-US"
export const LANGUAGE_NAME: Record<Language, string> = { "zh-CN": "中文", "en-US": "English" }

type Dictating = { key: string; by: string; own: boolean; state: "starting" | "listening" | "finishing"; before: string }
type State = { now: Dictating | null; language: Language }

const WORDS = ["README", "commit", "merge", "PR", "bug", "API", "UI", "CLI", "agent", "prompt", "token", "LoRA", "Claude", "Codex", "Grok", "Herdr"]
const LONGEST_FINISH_MS = 12_000

let state: State = { now: null, language: (localStorage.getItem("dictation") as Language | null) ?? "zh-CN" }
let finished: (() => void) | null = null
let words: string[] = []
const listeners = new Set<() => void>()
const set = (change: Partial<State>) => {
  state = { ...state, ...change }
  for (const l of listeners) l()
}

export const useDictation = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state
  )

export function setLanguage(language: Language) {
  localStorage.setItem("dictation", language)
  set({ language })
}

const dictates = (id: string): id is DictatingAgent => (DICTATING as readonly string[]).includes(id)
/** Claude's own dictation knows twenty languages, and Chinese is not one of them. */
const usesOwn = (id: string, language: Language): id is DictatingAgent => dictates(id) && !(id === "claude" && language === "zh-CN")
/** The others hear the language themselves. */
export const choosesLanguage = (id: string) => id === "claude" || !dictates(id)

function end() {
  set({ now: null })
  finished?.()
  finished = null
}

const listenHere = () => void native({ type: "dictate", action: "start", language: state.language, words })

export async function startDictation(key: string, agent: AgentInfo, cwd?: string) {
  if (state.now) return
  const own = usesOwn(agent.id, state.language)
  words = [...WORDS, ...(cwd ? [folderName(cwd)] : [])]
  saveDraft(key, { error: "" })
  const now: Dictating = { key, by: own ? agent.name : "本机", own, state: "starting", before: readDraft(key).text }
  set({ now })
  const allowed = await native({ type: "microphone" })
  // The permission question can stay open for long, and by then the user may have stopped or moved on.
  if (state.now !== now) return
  if (allowed === false) {
    saveDraft(key, { error: "麦克风没有放行，在系统设置的「隐私与安全性」里给 Herdr Desktop 打开。" })
    return end()
  }
  if (own) await request("dictate", { action: "start", agent: agent.id as DictatingAgent })
  else listenHere()
}

export function stopDictation(): Promise<void> {
  const { now } = state
  if (!now) return Promise.resolve()
  if (now.state === "starting") {
    cancelDictation()
    return Promise.resolve()
  }
  if (now.own) void request("dictate", { action: "stop" })
  else void native({ type: "dictate", action: "stop" })
  set({ now: { ...now, state: "finishing" } })
  return new Promise((resolve) => {
    finished = resolve
    setTimeout(() => state.now?.key === now.key && finished === resolve && end(), LONGEST_FINISH_MS)
  })
}

export function cancelDictation() {
  const { now } = state
  if (!now) return
  if (now.own) void request("dictate", { action: "cancel" })
  else void native({ type: "dictate", action: "cancel" })
  saveDraft(now.key, { text: now.before })
  end()
}

const join = (before: string, heard: string) => (/[\x21-\x7e]$/.test(before) && /^\w/.test(heard) ? `${before} ${heard}` : before + heard)

function receive(event: DictationEvent) {
  const { now } = state
  if (!now) return
  if (event.state === "failed") {
    if (now.own) {
      saveDraft(now.key, { error: `${now.by} 的听写没接上：${event.error}。换成本机来听。` })
      set({ now: { ...now, own: false, by: "本机", state: "starting" } })
      return listenHere()
    }
    saveDraft(now.key, { error: event.error })
    return end()
  }
  if (event.text || event.state !== "starting") saveDraft(now.key, { text: join(now.before, event.text) })
  if (event.state === "done") return end()
  // Late words still arrive after a stop.
  if (!(now.state === "finishing" && event.state === "listening")) set({ now: { ...now, state: event.state } })
}

onDictation(receive)
window.herdrDictation = receive
