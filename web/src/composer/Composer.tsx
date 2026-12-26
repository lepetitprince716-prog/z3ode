import { ArrowUp, File, Mic, Paperclip, Slash, X } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { AgentInfo, Image } from "../../../shared/protocol"
import { AgentMark } from "../lib/AgentMark"
import { TINT } from "../lib/labels"
import { isNative, nativeFiles } from "../lib/native"
import { type Attachment, readImages, toMessage } from "./attachments"
import { cancelDictation, choosesLanguage, LANGUAGE_NAME, setLanguage, startDictation, stopDictation, useDictation } from "./dictation"
import { readDraft, saveDraft, useDraft } from "./drafts"
import { closeComposer, moveComposer, openComposer, pressSpace, useFloating } from "./floating"

const HEARING = { starting: "正在接通", listening: "在听", finishing: "正在收尾" }

export function Composer(p: {
  agent?: AgentInfo
  title: string
  placeholder: string
  draftKey: string
  cwd?: string
  busy?: boolean
  textOnly?: boolean
  /** Sits in the page instead of floating over it, and so never closes. */
  docked?: boolean
  onSend(text: string, images: Image[]): Promise<void>
}) {
  const { text, files, error } = useDraft(p.draftKey)
  const { x, y } = useFloating()
  const dictation = useDictation()
  const hearing = dictation.now?.key === p.draftKey ? dictation.now : null
  const [pick, setPick] = useState(0)
  const [dismissed, setDismissed] = useState("")
  const area = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const ready = Boolean((text.trim() || files.length) && p.agent && !p.busy)

  const slash = /^\/(\S*)$/.exec(text)?.[1]?.toLowerCase()
  const commands =
    slash === undefined || dismissed === text
      ? []
      : (p.agent?.commands ?? [])
          .filter((c) => c.name.toLowerCase().includes(slash))
          .sort((a, b) => Number(b.name.startsWith(slash)) - Number(a.name.startsWith(slash)))

  const leave = () => (p.docked ? area.current?.blur() : closeComposer())
  const write = (value: string) => {
    setPick(0)
    saveDraft(p.draftKey, { text: value })
  }
  const add = (more: Attachment[]) => {
    saveDraft(p.draftKey, { files: [...readDraft(p.draftKey).files, ...more] })
    area.current?.focus()
  }
  const listen = () => {
    area.current?.focus()
    if (hearing) void stopDictation()
    else if (p.agent) void startDictation(p.draftKey, p.agent, p.cwd)
  }

  useEffect(() => area.current?.focus(), [p.draftKey])
  useEffect(() => () => void stopDictation(), [p.draftKey])
  useLayoutEffect(() => {
    if (hearing && area.current) area.current.scrollTop = area.current.scrollHeight
  }, [text, hearing])

  const send = async () => {
    if (hearing) await stopDictation()
    const sent = readDraft(p.draftKey)
    if (!p.agent || p.busy || !(sent.text.trim() || sent.files.length)) return
    const message = toMessage(sent.text, sent.files, Boolean(p.textOnly))
    saveDraft(p.draftKey, { text: "", files: [], error: "" })
    if (!p.docked) closeComposer()
    try {
      await p.onSend(message.text, message.images)
    } catch (e) {
      saveDraft(p.draftKey, { ...sent, error: e instanceof Error ? e.message : String(e) })
      if (!p.docked) openComposer()
    }
  }

  const complete = (name: string) => {
    write(`/${name} `)
    area.current?.focus()
  }

  const onChange = (value: string) => {
    if (text || !/^[ \u3000]$/.test(value)) return write(value)
    if (pressSpace()) listen()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (hearing) {
      if (e.key !== " " && e.key !== "Enter" && e.key !== "Escape") return
      e.preventDefault()
      if (e.repeat) return
      if (e.key === "Enter") void send()
      else void stopDictation()
      return
    }
    // WebKit reports the Enter that confirms an input-method candidate with keyCode 229 after composition ends.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    const selected = commands[pick]
    if (selected && ["ArrowDown", "ArrowUp", "Tab", "Enter"].includes(e.key) && !e.shiftKey) {
      e.preventDefault()
      if (e.key === "ArrowDown") setPick((pick + 1) % commands.length)
      else if (e.key === "ArrowUp") setPick((pick + commands.length - 1) % commands.length)
      else complete(selected.name)
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      void send()
    } else if (e.key === "Escape") {
      e.preventDefault()
      if (commands.length) setDismissed(text)
      else leave()
    } else if (e.key === " " && e.repeat && !text) {
      e.preventDefault()
    }
  }

  const drag = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest("button")) return
    const handle = e.currentTarget
    const place = box.current!.getBoundingClientRect()
    const from = { x: e.clientX - place.left, y: e.clientY - place.top }
    const move = (m: PointerEvent) =>
      moveComposer((m.clientX - from.x) / (window.innerWidth - place.width), (m.clientY - from.y) / (window.innerHeight - place.height))
    const end = () => {
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", end)
      handle.removeEventListener("pointercancel", end)
    }
    handle.setPointerCapture(e.pointerId)
    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", end)
    handle.addEventListener("pointercancel", end)
    e.preventDefault()
  }

  const content = (
    <div
      ref={box}
      role={p.docked ? "group" : "dialog"}
      aria-label={`写给 ${p.title}`}
      className={p.docked ? "composer composer-docked" : "composer"}
      style={
        {
          "--tint": p.agent ? TINT[p.agent.id] : "var(--border)",
          ...(p.docked ? {} : { left: `calc((100vw - var(--width)) * ${x})`, top: `${y * 100}vh`, translate: `0 ${-y * 100}%` }),
        } as React.CSSProperties
      }
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void readImages(e.dataTransfer.files).then(add)
      }}
    >
      {!p.docked && (
        <header onPointerDown={drag} className="flex cursor-grab items-center gap-2 pt-2 pr-2 pl-4 select-none active:cursor-grabbing">
          {p.agent && <AgentMark id={p.agent.id} />}
          <span className="flex-1 truncate text-muted-foreground">{p.title}</span>
          <button aria-label="收起输入框" title="收起 Esc" onClick={closeComposer} className="icon-button">
            <X />
          </button>
        </header>
      )}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-3 px-4 pt-2">
          {files.map((f, i) => (
            <div key={i} title={f.path ?? f.name} className="relative flex min-w-0 items-center gap-1.5">
              {f.image ? (
                <img alt={f.name} src={`data:${f.image.mediaType};base64,${f.image.data}`} className="h-16 max-w-40 rounded-md object-cover" />
              ) : (
                <>
                  <File className="size-4 shrink-0 text-muted-foreground" />
                  <span className="max-w-48 truncate">{f.name}</span>
                </>
              )}
              <button
                aria-label={`移除 ${f.name}`}
                onClick={() => saveDraft(p.draftKey, { files: files.filter((_, n) => n !== i) })}
                className={`rounded-full p-0.5 ${f.image ? "absolute -top-1.5 -right-1.5 bg-foreground text-background" : "text-muted-foreground hover:text-foreground"}`}
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        rows={1}
        value={text}
        readOnly={Boolean(hearing)}
        placeholder={hearing ? "说吧" : p.placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={(e) => {
          if (!e.clipboardData.types.includes("Files")) return
          e.preventDefault()
          void (isNative ? nativeFiles("paste") : readImages(e.clipboardData.files)).then(add)
        }}
      />
      {commands.length > 0 && (
        <div role="listbox" aria-label="命令" className="max-h-64 overflow-y-auto px-2 pb-2">
          {commands.map((c, i) => (
            <button
              key={c.name}
              role="option"
              aria-selected={i === pick}
              ref={(el) => {
                if (i === pick) el?.scrollIntoView({ block: "nearest" })
              }}
              onMouseDown={(e) => {
                e.preventDefault()
                complete(c.name)
              }}
              className="row aria-selected:bg-(--hover)"
            >
              <span className="shrink-0">/{c.name}</span>
              <span className="truncate text-muted-foreground">{c.description}</span>
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 pb-2 text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1 px-2 pb-2">
        <button
          aria-label="加图片或文件"
          onClick={() => (isNative ? void nativeFiles("pickFiles").then(add) : file.current?.click())}
          className="icon-button"
        >
          <Paperclip />
        </button>
        <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => void readImages(e.target.files ?? []).then(add)} />
        <button aria-pressed={Boolean(hearing)} onClick={listen} className="quiet-button aria-pressed:text-(--tint)">
          <Mic className={hearing?.state === "listening" ? "animate-pulse" : ""} />
          {hearing ? `${hearing.by}${HEARING[hearing.state]}，点这里停` : "听写"}
        </button>
        {hearing && (
          <button onClick={cancelDictation} className="quiet-button text-muted-foreground">
            丢掉这段
          </button>
        )}
        {!hearing && Boolean(p.agent?.commands.length) && (
          <button
            aria-label="命令"
            title="命令 /"
            disabled={Boolean(text)}
            onClick={() => {
              write("/")
              area.current?.focus()
            }}
            className="icon-button disabled:opacity-30"
          >
            <Slash />
          </button>
        )}
        {p.agent && !hearing && choosesLanguage(p.agent.id) && (
          <button
            aria-label={`听写语言：${LANGUAGE_NAME[dictation.language]}`}
            onClick={() => setLanguage(dictation.language === "zh-CN" ? "en-US" : "zh-CN")}
            className="quiet-button text-muted-foreground"
          >
            {LANGUAGE_NAME[dictation.language]}
          </button>
        )}
        <button aria-label="发送" disabled={!ready} onClick={() => void send()} className="send-button ml-auto">
          <ArrowUp />
        </button>
      </div>
    </div>
  )
  return p.docked ? content : createPortal(content, document.body)
}
