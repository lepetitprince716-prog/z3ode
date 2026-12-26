import { Check, Hand, ShieldCheck, Zap } from "lucide-react"
import type { Permission } from "../../../shared/protocol"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { PERMISSION } from "../lib/labels"

const ICON = { ask: Hand, auto: ShieldCheck, full: Zap }
export function PermissionPicker({ value, options, onChange }: { value: Permission; options: Permission[]; onChange(value: Permission): void }) {
  const Current = ICON[value]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="quiet-button text-muted-foreground">
        <Current />
        <span className="@max-md:hidden">{PERMISSION[value]}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        {options.map((id) => {
          const Icon = ICON[id]
          return (
            <DropdownMenuItem key={id} onSelect={() => onChange(id)} className="h-9">
              <Icon />
              {PERMISSION[id]}
              {id === value && <Check className="ml-auto" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
