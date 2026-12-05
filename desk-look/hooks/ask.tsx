import type { AskQuestion } from '../types'
import { T } from './i18n'

// 질문 카드: AskUserQuestion 을 엔진 창 대신 입력창 위 띠의 카드로 묻는다(데스크톱과 같은 자리).
// 도구 호출 훅이 답을 기다리며 결과를 직접 돌려주고, 엔진은 그 결과를 도구의 원래 변환기로 모델에게 넘긴다.
// 입력창이 비어 있으면 숫자 키가 띠의 버튼을 바로 누른다: 1-8 선택지, 0 제출(여러 개 고르기), 9 엔진 창.
// 터미널 말고 다른 화면이 붙은 세션은 엔진 창 그대로. 폰에서 입력한 세션은 아래 PHONE 참고.
// 엔진 창은 뜰 때 알림(permission_prompt)을 보내지만 카드는 도구가 도는 중이라 엔진이 보내지 않는다. 그래서 카드가 직접 알린다(askNotify).
// 엔진을 부르는 부분($: 훅, 기다리기)은 register.tsx 에 있고, 여기는 순수 함수만 둔다($ 는 다른 파일 함수로 넘기지 못한다).

// PHONE: 카드는 폰에서 답할 수 없다. Remote Control(Claude 앱)은 surfaces() 에 잡히지 않고(앱이 attach 하지 않는다),
// 카드를 띄우면 엔진이 앱에 응답 요청을 보내지 않는다. collie(herdr 화면을 폰에 비추는 플러그인)는 폰 입력을 터미널 키로
// 넣어 엔진에겐 터미널(composer) 입력으로 보인다. 그래서 마지막 사람 입력이 어디서 왔는지로 고른다:
// 앱(bridge)이나 collie 면 엔진 창, 터미널이면 카드를 시간 제한 없이 띄운다. 다음 입력 전까지 그대로라,
// 책상에서 묻고 자리를 뜨면 폰에는 질문이 가지 않는다(사용자가 고른 타협).
// 입력이 없었으면(다시 연 세션에 알림이 턴을 연 경우 등) Remote Control 이 붙어 있을 때만 엔진 창.
export type PromptOrigin = 'composer' | 'bridge' | 'phone'

// collie 는 폰에서 보낸 글을 받으면 sends/<id>.json 을 쓰고, 보내기(mode "send")면 Enter 를 넣을 때 submitSentAt 을 찍는다
// (엔진이 프롬프트를 보기 전). 이 패널(paneId = HERDR_PANE_ID)로 PHONE_SEND_MS 안에 Enter 까지 넣은 기록이면 그 입력은 폰에서 왔다.
// 세션 id(paneGeneration)로는 맞추지 않는다: herdr 가 아직 모르면(새 세션, /clear·/resume 직후) collie 는 "claude:-" 로 쓴다.
// 글만 넣는 append·replace 는 Enter 를 사람이 책상에서 칠 수 있어 보지 않는다.
export const PHONE_SEND_MS = 20_000
export const PHONE_SENDS_READ = 5

export function isPhoneSend(text: string, paneId: string, now: number): boolean {
  let record: { paneId?: unknown; mode?: unknown; submitSentAt?: unknown }
  try {
    record = JSON.parse(text) as typeof record
  } catch {
    return false
  }
  if (paneId === '' || record?.paneId !== paneId || record.mode !== 'send' || typeof record.submitSentAt !== 'number') return false
  return now - record.submitSentAt >= 0 && now - record.submitSentAt < PHONE_SEND_MS
}

// 세션 상태 파일(~/.claude/sessions/*.json) 하나가 이 세션의 것이고 Remote Control 이 붙어 있는지.
export function isBridgedRecord(text: string, sessionId: string): boolean {
  return sessionId !== '' && text.includes(`"sessionId":"${sessionId}"`) && text.includes('"bridgeSessionId":"')
}

// 답 대기 표식: 카드가 답을 기다리는 동안 밖의 도구(herdr 화면을 보는 앱 등)가 읽는 파일. 카드는 도구가 도는 중으로
// 보여서 엔진의 세션 상태 파일은 busy 로 남고, 터미널 제목도 그대로다. 그래서 카드가 뜰 때 직접 적고 닫힐 때 지운다.
// 자리는 재시작하면 비워지는 사용자 전용 폴더: $XDG_RUNTIME_DIR, 없으면(macOS) $TMPDIR. 둘 다 없으면 적지 않는다.
// 강제로 죽은 세션은 표식도 파이프도 못 지운다. 그래서 이 claude 의 pid 를 함께 적고, 읽는 쪽은 그 pid 가 살아 있고
// fifo 가 남아 있을 때만 믿는다(같은 세션을 다시 열어도 pid 가 달라 옛 표식이 가려진다).
export function waitingPath(runtimeDir: string | undefined, tmpDir: string | undefined, sessionId: string): string {
  const base = (runtimeDir || tmpDir || '').replace(/\/+$/, '')
  return base === '' || !/^[\w-]+$/.test(sessionId) ? '' : `${base}/desk-look/waiting/${sessionId}.json`
}

export type Waiting = { kind: 'ask' | 'plan'; sessionId: string; dir: string; since: number; pid?: number; pane?: string; socket?: string; questions?: readonly AskQuestion[] }

// questions: 카드가 묻는 것. 이것이 있으면 다른 도구도 파이프에 답을 써도 된다는 약속이다(README, parseAskReply). 미리보기는 싣지 않는다.
export function waitingRecord({ kind, sessionId, dir, since, pid, pane, socket, questions }: Waiting): string {
  const asked = questions?.map(({ question, header, kind, description, options, multiSelect, min, max, unit }) => ({
    question,
    header,
    kind,
    description,
    options: options.map(({ label, description }) => ({ label, description })),
    multiSelect,
    min,
    max,
    unit,
  }))
  return JSON.stringify({ v: 1, kind, sessionId, fifo: `${dir}/answer`, since, ...(pid ? { pid } : {}), ...(pane ? { pane } : {}), ...(socket ? { socket } : {}), ...(asked ? { questions: asked } : {}) })
}

// 이 세션을 돌리는 claude 의 pid: 엔진의 세션 상태 파일(~/.claude/sessions/<pid>.json) 가운데 이 세션 id 를 적은 것의 이름.
// 죽은 프로세스의 파일이 남아 여럿이면 가장 늦게 시작한 것. /proc 이 없는 macOS 에서도 같다.
export function sessionPid(files: ReadonlyArray<readonly [name: string, text: string]>, sessionId: string): number | undefined {
  let found: { pid: number; startedAt: number } | undefined
  for (const [name, text] of files) {
    const pid = Number(/^(\d+)\.json$/.exec(name)?.[1] ?? 0)
    if (pid === 0 || sessionId === '' || !text.includes(`"sessionId":"${sessionId}"`)) continue
    const startedAt = Number(/"startedAt":(\d+)/.exec(text)?.[1] ?? 0)
    if (found === undefined || startedAt > found.startedAt) found = { pid, startedAt }
  }
  return found?.pid
}

export type AskReply =
  | { kind: 'answer'; answers: Record<string, string> }
  | { kind: 'engine' }
  | { kind: 'dismiss' }
  | { kind: 'cancel' }

const str = (value: unknown) => (typeof value === 'string' ? value : undefined)
const num = (value: unknown) => (typeof value === 'number' ? value : undefined)

// 도구 입력을 읽는다. 그릴 수 없는 질문이 하나라도 있으면 null(엔진 창).
// 미리보기(preview)는 선택지에 마우스를 올리면 카드 아래에 보인다.
export function parseQuestions(value: unknown): AskQuestion[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const out: AskQuestion[] = []
  for (const raw of value as Array<Record<string, unknown>>) {
    const question = str(raw?.question)
    if (!question) return null
    const kind = raw.kind === 'text' || raw.kind === 'number' ? raw.kind : 'choice'
    const options = Array.isArray(raw.options) ? (raw.options as Array<Record<string, unknown>>) : []
    if (kind === 'choice' && options.length === 0) return null
    out.push({
      question,
      header: str(raw.header) ?? '',
      kind,
      description: str(raw.description),
      options: options.map(option => ({ label: str(option.label) ?? '', description: str(option.description), preview: str(option.preview) })),
      multiSelect: raw.multiSelect === true,
      placeholder: str(raw.placeholder),
      min: num(raw.min),
      max: num(raw.max),
      unit: str(raw.unit),
    })
  }
  return out
}

// 한 질문의 답: 직접 입력한 글이 있으면 그것(여러 개 고르기면 고른 것 뒤에), 아니면 고른 라벨.
export function answerOf(question: AskQuestion, picks: readonly string[], text: string): string {
  const typed = text.trim()
  if (question.kind !== 'choice') return typed
  // 여러 개 고르기는 누른 순서가 아니라 선택지 순서로(엔진 창과 같게)
  const ordered = question.options.map(option => option.label).filter(label => picks.includes(label))
  if (question.multiSelect) return [...ordered, ...(typed ? [typed] : [])].join(', ')
  return typed || picks[0] || ''
}

// 숫자 답 검사: 틀리면 이유, 맞으면 null.
export function numberProblem(question: AskQuestion, text: string): string | null {
  if (question.kind !== 'number') return null
  const value = Number(text.trim())
  if (text.trim() === '' || !Number.isFinite(value)) return T.needNumber
  if (question.min !== undefined && value < question.min) return T.atLeast(question.min)
  if (question.max !== undefined && value > question.max) return T.atMost(question.max)
  return null
}

// 카드 답을 기다리는 내부 도구(왜 도구인지는 register.tsx 의 WAIT_ROUND_S 주석). 카드만 부르고, 모델이 부르면 거절한다.
// desk-plan 의 계획 카드도 같은 도구를 제 이름으로 둔다: 둘 다 진행 띠·활동 기록에는 올리지 않는다.
export const WAIT_TOOL = 'mcp__desk-look__card_wait'
export const CARD_WAIT_TOOLS: ReadonlySet<string> = new Set([WAIT_TOOL, 'mcp__desk-plan__card_wait'])
export const WAIT_REFUSED = 'Internal to desk-look: only the question card calls this.'
export function waitTool() {
  return {
    name: 'card_wait',
    description: 'Internal to desk-look: keeps the question card open until the person answers it. Only the card calls it; a call from the model is refused.',
    inputSchema: {
      type: 'object' as const,
      properties: { dir: { type: 'string', description: 'The card it waits for.' } },
      required: ['dir'],
    },
  }
}

// 내부 도구가 돌려준 것에서 파이프의 답을 꺼낸다. 도구를 못 불렀거나(등록이 거절됐다, 규칙이 뺐다) 거절됐으면 null.
export function waitedReply(waited: unknown): string | null {
  const result = typeof waited === 'object' && waited !== null ? (waited as { result?: unknown }).result : undefined
  return typeof result === 'string' && result !== '' ? result : null
}

// 파이프에서 읽은 글을 답으로. 카드의 버튼이 쓰고, 다른 도구도 표식 v1 을 보고 쓴다(README) — 모양을 바꾸면 표식의 v 를 올린다.
// 알아볼 수 없으면(JSON 이 아니거나, 모르는 kind, 묻지 않은 질문이나 빠진 질문, 맞지 않는 숫자) null — 받는 쪽은 취소하지 않고
// 엔진 창에 넘겨, 사용자가 터미널에서 다시 답할 수 있게 한다.
export function parseAskReply(raw: string, questions: readonly AskQuestion[]): AskReply | null {
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const { kind, answers } = v as { kind?: unknown; answers?: unknown }
  if (kind === 'engine' || kind === 'dismiss' || kind === 'cancel') return { kind }
  if (kind !== 'answer' || typeof answers !== 'object' || answers === null || Array.isArray(answers)) return null
  const given = new Map(Object.entries(answers as Record<string, unknown>))
  const out: Array<[string, string]> = []
  for (const question of questions) {
    const text = given.get(question.question)
    if (typeof text !== 'string' || numberProblem(question, text)) return null
    out.push([question.question, text])
  }
  if ([...given.keys()].some(key => !questions.some(question => question.question === key))) return null
  return { kind: 'answer', answers: Object.fromEntries(out) }
}

// 알림 본문: 첫 질문, 여러 개면 "외 N개".
export function askNotice(questions: readonly AskQuestion[]): string {
  const first = questions[0]?.question ?? ''
  return questions.length > 1 ? T.moreQuestions(first, questions.length - 1) : first
}
