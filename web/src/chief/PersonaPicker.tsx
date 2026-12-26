import { Check, ChevronDown, PenLine, Plus } from "lucide-react"
import { useState } from "react"
import type { Chief, Persona } from "../../../shared/protocol"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { request } from "../lib/client"

export function PersonaPicker({ chief }: { chief: Chief }) {
  const [editing, setEditing] = useState<Persona | null>(null)
  const current = chief.personas.find((p) => p.id === chief.persona) ?? chief.personas[0]!
  const own = chief.personas.filter((p) => p.own)
  const save = (persona: Persona) => {
    void request("chiefSet", { personas: [...own.filter((p) => p.id !== persona.id), persona], persona: persona.id })
    setEditing(null)
  }
  const remove = (persona: Persona) => {
    void request("chiefSet", { personas: own.filter((p) => p.id !== persona.id), persona: chief.personas[0]!.id })
    setEditing(null)
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`角色卡：${current.name}`} className="quiet-button font-medium">
          {current.name}
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          {chief.personas.map((p) => (
            <DropdownMenuItem key={p.id} onSelect={() => void request("chiefSet", { persona: p.id })} className="items-start py-2">
              <div className="min-w-0 flex-1">
                <p>{p.name}</p>
                <p className="line-clamp-2 text-[12px] text-muted-foreground">{p.style}</p>
              </div>
              {p.id === current.id && <Check />}
            </DropdownMenuItem>
          ))}
          {current.own && (
            <DropdownMenuItem onSelect={() => setEditing(current)} className="h-9">
              <PenLine />
              改「{current.name}」
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setEditing({ id: crypto.randomUUID(), name: "", style: "", own: true })} className="h-9">
            <Plus />
            写一张角色卡
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>角色卡</DialogTitle>
          {editing && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                save({ ...editing, name: editing.name.trim(), style: editing.style.trim() })
              }}
            >
              <label className="flex flex-col gap-1.5">
                名字
                <Input required value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1.5">
                性格和说话方式
                <Textarea required rows={5} value={editing.style} onChange={(e) => setEditing({ ...editing, style: e.target.value })} />
              </label>
              <div className="flex gap-2">
                <Button type="submit">保存</Button>
                {own.some((p) => p.id === editing.id) && (
                  <Button type="button" variant="secondary" onClick={() => remove(editing)}>
                    删掉
                  </Button>
                )}
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
