import { X } from "lucide-react"
import { useState } from "react"
import type { AgentId, AgentInfo, Job, Proposal, RunConfig } from "../../../shared/protocol"
import { Button } from "@/components/ui/button"
import { ModelPicker } from "../composer/ModelPicker"
import { PermissionPicker } from "../composer/PermissionPicker"
import { request } from "../lib/client"
import { folderName } from "../lib/labels"

export function ProposalCard({ proposal, agents }: { proposal: Proposal; agents: AgentInfo[] }) {
  const [jobs, setJobs] = useState(proposal.jobs)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const assign = (job: Job, agent: AgentId, config: RunConfig) => setJobs(jobs.map((j) => (j.id === job.id ? { ...j, worker: { agent, config } } : j)))
  const act = (done: Promise<unknown>) => {
    setBusy(true)
    done.catch((e: Error) => {
      setError(e.message)
      setBusy(false)
    })
  }
  return (
    <section aria-label="推荐的人手" className="mt-5 flex flex-col gap-4 rounded-xl bg-background p-3">
      {jobs.map((job) => {
        const agent = agents.find((a) => a.id === job.worker.agent)
        const { config } = job.worker
        return (
          <div key={job.id}>
            <div className="flex items-start gap-1">
              <p className="min-w-0 flex-1 px-1 font-medium">
                <span className="text-muted-foreground">{folderName(job.cwd)}　</span>
                {job.title}
              </p>
              {jobs.length > 1 && (
                <button aria-label={`这件不派：${job.title}`} title="这件不派" onClick={() => setJobs(jobs.filter((j) => j.id !== job.id))} className="icon-button">
                  <X />
                </button>
              )}
            </div>
            {job.part && <p className="px-1 pt-1">{job.part}</p>}
            <p className="px-1 pt-1 text-[13px] text-muted-foreground">{job.why}</p>
            {agent && (
              <div className="flex flex-wrap items-center pt-1">
                <ModelPicker
                  byPrice
                  agents={agents}
                  agent={agent}
                  config={config}
                  onAgent={(id) => assign(job, id, agents.find((a) => a.id === id)!.defaults)}
                  onConfig={(next) => assign(job, agent.id, next)}
                />
                <PermissionPicker options={agent.permissions} value={config.permission} onChange={(permission) => assign(job, agent.id, { ...config, permission })} />
              </div>
            )}
          </div>
        )
      })}
      {error && (
        <p role="alert" className="px-1 text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => act(request("chiefDispatch", { proposal: proposal.id, jobs }))}>
          {jobs.length > 1 ? `派出 ${jobs.length} 个` : "派出"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => act(request("chiefDecline", { proposal: proposal.id }))}>
          不派
        </Button>
      </div>
    </section>
  )
}
