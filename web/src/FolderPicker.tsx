import { Check, ChevronDown, Folder, FolderOpen } from "lucide-react"
import { useState } from "react"
import type { SessionMeta } from "../../shared/protocol"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { folderName, isTemporary } from "./lib/labels"
import { pickFolder } from "./lib/native"

export const foldersOf = (sessions: SessionMeta[]) => [...new Set(sessions.filter((s) => !s.chief).map((s) => s.cwd))].filter((path) => !isTemporary(path))

export function FolderPicker({ folders, cwd, className = "folder", onCwd }: { folders: string[]; cwd?: string; className?: string; onCwd(cwd: string): void }) {
  const [open, setOpen] = useState(false)
  const choose = (path: string) => {
    onCwd(path)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={className}>
        <span className="truncate">{cwd ? folderName(cwd) : "选文件夹"}</span>
        <ChevronDown />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 p-0">
        <Command>
          <CommandInput placeholder="找项目" />
          <CommandList>
            <CommandEmpty>没有找到</CommandEmpty>
            <CommandItem
              value="打开别的文件夹"
              onSelect={async () => {
                const path = await pickFolder()
                if (path) choose(path)
              }}
            >
              <FolderOpen />
              打开别的文件夹…
            </CommandItem>
            {folders.map((path) => (
              <CommandItem key={path} value={path} onSelect={() => choose(path)}>
                <Folder />
                <span className="shrink-0">{folderName(path)}</span>
                <span className="truncate text-muted-foreground">{path.replace(/^\/Users\/[^/]+/, "~")}</span>
                {path === cwd && <Check className="ml-auto" />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
