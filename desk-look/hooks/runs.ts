import type { SessionMessage } from 'claude-code'

import type { RunCall, RunRow, Runs } from '../types'

// $.state 에 도구 출력 전문(Read 파일 내용, 긴 stdout)을 쌓지 않는다. 펼친 행은 30줄 남짓만 보여 준다.
const LIMIT = 4000

const clip = (text: string) => (text.length > LIMIT ? `${text.slice(0, LIMIT)}\n…` : text)

// 계획(ExitPlanMode)은 길어도 카드에서 펼쳐 읽으므로 넉넉히 둔다.
const PLAN_LIMIT = 20000

export type PlanSummary = { plan: string | null; filePath?: string }

function outputOf(value: unknown): string | { structuredPatch: unknown[] } | { answers: object } | { agent: AgentSummary } | PlanSummary | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return clip(value)
  const fields = value as Record<string, unknown>
  if (typeof fields.stdout === 'string') {
    return clip([fields.stdout, typeof fields.stderr === 'string' ? fields.stderr : ''].filter(Boolean).join('\n'))
  }
  // 편집 결과: 파일 전문(originalFile)은 버리고 실제 줄 번호가 붙은 헌크만 둔다.
  if (Array.isArray(fields.structuredPatch)) return { structuredPatch: fields.structuredPatch.slice(0, 20) }
  // 서브에이전트 결과: 카드에 쓸 요약만(결과 글은 앞부분만).
  const agent = agentOf(fields)
  if (agent) return { agent }
  // 계획 결과: 계획 글과 저장된 파일 경로만.
  const plan = planOf(fields)
  if (plan) return plan
  // 질문 결과: 질문 전문은 입력에 있으니 답만 둔다.
  if (typeof fields.answers === 'object' && fields.answers !== null) return { answers: fields.answers }
  const file = (fields.file ?? {}) as Record<string, unknown>
  const content = typeof file.content === 'string' ? file.content : typeof fields.content === 'string' ? fields.content : undefined
  if (content !== undefined) return clip(content)
  try {
    return clip(JSON.stringify(value, null, 2))
  } catch {
    return clip(String(value))
  }
}

export function clipInput(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? clip(value) : value]))
}

// 서브에이전트 카드에 쓰는 결과 요약.
export type AgentSummary = {
  status: string
  type?: string
  model?: string
  toolUses?: number
  durationMs?: number
  tokens?: number
  added?: number
  removed?: number
  text?: string
}

const AGENT_TEXT = 2000
const numberOf = (value: unknown) => (typeof value === 'number' ? value : undefined)
const textOf = (value: unknown) => (typeof value === 'string' ? value : undefined)

// Agent 도구 결과(엔진이 준 그대로, 저장해 둔 요약, JSON 글 어느 것이든)에서 요약을 읽는다. 아니면 null.
export function agentOf(output: unknown): AgentSummary | null {
  let value = output
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || value === null) return null
  const fields = value as Record<string, unknown>
  if (typeof fields.agent === 'object' && fields.agent !== null) return fields.agent as AgentSummary
  if (typeof fields.agentId !== 'string' || typeof fields.status !== 'string') return null
  const stats = (fields.toolStats ?? {}) as Record<string, unknown>
  const content = Array.isArray(fields.content) ? (fields.content as Array<Record<string, unknown>>) : []
  const text = content.map(block => textOf(block.text) ?? '').join('\n').trim()
  return {
    status: fields.status,
    type: textOf(fields.agentType),
    model: textOf(fields.resolvedModel),
    toolUses: numberOf(fields.totalToolUseCount),
    durationMs: numberOf(fields.totalDurationMs),
    tokens: numberOf(fields.totalTokens),
    added: numberOf(stats.linesAdded),
    removed: numberOf(stats.linesRemoved),
    text: text.length > AGENT_TEXT ? `${text.slice(0, AGENT_TEXT)}…` : text || undefined,
  }
}

export const isAgentTool = (tool: string) => tool === 'Agent' || tool === 'Task'

// 웹 페이지 읽기는 web-fetch 에이전트가 맡지만, 엔진(2.1.353)은 에이전트 행 대신 Fetch(주소) 도구 호출 하나로 보인다.
// 여기서도 WebFetch 호출로 바꿔 두어 카드 없이 다른 도구와 한 줄로 접히게 한다. 주소는 지시문의 첫 주소.
export const isFetchAgent = (tool: string, input: unknown) => isAgentTool(tool) && typeof input === 'object' && input !== null && (input as Record<string, unknown>).subagent_type === 'web-fetch'

export function fetchInput(input: unknown): { url: string; prompt: string } {
  const fields = (input ?? {}) as Record<string, unknown>
  const prompt = textOf(fields.prompt) ?? ''
  const url = /https?:\/\/[^\s<>"'`)\]]+/.exec(prompt)?.[0].replace(/[.,;:!?]+$/, '')
  return { url: url ?? textOf(fields.description) ?? '', prompt }
}

export function shownCall(call: RunCall): RunCall {
  if (isFetchAgent(call.tool, call.input)) return { ...call, tool: 'WebFetch', input: fetchInput(call.input), output: agentOf(call.output)?.text ?? call.output }
  // 이미 바꾼 호출에 나중에 붙은 에이전트 결과.
  const late = call.tool === 'WebFetch' ? agentOf(call.output) : null
  return late ? { ...call, output: late.text ?? '' } : call
}

export const isPlanTool = (tool: string) => tool === 'ExitPlanMode'

// ExitPlanMode 결과(엔진이 준 그대로, 저장해 둔 요약, JSON 글, 모델이 받은 결과 글 어느 것이든)에서 계획을 읽는다.
export function planOf(output: unknown): PlanSummary | null {
  if (typeof output === 'string') {
    try {
      return planOf(JSON.parse(output))
    } catch {
      const approved = /##\s*Approved Plan[^\n]*\n([\s\S]+)$/.exec(output)
      return approved?.[1] ? { plan: approved[1].trim() } : null
    }
  }
  if (typeof output !== 'object' || output === null || !('plan' in output)) return null
  const fields = output as Record<string, unknown>
  const plan = typeof fields.plan === 'string' ? fields.plan : null
  return {
    plan: plan !== null && plan.length > PLAN_LIMIT ? `${plan.slice(0, PLAN_LIMIT)}\n…` : plan,
    ...(typeof fields.filePath === 'string' ? { filePath: fields.filePath } : {}),
  }
}

type RunKind = 'agent' | 'plan' | 'tool'
const kindOf = (tool: string): RunKind => (isAgentTool(tool) ? 'agent' : isPlanTool(tool) ? 'plan' : 'tool')

// 답변 텍스트나 사용자 프롬프트가 끼기 전까지 이어진 도구 호출을 한 묶음으로 본다.
// 데스크톱이 "Ran 2 commands, edited 3 files" 한 줄로 접는 단위와 같다.
// 서브에이전트는 따로 카드로 그리므로 다른 도구와 섞지 않는다(연달아 띄운 에이전트끼리만 묶는다).
// 계획(ExitPlanMode)은 늘 혼자 카드 하나다.
export function computeRuns(messages: ReadonlyArray<SessionMessage>): Runs {
  const results = new Map<string, { isError: boolean; result: unknown; text: string }>()
  for (const message of messages) {
    for (const result of message.toolResults ?? []) {
      results.set(result.tool_use_id, { isError: result.isError, result: result.result, text: result.text })
    }
  }

  const firstOf: Record<string, string> = {}
  const calls: Record<string, RunCall[]> = {}
  let current: string | null = null
  let currentKind: RunKind = 'tool'

  for (const message of messages) {
    const isPrompt = message.role === 'user' && (message.toolResults ?? []).length === 0 && message.text.trim() !== ''
    if (isPrompt || (message.role === 'assistant' && message.text.trim() !== '')) {
      current = null
    }
    if (message.role !== 'assistant') continue
    for (const use of message.toolUses) {
      const settled = results.get(use.tool_use_id)
      const output = outputOf(use.result ?? settled?.result ?? settled?.text)
      const isErrored = use.isError === true || settled?.isError === true
      const text = settled?.text ?? ''
      const call = shownCall({
        tool_use_id: use.tool_use_id,
        tool: use.tool,
        input: clipInput(use.input),
        isRunning: output === undefined && !isErrored,
        isErrored,
        isInterrupted: isErrored && /interrupt/i.test(text),
        output,
      })
      const kind = kindOf(call.tool)
      if (current !== null && (currentKind !== kind || kind === 'plan')) current = null
      if (current === null) {
        current = use.tool_use_id
        currentKind = kind
        calls[current] = []
      }
      calls[current]?.push(call)
      firstOf[use.tool_use_id] = current
    }
  }
  return { firstOf, calls }
}

// 엔진은 지난 턴에 읽은 파일의 내용을 기록에서 비운다(2.1.358 실측: 턴이 끝난 뒤 다시 읽으면 Read 결과가 빈 글). 이미 아는 출력은
// 지킨다: 아니면 지난 Read 줄을 펼쳤을 때 빈 칸이 나오고, 턴이 끝날 때마다 지난 묶음이 모두 바뀐 것으로 보인다.
export function keepOutputs(next: Runs, known: Runs): Runs {
  const calls = { ...next.calls }
  for (const [head, list] of Object.entries(next.calls)) {
    const before = known.calls[head]
    if (!before || !list.some(call => call.output === '')) continue
    calls[head] = list.map(call => {
      const output = call.output === '' ? before.find(item => item.tool_use_id === call.tool_use_id)?.output : undefined
      return output ? { ...call, output } : call
    })
  }
  return { firstOf: next.firstOf, calls }
}

// 스트림에서 막 온 도구 호출이 들어갈 묶음. computeRuns 와 같은 규칙: 열린 묶음과 종류가 같으면 이어 붙고,
// 아니면(계획은 늘) 새 묶음을 연다. 답 글이나 프롬프트가 끼면 부르는 쪽이 cursor 를 null 로 닫는다.
export type RunCursor = { first: string; kind: RunKind } | null

export function placeCall(cursor: RunCursor, id: string, tool: string): { first: string; cursor: RunCursor } {
  const kind = kindOf(tool)
  const first = cursor !== null && cursor.kind === kind && kind !== 'plan' ? cursor.first : id
  return { first, cursor: { first, kind } }
}

export type PredictedCall = { first: string; call: RunCall }

// 기록에 아직 없는 예측 호출을 묶음에 덧붙인다. 기록에 나온 호출은 기록이 정한 자리를 따른다.
export function withPredicted(runs: Runs, predicted: ReadonlyArray<PredictedCall>): Runs {
  const missing = predicted.filter(item => runs.firstOf[item.call.tool_use_id] === undefined)
  if (missing.length === 0) return runs
  const firstOf = { ...runs.firstOf }
  const calls = { ...runs.calls }
  for (const { first, call } of missing) {
    const head = firstOf[first] ?? first
    firstOf[call.tool_use_id] = head
    calls[head] = [...(calls[head] ?? []), call]
  }
  return { firstOf, calls }
}

// 묶음을 호출 id 마다의 행 몫으로 나눈다: 첫 호출은 묶음 전체의 호출을, 나머지는 첫 호출 id 만. 무엇이 바뀌었는지 이 몫으로 견준다.
export function rowsOf(runs: Runs): Map<string, RunRow> {
  const rows = new Map<string, RunRow>()
  for (const [id, first] of Object.entries(runs.firstOf)) if (id !== first) rows.set(id, { first })
  for (const [first, calls] of Object.entries(runs.calls)) rows.set(first, { first, calls })
  return rows
}

// 턴 동안 기록을 다시 읽지 않고 호출 하나를 고친다(입력은 기록에 붙은 assistant 메시지에서, 결과는 tool.call 에서).
export type CallPatch = Partial<Pick<RunCall, 'input' | 'output' | 'isRunning' | 'isErrored' | 'isInterrupted' | 'isNotRun'>>

// 호출 하나를 고친 묶음. 그 호출이 묶음에 없으면 null.
export function patchCall(runs: Runs, id: string, patch: CallPatch): Runs | null {
  const head = runs.firstOf[id]
  const calls = head === undefined ? undefined : runs.calls[head]
  if (head === undefined || !calls?.some(call => call.tool_use_id === id)) return null
  return { firstOf: runs.firstOf, calls: { ...runs.calls, [head]: calls.map(call => (call.tool_use_id === id ? shownCall({ ...call, ...patch }) : call)) } }
}

// 도구 결과(엔진이 준 구조화 결과, 없으면 모델이 받은 글)로 끝난 호출의 상태를 만든다. computeRuns 와 같은 규칙.
export function settledPatch(result: unknown, text: string, isError: boolean): CallPatch {
  const output = outputOf(result ?? text)
  return { output, isErrored: isError, isInterrupted: isError && /interrupt/i.test(text), isRunning: output === undefined && !isError }
}

// 기록에 붙는 메시지 하나(API 블록)의 글·도구 호출·도구 결과.
export type AppendedParts = {
  text: string
  uses: Array<{ id: string; input: Record<string, unknown> }>
  results: Array<{ id: string; text: string; isError: boolean }>
}

const blockText = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : Array.isArray(value)
      ? value.map(block => (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text' ? String((block as { text?: unknown }).text ?? '') : '')).filter(Boolean).join('\n')
      : ''

export function appendedParts(content: ReadonlyArray<{ type: string; [field: string]: unknown }>): AppendedParts {
  const parts: AppendedParts = { text: '', uses: [], results: [] }
  const texts: string[] = []
  for (const block of content) {
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
    else if (block.type === 'tool_use' && typeof block.id === 'string') {
      parts.uses.push({ id: block.id, input: typeof block.input === 'object' && block.input !== null ? (block.input as Record<string, unknown>) : {} })
    } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      parts.results.push({ id: block.tool_use_id, text: blockText(block.content), isError: block.is_error === true })
    }
  }
  parts.text = texts.join('\n')
  return parts
}
