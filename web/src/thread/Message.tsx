import { Check, Copy } from "lucide-react"
import { memo, useState } from "react"
import type { Item } from "../../../shared/protocol"
import { Markdown } from "@/components/ui/markdown"
import { markdownComponents } from "./markdown"

type Shown = Extract<Item, { kind: "user" | "text" | "error" }>

export const Message = memo(function Message({ item, streaming }: { item: Shown; streaming: boolean }) {
  if (item.kind === "error")
    return (
      <p role="alert" className="mt-5 whitespace-pre-wrap text-destructive">
        {item.text}
      </p>
    )
  if (item.kind === "user")
    return (
      <div className="user-message">
        {item.images?.map((src, i) => (
          <img key={i} src={src} alt="你发的图片" className="mb-2 max-h-72 rounded-lg" />
        ))}
        {item.text}
      </div>
    )
  return (
    <div className="group/message mt-5">
      <Markdown className="prose-herdr" components={markdownComponents}>
        {item.text}
      </Markdown>
      {!streaming && (
        <CopyButton text={item.text} label="复制这段" className="-ml-1.5 opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100" />
      )}
    </div>
  )
})

export function CopyButton({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      aria-label={copied ? "已复制" : label}
      className={`icon-button ${className}`}
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }}
    >
      {copied ? <Check /> : <Copy />}
    </button>
  )
}
