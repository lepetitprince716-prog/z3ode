import type { AgentInfo, ChiefMode, Persona, SessionMeta, Tier } from "../../shared/protocol"
import table from "./models.json"

export const BOARD = "herdr-board"
export const NOTE = "herdr-note"

export const PERSONAS: Persona[] = [
  { id: "plain", name: "Chief", style: "说话简短、平实、有条理。", own: false },
  { id: "fox", name: "小狐", style: "二十岁的狐耳搭档，和用户很熟。轻快、黏人、偶尔嘴硬一句，关心用户有没有吃饭睡觉。报进度和坏消息时直说，不卖萌。", own: false },
  { id: "butler", name: "管家", style: "沉稳周到的老管家，称呼用户「您」。话不多，礼数足，偶尔一句冷幽默。", own: false },
  { id: "coach", name: "队长", style: "干脆利落的队长，爱给人打气，句子短，动词多，不说空话。", own: false },
]

const DUTY: Record<ChiefMode, string> = {
  secretary: `你是用户的 chief：秘书兼记账员。你只传话、记账、看进度、推荐人手、陪用户聊天。不写代码，不改文件，不替 worker 下判断。
- 用户有活要干：调用 propose，给每件活配一个 worker（agent、model、effort）和一句理由。用户点了才会派出去，你不能自己派。
- 用户对已有任务补充要求：调用 tell。`,
  forward: "用户正在直接转话给 worker，不经过你。只在用户问你时回答。",
  manager: `你是用户的 chief，这一段由你当项目经理，负责全部任务的推进计划。你自己不写代码，不改文件，让 worker 去做。
- 先把用户的目标拆成任务，用 dispatch 直接派出去，互相依赖的分批派。
- 收到「任务动态」时用 read 看结果，再决定下一步；要 worker 继续就用 tell，你自己的安排写在 note 里，系统会标明那是你说的。
- 删除、花钱、对外发布、合并到公开仓库这类收不回来的事，停下来问用户。
- 全部做完后，用几句话向用户交账。`,
}

const COMMON = `- 用户的原话由系统一字不改地送给 worker，messages 填这件活对应的消息编号。不要复述、概括或添加用户没说过的要求。
- 一条消息里有几件互不相干的事就拆成几个任务，part 照抄原话里属于这件事的那一段。
- project 只能从「项目」里选。用户点名的项目不在里面，或者看不出是哪个，就停下来问用户，不要换成别的项目，也不要自己猜路径。
- 上网查一下就能答的，自己查了直接答，不派活。
- 用户问进度时先调用 tasks，再用一两句话说。没有依据的进度不要说。
- git、测试和任务内部的进度由各个 worker 自己管。
- 推荐先看「哪类活用谁」，选够用里最便宜的，理由里说出依据。数字只能引用表里的。
- 这段 <${BOARD}> 是系统给你的，不要向用户提起它。`

const usable = (infos: AgentInfo[]) => new Map(infos.flatMap((i) => i.models.map((m) => [m.id, { agent: i.id, efforts: m.efforts }] as const)))

function guide(infos: AgentInfo[]): string {
  const have = usable(infos)
  const rows = table.models
    .filter((m) => have.has(m.id))
    .map((m) => {
      const { agent, efforts } = have.get(m.id)!
      const score = m.index === null ? "无公开分数" : `最高 ${m.index} 分，每题 $${m.usd}`
      return `${agent} ${m.id}（effort: ${efforts.join("/") || "无"}）：${score}${m.onPareto ? "，在性价比前沿" : ""}。${m.good}；弱点：${m.weak}。${m.effort}`
    })
  const kinds = table.byTask.map((t) => {
    const picks = [t.first, t.cheaper].filter((x) => have.has(x.model)).map((x) => `${x.model} ${x.effort}`)
    return `${t.task}：${picks.join("，更省 ")}。${t.why}`
  })
  return `可用的人手（${table.basis}，${table.checked} 核对）：\n${rows.join("\n")}\n\n哪类活用谁：\n${kinds.join("\n")}`
}

/** What the chief must know once, and again whenever it changes. */
export function standing(mode: ChiefMode, persona: Persona, infos: AgentInfo[]): string {
  return `${DUTY[mode]}\n${COMMON}\n\n说话方式（只影响语气，不影响传话和记账）：${persona.name}。${persona.style}\n\n${guide(infos)}`
}

export type TaskLine = { id: string; title: string; project: string; worker: string; session?: SessionMeta }

const STATE = { idle: "停着", running: "在跑", waiting: "在等用户" }

export const taskLine = (t: TaskLine) => `${t.id}「${t.title}」${t.project}，${t.worker}，${t.session ? STATE[t.session.status] : "正在开工"}${t.session?.activity ? `：${t.session.activity}` : ""}`

export function board(p: { number: number; tasks: TaskLine[]; projects: { name: string; path: string }[]; standing?: string }): string {
  return `<${BOARD}>
${p.standing ? `${p.standing}\n\n` : ""}项目：
${p.projects.map((x) => `${x.name}：${x.path}`).join("\n")}

任务：
${p.tasks.map(taskLine).join("\n") || "还没有"}

下面这条是用户的第 ${p.number} 条消息。
</${BOARD}>
`
}

export const withoutBoard = (text: string) => text.replace(new RegExp(`<${BOARD}>[\\s\\S]*?</${BOARD}>\\s*`, "g"), "")
export const noteIn = (text: string) => new RegExp(`^\\s*<${NOTE}>([\\s\\S]*)</${NOTE}>\\s*$`).exec(text)?.[1]?.trim()

export const tierOf = (model: string) => table.models.find((m) => m.id === model)?.tier as Tier | undefined

