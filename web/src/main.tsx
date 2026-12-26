import "./composer/drop"
import { createRoot } from "react-dom/client"

import "./index.css"
import { App } from "./App"
import { connect } from "./lib/client"

const dark = window.matchMedia("(prefers-color-scheme: dark)")
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches)
applyTheme()
dark.addEventListener("change", applyTheme)

connect()
const root = document.getElementById("root")!
createRoot(root, {
  onUncaughtError(error) {
    const message = document.createElement("pre")
    message.className = "h-screen overflow-auto bg-background p-10 pt-16 whitespace-pre-wrap select-text"
    message.textContent = `界面出错了，按 ⌘R 重新载入。\n\n${error instanceof Error ? `${error.message}\n${error.stack}` : String(error)}`
    root.replaceChildren(message)
  },
}).render(<App />)
