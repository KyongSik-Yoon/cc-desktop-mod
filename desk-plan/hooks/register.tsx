import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register } from 'claude-code'

import type { LineComment, PlanAskState, PlanPreview, PlanSent } from '../types'
import { CANCEL_REASON, DISMISS_REASON, WAIT_REFUSED, WAIT_TOOL, fitTextRows, isBridgedRecord, isMarkdown, parseReply, planAskMode, planComments, planFieldColumns, planInput, planTextRows, planTitle, reviseReason, sessionPid, waitTool, waitedReply, waitingPath, waitingRecord } from './plan'
import type { PlanReply } from './plan'
import { T, langFromConfig, langSetting, setLang } from './i18n'

// 엔진 테마 키(desk-look 의 COLORS 와 같은 역할). hex 를 박으면 터미널 테마와 어긋난다.
const COLORS = {
  text: 'text',
  muted: 'inactive',
  clay: 'claude',
} as const

const planAsking = atom({ plugin: 'desk-plan', key: 'planAsk' } as const, null as PlanAskState | null)
const preview = atom({ plugin: 'desk-plan', key: 'preview' } as const, null as PlanPreview | null)
const sent = atom({ plugin: 'desk-plan', key: 'sent' } as const, null as PlanSent | null)
// desk-look 의 줄 댓글: 계획 파일 것은 고쳐 달라는 답에 실어 보낸다.
const lineComments = atom({ plugin: 'desk-look', key: 'lineComments' } as const, [] as LineComment[])
// desk-look 의 값: 떠 있는 질문 카드(겹쳐 띄우지 않는다), 마지막 사람 입력이 온 곳(폰·Remote Control 이면 엔진 창).
const asking = atom({ plugin: 'desk-look', key: 'ask' } as const, null as { id: string } | null)
const promptOrigin = atom({ plugin: 'desk-look', key: 'promptOrigin' } as const, null as 'composer' | 'bridge' | 'phone' | null)

// 띄운 직후의 숫자 키는 카드가 뜨기 전에 누른 것이라 버린다(desk-look 질문 카드의 ASK_SETTLE 과 같다).
const SETTLE_MS = 350

// 답을 기다리는 법은 desk-look 질문 카드와 같다. 훅은 자기 코드 시간 10초 안에 끝나야 하지만, 엔진 호출($)을 기다리는
// 동안은 시계가 멈춘다($.clock.sleep 은 예외라 못 쓴다). 그래서 임시 폴더에 이름 있는 파이프(answer)를 만들고 cat 으로 읽으며
// 기다린다. 카드 버튼이 tee 로 답을 써 넣으면 cat 이 끝난다. process.run 은 한 번에 10분까지라 9분마다 다시 기다린다.
// 셸은 쓰지 않는다.
// 기다리는 곳은 ExitPlanMode 훅이 아니라 이 플러그인이 등록한 도구(WAIT_TOOL)의 본체다. classic.PreToolUse·tool.call 훅은
// $ 대기가 합쳐 20분을 넘으면 건너뛰어져 엔진 창이 뜨는데(2.1.337 실측), 자기 도구의 본체에는 그 상한이 없고
// 훅이 $.tool.call 로 그 도구를 기다리는 시간도 세지 않는다.
const WAIT_ROUND_S = 540
const WAIT_ROUNDS = 40

// Remote Control 이 붙어 있는지: 세션 상태 파일(~/.claude/sessions/*.json) 중 이 세션의 것에 bridgeSessionId 가 있으면.
async function isBridged($: EngineInterface, sessionId: string): Promise<boolean> {
  const [configDir, home] = await Promise.all([$.env.get('CLAUDE_CONFIG_DIR'), $.env.get('HOME')])
  const base = configDir || (home ? `${home}/.claude` : '')
  if (!base || sessionId === '') return false
  for (const entry of await $.fs.list(`${base}/sessions`).catch(() => [])) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    if (isBridgedRecord(await $.fs.read(`${base}/sessions/${entry.name}`).catch(() => ''), sessionId)) return true
  }
  return false
}

// 카드로 물어도 되는 세션인지: 터미널 하나만 붙어 있고, 다른 카드(desk-look 질문·이 계획)가 떠 있지 않고,
// 마지막 사람 입력이 터미널에서 왔어야 한다. 입력이 어디서 왔는지는 desk-look 이 적는다.
async function cardSession($: EngineInterface): Promise<boolean> {
  const surfaces = await $.session.surfaces()
  if (surfaces.length !== 1 || surfaces[0] !== 'terminal') return false
  if ((await read($, asking)) !== null || (await read($, planAsking)) !== null) return false
  const origin = await read($, promptOrigin)
  if (origin !== null) return origin === 'composer'
  // 입력이 없었을 때만 세션 상태 파일로 Remote Control 을 본다. 파일은 엔진이 지우기도 한다.
  const sessionId = await $.session.id().catch(() => '')
  return !(await isBridged($, sessionId).catch(() => false))
}

// 답을 받을 임시 폴더와 그 안의 이름 있는 파이프(answer). 못 만들면 ''.
async function openReplyPipe($: EngineInterface): Promise<string> {
  const made = await $.process.run(['mktemp', '-d'], { timeoutMs: 3000 }).catch(() => null)
  const dir = made?.exitCode === 0 ? made.stdout.trim() : ''
  if (dir === '') return ''
  const piped = await $.process.run(['mkfifo', `${dir}/answer`], { timeoutMs: 3000 }).catch(() => null)
  if (piped?.exitCode === 0) return dir
  await $.fs.remove(dir).catch(() => undefined)
  return ''
}

// 카드 버튼이 파이프에 쓴 답(JSON 글)을 기다린다. 엔진 창으로 넘겨야 하면 null.
// 턴을 중단하면(Esc) {"kind":"cancel"} 을 써서 기다리던 cat 을 끝낸다.
async function awaitReply($: EngineInterface, signal: AbortSignal, dir: string): Promise<string | null> {
  const onAbort = () => void replyPlan($, dir, { kind: 'cancel' }).catch(() => undefined)
  signal.addEventListener('abort', onAbort)
  let answered: string | null = JSON.stringify({ kind: 'cancel' })
  for (let round = 0; round < WAIT_ROUNDS && !signal.aborted; round++) {
    const startedAt = await $.clock.now()
    // 시간이 다 되면 cat 이 죽고 호출은 거절된다(null): 한 바퀴가 끝난 것
    const ran = await $.process.run(['cat', `${dir}/answer`], { timeoutMs: WAIT_ROUND_S * 1000 }).catch(() => null)
    if (ran !== null && ran.exitCode === 0 && ran.stdout.trim() !== '') {
      answered = ran.stdout
      break
    }
    const now = await $.clock.now()
    // 기다리지 못하고 곧바로 끝났으면(파이프가 사라졌다) 헛돌지 않고 엔진 창에 넘긴다
    if (now - startedAt < 1000) {
      answered = null
      break
    }
  }
  signal.removeEventListener('abort', onAbort)
  return answered
}

// 파이프를 지우고 빈 폴더를 지운다($.fs.remove 는 한 이름씩, 빈 폴더만).
async function closeReplyPipe($: EngineInterface, dir: string) {
  await $.fs.remove(`${dir}/answer`).catch(() => undefined)
  await $.fs.remove(dir).catch(() => undefined)
}

// 답 대기 표식을 적는다(왜·어디에는 waitingPath). 적은 경로, 못 적었으면 ''. 표식은 알림일 뿐이라 실패해도 카드는 그대로 뜬다.
async function markWaiting($: EngineInterface, dir: string): Promise<string> {
  const [runtimeDir, tmpDir, pane, socket, configDir, home, sessionId, since] = await Promise.all([
    $.env.get('XDG_RUNTIME_DIR'),
    $.env.get('TMPDIR'),
    $.env.get('HERDR_PANE_ID'),
    $.env.get('HERDR_SOCKET_PATH'),
    $.env.get('CLAUDE_CONFIG_DIR'),
    $.env.get('HOME'),
    $.session.id(),
    $.clock.now(),
  ])
  const path = waitingPath(runtimeDir, tmpDir, sessionId)
  if (path === '') return ''
  const sessions = `${configDir || `${home ?? ''}/.claude`}/sessions`
  const names = (await $.fs.list(sessions).catch(() => [])).filter(entry => entry.kind === 'file' && entry.name.endsWith('.json')).map(entry => entry.name)
  const files = await Promise.all(names.map(async name => [name, await $.fs.read(`${sessions}/${name}`).catch(() => '')] as const))
  await $.fs.write(path, waitingRecord({ kind: 'plan', sessionId, dir, since, pid: sessionPid(files, sessionId), pane, socket }))
  return path
}

async function clearWaiting($: EngineInterface, path: string) {
  if (path !== '') await $.fs.remove(path).catch(() => undefined)
}

// 중단(Esc)된 호출 안에서는 $.fs.remove 가 aborted 로 거절돼 파이프와 표식이 남는다(2.1.337 실측, 쓰기·상태는 듣는다).
// 그 호출이 끝난 뒤(SWEEP_MS) 타이머에서 다시 지운다. 표식은 세션마다 하나라, 그새 다른 카드가 떴으면 그 카드의 것이니 둔다.
const SWEEP_MS = 1000
async function sweepAborted($: EngineInterface, dir: string, marker: string) {
  await closeReplyPipe($, dir)
  if ((await read($, asking)) === null && (await read($, planAsking)) === null) await clearWaiting($, marker)
}

// $.fs.write 로 쓰지 않는다(2.1.333 실측): 파이프에 그대로 쓰지만 읽는 cat 이 없으면 끝나지 않고 멈추며 시간 제한이 없다.
// 훅이 끝난 뒤 늦게 누른 답이 엔진의 파일 작업을 영영 붙잡지 않도록 3초 제한이 있는 tee 를 쓴다.
async function replyPlan($: EngineInterface, dir: string, payload: PlanReply) {
  await $.process.run(['tee', `${dir}/answer`], { stdin: JSON.stringify(payload), timeoutMs: 3000 })
}

// 계획 파일을 desk-look 의 미리보기 패널로. 매번 n 을 올려 같은 파일을 다시 열 때도 state.set 이 불리게 한다.
async function showPlan($: EngineInterface, path: string, focus: boolean) {
  await update($, preview, current => ({ path, focus, n: (current?.n ?? 0) + 1 }))
}

async function approvePlan($: EngineInterface, state: PlanAskState) {
  if ((await $.clock.now()) - state.shownAt < SETTLE_MS) return
  await replyPlan($, state.dir, { kind: 'approve' })
}

// 고쳐 달라고 하기: 글이나 이 계획의 줄 댓글 가운데 하나는 있어야 한다. 댓글은 답을 받은 훅이 읽어 싣는다.
async function revisePlan($: EngineInterface, state: PlanAskState, text: string, noted: number) {
  if (text.trim() === '' && noted === 0) {
    $.ui.toast(T.planReviseEmpty)
    return
  }
  await replyPlan($, state.dir, { kind: 'revise', text })
}

// 이 카드의 계획 파일에 단 줄 댓글(desk-look 은 미리보기 문서를 실제 경로로 연다).
const planPaths = (state: Pick<PlanAskState, 'path' | 'real'>) => (typeof state.real === 'string' && state.real !== state.path ? [state.path, state.real] : [state.path])

async function notesOf($: EngineInterface, state: Pick<PlanAskState, 'path' | 'real'>) {
  return planComments(await read($, lineComments).catch(() => []), planPaths(state))
}

// 힌트 줄 끝에 붙이는 키. 입력칸에 글이 있으면 숫자 키가 버튼을 누르지 않으니 펴는 키만.
function hintTail(keys: string, isDraft: boolean): string {
  return `  ${T.bandToggle}${isDraft ? '' : ` · ${keys}`}`
}

// 고칠 점 칸이 그려졌는지: 힌트 줄이 읽는다.
let planFieldDrawn = false

async function planAskCard($: EngineInterface, els: Elements['terminal'], state: PlanAskState, columns: number, room: number) {
  const { Box, Text, Button, Input } = els
  const k = state.id
  const noted = (await notesOf($, state)).length
  const title = planTitle(state.plan)
  const width = Math.max(30, columns)
  const textRows = fitTextRows(planTextRows(state.text, planFieldColumns(width, T.planReviseLabel, T.planRevise)), room)
  const mode = planAskMode(room, textRows)
  planFieldDrawn = mode === 'full'
  const setText = (value: string) => {
    return update($, planAsking, current => (current && current.id === state.id ? { ...current, text: value } : current))
  }
  const head = (
    <Text wrap="truncate-end">
      <Text color={COLORS.clay}>◇ </Text>
      <Text color={COLORS.text} weight="semibold">
        {title || 'Plan'}
      </Text>
    </Text>
  )
  // 3: 계획 파일 줄 댓글(미리보기 패널 c)이 있으면 그것만으로도 고쳐 달라고 한다. 고칠 점 칸이 있으면 그 글도 같이 간다.
  const actions = (
    <Box columnGap={2}>
      <Button key={`plan-approve-${k}`} hotkey="1" label={`1: ${T.planApprove}`} onPress={() => void approvePlan($, state)} />
      <Button key={`plan-view-${k}`} plain hotkey="2" label={T.planView} onPress={() => void showPlan($, state.path, true)} />
      {noted > 0 && <Button key={`plan-comments-${k}`} plain hotkey="3" label={T.planSendComments(noted)} onPress={() => void revisePlan($, state, mode === 'full' ? state.text : '', noted)} />}
      {mode !== 'full' && <Button key={`plan-engine-${k}`} plain dimColor hotkey="9" label={T.toDefault} onPress={() => void replyPlan($, state.dir, { kind: 'engine' })} />}
    </Box>
  )
  if (mode !== 'full') {
    return (
      <Box flexDirection="column" width={width} paddingX={1} {...(mode === 'compact' ? { borderStyle: 'round' as const, borderColor: COLORS.clay } : {})}>
        {head}
        {actions}
      </Box>
    )
  }
  // 칸은 테두리 밖에 띠 폭 그대로 둔다(plan.ts planFieldColumns).
  return (
    <Box flexDirection="column" width={width}>
      <Box flexDirection="column" borderStyle="round" borderColor={COLORS.clay} paddingX={1}>
        {head}
        <Text color={COLORS.muted}>{T.planAskQuestion}</Text>
        <Box marginTop={1}>{actions}</Box>
      </Box>
      <Input
        key={`plan-text-${k}`}
        autoFocus
        label={T.planReviseLabel}
        placeholder={T.revisePlaceholder}
        rows={textRows}
        value={state.text}
        submitLabel={T.planRevise}
        onInput={value => void setText(value)}
        onSubmit={value => void revisePlan($, state, value, noted)}
      />
      <Box columnGap={2}>
        <Button key={`plan-engine-${k}`} plain dimColor hotkey="9" label={T.toDefault} onPress={() => void replyPlan($, state.dir, { kind: 'engine' })} />
        <Button key={`plan-close-${k}`} plain dimColor label={T.close} onPress={() => void replyPlan($, state.dir, { kind: 'dismiss' })} />
      </Box>
    </Box>
  )
}

// 설정 language 가 auto 일 때: desk-look 이 고른 언어, 아직 없으면 Claude Code /config 의 language.
// 세션 시작 때는 desk-look 이 언어를 쓰기 전일 수 있다. 그 뒤 desk-look 이 쓰면 state.set 훅이 따라간다.
async function pickLang($: EngineInterface) {
  const { value } = await $.state.get({ plugin: 'desk-look', key: 'lang' })
  if (value === 'en' || value === 'ko') return setLang(value)
  const row = (await $.config.list().catch(() => [])).find(item => item.key === 'language')
  return setLang(langFromConfig(row?.value))
}

export const register: Register = (on, options) => {
  const language = langSetting(options)
  setLang(language === 'auto' ? 'en' : language)
  const notify = options.notify !== 'off'

  on('session.start', async ($, e, next) => {
    if (language === 'auto' && (await pickLang($).catch(() => false))) $.ui.invalidate('ui.render')
    // 못 걸면(엔진이 거절) 카드는 뜨지 않고 엔진 창이 묻는다.
    await $.tool.register(waitTool()).catch(() => undefined)
    return next(e)
  })

  // 내부 도구의 본체: 떠 있는 카드의 답을 기다린다. 카드가 없거나 다른 폴더를 대면(모델이 불렀다) 거절한다.
  on('tool.call', { tool: WAIT_TOOL }, async ($, e, next) => {
    const state = await read($, planAsking)
    if (state === null || state.dir !== e.dir) return { deny: WAIT_REFUSED }
    return { result: (await awaitReply($, next.signal, state.dir)) ?? JSON.stringify({ kind: 'engine' }) }
  })

  on('state.set', { plugin: 'desk-look', key: 'lang' }, async ($, e, next) => {
    const done = await next(e)
    if (language === 'auto' && (e.value === 'en' || e.value === 'ko') && setLang(e.value)) $.ui.invalidate('ui.render')
    return done
  }).catch(($, e, next) => next(e))

  // ExitPlanMode 를 카드로 묻고, 승인이면 입력을 그대로 돌려줘 엔진이 도구 본체를 돌리게 한다(plan.ts 참고).
  // 계획 파일이 없으면(계획을 인자로만 받는 세션) 펼쳐 볼 곳이 없어 엔진 창 그대로.
  on('classic.PreToolUse', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    const input = planInput(e as unknown as Record<string, unknown>)
    const plan = typeof input.plan === 'string' ? input.plan : ''
    const path = isMarkdown(input.planFilePath) ? input.planFilePath : ''
    if (plan.trim() === '' || path === '') return next(e)
    if (!(await cardSession($))) return next(e)
    const dir = await openReplyPipe($)
    if (dir === '') return next(e)
    const shownAt = await $.clock.now()
    // desk-look 은 미리보기 문서를 실제 경로로 열고 그 경로로 줄 댓글을 단다.
    const real = await $.fs.stat(path, { resolve: true }).then(
      stat => stat.realPath ?? path,
      () => path,
    )
    await update($, planAsking, () => ({ id: e.tool_use_id ?? dir, dir, plan, path, text: '', shownAt, real }))
    if (notify) void $.ui.notify(planTitle(plan) || T.planAskQuestion, { title: T.planAskTitle }).catch(() => undefined)
    await showPlan($, path, false).catch(() => undefined)
    const marker = await markWaiting($, dir).catch(() => '')
    const answered = waitedReply(await $.tool.call({ tool: WAIT_TOOL, dir }).catch(() => null))
    await closeReplyPipe($, dir)
    await clearWaiting($, marker)
    await update($, planAsking, () => null)
    if (next.signal.aborted) $.clock.after(SWEEP_MS, () => void sweepAborted($, dir, marker))
    // 중단(Esc)으로 호출이 거절됐으면 취소, 도구를 못 불렀으면 엔진 창.
    if (answered === null) return next.signal.aborted ? { deny: CANCEL_REASON } : next(e)
    const answer = parseReply(answered)
    // 알아볼 수 없는 답은 취소로 거절하지 않고 엔진 창에 넘긴다 — 터미널에서 다시 답할 수 있다
    if (answer === null) return next(e)
    switch (answer.kind) {
      case 'approve':
        return { allow: true, updatedInput: input }
      case 'revise': {
        // 이 계획에 단 줄 댓글을 사유에 싣고, 실은 것은 desk-look 이 지우게 알린다(다음 프롬프트에 또 붙지 않게).
        // 승인·닫기·취소 때는 두어 다음 프롬프트에 붙게 한다.
        const notes = await notesOf($, { path, real })
        if (notes.length > 0) await update($, sent, current => ({ ids: notes.map(note => note.id), n: (current?.n ?? 0) + 1 })).catch(() => undefined)
        return { deny: reviseReason(answer.text, notes) }
      }
      case 'engine':
        return next(e)
      case 'dismiss':
        return { deny: DISMISS_REASON }
      case 'cancel':
        return { deny: CANCEL_REASON }
    }
  })

  // 입력창 위 띠: 카드가 떠 있으면 카드만(엔진 설문처럼 띠를 차지한다). desk-look 의 같은 훅은 카드가 떠 있으면
  // 받은 것을 그대로 넘겨서, 어느 쪽이 바깥에 놓여도 띠에는 카드만 남는다.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey) return next(e)
    const state = await read($, planAsking)
    if (!state) return next(e)
    return planAskCard($, $.ui.resolve(e), state, e.props.bodyColumns, e.props.maxRows)
  })

  // 힌트 줄: 카드가 떠 있으면 답하는 키를 엔진 줄 끝에 덧붙인다. 띠를 접어 카드가 안 보일 때 펴는 키를 맨 앞에 둔다.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const state = e.surface === 'terminal' ? await read($, planAsking) : null
    if (state === null) return next(e)
    // 댓글 수는 atom 을 읽어 정한다: 패널에서 댓글을 달면 힌트도 다시 그려진다.
    const noted = (await notesOf($, state)).length
    return next({ ...e, props: { ...e.props, tail: hintTail((planFieldDrawn ? T.planHint : T.planHintNoField)(noted), e.props.isDraft) } })
  })
}
