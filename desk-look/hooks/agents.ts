import type { AgentInfo, ModelUsage, SessionMessage } from 'claude-code'

import type { AgentDetail, AgentItem, AgentRecord } from '../types'
import { agentOf, computeRuns, isAgentTool, isFetchAgent } from './runs'
import { T } from './i18n'

// 상세에 남길 만큼: 최근 항목 AGENT_ITEMS 개, 글은 항목마다 TEXT_LIMIT 자.
const AGENT_ITEMS = 200
const TEXT_LIMIT = 8000
const clipText = (text: string) => (text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}\n…` : text)

export const isLive = (status: string) => status === 'pending' || status === 'running' || status === 'waiting'

// 데스크톱이 "69.2k tokens" 로 보이는 값: 마지막 요청이 실은 컨텍스트(입력·캐시·출력 합).
export const stepTokens = (usage: ModelUsage) =>
  usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens + usage.output_tokens

// "claude-haiku-5-5" → "Haiku 5.5". 모르는 모양은 그대로.
export function modelLabel(model: string | undefined): string | undefined {
  if (!model) return undefined
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(model)
  if (!match) return model
  const [, family = '', major, minor] = match
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`
}

// 데스크톱 카드 끝의 지금 하는 일: Fetching, Searching web …
export function activityOf(tool: string): string {
  switch (tool) {
    case 'WebFetch':
      return T.actFetching
    case 'WebSearch':
      return T.actSearchingWeb
    case 'Bash':
    case 'PowerShell':
      return T.actRunning
    case 'Read':
    case 'NotebookRead':
      return T.actReading
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return T.actEditing
    case 'Grep':
    case 'Glob':
    case 'LS':
    case 'ToolSearch':
      return T.actSearching
    case 'Agent':
    case 'Task':
      return T.actDelegating
    default:
      return T.actUsingTool
  }
}

// 엔진 목록을 기록에 합친다: 이름·종류·상태는 목록이 정본, 수치는 기록이 가진 것을 둔다.
// 목록에서 사라진 것(끝난 지 좀 된 에이전트)은 기록 그대로 남는다. 엔진은 도는 에이전트를 빼지 않으므로,
// 목록에 있다가 사라졌는데 기록이 아직 도는 중이면 끝을 놓친 것(도중의 /reload-plugins 등)이라 끝난 것으로 둔다.
// 목록에서 읽는 것은 이름·종류·상태뿐이다(엔진이 AgentInfo 에 필드를 더해도 받는 쪽은 그대로).
export function mergeAgents(records: Readonly<Record<string, AgentRecord>>, list: ReadonlyArray<Pick<AgentInfo, 'id' | 'description' | 'type' | 'status' | 'name'>>, now: number): Record<string, AgentRecord> {
  const next = { ...records }
  for (const info of list) {
    const old = next[info.id]
    const isEnded = !isLive(info.status)
    next[info.id] = {
      toolUses: 0,
      startedAt: now,
      ...old,
      id: info.id,
      description: info.description || old?.description || info.type,
      type: info.type,
      status: info.status,
      ...(info.name ? { name: info.name } : {}),
      listed: true,
      // 한 번의 실행이 끝나도(turn.complete) 엔진이 아직 살아 있다고 하면 시간은 계속 간다.
      // 다시 돌기 시작하면(SendMessage 로 이어 받은 에이전트) 목록에서 뺀 것도 되돌린다.
      ...(isEnded ? { endedAt: old?.endedAt ?? now, activity: undefined } : { endedAt: undefined, dismissed: undefined, isEarlier: undefined }),
    }
  }
  const present = new Set(list.map(info => info.id))
  for (const agent of Object.values(next)) {
    if (agent.listed && !present.has(agent.id) && isLive(agent.status)) {
      next[agent.id] = { ...agent, status: 'completed', endedAt: agent.endedAt ?? now, activity: undefined }
    }
  }
  return next
}

// 에이전트가 아닌 작업(셸·모니터·워크플로·MCP 작업): 대화 대신 상태와 출력을 보인다.
export const isProcess = (task: Pick<AgentRecord, 'kind'>) => task.kind !== undefined && task.kind !== 'agent'

// 턴이 끝날 때 엔진이 알려 주는 도는 작업(classic.Stop 의 background_tasks) 가운데 도구 결과로는 알 수 없는 워크플로와
// MCP 작업을 기록에 넣는다. 에이전트·셸·모니터는 이미 제 길로 들어온다. 지난번에 있던 것이 빠졌으면 끝난 것이다.
type StopTask = { id: string; type: string; description: string; name?: string; server?: string; tool?: string }
const STOP_KINDS: Record<string, 'workflow' | 'mcp'> = { workflow: 'workflow', 'mcp task': 'mcp' }

export function syncBackground(records: Readonly<Record<string, AgentRecord>>, list: ReadonlyArray<StopTask>, now: number): Record<string, AgentRecord> {
  const next = { ...records }
  const present = new Set<string>()
  for (const task of list) {
    const kind = STOP_KINDS[task.type.toLowerCase()]
    if (!kind) continue
    present.add(task.id)
    const source = kind === 'mcp' ? [task.server, task.tool].filter(Boolean).join(' · ') : (task.name ?? '')
    const old = next[task.id]
    next[task.id] = {
      startedAt: now,
      ...old,
      id: task.id,
      kind,
      type: kind,
      toolUses: 0,
      description: (task.description.split('\n')[0] ?? '') || source || kind,
      ...(source ? { summary: source } : {}),
      status: 'running',
      endedAt: undefined,
    }
  }
  for (const task of Object.values(next)) {
    if ((task.kind === 'workflow' || task.kind === 'mcp') && isLive(task.status) && !present.has(task.id)) next[task.id] = { ...task, status: 'completed', endedAt: now }
  }
  return next
}

// 예약의 때를 사람 말로. 모르는 cron 식은 그대로 보인다. 다음까지 남은 시간은 적지 않는다: 적으면 쉬는 동안 계속 다시 그려야 한다.
export function scheduleLabel(schedule: string, isRecurring: boolean): string {
  const [minute = '', hour = '', day = '', month = '', weekday = '', ...more] = schedule.trim().split(/\s+/)
  const isNumber = (field: string) => /^\d+$/.test(field)
  const two = (field: string) => field.padStart(2, '0')
  if (more.length > 0 || weekday === '') return schedule
  const clock = `${two(hour)}:${two(minute)}`
  const isAnyDay = day === '*' && month === '*' && weekday === '*'
  if (!isRecurring) return isNumber(minute) && isNumber(hour) ? T.onceAt(isNumber(day) && isNumber(month) ? `${month}/${day} ${clock}` : clock) : schedule
  if (!isAnyDay) return schedule
  const step = /^\*\/(\d+)$/.exec(minute)?.[1]
  if (hour === '*') return step ? T.everyMinutes(Number(step)) : minute === '*' ? T.everyMinutes(1) : isNumber(minute) ? T.hourlyAt(two(minute)) : schedule
  return isNumber(minute) && isNumber(hour) ? T.dailyAt(clock) : schedule
}

// 목록 순서: 도는 것 먼저, 그 안에서는 늦게 시작한 것이 위. 목록에서 뺀 끝난 작업은 보이지 않는다.
// earlier 는 이어 연 세션에서 다시 열기 전에 돈 에이전트(earlierAgents).
export function orderAgents(records: Readonly<Record<string, AgentRecord>>): { live: AgentRecord[]; done: AgentRecord[]; earlier: AgentRecord[] } {
  const all = Object.values(records).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))
  const ended = all.filter(agent => !isLive(agent.status) && !agent.dismissed)
  return { live: all.filter(agent => isLive(agent.status)), done: ended.filter(agent => !agent.isEarlier), earlier: ended.filter(agent => agent.isEarlier) }
}

// 이어 연 세션의 대화 기록에서 앞서 돈 에이전트를 되살린다(엔진 /tasks 의 "Earlier in this session"). 늦게 띄운 것이 앞.
// 도구 결과에서 id·모델·쓴 양을, 뒤에 온 알림에서 끝난 상태를 읽는다. 시각은 기록에 없어 걸린 시간만 둔다.
// 끝났다는 알림이 없는 백그라운드 에이전트는 그 세션과 함께 멈춘 것이다. 웹 페이지 읽기(web-fetch)는 도구 한 번으로 보이니 뺀다.
export function earlierAgents(messages: ReadonlyArray<SessionMessage>): Record<string, AgentRecord> {
  const found = new Map<string, AgentRecord>()
  for (const message of messages) {
    for (const use of message.toolUses) {
      if (!isAgentTool(use.tool) || isFetchAgent(use.tool, use.input)) continue
      const result = (typeof use.result === 'object' && use.result !== null ? use.result : {}) as Record<string, unknown>
      const input = use.input as Record<string, unknown>
      const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)
      const id = text(result.agentId)
      if (id === undefined) continue
      const summary = agentOf(result)
      const type = text(input.subagent_type) ?? summary?.type ?? 'general-purpose'
      const name = text(input.name)
      found.set(id, {
        id,
        description: text(input.description) ?? name ?? type,
        type,
        ...(name ? { name } : {}),
        model: summary?.model,
        status: result.status === 'completed' ? 'completed' : 'killed',
        toolUses: summary?.toolUses ?? 0,
        tokens: summary?.tokens,
        durationMs: summary?.durationMs,
        isEarlier: true,
      })
    }
    if (message.role !== 'user' || !message.text.includes('<task-notification>')) continue
    for (const { id, status, used } of parseNotices(message.text)) {
      const agent = found.get(id)
      if (agent) found.set(id, { ...agent, ...(status && !isLive(status) ? { status } : {}), ...used })
    }
  }
  return Object.fromEntries([...found.values()].reverse().map(agent => [agent.id, agent]))
}

// 끝난 작업을 목록에서 뺀다(ids 를 안 주면 끝난 것 모두). 도는 작업은 그대로 둔다.
export function dismissAgents(records: Readonly<Record<string, AgentRecord>>, ids?: ReadonlyArray<string>): Record<string, AgentRecord> {
  const next = { ...records }
  for (const agent of Object.values(records)) {
    if (!isLive(agent.status) && (ids === undefined || ids.includes(agent.id))) next[agent.id] = { ...agent, dismissed: true }
  }
  return next
}

// 에이전트 대화를 상세 화면 차례로: 첫 사용자 메시지는 지시, 그 뒤는 답변 글·도구 묶음·사용자 메시지.
// 서브에이전트가 보고를 넘기는 도구. 데스크톱처럼 도구 줄이 아니라 답변 글로 보인다.
const HANDBACK = 'SubagentHandback'

const handbackOf = (input: Record<string, unknown>) => (typeof input.message === 'string' ? input.message.trim() : '')

export function agentDetailOf(id: string, messages: ReadonlyArray<SessionMessage>): AgentDetail {
  const reports = messages.map(message => message.toolUses.filter(use => use.tool === HANDBACK).map(use => handbackOf(use.input)))
  const plain = messages.map(message => ({ ...message, toolUses: message.toolUses.filter(use => use.tool !== HANDBACK) }))
  const runs = computeRuns(plain)
  const items: AgentItem[] = []
  let prompt = ''
  plain.forEach((message, index) => {
    if (message.role === 'user') {
      const isPrompt = (message.toolResults ?? []).length === 0 && message.text.trim() !== ''
      if (!isPrompt) return
      if (index === 0) prompt = clipText(message.text.trim())
      else items.push({ kind: 'user', text: clipText(message.text.trim()) })
      return
    }
    if (message.text.trim() !== '') items.push({ kind: 'text', text: clipText(message.text.trim()) })
    for (const use of message.toolUses) {
      if (runs.firstOf[use.tool_use_id] === use.tool_use_id) {
        items.push({ kind: 'run', id: use.tool_use_id, calls: runs.calls[use.tool_use_id] ?? [] })
      }
    }
    for (const report of reports[index] ?? []) if (report !== '') items.push({ kind: 'text', text: clipText(report) })
  })
  return { id, prompt, items: items.slice(-AGENT_ITEMS) }
}

// 백그라운드로 넘어간 셸(Bash 결과의 backgroundTaskId)이나 모니터(Monitor 결과의 taskId)를 기록 한 줄로.
// run_in_background 뿐 아니라 Ctrl+B·시간 초과로 넘어간 명령도 결과에 id 가 있다.
export function backgroundTaskOf(tool: string, input: Record<string, unknown>, result: unknown, startedAt: number): AgentRecord | null {
  const fields = typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : {}
  const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const command = text(input.command)
  if (tool === 'Bash' && typeof fields.backgroundTaskId === 'string') {
    return { id: fields.backgroundTaskId, kind: 'shell', description: text(input.description) ?? command ?? 'shell', type: 'shell', status: 'running', command, startedAt, toolUses: 0 }
  }
  if (tool === 'Monitor' && typeof fields.taskId === 'string') {
    return { id: fields.taskId, kind: 'monitor', description: text(input.description) ?? command ?? 'monitor', type: 'monitor', status: 'running', command, startedAt, toolUses: 0 }
  }
  return null
}

// 백그라운드로 넘긴 Bash 의 결과 글("… Output is being written to: /tmp/…/tasks/<id>.output")에서 출력 파일.
// 끝남 알림을 기다리지 않고 도는 동안 끝 줄을 읽으려고.
export function outputFileOf(text: unknown): string | undefined {
  return typeof text === 'string' ? /written to:?\s*(\S+\.output)\b/.exec(text)?.[1] : undefined
}

export type TaskNotice = { id: string; status?: string; outputFile?: string; summary?: string; used?: Pick<AgentRecord, 'tokens' | 'durationMs'> & { toolUses?: number } }

// 작업이 끝났다는 알림 글(<task-notification> 묶음, 여러 개일 수 있다)에서 id·상태·출력 파일·요약을 읽는다.
// 모니터의 30분 만료는 <status> 없이 <event>[Monitor expired …]</event> 로만 알리므로 끝남(completed)으로 읽는다.
// 지난 세션에서 끝나지 못한 작업들은 <task-id> 여럿(+ __orphan_summary__ 표지)을 한 묶음으로 알린다.
const EXPIRED = /^\[Monitor expired\b/

export function parseNotices(text: string): TaskNotice[] {
  const tag = (block: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block)?.[1]?.trim()
  return [...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)].flatMap(match => {
    const block = match[1] ?? ''
    const ids = [...block.matchAll(/<task-id>([\s\S]*?)<\/task-id>/g)].map(found => found[1]?.trim() ?? '').filter(id => id !== '' && !id.startsWith('__'))
    const event = tag(block, 'event')
    const status = tag(block, 'status') ?? (event !== undefined && EXPIRED.test(event) ? 'completed' : undefined)
    const outputFile = tag(block, 'output-file')
    const summary = tag(block, 'summary')
    const count = (name: string) => (/^\d+$/.test(tag(block, name) ?? '') ? Number(tag(block, name)) : undefined)
    const [tokens, toolUses, durationMs] = [count('subagent_tokens'), count('tool_uses'), count('duration_ms')]
    const used = { ...(tokens !== undefined ? { tokens } : {}), ...(toolUses !== undefined ? { toolUses } : {}), ...(durationMs !== undefined ? { durationMs } : {}) }
    return ids.map(id => ({ id, ...(status ? { status } : {}), ...(outputFile ? { outputFile } : {}), ...(summary ? { summary } : {}), ...(Object.keys(used).length > 0 ? { used } : {}) }))
  })
}

// 알림을 기록에 반영한다. 끝난 상태(completed·failed·killed 등)면 끝난 시각을 적는다. 모르는 id 는 건너뛴다.
export function applyNotices(records: Readonly<Record<string, AgentRecord>>, notices: ReadonlyArray<TaskNotice>, now: number): Record<string, AgentRecord> {
  const next = { ...records }
  for (const notice of notices) {
    const task = next[notice.id]
    if (!task) continue
    const status = notice.status && !isLive(notice.status) ? notice.status : task.status
    next[notice.id] = {
      ...task,
      status,
      ...(notice.outputFile ? { outputFile: notice.outputFile } : {}),
      ...(notice.summary ? { summary: notice.summary } : {}),
      ...(!isLive(status) ? { endedAt: task.endedAt ?? now, activity: undefined } : {}),
    }
  }
  return next
}

// 엔진은 백그라운드 셸이 끝나면 출력 파일 끝에 "[exited with code N]" 를 쓴다. 끝났으면 그 상태, 아니면 undefined.
export function exitStatusOf(output: string): 'completed' | 'failed' | undefined {
  const code = /(?:^|\n)\[exited with code (-?\d+)\]\s*$/.exec(output)?.[1]
  return code === undefined ? undefined : code === '0' ? 'completed' : 'failed'
}

// 출력의 마지막 lines 줄(앞에 잘린 줄 수).
export function tailOf(text: string, lines: number): string {
  const all = text.replace(/\n+$/, '').split('\n')
  return all.length > lines ? `${T.moreLines(all.length - lines)}\n${all.slice(-lines).join('\n')}` : all.join('\n')
}
