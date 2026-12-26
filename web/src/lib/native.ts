import type { DictationEvent } from "../../../shared/protocol"
import type { Attachment } from "../composer/attachments"

type Message =
  | { type: "drag" }
  | { type: "zoom" }
  | { type: "open"; url: string }
  | { type: "badge"; count: number }
  | { type: "notify"; key: string; title: string; body: string }
  | { type: "pickFolder" }
  | { type: "pickFiles" }
  | { type: "paste" }
  | { type: "microphone" }
  | { type: "dictate"; action: "start"; language: string; words: string[] }
  | { type: "dictate"; action: "stop" | "cancel" }
  | { type: "serverLost" }

declare global {
  interface Window {
    webkit?: { messageHandlers?: { native?: { postMessage(message: Message): Promise<unknown> } } }
    herdrOpen?: (key: string) => void
    herdrClosePane?: () => boolean
    herdrDictation?: (event: DictationEvent) => void
    herdrHover?: (x: number | null, y: number | null) => void
    herdrAttach?: (files: Attachment[], x: number, y: number) => void
  }
}

const host = window.webkit?.messageHandlers?.native
export const isNative = Boolean(host)

export const native = (message: Message): Promise<unknown> => host?.postMessage(message) ?? Promise.resolve(null)

export async function pickFolder(): Promise<string | null> {
  const path = host ? await native({ type: "pickFolder" }) : window.prompt("文件夹的完整路径")
  return typeof path === "string" && path ? path : null
}

export const nativeFiles = async (type: "pickFiles" | "paste") => ((await native({ type })) ?? []) as Attachment[]

export function openLink(url: string) {
  if (host) void native({ type: "open", url })
  else window.open(url, "_blank", "noopener")
}
