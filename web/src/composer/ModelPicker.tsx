import { Check, ChevronDown } from "lucide-react"
import { useState } from "react"
import type { AgentId, AgentInfo, Model, RunConfig } from "../../../shared/protocol"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { effortLabel, TIER, TINT } from "../lib/labels"
import { AgentMark } from "../lib/AgentMark"
import { EffortSlider } from "./EffortSlider"

const family = (m: Model) =>
  m.name
    .replace(/[\d.]+/g, "")
    .replace(/[\s-]+/g, " ")
    .trim()

function split(models: Model[], current: string) {
  const seen = new Set<string>()
  const latest = models.filter((m) => !seen.has(family(m)) && seen.add(family(m)))
  const chosen = models.find((m) => m.id === current)
  const shown = chosen && !latest.includes(chosen) ? [chosen, ...latest] : latest
  return { shown, older: models.filter((m) => !shown.includes(m)) }
}

const RANK = { cheap: 0, middle: 1, top: 2 }
export const cheapFirst = (models: Model[]) => models.toSorted((a, b) => (a.tier ? RANK[a.tier] : 3) - (b.tier ? RANK[b.tier] : 3))

export function ModelPicker(p: {
  agents: AgentInfo[]
  agent: AgentInfo
  config: RunConfig
  /** Lists the models from the cheapest tier up and says which tier each is in. */
  byPrice?: boolean
  onAgent?(id: AgentId): void
  onConfig(config: RunConfig): void
}) {
  const { agent, config } = p
  const [older, setOlder] = useState(false)
  const model = agent.models.find((m) => m.id === config.model)
  const list = split(p.byPrice ? cheapFirst(agent.models) : agent.models, config.model)
  const choose = (m: Model) => p.onConfig({ ...config, model: m.id, effort: m.efforts.includes(config.effort) ? config.effort : m.defaultEffort })
  const tint = { "--tint": TINT[agent.id] } as React.CSSProperties

  return (
    <Popover onOpenChange={(open) => !open && setOlder(false)}>
      <PopoverTrigger className="quiet-button" style={tint}>
        <AgentMark id={agent.id} />
        <span className="truncate">{model?.name ?? config.model}</span>
        {config.effort && model && <EffortBars levels={model.efforts} value={config.effort} />}
        {config.effort && <span className="shrink-0 @max-sm:hidden">{effortLabel(config.effort)}</span>}
      </PopoverTrigger>
      <PopoverContent align="end" style={tint} className={`flex-row gap-0 overflow-hidden p-0 ${p.onAgent ? "w-108" : "w-72"}`}>
        {p.onAgent && (
          <div role="radiogroup" aria-label="工具" className="w-38 shrink-0 bg-muted p-1.5">
            {p.agents.map((a) => (
              <button
                key={a.id}
                role="radio"
                aria-checked={a.id === agent.id}
                disabled={!a.models.length}
                title={a.error}
                onClick={() => {
                  setOlder(false)
                  p.onAgent!(a.id)
                }}
                className="row h-9 disabled:opacity-40 aria-checked:bg-popover"
              >
                <AgentMark id={a.id} />
                {a.name}
              </button>
            ))}
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col p-1.5">
          <div role="listbox" aria-label="模型" className="h-58 overflow-y-auto">
            {[...list.shown, ...(older ? list.older : [])].map((m) => (
              <button
                key={m.id}
                role="option"
                aria-selected={m.id === config.model}
                onClick={() => choose(m)}
                className="row h-9 aria-selected:font-bold"
              >
                <span className="flex-1 truncate text-left">{m.name}</span>
                {p.byPrice && m.tier && <span className="text-muted-foreground">{TIER[m.tier]}</span>}
                {m.id === config.model && <Check style={{ color: TINT[agent.id] }} />}
              </button>
            ))}
            {!older && list.older.length > 0 && (
              <button onClick={() => setOlder(true)} className="row h-9 text-muted-foreground">
                <span className="flex-1 text-left">更早的型号</span>
                <ChevronDown />
              </button>
            )}
          </div>
          {model && model.efforts.length > 0 && (
            <EffortSlider levels={model.efforts} value={config.effort} onChange={(effort) => p.onConfig({ ...config, effort })} />
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function EffortBars({ levels, value }: { levels: string[]; value: string }) {
  const at = levels.indexOf(value)
  return (
    <span aria-hidden className="flex h-3.5 shrink-0 items-end gap-[2px]">
      {levels.map((l, i) => (
        <i
          key={l}
          className={`w-[3px] rounded-full ${i <= at ? "bg-(--tint)" : "bg-foreground/20"}`}
          style={{ height: `${35 + (65 * i) / Math.max(1, levels.length - 1)}%` }}
        />
      ))}
    </span>
  )
}
