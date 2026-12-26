import type { Components } from "react-markdown"
import { CodeBlockCode } from "@/components/ui/code-block"
import { openLink } from "../lib/native"
import { CopyButton } from "./Message"

export const markdownComponents: Partial<Components> = {
  a: ({ href, children }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault()
        if (href && /^(https?|mailto):/.test(href)) openLink(href)
      }}
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, node }) => {
    const code = String(children ?? "")
    const block = className?.startsWith("language-") || node?.position?.start.line !== node?.position?.end.line
    if (!block) return <code>{children}</code>
    const text = code.replace(/\n$/, "")
    return (
      <div className="code-block group/code">
        <CodeBlockCode code={text} language={/language-([\w+#-]+)/.exec(className ?? "")?.[1] ?? "text"} />
        <CopyButton
          text={text}
          label="复制代码"
          className="absolute top-1.5 right-1.5 opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
        />
      </div>
    )
  },
}
