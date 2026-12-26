import { useSyncExternalStore } from "react"
import type { Attachment } from "./attachments"

export type Draft = { text: string; files: Attachment[]; error: string }

const EMPTY: Draft = { text: "", files: [], error: "" }
const drafts = new Map<string, Draft>()
const listeners = new Set<() => void>()

export const readDraft = (key: string) => drafts.get(key) ?? EMPTY

export function saveDraft(key: string, change: Partial<Draft>) {
  drafts.set(key, { ...readDraft(key), ...change })
  for (const l of listeners) l()
}

export const useDraft = (key: string) =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => readDraft(key)
  )
