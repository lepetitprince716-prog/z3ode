import { saveDraft, readDraft } from "./drafts"
import { openComposer } from "./floating"

const paneAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("section[data-draft]") ??
  document.querySelector<HTMLElement>("section[data-draft][data-focused]")

function mark(target?: HTMLElement | null) {
  for (const el of document.querySelectorAll<HTMLElement>("section[data-drop]")) if (el !== target) delete el.dataset.drop
  if (target) target.dataset.drop = ""
}

window.herdrHover = (x, y) => mark(x === null || y === null ? null : paneAt(x, y))
window.herdrAttach = (files, x, y) => {
  mark()
  const pane = paneAt(x, y)
  if (!pane) return
  const key = pane.dataset.draft!
  saveDraft(key, { files: [...readDraft(key).files, ...files] })
  pane.focus({ preventScroll: true })
  if (pane.dataset.docked === undefined) openComposer()
}
