import { Mic, PenLine } from "lucide-react"
import type { ReactNode } from "react"
import type { AgentInfo } from "../../../shared/protocol"
import { startDictation } from "../composer/dictation"
import { openComposer } from "../composer/floating"

export function PaneBar({ agent, draftKey, cwd, children }: { agent?: AgentInfo; draftKey: string; cwd?: string; children?: ReactNode }) {
  return (
    <footer className="flex h-11 shrink-0 items-center gap-1 px-3 pb-1">
      <button onClick={openComposer} className="quiet-button shrink-0">
        <PenLine />
        <span className="@max-md:hidden">写</span>
        <kbd className="@max-2xl:hidden">空格</kbd>
      </button>
      <button
        onClick={() => {
          openComposer()
          if (agent) void startDictation(draftKey, agent, cwd)
        }}
        className="quiet-button shrink-0"
      >
        <Mic />
        <span className="@max-md:hidden">听写</span>
        <kbd className="@max-2xl:hidden">空格两下</kbd>
      </button>
      <span className="flex-1" />
      {children}
    </footer>
  )
}
