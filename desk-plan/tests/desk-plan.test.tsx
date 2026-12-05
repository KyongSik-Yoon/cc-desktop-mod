import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { CANCEL_REASON, WAIT_REFUSED, WAIT_TOOL, fitTextRows, isMarkdown, parseReply, planAskMode, planComments, planFieldColumns, planInput, planTextRows, planTitle, reviseReason, sessionPid, waitedReply, waitingPath, waitingRecord } from '../hooks/plan'

const PLAN = ['# 빼기 추가', '', '- math.ts 에 subtract', '- 테스트 추가', '', '| 파일 | 변경 |', '|---|---|', '| math.ts | subtract |'].join('\n')
const PATH = '/h/.claude/plans/p.md'

test('계획 카드: 계획 제목·입력 정리·고칠 점 사유·줄 수', () => {
  expect(planTitle(PLAN)).toBe('빼기 추가')
  expect(planTitle('\n**바로** 시작\n- 단계')).toBe('바로 시작')
  expect(planTitle('')).toBe('')
  expect(planInput({ tool: 'ExitPlanMode', tool_use_id: 't1', plan: 'p', planFilePath: '/a.md' })).toEqual({ plan: 'p', planFilePath: '/a.md' })
  expect(reviseReason('  2단계를 나눠 줘 ')).toContain('\n\n2단계를 나눠 줘\n\n')
  expect(reviseReason('x')).toContain('call ExitPlanMode again')
  expect(planAskMode(9, 2)).toBe('full')
  expect(planAskMode(8, 2)).toBe('compact')
  expect(planAskMode(3, 2)).toBe('inline')
  expect(planTextRows('', 40)).toBe(2)
  expect(planTextRows('a\nb\nc\nd\ne', 40)).toBe(5)
  // 칸 폭을 넘는 줄은 접힌 줄까지 세고, 한글은 두 칸이다
  expect(planTextRows('x'.repeat(120), 40)).toBe(3)
  expect(planTextRows('가'.repeat(40), 40)).toBe(2)
  expect(planTextRows('x'.repeat(4000), 40)).toBe(8)
  expect(fitTextRows(8, 12)).toBe(5)
  expect(fitTextRows(8, 8)).toBe(2)
  // 넓으면 긴 안내를 두고, 좁아 칸이 절반을 못 넘으면 짧은 안내로 칸을 넓힌다
  expect(planFieldColumns(120, 'Changes', 'Ask for changes')).toBe(120 - 9 - 32)
  expect(planFieldColumns(50, 'Changes', 'Ask for changes')).toBe(50 - 9 - 18)
  expect(isMarkdown(PATH)).toBe(true)
  expect(isMarkdown('/a.txt')).toBe(false)
})

// 엔진과 desk-look 흉내: 터미널 하나, 카드 버튼이 파이프에 쓸 답을 cat 이 바로 돌려준다.
// desk-look 의 값(언어·떠 있는 질문·입력이 온 곳)은 look 에서 읽는다.
const world = (on: On, look: { lang?: string; ask?: unknown; promptOrigin?: string | null; lineComments?: unknown[]; env?: Record<string, string> } = {}) => {
  const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const seen = { reply: '', runs: [] as string[], removed: [] as string[], notified: [] as string[], previews: [] as unknown[], sent: [] as unknown[], reached: [] as Record<string, unknown>[], tools: [] as string[] }
  on('tool.register', ($, e) => {
    seen.tools.push(e.name)
    return { value: undefined as never }
  })
  on('state.get', { plugin: 'desk-look', key: 'lang' }, () => ({ value: { value: look.lang, version: 1 } }) as never)
  on('state.get', { plugin: 'desk-look', key: 'lineComments' }, () => ({ value: { value: look.lineComments ?? [], version: 1 } }) as never)
  on('state.set', { plugin: 'desk-plan', key: 'sent' }, ($, e, next) => (seen.sent.push(e.value), next(e)))
  on('state.get', { plugin: 'desk-look', key: 'ask' }, () => ({ value: { value: look.ask ?? null, version: 1 } }) as never)
  on('state.get', { plugin: 'desk-look', key: 'promptOrigin' }, () => ({ value: { value: look.promptOrigin ?? null, version: 1 } }) as never)
  on('state.set', { plugin: 'desk-plan', key: 'preview' }, ($, e, next) => (seen.previews.push(e.value), next(e)))
  on('clock.now', () => ({ value: 1_000 }))
  on('env.get', ($, e) => ({ value: look.env?.[e.name] as never }))
  on('fs.list', () => {
    throw new Error('ENOENT')
  })
  on('session.id', () => ({ value: 's1' }))
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('ui.notify', ($, e) => {
    seen.notified.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  // 표식·파이프·임시 폴더는 $.fs.remove 로 지운다(2.1.333)
  on('fs.remove', ($, e) => {
    seen.removed.push(e.path)
    return { value: undefined } as never
  })
  on('process.run', ($, e) => {
    seen.runs.push(e.argv[0] ?? '')
    if (e.argv[0] === 'mktemp') return ok('/tmp/plan-card\n')
    if (e.argv[0] === 'cat') return ok(seen.reply)
    return ok()
  })
  on('session.start', ($, e) => e as never)
  on('tool.call', ($, e) => {
    seen.reached.push(e as never)
    return { result: { plan: PLAN, isAgent: false } } as never
  })
  return seen
}
const INPUT = { plan: PLAN, planFilePath: PATH }

// 카드 화면과 버튼은 실제 Claude 에서 본다: 하네스는 기다리는 훅이 쓴 상태를 훅이 끝나기 전에는 그리지 않는다.
// 여기서는 cat 이 답을 바로 돌려주게 해서 훅이 고르는 길을 본다.
test('계획 카드 훅: 승인은 입력 그대로 allow, 고칠 점은 거절 사유, 기본 창은 엔진 흐름', async ($, on) => {
  const seen = world(on, { lang: 'ko' })
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)

  // 승인: 입력을 그대로 돌려줘 도구 본체가 돈다(엔진에서는 그게 모드를 계획 전으로 되돌린다)
  seen.reply = JSON.stringify({ kind: 'approve' })
  const approved = await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(approved.isError).toBeFalsy()
  expect(seen.reached).toHaveLength(1)
  expect(seen.reached[0]).toMatchObject(INPUT)
  // 계획 파일은 desk-look 이 미리보기 패널로 열도록 preview 에 쓴다(포커스는 주지 않는다)
  expect(seen.previews).toEqual([{ path: PATH, focus: false, n: 1 }])
  // 언어는 desk-look 을 따르고(auto), 엔진 창이 보내던 알림을 카드가 대신 보낸다
  expect(seen.notified).toEqual([JSON.stringify({ text: '빼기 추가', title: 'Claude 계획' })])
  expect(seen.runs).toEqual(expect.arrayContaining(['mktemp', 'mkfifo', 'cat']))
  expect(seen.runs).not.toContain('rm')
  expect(seen.removed).toEqual(expect.arrayContaining(['/tmp/plan-card/answer', '/tmp/plan-card']))

  // 고칠 점: 도구는 돌지 않고, 모델은 고칠 점과 함께 다시 계획하라는 거절을 받는다
  seen.reply = JSON.stringify({ kind: 'revise', text: '테스트를 먼저 써 줘' })
  const denied = await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(denied.isError).toBe(true)
  expect(denied.text).toContain('테스트를 먼저 써 줘')
  expect(denied.text).toContain('call ExitPlanMode again')
  expect(seen.reached).toHaveLength(1)

  // 기본 창: 훅이 비켜서 엔진 흐름(승인 창)으로
  seen.reply = JSON.stringify({ kind: 'engine' })
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.reached).toHaveLength(2)

  // 계획 파일이 없으면(계획을 인자로만 받는 세션) 카드 없이 엔진 흐름
  const before = seen.runs.length
  await $.tool.call({ tool: 'ExitPlanMode', plan: PLAN } as never)
  expect(seen.reached).toHaveLength(3)
  expect(seen.runs.slice(before)).not.toContain('mktemp')
})

test('답 대기 표식: 재시작하면 비워지는 사용자 폴더에, 세션마다 하나', () => {
  expect(waitingPath('/run/user/1000', '/tmp', 's-1')).toBe('/run/user/1000/desk-look/waiting/s-1.json')
  // macOS 는 XDG_RUNTIME_DIR 이 없고 TMPDIR 이 / 로 끝난다
  expect(waitingPath(undefined, '/var/folders/x/T/', 's-1')).toBe('/var/folders/x/T/desk-look/waiting/s-1.json')
  expect(waitingPath(undefined, undefined, 's-1')).toBe('')
  expect(waitingPath('/run/user/1000', undefined, '')).toBe('')
  expect(waitingPath('/run/user/1000', undefined, '../x')).toBe('')
  expect(JSON.parse(waitingRecord({ kind: 'plan', sessionId: 's-1', dir: '/tmp/c', since: 5, pid: 42, pane: '7' }))).toEqual({ v: 1, kind: 'plan', sessionId: 's-1', fifo: '/tmp/c/answer', since: 5, pid: 42, pane: '7' })
  // pid 는 엔진의 세션 상태 파일 이름에서: 죽은 프로세스의 파일이 남았으면 늦게 시작한 쪽
  const files = [['41.json', '{"pid":41,"sessionId":"s-1","startedAt":10}'], ['42.json', '{"pid":42,"sessionId":"s-1","startedAt":20}'], ['43.json', '{"pid":43,"sessionId":"s-2","startedAt":30}'], ['42.x.key', 's-1']] as const
  expect(sessionPid(files, 's-1')).toBe(42)
  expect(sessionPid(files, 's-9')).toBeUndefined()
})

test('계획 카드 훅: 기다리는 동안 표식을 두고 답하면 지운다, 못 적어도 카드는 뜬다', async ($, on) => {
  const seen = world(on, { lang: 'ko', env: { XDG_RUNTIME_DIR: '/run/user/1000', HERDR_PANE_ID: '7' } })
  const { removed } = seen
  const files: Array<[string, string]> = []
  let isBroken = false
  on('fs.write', ($, e) => {
    if (isBroken) throw new Error('EACCES')
    files.push([e.path, e.text])
    return { value: undefined } as never
  })
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)
  seen.reply = JSON.stringify({ kind: 'approve' })
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(files).toHaveLength(1)
  expect(files[0]?.[0]).toBe('/run/user/1000/desk-look/waiting/s1.json')
  expect(JSON.parse(files[0]?.[1] ?? '')).toEqual({ v: 1, kind: 'plan', sessionId: 's1', fifo: '/tmp/plan-card/answer', since: 1_000, pane: '7' })
  expect(removed.filter(path => path.endsWith('.json'))).toEqual(['/run/user/1000/desk-look/waiting/s1.json'])

  // 못 적으면 표식 없이 카드만: 지울 것도 없다
  isBroken = true
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.reached).toHaveLength(2)
  expect(removed.filter(path => path.endsWith('.json'))).toHaveLength(1)
})

// 파이프에 쓰는 답은 표식 v1 의 약속이다(README): 다른 도구(예: Agent World)가 이 모양으로 쓴다. 바꾸려면 표식의 v 를 올린다.
test('계획 카드 답: 표식 v1 이 약속한 모양만 알아보고, 나머지는 null', () => {
  expect(parseReply('{"kind":"approve"}')).toEqual({ kind: 'approve' })
  expect(parseReply('{"kind":"revise","text":"2단계를 나눠 줘"}')).toEqual({ kind: 'revise', text: '2단계를 나눠 줘' })
  expect(parseReply('{"kind":"engine"}\n')).toEqual({ kind: 'engine' })
  expect(parseReply('{"kind":"dismiss"}')).toEqual({ kind: 'dismiss' })
  expect(parseReply('{"kind":"cancel"}')).toEqual({ kind: 'cancel' })
  // 모르는 kind·글이 없는 revise·JSON 이 아닌 것·두 답이 붙은 것
  expect(parseReply('{"kind":"rewrite","text":"x"}')).toBeNull()
  expect(parseReply('{"kind":"revise"}')).toBeNull()
  expect(parseReply('{"kind":"revise","text":3}')).toBeNull()
  expect(parseReply('not json')).toBeNull()
  expect(parseReply('null')).toBeNull()
  expect(parseReply('{"kind":"approve"}{"kind":"cancel"}')).toBeNull()
})

// 답은 ExitPlanMode 훅이 아니라 이 도구의 본체가 기다린다: 게이팅 훅의 $ 대기는 20분에서 끊긴다(2.1.337 실측).
// 20분을 넘기는지는 실제 Claude 에서 본다. 여기서는 도구를 걸고, 카드 없는 호출(모델)은 기다리지 않고 거절하는 것까지.
test('계획 카드 대기 도구: 세션 시작에 걸고, 카드 없이 부르면 거절한다', async ($, on) => {
  const seen = world(on, { lang: 'ko' })
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)
  expect(seen.tools).toEqual(['card_wait'])
  const refused = await $.tool.call({ tool: WAIT_TOOL, dir: '/tmp/plan-card' } as never)
  expect(refused.deny).toBe(WAIT_REFUSED)
  expect(seen.runs).not.toContain('cat')
  expect(seen.reached).toHaveLength(0)
  // 도구가 돌려준 답만 읽는다: 거절됐거나 못 불렀으면 null(엔진 창으로)
  expect(waitedReply({ result: '{"kind":"approve"}', text: '{"kind":"approve"}' })).toBe('{"kind":"approve"}')
  expect(waitedReply({ deny: WAIT_REFUSED })).toBeNull()
  expect(waitedReply({ result: '' })).toBeNull()
  expect(waitedReply(null)).toBeNull()
})

test('계획 카드 훅: 알아볼 수 없는 답은 취소로 거절하지 않고 엔진 창으로, 취소는 그대로 취소', async ($, on) => {
  const seen = world(on, { lang: 'ko' })
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)
  seen.reply = JSON.stringify({ kind: 'rewrite', text: '테스트를 먼저' })
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.reached).toHaveLength(1)
  seen.reply = 'not json'
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.reached).toHaveLength(2)
  seen.reply = JSON.stringify({ kind: 'cancel' })
  const cancelled = await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(cancelled.isError).toBe(true)
  expect(cancelled.text).toContain(CANCEL_REASON)
  expect(seen.reached).toHaveLength(2)
})

// desk-look 미리보기 패널 원문 줄 보기에서 계획 파일 4–5번 줄에 단 댓글(patch 키 p:경로)과 다른 파일 diff 댓글.
const line = (n: number, text: string) => ({ kind: ' ' as const, oldNo: n, newNo: n, text })
const PLAN_NOTE = { id: '7', patch: `p:${PATH}`, path: PATH, scope: 'document', end: { kind: ' ' as const, oldNo: 4, newNo: 4 }, lines: [line(3, '- math.ts 에 subtract'), line(4, '- 테스트 추가')], body: '테스트를 먼저' }
const DIFF_NOTE = { ...PLAN_NOTE, id: '8', patch: 'src/a.ts', path: 'src/a.ts', scope: 'uncommitted changes' }

test('계획 줄 댓글: 이 계획 파일 것만 골라 거절 사유에 파일:줄·원문·댓글로 싣는다', () => {
  expect(planComments([PLAN_NOTE, DIFF_NOTE], [PATH]).map(note => note.id)).toEqual(['7'])
  expect(planComments([PLAN_NOTE], ['/real/p.md'])).toEqual([])
  expect(planComments([PLAN_NOTE], ['/real/p.md', PATH])).toHaveLength(1)
  // 옛 상태·이상한 값은 견딘다
  expect(planComments(undefined, [PATH])).toEqual([])
  expect(planComments([{ patch: `p:${PATH}` } as never], [PATH])).toEqual([])
  const both = reviseReason(' 2단계를 나눠 줘 ', [PLAN_NOTE])
  expect(both).toContain(`${PATH}:3–4\n\`\`\`\n3 - math.ts 에 subtract\n4 - 테스트 추가\n\`\`\`\n테스트를 먼저`)
  expect(both).toContain('Also:\n\n2단계를 나눠 줘')
  expect(both).toContain('call ExitPlanMode again')
  // 댓글만이면 Also 없이
  expect(reviseReason('', [PLAN_NOTE])).not.toContain('Also:')
  // 댓글이 없으면 예전과 같다
  expect(reviseReason('x')).toBe(reviseReason('x', []))
  expect(reviseReason('x')).not.toContain('Comments on lines')
})

test('계획 카드 훅: 고쳐 달라는 답에 계획 줄 댓글을 싣고 sent 로 알린다, 승인 때는 두어 다음 프롬프트로', async ($, on) => {
  const seen = world(on, { lang: 'ko', lineComments: [PLAN_NOTE, DIFF_NOTE] })
  seen.reply = JSON.stringify({ kind: 'revise', text: '' })
  const denied = await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(denied.isError).toBe(true)
  expect(denied.text).toContain(`${PATH}:3–4`)
  expect(denied.text).toContain('테스트를 먼저')
  // 다른 파일의 diff 댓글은 싣지 않는다
  expect(denied.text).not.toContain('src/a.ts')
  expect(seen.sent).toEqual([{ ids: ['7'], n: 1 }])

  seen.reply = JSON.stringify({ kind: 'approve' })
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.sent).toHaveLength(1)
})

test('계획 카드 훅: desk-look 질문 카드가 떠 있거나 폰·앱에서 입력했으면 엔진 창', async ($, on) => {
  const look: { ask?: unknown; promptOrigin?: string | null } = { ask: { id: 'q1' } }
  const seen = world(on, look)
  seen.reply = JSON.stringify({ kind: 'approve' })
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  look.ask = null
  look.promptOrigin = 'phone'
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  look.promptOrigin = 'bridge'
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.runs).not.toContain('mktemp')
  expect(seen.reached).toHaveLength(3)
  // 터미널에서 입력했으면 카드
  look.promptOrigin = 'composer'
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.runs).toContain('mktemp')
})

test('언어: desk-look 이 아직 언어를 쓰지 않았으면 Claude Code /config 의 language 를 따른다', async ($, on) => {
  const seen = world(on)
  on('config.list', () => ({ value: [{ key: 'language', value: '한국어' }] }) as never)
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)
  seen.reply = JSON.stringify({ kind: 'approve' })
  await $.tool.call({ tool: 'ExitPlanMode', ...INPUT } as never)
  expect(seen.notified).toEqual([JSON.stringify({ text: '빼기 추가', title: 'Claude 계획' })])
})

test('계획 카드: 승인 버튼은 일반 버튼 라벨에 1: 을 붙이고 나머지 plain 버튼은 중복하지 않는다', async ($, on) => {
  world(on, { lang: 'ko' })
  const state = { id: 'p-1', dir: '/tmp/plan-card', plan: PLAN, path: PATH, text: '', shownAt: 0 }
  on('state.get', { plugin: 'desk-plan', key: 'planAsk' }, () => ({ value: { value: state, version: 1 } }) as never)
  await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)
  const viewport = { columns: 100, rows: 30 }
  for (const maxRows of [15, 6, 2]) {
    const band = await $.ui.mount({
      plugin: 'desk-plan',
      surface: 'terminal',
      component: 'AbovePrompt',
      viewport,
      props: { hasSurvey: false, isWorking: true, maxRows, bodyColumns: 96 } as never,
    })
    const approve = await band.find({ type: 'Button', key: 'plan-approve-p-1' })
    const view = await band.find({ type: 'Button', key: 'plan-view-p-1' })
    expect(approve?.props).toMatchObject({ hotkey: '1', label: '1: 승인하고 시작' })
    expect((approve?.props as { plain?: true } | undefined)?.plain).toBeUndefined()
    expect(view?.props).toMatchObject({ hotkey: '2', label: '◫ 계획 보기', plain: true })
    await band.unmount()
  }
})
