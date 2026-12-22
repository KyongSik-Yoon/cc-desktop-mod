import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, UiScrollArgs } from 'claude-code'

import type { AsanaDetail, AsanaEdit, AsanaForm, AsanaPick, AsanaProject, AsanaProjects, AsanaProjectView, AsanaSearch, AsanaServer, AsanaState, AsanaTab, AsanaTask, AsanaTaskEdit, AsanaUser, AsanaView, FoldedPane } from '../types'
import {
  ASANA_API,
  asanaPrompt,
  keyFieldGids,
  keyFieldNames,
  keySearchCalls,
  commentCall,
  createCall,
  createdGid,
  dueChip,
  duePresets,
  findAsanaServer,
  groupTasks,
  listCalls,
  DONE_DAYS,
  doneSince,
  localDay,
  meCall,
  myGid,
  nextOffset,
  notesCall,
  parseDue,
  patchTask,
  projectsCall,
  projectTasksCall,
  resultData,
  searchCall,
  sectionsCall,
  storiesCall,
  storyPatch,
  storyView,
  taskCall,
  toDetail,
  toNotesHtml,
  toProjects,
  toSections,
  toStory,
  toTasks,
  toUsers,
  updateCall,
  updateProblem,
  usersCall,
} from './asana'
import type { AsanaCall, TaskChange } from './asana'
import { T, langFromConfig, langSetting, setLang } from './i18n'
import { renderMarkdown } from './shared/markdown'
import { COLORS, ago, cellWidth, clip, fillPrompt, rowButton, type Els } from './util'
import { keptTree, learnRows, nearTree, withJumps, type PaneSite } from './shared/jumps'

const ASANA_PANE = 'desk-asana'
// 댓글 입력칸이 자랄 수 있는 줄 수(desk-look 의 diff 줄 댓글 칸과 같다).
const COMMENT_ROWS = 3
// 상세에 그리는 하위 태스크 줄 수. 나머지는 수만 알리고 Asana 에서 본다.
const SUBTASK_ROWS = 50

// 내 태스크 목록, 펼친 태스크 하나(null 이면 목록), 담당자 바꾸기에서 찾은 사람들.
// 쓰던 댓글·찾는 이름은 변수에 둔다(atom 이면 글자마다 패널 전체를 다시 그린다).
const asana = atom({ plugin: 'desk-asana', key: 'asana' } as const, null as AsanaState | null)
const asanaView = atom({ plugin: 'desk-asana', key: 'asanaView' } as const, null as AsanaView | null)
const asanaUsers = atom({ plugin: 'desk-asana', key: 'asanaUsers' } as const, null as { query: string; status: 'loading' | 'ok' | 'failed'; users: AsanaUser[] } | null)
// 목록 위 검색창: 찾은 결과(null 이면 내 태스크).
const asanaSearch = atom({ plugin: 'desk-asana', key: 'asanaSearch' } as const, null as AsanaSearch | null)
// 탭(내 태스크·프로젝트), 프로젝트 목록, 펼친 프로젝트(null 이면 프로젝트 목록). 태스크 상세는 두 탭이 함께 쓴다(asanaView).
const asanaTab = atom({ plugin: 'desk-asana', key: 'asanaTab' } as const, 'mine' as AsanaTab)
const asanaProjects = atom({ plugin: 'desk-asana', key: 'asanaProjects' } as const, null as AsanaProjects | null)
const asanaProject = atom({ plugin: 'desk-asana', key: 'asanaProject' } as const, null as AsanaProjectView | null)
// 댓글 고치기에서 고치는 중인 것.
const asanaEdit = atom({ plugin: 'desk-asana', key: 'asanaEdit' } as const, null as AsanaEdit | null)
// 제목·설명 고치기, 새 태스크 칸(떠 있으면 패널은 이것만 그린다).
const asanaTaskEdit = atom({ plugin: 'desk-asana', key: 'asanaTaskEdit' } as const, null as AsanaTaskEdit | null)
const asanaForm = atom({ plugin: 'desk-asana', key: 'asanaForm' } as const, null as AsanaForm | null)
// 펼친 묶음·담당자 확인처럼 켜고 끄는 것.
const open = atom({ plugin: 'desk-asana', key: 'open' } as const, {} as Record<string, boolean>)
// desk-look 이 읽는 값: 이 세션에 떠 있음(옮김 안내), /desk-fold 로 접어 둔 패널.
const ready = atom({ plugin: 'desk-asana', key: 'ready' } as const, false)
const folded = atom({ plugin: 'desk-asana', key: 'folded' } as const, null as FoldedPane[] | null)
// 이 플러그인의 패널이 지금 열려 있는지(ui.open·ui.close 훅이 맞춘다). desk-look 의 /desk-fold 가 접을지 펼지 고른다.
const shown = atom({ plugin: 'desk-asana', key: 'shown' } as const, false)
let asanaDraft = ''
let asanaQuery = ''
// 댓글 칸의 키 차례: 보낸 뒤나 멘션을 끼운 뒤 새 value 로 다시 그린다. 끼운 사람은 보낼 때 "@이름" 이 남은 것만 멘션.
let asanaWriteRound = 0
let asanaMentions: AsanaUser[] = []
// 댓글 고치기: 사람이 넣은 Asana 개인 토큰(userConfig asanaToken, 없으면 ''), 패널에서 고치는 중인 글,
// 내 gid(MCP 로 읽어 ✎ 를 내 댓글에만 붙인다)와 토큰 주인 gid(고치기 전에 원문 작성자와 견준다).
let asanaToken = ''
// 태스크 키: 설정 asanaKeyField 의 필드 이름들(없으면 []), 목록에서 본 그 필드들의 gid(키로 찾기에 쓴다).
let asanaKeyFields: string[] = []
const asanaKeyGids = new Set<string>()
let asanaEditDraft = ''
// 고치는 칸의 키 차례: 칸은 Enter 뒤에 비므로, 거절·실패하면 고치던 글을 새 키로 다시 그린다.
let asanaEditRound = 0
let asanaMe: string | null = null
let asanaTokenMe: string | null = null
let asanaFindText = ''
let asanaFindRound = 0
// 고치는 중인 제목·설명, 새 태스크의 제목·설명, 쓰던 날짜와 그 칸들의 키 차례(칸은 Enter 뒤에 비므로 새 키로 다시 그린다).
let asanaTaskDraft = ''
let asanaTaskRound = 0
let asanaNewName = ''
let asanaNewNotes = ''
let asanaFormRound = 0
let asanaDueText = ''
let asanaDueRound = 0

// 처음 상태가 펼침인 행도 있어서, 지금 보이는 상태를 받아 뒤집는다.
const toggle = ($: EngineInterface, id: string, shown?: boolean) =>
  update($, open, state => ({ ...state, [id]: !(state[id] ?? shown ?? false) }))

// /desk-asana 의 Asana 호출(asana.ts 참고). MCP 서버는 세션이 시작된 뒤에 붙으므로 열 때마다 도구 목록에서 찾는다.
// 엔진이 거절하면(서버가 끊김, 권한) 던지는 대신 오류 글로 돌려준다.
async function callAsana($: EngineInterface, server: AsanaServer, call: AsanaCall) {
  try {
    return resultData(await $.mcp.call(server.name, call.tool, call.args))
  } catch (error) {
    return { ok: false as const, error: (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '' }
  }
}

// MCP 결과 크기 한도(엔진 MAX_MCP_OUTPUT_TOKENS, 플러그인은 못 바꾼다)에 걸린 실패. 응답 크기는 태스크 수보다
// 프로젝트의 사용자 정의 필드 수를 따라 미리 알 수 없어, 걸리면 쪽을 반으로 줄여 다시 읽는다.
const isTooLarge = (error: string) => error.includes('exceeds maximum allowed tokens')
// 도구(프로젝트 태스크는 프로젝트)마다 줄여 둔 쪽 크기. 세션 동안 기억해 같은 실패와 엔진이 남기는 결과 파일을 되풀이하지 않는다.
const asanaPageLimits = new Map<string, number>()
const MIN_PAGE = 10
const MAX_PAGE_CALLS = 12

type AsanaPages = { ok: true; data: { data: unknown[] }; isPartial: boolean } | { ok: false; error: string }

// 쪽을 이어 읽는다: max 개가 차거나 다음 쪽이 없을 때까지(호출은 MAX_PAGE_CALLS 번까지). 한도에 걸리면 같은 쪽을 반 크기로
// 다시 읽는다. 검색은 다음 쪽이 없어 줄인 만큼 적게 보인다. onPage 는 쪽마다 지금까지 읽은 것으로.
async function readPages($: EngineInterface, server: AsanaServer, call: AsanaCall, max: number, onPage?: (data: { data: unknown[] }, isLast: boolean, isPartial: boolean) => Promise<unknown>): Promise<AsanaPages> {
  const key = `${call.tool}:${String(call.args.project ?? '')}`
  let limit = Math.min(Number(call.args.limit), asanaPageLimits.get(key) ?? Infinity)
  const items: unknown[] = []
  let offset: string | null = null
  for (let calls = 0; calls < MAX_PAGE_CALLS; calls++) {
    const got = await callAsana($, server, { tool: call.tool, args: { ...call.args, limit, ...(offset === null ? {} : { offset }) } })
    if (!got.ok && isTooLarge(got.error) && limit > MIN_PAGE) {
      limit = Math.max(MIN_PAGE, Math.floor(limit / 2))
      asanaPageLimits.set(key, limit)
      continue
    }
    if (!got.ok) return got
    items.push(...((got.data as { data?: unknown[] } | null)?.data ?? []))
    offset = nextOffset(got.data)
    const isLast = offset === null || items.length >= max || calls === MAX_PAGE_CALLS - 1
    const data = { data: [...items] }
    await onPage?.(data, isLast, offset !== null)
    if (isLast) return { ok: true, data, isPartial: offset !== null }
  }
  return { ok: false, error: 'too many pages' }
}

async function findAsana($: EngineInterface): Promise<AsanaServer | null> {
  const tools = await $.tool.list().catch(() => [])
  return findAsanaServer(tools.filter(tool => tool.mcp).map(tool => tool.name))
}

let asanaFetch: Promise<void> | null = null

// 목록을 다시 읽는다. 읽는 동안은 전에 읽은 목록을 그대로 보인다(↻ 가 … 로).
async function refreshAsana($: EngineInterface) {
  if (asanaFetch) return asanaFetch
  asanaFetch = (async () => {
    await update($, asana, (state): AsanaState => ({ status: 'loading', server: state?.server ?? null, tasks: state?.tasks ?? [] }))
    const server = await findAsana($)
    if (server === null) {
      await update($, asana, (): AsanaState => ({ status: 'none', server: null, tasks: [] }))
      return
    }
    const since = doneSince(await $.clock.now())
    const gots = await Promise.all(listCalls(server, since, asanaKeyFields).map(call => readPages($, server, call, LIST_MAX)))
    const failed = gots.find(got => !got.ok)
    for (const got of gots) if (got.ok) keyFieldGids(got.data, asanaKeyFields).forEach(gid => asanaKeyGids.add(gid))
    await update($, asana, (): AsanaState =>
      failed && !failed.ok
        ? { status: 'failed', server, tasks: [], error: failed.error }
        : { status: 'ok', server, tasks: gots.flatMap(got => (got.ok ? toTasks(got.data, asanaKeyFields) : [])) },
    )
  })().finally(() => {
    asanaFetch = null
  })
  return asanaFetch
}

async function openAsana($: EngineInterface) {
  const shown = refreshAsana($).catch(() => undefined)
  await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await shown
}

// 읽는 한도: 프로젝트는 500개(쪽마다 MCP 호출 한 번), 한 프로젝트의 태스크와 내 태스크는 개수로(readPages).
const PROJECT_PAGES = 5
const PROJECT_TASK_MAX = 300
const LIST_MAX = 100

async function switchAsanaTab($: EngineInterface, tab: AsanaTab) {
  await update($, asanaTab, () => tab)
  const projects = await read($, asanaProjects)
  if (tab === 'projects' && (projects === null || projects.status === 'failed')) await refreshAsanaProjects($)
}

let asanaProjectsFetch: Promise<void> | null = null

// 나와 프로젝트 목록을 함께 읽는다. 서버는 내 태스크를 읽을 때 찾아 둔 것.
async function refreshAsanaProjects($: EngineInterface) {
  if (asanaProjectsFetch) return asanaProjectsFetch
  asanaProjectsFetch = (async () => {
    const server = (await read($, asana))?.server ?? null
    if (server === null) return
    await update($, asanaProjects, (state): AsanaProjects => ({ status: 'loading', projects: state?.projects ?? [] }))
    const [me, first] = await Promise.all([callAsana($, server, meCall(server)), callAsana($, server, projectsCall(server))])
    const pages = [first]
    let offset = first.ok ? nextOffset(first.data) : null
    while (offset !== null && pages.length < PROJECT_PAGES) {
      const got = await callAsana($, server, projectsCall(server, offset))
      pages.push(got)
      offset = got.ok ? nextOffset(got.data) : null
    }
    const failed = [me, ...pages].find(got => !got.ok)
    const gid = me.ok ? myGid(me.data) : null
    await update($, asanaProjects, (): AsanaProjects =>
      failed && !failed.ok
        ? { status: 'failed', projects: [], error: failed.error }
        : { status: 'ok', projects: toProjects({ data: pages.flatMap(got => (got.ok ? ((got.data as { data?: unknown[] }).data ?? []) : [])) }, gid) },
    )
  })().finally(() => {
    asanaProjectsFetch = null
  })
  return asanaProjectsFetch
}

// 프로젝트 하나를 펼친다: 열린 태스크를 쪽마다 더해 그린다. 다른 프로젝트로 옮겼으면 늦게 온 쪽은 버린다.
async function openAsanaProject($: EngineInterface, project: AsanaProject) {
  const server = (await read($, asana))?.server ?? null
  if (server === null) return
  await update($, asanaProject, (view): AsanaProjectView => ({ project, status: 'loading', tasks: view?.project.gid === project.gid ? view.tasks : [], isPartial: false }))
  const since = doneSince(await $.clock.now())
  const got = await readPages($, server, projectTasksCall(server, project.gid, since, asanaKeyFields), PROJECT_TASK_MAX, (data, isLast, isPartial) => {
    keyFieldGids(data, asanaKeyFields).forEach(gid => asanaKeyGids.add(gid))
    const tasks = toTasks(data, asanaKeyFields, project.gid)
    return update($, asanaProject, (view): AsanaProjectView | null =>
      view?.project.gid !== project.gid ? view : { project, status: isLast ? 'ok' : 'loading', tasks, isPartial: isLast && isPartial },
    )
  })
  if (!got.ok) await update($, asanaProject, (view): AsanaProjectView | null => (view?.project.gid !== project.gid ? view : { ...view, status: 'failed', error: got.error }))
}

async function closeAsanaProject($: EngineInterface) {
  await update($, asanaProject, () => null)
}

// 태스크 하나를 펼친다(같은 태스크를 다시 읽는 동안은 전 내용을 그대로 보인다). 목록에서 열 때와 다시 읽을 때 쓴다.
// 다시 읽기(댓글 단 뒤·바꾼 뒤)가 오는 사이 사람이 다른 태스크로 옮겼으면 그 태스크를 두고 아무것도 하지 않는다.
async function openAsanaTask($: EngineInterface, server: AsanaServer, gid: string) {
  let isShown = true
  await update($, asanaView, (view): AsanaView | null => {
    if (view !== null && view.gid !== gid) {
      isShown = false
      return view
    }
    return { gid, status: 'loading', task: view?.task ?? null, trail: view?.trail ?? [] }
  })
  if (isShown) await loadAsanaTask($, server, gid)
}

// 보이는 태스크(gid)의 내용을 읽어 채운다. 그 사이 다른 태스크로 옮겼으면 버린다.
async function loadAsanaTask($: EngineInterface, server: AsanaServer, gid: string) {
  // 댓글 서식은 stories 에만 있다. 못 읽으면 v2 는 get_task 의 평문 댓글을 쓴다(v1 은 댓글이 stories 에만 있다).
  const [got, stories, me] = await Promise.all([
    callAsana($, server, taskCall(server, gid)),
    callAsana($, server, storiesCall(server, gid)),
    asanaMe === null ? callAsana($, server, meCall(server)) : null,
  ])
  if (me?.ok) asanaMe = myGid(me.data)
  const task = got.ok ? toDetail(got.data, stories?.ok ? stories.data : undefined, asanaKeyFields) : null
  const error = got.ok ? (task ? undefined : 'unexpected result') : got.error
  await update($, asanaView, (view): AsanaView | null =>
    view?.gid !== gid ? view : task ? { gid, status: 'ok', task, trail: view.trail ?? [] } : { gid, status: 'failed', task: null, error, trail: view.trail ?? [] },
  )
}

// 다른 태스크로 옮기기 전에 쓰던 댓글·사람 찾기·고치기와 펼친 상태·드롭다운·담당자 확인을 비운다
// (같은 프로젝트의 하위 태스크는 필드 gid 가 같아 펼친 드롭다운이 따라간다).
async function leaveAsanaTask($: EngineInterface) {
  asanaDraft = ''
  asanaQuery = ''
  asanaMentions = []
  await update($, asanaUsers, () => null)
  asanaTaskDraft = ''
  asanaDueText = ''
  await update($, asanaEdit, () => null)
  await update($, asanaTaskEdit, () => null)
  await update($, open, state => ({
    ...Object.fromEntries(Object.entries(state).filter(([key]) => !key.startsWith('asana:field:') && !key.startsWith('asana:arm:'))),
    'asana:assign': false,
    'asana:mention': false,
    'asana:status': false,
    'asana:due': false,
  }))
}

// 상세 안 이동의 차례. 누름이 겹치면(들어가는 중에 b) 나중 것만 끝까지 간다.
let asanaNavRound = 0

async function closeAsanaTask($: EngineInterface) {
  asanaNavRound++
  await leaveAsanaTask($)
  await update($, asanaView, () => null)
}

// 상세 안에서 하위·상위 태스크로 들어간다: 지금 태스크를 경로 끝에 쌓는다.
// 바로 앞에 보던 태스크(들어온 상위 태스크)로 가는 것이면 뒤로 가기와 같다.
async function enterAsanaTask($: EngineInterface, server: AsanaServer, gid: string) {
  const view = await read($, asanaView)
  if (view === null) return
  const trail = view.trail ?? []
  if (trail.at(-1) === gid) return backAsanaTask($, server)
  await goToAsanaTask($, server, gid, [...trail, view.gid], null)
}

// 뒤로: 경로가 있으면 앞 태스크로(나온 하위 태스크 줄을 보이게), 없으면 목록으로.
async function backAsanaTask($: EngineInterface, server: AsanaServer) {
  const view = await read($, asanaView)
  const trail = view?.trail ?? []
  const prev = trail.at(-1)
  if (view === null || prev === undefined) return closeAsanaTask($)
  await goToAsanaTask($, server, prev, trail.slice(0, -1), view.gid)
}

// 다른 태스크를 패널 맨 위에서 보인다. from 은 돌아올 때 나온 하위 태스크: 다 읽은 뒤 그 줄로 옮긴다.
async function goToAsanaTask($: EngineInterface, server: AsanaServer, gid: string, trail: string[], from: string | null) {
  const round = ++asanaNavRound
  await leaveAsanaTask($)
  if (round !== asanaNavRound) return
  await update($, asanaView, (): AsanaView => ({ gid, status: 'loading', task: null, trail }))
  await scrollPane($, { in: ASANA_PANE, to: 'start' })
  await loadAsanaTask($, server, gid)
  if (from !== null) await showAsanaRow($, `asana-sub-${from}`, round)
}

// 그 줄이 보이게 옮긴다. 줄은 새 내용이 그려진 뒤에야 찾을 수 있어 몇 번 다시 해 본다(desk-look 의 scrollToFile 과 같다). 그사이 다른 태스크로 옮겼으면(round) 그만둔다.
async function showAsanaRow($: EngineInterface, key: string, round: number) {
  for (let tries = 0; tries < 8 && round === asanaNavRound; tries++) {
    const moved = await scrollPane($, { in: ASANA_PANE, to: { key }, block: 'center' })
    if (!moved.deny) return
    await $.clock.sleep(100).catch(() => undefined)
  }
}

// 버튼을 누른 뒤 입력칸으로 고리를 옮긴다(사람이 옮긴 고리에는 autoFocus 가 듣지 않는다).
async function focusAsana($: EngineInterface, key: string) {
  await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await $.ui.focus({ requestId: ASANA_PANE, key }).catch(() => undefined)
}

// 빈 글자로 찾으면 검색을 끝내고 내 태스크로 돌아간다. 늦게 온 옛 검색 결과는 버린다.
async function searchAsana($: EngineInterface, server: AsanaServer, value: string) {
  const query = value.trim()
  if (query === '') return clearAsanaSearch($)
  asanaFindText = value
  await update($, asanaSearch, (): AsanaSearch => ({ query, status: 'loading', tasks: [] }))
  // 키로 찾은 것을 앞에. 키로 찾기가 실패해도 글자 검색 결과는 보인다.
  const [got, byKey] = await Promise.all([
    readPages($, server, searchCall(server, query, asanaKeyFields), 50),
    Promise.all(keySearchCalls(server, query, asanaKeyFields, [...asanaKeyGids]).map(call => readPages($, server, call, 10))),
  ])
  // 내 목록에 키 필드가 없던 사람도 검색에 걸린 태스크에서 gid 를 배워 다음 키 검색부터 찾는다.
  if (got.ok) keyFieldGids(got.data, asanaKeyFields).forEach(gid => asanaKeyGids.add(gid))
  const keyed = byKey.flatMap(found => (found.ok ? toTasks(found.data, asanaKeyFields) : []))
  const texted = got.ok ? toTasks(got.data, asanaKeyFields) : []
  const tasks = [...keyed, ...texted].filter((task, index, all) => all.findIndex(other => other.gid === task.gid) === index)
  await update($, asanaSearch, (search): AsanaSearch | null =>
    search?.query !== query ? search : got.ok || keyed.length > 0 ? { query, status: 'ok', tasks } : { query, status: 'failed', tasks: [], error: got.ok ? '' : got.error },
  )
}

async function clearAsanaSearch($: EngineInterface) {
  asanaFindText = ''
  asanaFindRound++
  await update($, asanaSearch, () => null)
}

async function postAsanaComment($: EngineInterface, server: AsanaServer, gid: string, value: string) {
  const text = value.trim()
  if (text === '') return
  const got = await callAsana($, server, commentCall(server, gid, text, asanaMentions))
  if (!got.ok) {
    // 칸은 Enter 뒤에 비므로 쓰던 글을 새 키로 다시 그린다.
    $.ui.toast(T.asanaCommentFailed(got.error))
    asanaDraft = value
    asanaWriteRound++
    await update($, asanaView, view => (view ? { ...view } : view))
    await $.ui.focus({ requestId: ASANA_PANE, key: `asana-write-${gid}-${asanaWriteRound}` }).catch(() => undefined)
    return
  }
  asanaDraft = ''
  asanaMentions = []
  asanaWriteRound++
  $.ui.toast(T.asanaCommented)
  await openAsanaTask($, server, gid)
}

// 지우기: 쓴 글과 끼운 멘션을 비운 칸을 새로 그려 그리로 돌아간다.
async function clearAsanaDraft($: EngineInterface, gid: string) {
  asanaDraft = ''
  asanaMentions = []
  asanaWriteRound++
  await update($, asanaView, view => (view ? { ...view } : view))
  await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await $.ui.focus({ requestId: ASANA_PANE, key: `asana-write-${gid}-${asanaWriteRound}` }).catch(() => undefined)
}

// Asana REST(댓글 고치기·상태 바꾸기만). 토큰은 헤더로만 보내고 오류 글에도 싣지 않는다. 엔진이 거절해도 오류 글로.
async function asanaRest($: EngineInterface, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const headers = { Authorization: `Bearer ${asanaToken}`, Accept: 'application/json', ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) }
  const request = { method: init.method ?? 'GET', headers, ...(init.body === undefined ? {} : { body: JSON.stringify({ data: init.body }) }) }
  try {
    const res = await $.http.fetch(`${ASANA_API}${path}`, request)
    if (res.status === 401) return { ok: false, error: T.asanaTokenRejected }
    const json = JSON.parse(res.text || 'null') as { errors?: Array<{ message?: string }> } | null
    if (!res.ok) return { ok: false, error: json?.errors?.[0]?.message ?? `HTTP ${res.status}` }
    return { ok: true, data: json }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// ✎ 를 누르면: 토큰이 없으면 넣는 법을 펼치고, 있으면 REST 로 원문(html_text)과 토큰 주인을 읽어 고치는 칸을 연다.
// 다시 누르거나 취소하면 닫는다. 토큰 주인이 쓴 댓글이 아니면 열지 않는다(Asana 는 남의 댓글도 is_editable 로 줄 때가 있다).
async function startAsanaEdit($: EngineInterface, comment: string) {
  const shown = await read($, asanaEdit)
  if (shown?.comment === comment) return update($, asanaEdit, () => null)
  if (asanaToken === '') return update($, asanaEdit, (): AsanaEdit => ({ comment, status: 'notoken', story: null }))
  await update($, asanaEdit, (): AsanaEdit => ({ comment, status: 'loading', story: null }))
  const [got, me] = await Promise.all([
    asanaRest($, `/stories/${comment}?opt_fields=html_text,created_by.gid`),
    asanaTokenMe === null ? asanaRest($, '/users/me?opt_fields=gid') : null,
  ])
  if (me?.ok) asanaTokenMe = myGid(me.data)
  const story = got.ok ? toStory(got.data) : null
  const problem =
    !got.ok ? got.error : me && !me.ok ? me.error : story === null ? 'empty result' : story.author !== asanaTokenMe ? T.asanaEditNotMine : story.draft === null ? T.asanaEditFormatted : null
  if (problem !== null || story === null || story.draft === null) {
    $.ui.toast(T.asanaEditFailed(problem ?? ''))
    return update($, asanaEdit, () => null)
  }
  asanaEditDraft = story.draft
  asanaEditRound = 0
  await update($, asanaEdit, (state): AsanaEdit | null => (state?.comment !== comment ? state : { comment, status: 'ready', story: { text: story.draft as string, html: story.html } }))
  await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await $.ui.focus({ requestId: ASANA_PANE, key: `asana-editing-${comment}-${asanaEditRound}` }).catch(() => undefined)
}

async function saveAsanaEdit($: EngineInterface, server: AsanaServer, task: string, value: string) {
  const state = await read($, asanaEdit)
  if (state?.status !== 'ready' || state.story === null || value.trim() === '') return
  // 바뀐 글자만 원문 html_text 에 끼운다. 목록 기호·이미지·멘션 글자를 건드렸으면 고치던 글을 두고 알린다.
  const patch = storyPatch(state.story.html, value)
  if (patch === null) return update($, asanaEdit, () => null)
  if ('error' in patch) {
    $.ui.toast(T.asanaEditFailed(T.asanaEditFormatted))
    return keepAsanaEdit($, state.comment, value)
  }
  await update($, asanaEdit, (shown): AsanaEdit | null => (shown?.comment !== state.comment ? shown : { ...shown, status: 'saving' }))
  const got = await asanaRest($, `/stories/${state.comment}?opt_fields=text`, { method: 'PUT', body: { html_text: patch.html } })
  if (!got.ok) {
    $.ui.toast(T.asanaEditFailed(got.error))
    return keepAsanaEdit($, state.comment, value)
  }
  asanaEditDraft = ''
  $.ui.toast(T.asanaEdited)
  await update($, asanaEdit, () => null)
  await openAsanaTask($, server, task)
}

// 거절·실패한 글을 다시 그리거나(Enter 뒤라 칸이 키를 갖고 있다) 지우기로 비운 칸을 그린다(버튼을 눌렀으니 패널을 다시 연다).
async function keepAsanaEdit($: EngineInterface, comment: string, value: string, isPressed = false) {
  asanaEditDraft = value
  asanaEditRound++
  await update($, asanaEdit, (shown): AsanaEdit | null => (shown?.comment !== comment ? shown : { ...shown, status: 'ready' }))
  if (isPressed) await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await $.ui.focus({ requestId: ASANA_PANE, key: `asana-editing-${comment}-${asanaEditRound}` }).catch(() => undefined)
}

// 작업 유형 상태 바꾸기: MCP update_tasks 는 custom_type_status_option 을 조용히 버려, 개인 토큰이 있을 때만 REST 로 바꾼다.
// 고른 상태의 완료 여부(completion_state)는 Asana 가 태스크 완료에 함께 반영한다.
async function changeAsanaStatus($: EngineInterface, server: AsanaServer, task: string, option: string) {
  const got = await asanaRest($, `/tasks/${task}?opt_fields=gid`, { method: 'PUT', body: { custom_type_status_option: option } })
  if (!got.ok) return $.ui.toast(T.asanaUpdateFailed(got.error))
  await update($, open, state => ({ ...state, 'asana:status': false }))
  await reloadAsanaLists($)
  await openAsanaTask($, server, task)
}

// 상세에서 바꾼 것이 목록에도 보이게 내 태스크와 펼친 프로젝트를 뒤에서 다시 읽는다.
async function reloadAsanaLists($: EngineInterface) {
  void refreshAsana($).catch(() => undefined)
  const shown = await read($, asanaProject)
  if (shown) void openAsanaProject($, shown.project).catch(() => undefined)
}

// 사람 찾기 칸은 담당자 바꾸기와 멘션이 함께 쓴다. 한쪽 결과를 다른 쪽에서 누르지 않게 하나만 열고 결과를 비운다.
async function toggleAsanaFinder($: EngineInterface, mode: 'assign' | 'mention') {
  const other = mode === 'assign' ? 'asana:mention' : 'asana:assign'
  asanaQuery = ''
  await update($, asanaUsers, () => null)
  const isOpening = !((await read($, open))[`asana:${mode}`] ?? false)
  await update($, open, state => ({ ...state, [`asana:${mode}`]: isOpening, [other]: false }))
  // 댓글 칸에 고리가 있으면 autoFocus 가 듣지 않아(사람이 옮긴 고리는 그대로) 연 찾기 칸으로 직접 옮긴다.
  if (!isOpening) return
  await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await $.ui.focus({ requestId: ASANA_PANE, key: mode === 'assign' ? 'asana-user-search' : 'asana-mention-search' }).catch(() => undefined)
}

// 댓글 칸에 "@이름 " 을 끼우고(비었으면 그것만, 쓰던 글이 있으면 뒤에) 다시 그 칸으로 커서를 돌린다.
async function pickMention($: EngineInterface, gid: string, user: AsanaUser) {
  if (!asanaMentions.some(item => item.gid === user.gid)) asanaMentions = [...asanaMentions, user]
  const gap = asanaDraft === '' || /\s$/.test(asanaDraft) ? '' : ' '
  asanaDraft = `${asanaDraft}${gap}@${user.name} `
  asanaWriteRound++
  asanaQuery = ''
  await update($, asanaUsers, () => null)
  await update($, open, state => ({ ...state, 'asana:mention': false }))
  await $.ui.open({ id: ASANA_PANE, title: 'Asana', focus: true })
  await $.ui.focus({ requestId: ASANA_PANE, key: `asana-write-${gid}-${asanaWriteRound}` }).catch(() => undefined)
}

async function findAsanaUsers($: EngineInterface, server: AsanaServer, value: string) {
  const query = value.trim()
  asanaQuery = value
  if (query === '') return
  await update($, asanaUsers, () => ({ query, status: 'loading' as const, users: [] }))
  const got = await callAsana($, server, usersCall(server, query))
  await update($, asanaUsers, () => (got.ok ? { query, status: 'ok' as const, users: toUsers(got.data) } : { query, status: 'failed' as const, users: [] }))
}

// 값 하나를 바꾼다. 실패하면 알리고 false. 목록에 보이는 값이면 목록도 다시 읽는다. 상세는 부른 쪽이 칸을 닫은 뒤 다시 읽는다.
async function changeAsana($: EngineInterface, server: AsanaServer, task: string, change: TaskChange): Promise<boolean> {
  const got = await callAsana($, server, updateCall(server, task, change))
  const problem = got.ok ? updateProblem(server, got.data) : got.error
  if (problem !== null) {
    $.ui.toast(T.asanaUpdateFailed(problem))
    return false
  }
  if ('field' in change || 'html_notes' in change) return true
  await update($, asanaSearch, (search): AsanaSearch | null => search && { ...search, tasks: search.tasks.map(item => (item.gid === task ? patchTask(item, change) : item)) })
  await reloadAsanaLists($)
  return true
}

async function changeAsanaField($: EngineInterface, server: AsanaServer, task: string, field: string, option: string) {
  if (!(await changeAsana($, server, task, { field, option }))) return
  await update($, open, state => ({ ...state, [`asana:field:${field}`]: false }))
  await openAsanaTask($, server, task)
}

async function changeAsanaDone($: EngineInterface, server: AsanaServer, task: string, completed: boolean) {
  if (!(await changeAsana($, server, task, { completed }))) return
  $.ui.toast(completed ? T.asanaCompleted : T.asanaReopened)
  await openAsanaTask($, server, task)
}

// 마감일 고르기를 펼치면 날짜 칸으로 커서를 옮긴다.
async function toggleAsanaDue($: EngineInterface) {
  asanaDueText = ''
  asanaDueRound++
  const isOpening = !((await read($, open))['asana:due'] ?? false)
  await update($, open, state => ({ ...state, 'asana:due': isOpening }))
  if (isOpening) await focusAsana($, `asana-due-${asanaDueRound}`)
}

async function changeAsanaDue($: EngineInterface, server: AsanaServer, task: string, dueOn: string | null) {
  if (!(await changeAsana($, server, task, { due_on: dueOn }))) return
  $.ui.toast(T.asanaSaved)
  asanaDueText = ''
  await update($, open, state => ({ ...state, 'asana:due': false }))
  await openAsanaTask($, server, task)
}

// 날짜 칸에서 Enter: 읽을 수 있는 날짜면 그 날짜, 아니면 알리고 쓴 글을 새 칸에 되살린다.
async function enterAsanaDue($: EngineInterface, value: string, pick: (dueOn: string) => Promise<void>) {
  if (value.trim() === '') return
  const dueOn = parseDue(value, localDay(await $.clock.now()))
  if (dueOn !== null) return pick(dueOn)
  $.ui.toast(T.asanaDueWrong(value.trim()))
  asanaDueText = value
  asanaDueRound++
  await update($, open, state => ({ ...state }))
  await focusAsana($, `asana-due-${asanaDueRound}`)
}

// 제목·설명 고치기를 연다(열려 있으면 닫는다). 설명은 원문(html_notes)을 새로 읽어 고칠 글을 만든다.
async function startAsanaTaskEdit($: EngineInterface, server: AsanaServer, task: AsanaDetail, what: 'name' | 'notes') {
  const shown = await read($, asanaTaskEdit)
  if (shown?.what === what) return update($, asanaTaskEdit, () => null)
  asanaTaskDraft = what === 'name' ? task.name : ''
  asanaTaskRound++
  await update($, asanaTaskEdit, (): AsanaTaskEdit => ({ task: task.gid, what, status: what === 'name' ? 'ready' : 'loading', html: null }))
  if (what === 'notes') {
    const got = await callAsana($, server, notesCall(server, task.gid))
    const html = got.ok ? toNotesHtml(got.data) : null
    const text = html === null ? null : (storyView(html)?.text ?? null)
    // 읽는 사이 닫았거나 다른 것을 고치기 시작했으면 버린다
    const now = await read($, asanaTaskEdit)
    if (now?.task !== task.gid || now.what !== 'notes' || now.status !== 'loading') return
    if (text === null) {
      $.ui.toast(got.ok ? T.asanaNotesFormatted : T.asanaUpdateFailed(got.error))
      return update($, asanaTaskEdit, () => null)
    }
    asanaTaskDraft = text
    await update($, asanaTaskEdit, (): AsanaTaskEdit => ({ task: task.gid, what, status: 'ready', html }))
  }
  await focusAsana($, `asana-task-edit-${asanaTaskRound}`)
}

async function saveAsanaTaskEdit($: EngineInterface, server: AsanaServer, value: string) {
  const state = await read($, asanaTaskEdit)
  if (state?.status !== 'ready') return
  asanaTaskDraft = value
  await update($, asanaTaskEdit, (): AsanaTaskEdit => ({ ...state, status: 'saving' }))
  const isSaved = state.what === 'name' ? await saveAsanaName($, server, state.task, value.trim()) : await saveAsanaNotes($, server, state.task, state.html ?? '', value)
  const now = await read($, asanaTaskEdit)
  if (now?.task !== state.task || now.status !== 'saving') return
  if (!isSaved) {
    asanaTaskRound++
    await update($, asanaTaskEdit, (): AsanaTaskEdit => ({ ...state, status: 'ready' }))
    return focusAsana($, `asana-task-edit-${asanaTaskRound}`)
  }
  asanaTaskDraft = ''
  await update($, asanaTaskEdit, () => null)
  await openAsanaTask($, server, state.task)
}

async function saveAsanaName($: EngineInterface, server: AsanaServer, task: string, name: string): Promise<boolean> {
  if (name === '') {
    $.ui.toast(T.asanaNeedName)
    return false
  }
  if (!(await changeAsana($, server, task, { name }))) return false
  $.ui.toast(T.asanaSaved)
  return true
}

// 바뀐 글자만 원문에 끼워 넣는다(서식·멘션·이미지는 그대로). 고치는 사이 Asana 에서 설명이 바뀌었으면 덮어쓰지 않는다.
async function saveAsanaNotes($: EngineInterface, server: AsanaServer, task: string, html: string, value: string): Promise<boolean> {
  const patch = storyPatch(html, value)
  if (patch === null) return true
  if ('error' in patch) {
    $.ui.toast(T.asanaNotesFormatted)
    return false
  }
  const latest = await callAsana($, server, notesCall(server, task))
  if (!latest.ok || toNotesHtml(latest.data) !== html) {
    $.ui.toast(latest.ok ? T.asanaNotesChanged : T.asanaUpdateFailed(latest.error))
    return false
  }
  if (!(await changeAsana($, server, task, { html_notes: patch.html }))) return false
  $.ui.toast(T.asanaSaved)
  return true
}

const ME = 'me'

// 새 태스크 칸을 연다: 펼친 프로젝트에서는 그 프로젝트에(담당자는 비움, Asana 와 같다), 내 태스크에서는 나에게, 상세에서는 그 하위로.
async function openAsanaForm($: EngineInterface, parent: AsanaPick | null) {
  const project = parent === null && (await read($, asanaTab)) === 'projects' ? ((await read($, asanaProject))?.project ?? null) : null
  asanaNewName = ''
  asanaNewNotes = ''
  asanaFormRound++
  await clearAsanaFinder($)
  await update($, asanaForm, (): AsanaForm => ({
    parent,
    project: project && { gid: project.gid, name: project.name },
    section: null,
    assignee: parent === null && project === null ? { gid: ME, name: T.asanaMe } : null,
    dueOn: null,
    picking: null,
    sections: null,
    isSaving: false,
  }))
  await scrollPane($, { in: ASANA_PANE, to: 'start' })
  await focusAsana($, `asana-new-name-${asanaFormRound}`)
}

// 사람 찾기 칸은 상세와 새 태스크가 함께 쓴다: 한쪽에서 찾은 결과가 다른 쪽에 남지 않게 비운다.
async function clearAsanaFinder($: EngineInterface) {
  asanaQuery = ''
  asanaDueText = ''
  asanaDueRound++
  await update($, asanaUsers, () => null)
  await update($, open, state => ({ ...state, 'asana:assign': false, 'asana:mention': false, 'asana:due': false }))
}

async function closeAsanaForm($: EngineInterface) {
  const form = await read($, asanaForm)
  await clearAsanaFinder($)
  await update($, asanaForm, () => null)
  if (form?.parent) await showAsanaRow($, 'asana-new-sub', asanaNavRound)
}

// 제목 칸의 Enter 는 설명 칸으로 간다. 칸은 Enter 뒤에 비므로 쓴 제목을 새 키로 다시 그린다.
async function focusAsanaForm($: EngineInterface, field: 'name' | 'notes') {
  asanaFormRound++
  await update($, asanaForm, form => form && { ...form })
  await focusAsana($, `asana-new-${field}-${asanaFormRound}`)
}

// 고르기 하나를 펼치거나 접는다. 프로젝트와 섹션은 펼칠 때 읽는다.
async function pickAsanaForm($: EngineInterface, server: AsanaServer, picking: NonNullable<AsanaForm['picking']>) {
  await clearAsanaFinder($)
  const form = await update($, asanaForm, form => form && { ...form, picking: form.picking === picking ? null : picking })
  if (form?.picking !== picking) return
  if (picking === 'assignee') return focusAsana($, 'asana-user-search')
  if (picking === 'due') return focusAsana($, `asana-due-${asanaDueRound}`)
  if (picking === 'project') {
    const projects = await read($, asanaProjects)
    if (projects === null || projects.status === 'failed') await refreshAsanaProjects($)
    return
  }
  const project = form.project?.gid
  if (project === undefined || (form.sections?.project === project && form.sections.status === 'ok')) return
  await update($, asanaForm, (form): AsanaForm | null => form && { ...form, sections: { project, status: 'loading', items: [] } })
  const got = await callAsana($, server, sectionsCall(server, project))
  await update($, asanaForm, (form): AsanaForm | null => (form?.sections?.project !== project ? form : { ...form, sections: { project, status: got.ok ? 'ok' : 'failed', items: got.ok ? toSections(got.data) : [] } }))
}

// 고른 값을 넣고 접는다. 프로젝트가 바뀌면 섹션을 비우고, 내 태스크로 바꾸면 담당자를 나로 채운다(없으면 아무 데도 안 보인다).
async function setAsanaForm($: EngineInterface, change: Partial<Pick<AsanaForm, 'project' | 'section' | 'assignee' | 'dueOn'>>) {
  await clearAsanaFinder($)
  await update($, asanaForm, (form): AsanaForm | null => {
    if (form === null) return null
    const next = { ...form, ...change, picking: null }
    if (next.project?.gid !== form.project?.gid) next.section = null
    if (next.project === null && next.parent === null && next.assignee === null) next.assignee = { gid: ME, name: T.asanaMe }
    return next
  })
}

// 만드는 중 표시(isSaving)는 다음 그리기에야 보여, 그 전에 한 번 더 누른 것은 이 변수로 막는다.
let isCreatingAsana = false

async function createAsana($: EngineInterface, server: AsanaServer) {
  if (isCreatingAsana) return
  isCreatingAsana = true
  try {
    const form = await read($, asanaForm)
    if (form === null) return
    const name = asanaNewName.trim()
    if (name === '') {
      $.ui.toast(T.asanaNeedName)
      return await focusAsanaForm($, 'name')
    }
    await update($, asanaForm, form => form && { ...form, isSaving: true, picking: null })
    const { parent, project, section, assignee, dueOn } = form
    const got = await callAsana($, server, createCall(server, { name, notes: asanaNewNotes.trim(), parent: parent?.gid ?? null, project: project?.gid ?? null, section: section?.gid ?? null, assignee: assignee?.gid ?? null, dueOn }))
    const gid = got.ok ? createdGid(got.data) : null
    if (gid === null) {
      $.ui.toast(T.asanaCreateFailed(got.ok ? (updateProblem(server, got.data) ?? 'unexpected result') : got.error))
      await update($, asanaForm, form => form && { ...form, isSaving: false })
      return await focusAsanaForm($, 'notes')
    }
    $.ui.toast(T.asanaCreated(name))
    asanaNewName = ''
    asanaNewNotes = ''
    await clearAsanaFinder($)
    await update($, asanaForm, () => null)
    await reloadAsanaLists($)
    // 하위 태스크는 상위로 돌아가 이어서 더 만들 수 있게 하고, 그 밖에는 만든 태스크를 연다.
    await openAsanaTask($, server, parent?.gid ?? gid)
    if (parent) await showAsanaRow($, `asana-sub-${gid}`, asanaNavRound)
  } finally {
    isCreatingAsana = false
  }
}

// 담당자는 다른 사람에게 넘기면 내 목록에서 빠지므로 머지처럼 두 번 눌러야 한다.
const ASSIGN_ARM_MS = 5000

async function armAssign($: EngineInterface, server: AsanaServer, task: AsanaDetail, user: { gid: string; name: string }, isArmed: boolean) {
  const key = `asana:arm:${user.gid}`
  if (!isArmed) {
    await update($, open, state => ({ ...state, [key]: true }))
    $.clock.after(ASSIGN_ARM_MS, () => void update($, open, state => ({ ...state, [key]: false })))
    return
  }
  await update($, open, state => ({ ...state, [key]: false }))
  if (!(await changeAsana($, server, task.gid, { assignee: user.gid }))) return
  $.ui.toast(T.asanaAssigned(user.name))
  asanaQuery = ''
  await update($, asanaUsers, () => null)
  await update($, open, state => ({ ...state, 'asana:assign': false }))
  await openAsanaTask($, server, task.gid)
}

// 세션마다 비워지는 상태를 다시 채운다: 세션이 시작될 때와 창 안에서 다른 세션으로 넘어간 뒤(/resume·/clear).
function refreshSessionState($: EngineInterface) {
  void update($, ready, () => true).catch(() => undefined)
}

// desk-look 의 /desk-fold 를 따라 접고 편다: desk-look 이 folded 에 목록을 쓰면(접을 desk-look 패널이 없으면 빈 목록)
// 이 플러그인의 패널도 접고, null 을 쓰면 접어 둔 것을 다시 연다. 엔진은 다른 플러그인의 패널을 닫게 하지 않는다.
async function followFold($: EngineInterface, isFolding: boolean) {
  if (isFolding) {
    const panes = (await $.ui.panes()).filter(pane => pane.isPlaced)
    if (panes.length === 0) return
    // 이미 접어 둔 것이 있으면 새로 접는 것을 더한다(desk-look 의 toggleFold 와 같다).
    const saved = await read($, folded)
    const fresh = panes.map(pane => ({ id: pane.id, title: pane.title, isShown: pane.isShown, offset: 0 }))
    await update($, folded, () => [...(saved ?? []).filter(pane => !fresh.some(item => item.id === pane.id)), ...fresh])
    for (const pane of panes) await $.ui.close({ id: pane.id }).catch(() => undefined)
    return
  }
  const saved = await read($, folded)
  await update($, folded, () => null)
  for (const pane of saved ?? []) await $.ui.open({ id: pane.id, title: pane.title, ...(pane.isShown ? { focus: true as const } : {}) })
}

// 설정 language 가 auto 일 때: desk-look 이 있으면 desk-look 이 고른 언어, 없으면 Claude Code /config 의 language.
async function pickLang($: EngineInterface) {
  const { value } = await $.state.get({ plugin: 'desk-look', key: 'lang' })
  if (value === 'en' || value === 'ko') return setLang(value)
  const row = (await $.config.list().catch(() => [])).find(item => item.key === 'language')
  return setLang(langFromConfig(row?.value))
}

// 긴 패널의 맨 위에 "끝으로", 맨 아래에 "처음으로", 오른쪽 끝에 위치 막대(jumps.tsx).
function paneJumps($: EngineInterface, els: Els, e: PaneSite, tree: unknown) {
  return withJumps(els, tree, e, { toEnd: T.jumpEnd, toStart: T.jumpStart, scroll: to => void scrollPane($, { in: e.requestId, to }) })
}

// 플러그인이 패널 창을 옮기는 곳은 모두 이것으로: 누름 밖에서 옮긴 창은 엔진이 다시 그리지 않아(2.1.318)
// 위치 막대(jumps.tsx)가 옛 자리에 남으므로, 옮겼으면 다시 그린다.
async function scrollPane($: EngineInterface, args: UiScrollArgs) {
  const moved = await $.ui.scroll(args).catch(() => ({ deny: 'failed' }))
  if (moved.deny === undefined) $.ui.invalidate('ui.render')
  return moved
}

export const register: Register = (on, options) => {
  const language = langSetting(options)
  setLang(language === 'auto' ? 'en' : language)
  asanaToken = typeof options.asanaToken === 'string' ? options.asanaToken.trim() : ''
  asanaKeyFields = keyFieldNames(options.asanaKeyField)
  asanaKeyGids.clear()
  asanaMe = null
  asanaTokenMe = null

  on('session.start', async ($, e, next) => {
    if (language === 'auto' && (await pickLang($).catch(() => false))) $.ui.invalidate('ui.render')
    // 패널만 여는 명령은 턴 중에도 바로 연다(immediate).
    await $.command.register({ name: 'desk-asana', description: T.cmdAsana, immediate: true, isTerminalOnly: true })
    refreshSessionState($)
    return next(e)
  })

  // 창 안의 /resume·/clear 는 상태(atom)를 비우고 session.start 없이 이어 간다. 넘어간 뒤 다시 채운다.
  on('session.end', async ($, e, next) => {
    const done = await next(e)
    if (e.reason === 'resume' || e.reason === 'clear') $.clock.after(300, () => refreshSessionState($))
    return done
  })

  on('state.set', { plugin: 'desk-look', key: 'lang' }, async ($, e, next) => {
    const done = await next(e)
    if (language === 'auto' && (e.value === 'en' || e.value === 'ko') && setLang(e.value)) $.ui.invalidate('ui.render')
    return done
  }).catch(($, e, next) => next(e))

  on('state.set', { plugin: 'desk-look', key: 'folded' }, async ($, e, next) => {
    const done = await next(e)
    await followFold($, e.value !== null).catch(() => undefined)
    return done
  }).catch(($, e, next) => next(e))

  // 패널이 열려 있는지 desk-look 에 알린다. 사람이 ✕ 로 닫아도, 플러그인을 내려도 ui.close 가 온다.
  on('ui.open', { id: ASANA_PANE }, async ($, e, next) => {
    const opened = await next(e)
    if (opened.value?.isPlaced) await update($, shown, () => true).catch(() => undefined)
    return opened
  })

  on('ui.close', { id: ASANA_PANE }, async ($, e, next) => {
    const done = await next(e)
    await update($, shown, () => false).catch(() => undefined)
    return done
  })

  on('command.run', { command: 'desk-asana' }, async $ => {
    await openAsana($)
    const state = await read($, asana)
    return { text: state?.status === 'none' ? T.asanaNoServer : T.asanaOpened }
  })

  // Asana 패널: 내 태스크를 프로젝트별로, 하나를 누르면 상세(상태·담당자·드롭다운 필드·설명·댓글)와 댓글 달기.
  // 막대 손잡이 크기에 쓰는 트리 높이(shared/jumps.tsx): 엔진은 사람이 스크롤할 때만 알려 준다. 창은 엔진이 옮긴다.
  on('ui.scroll', { component: 'Pane', requestId: ASANA_PANE }, ($, e, next) => {
    learnRows(e.requestId, e.contentRows)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: ASANA_PANE }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Input, Link } = els
    const [state, view, armed, found, search, tab, projects, project, editing, fixing, form, now] = await Promise.all([
      read($, asana),
      read($, asanaView),
      read($, open),
      read($, asanaUsers),
      read($, asanaSearch),
      read($, asanaTab),
      read($, asanaProjects),
      read($, asanaProject),
      read($, asanaEdit),
      read($, asanaTaskEdit),
      read($, asanaForm),
      $.clock.now(),
    ])
    const columns = Math.max(24, e.props.bodyColumns)
    // 그리는 데 쓰는 값이 그대로면(굴리기만 했으면) 만든 트리를 다시 쓴다. now 는 "3분 전" 글이 바뀌는 분까지만.
    const inputs = [
      [state, view, armed, found, search, tab, projects, project, editing, fixing, form],
      [asanaDraft, asanaQuery, asanaWriteRound, asanaToken, asanaKeyFields, asanaEditDraft, asanaEditRound, asanaMe, asanaFindText, asanaFindRound],
      [asanaTaskDraft, asanaTaskRound, asanaNewName, asanaNewNotes, asanaFormRound, asanaDueText, asanaDueRound],
      [columns, Math.floor(now / 60_000), T.asanaBack],
    ]
    const kept = (build: () => JSX.Element) => keptTree(e.requestId, inputs, build, () => next.signal.aborted)
    const pane = (build: () => JSX.Element) => paneJumps($, els, e, nearTree(els, e, kept(build)))
    const server = state?.server ?? null
    const today = localDay(now)
    const due = (dueOn: string | null) => {
      const chip = dueChip(dueOn, today)
      return chip && <Text color={COLORS[chip.level]}>{` ${chip.text}`}</Text>
    }

    // 담당자 바꾸기·멘션·새 태스크가 함께 쓰는 사람 찾기 칸. 행은 모드마다 키가 달라 누른 쪽 동작만 한다.
    const finder = (key: string, rows: Array<ReturnType<typeof rowButton>>) => (
      <Box flexDirection="column" paddingLeft={2}>
        <Input
          key={key}
          label={T.asanaFindLabel}
          placeholder={T.asanaFindPlaceholder}
          value={asanaQuery}
          submitLabel={T.asanaFind}
          autoFocus
          onInput={value => (asanaQuery = value)}
          onSubmit={value => void (server && findAsanaUsers($, server, value))}
        />
        {rows}
        {found?.status === 'loading' && <Text color={COLORS.muted}>{T.asanaFinding}</Text>}
        {found?.status === 'failed' && <Text color={COLORS.danger}>{T.asanaFindFailed}</Text>}
        {found?.status === 'ok' && found.users.length === 0 && <Text color={COLORS.muted}>{T.asanaNoPeople}</Text>}
      </Box>
    )
    // 마감일 고르기: 자주 쓰는 날과 날짜 칸. 상세와 새 태스크가 함께 쓴다.
    const duePicker = (dueOn: string | null, pick: (dueOn: string | null) => Promise<void>) => {
      const presets = duePresets(today)
      const days = [
        ['today', T.asanaDueToday, presets.today],
        ['tomorrow', T.asanaDueTomorrow, presets.tomorrow],
        ['monday', T.asanaDueMonday, presets.monday],
        ...(dueOn === null ? [] : [['clear', T.asanaDueClear, null] as const]),
      ] as const
      return (
        <Box flexDirection="column" paddingLeft={2}>
          <Box columnGap={2} flexWrap="wrap">
            {days.map(([key, label, day]) => (
              <Button key={`asana-due-${key}`} plain dimColor={day !== dueOn} label={label} onPress={() => void pick(day)} />
            ))}
          </Box>
          <Input
            key={`asana-due-${asanaDueRound}`}
            label={T.asanaDueInput}
            placeholder={T.asanaDuePlaceholder}
            value={asanaDueText}
            submitLabel={T.asanaPickThis}
            onInput={value => (asanaDueText = value)}
            onSubmit={value => void enterAsanaDue($, value, pick)}
          />
        </Box>
      )
    }

    if (form !== null && server !== null) {
      const { picking, sections } = form
      // 고르는 줄: 이름, 고른 값, 바꾸기. 펼친 것은 바로 아래에.
      const pickRow = (what: NonNullable<AsanaForm['picking']>, label: string, value: string | null, empty: string) => (
        <Box columnGap={1}>
          <Text color={COLORS.muted}>{label}</Text>
          <Text color={value === null ? COLORS.muted : COLORS.text} wrap="truncate-end">
            {clip(value ?? empty, Math.max(8, columns - cellWidth(label) - 12))}
          </Text>
          <Button key={`asana-form-${what}`} plain dimColor label={picking === what ? T.cancel : T.asanaChange} onPress={() => void pickAsanaForm($, server, what)} />
        </Box>
      )
      const choice = (key: string, name: string, isPicked: boolean, onPress: () => void) =>
        rowButton(els, { key, dimColor: !isPicked, onPress }, `${isPicked ? '●' : '○'} ${clip(name, Math.max(8, columns - 4))}`)
      const mine = (projects?.projects ?? []).filter(item => item.isMine)
      const isLoose = form.project === null && form.parent === null
      return pane(() => (
        <Box flexDirection="column" rowGap={1}>
          <Text color={COLORS.text} weight="semibold" wrap="truncate-end">
            {form.parent ? T.asanaNewSubHead(form.parent.name) : T.asanaNewHead}
          </Text>
          <Box flexDirection="column">
            <Input
              key={`asana-new-name-${asanaFormRound}`}
              label={T.asanaNameLabel}
              placeholder={T.asanaNamePlaceholder}
              value={asanaNewName}
              submitLabel={T.asanaNext}
              autoFocus
              onInput={value => (asanaNewName = value)}
              onSubmit={value => {
                asanaNewName = value
                void focusAsanaForm($, 'notes')
              }}
            />
            <Input
              key={`asana-new-notes-${asanaFormRound}`}
              label={T.asanaNotes}
              placeholder={T.asanaNotesPlaceholder}
              rows={Math.min(12, Math.max(COMMENT_ROWS, asanaNewNotes.split('\n').length + 1))}
              value={asanaNewNotes}
              submitLabel={T.asanaCreate}
              onInput={value => (asanaNewNotes = value)}
              onSubmit={value => {
                asanaNewNotes = value
                void createAsana($, server)
              }}
            />
          </Box>
          <Box flexDirection="column">
            {form.parent === null && pickRow('project', T.asanaProjectLabel, form.project?.name ?? null, T.asanaMyTasksOnly)}
            {picking === 'project' && (
              <Box flexDirection="column" paddingLeft={2}>
                {choice('asana-form-project-none', T.asanaMyTasksOnly, form.project === null, () => void setAsanaForm($, { project: null }))}
                {mine.map(item => choice(`asana-form-project-${item.gid}`, item.name, item.gid === form.project?.gid, () => void setAsanaForm($, { project: { gid: item.gid, name: item.name } })))}
                {(projects === null || projects.status === 'loading') && <Text color={COLORS.muted}>{T.asanaLoading}</Text>}
                {projects?.status === 'failed' && <Text color={COLORS.danger}>{T.asanaFailed(projects.error ?? '')}</Text>}
              </Box>
            )}
            {form.project !== null && pickRow('section', T.asanaSectionLabel, form.section?.name ?? null, T.asanaSectionAuto)}
            {picking === 'section' && (
              <Box flexDirection="column" paddingLeft={2}>
                {choice('asana-form-section-none', T.asanaSectionAuto, form.section === null, () => void setAsanaForm($, { section: null }))}
                {(sections?.items ?? []).map(item => choice(`asana-form-section-${item.gid}`, item.name, item.gid === form.section?.gid, () => void setAsanaForm($, { section: item })))}
                {sections?.status === 'loading' && <Text color={COLORS.muted}>{T.asanaLoading}</Text>}
                {sections?.status === 'failed' && <Text color={COLORS.danger}>{T.asanaFailed(T.asanaSectionLabel)}</Text>}
                {sections?.status === 'ok' && sections.items.length === 0 && <Text color={COLORS.muted}>{T.asanaNoSections}</Text>}
              </Box>
            )}
            {pickRow('assignee', T.asanaAssignee, form.assignee?.name ?? null, T.asanaNobody)}
            {picking === 'assignee' &&
              finder('asana-user-search', [
                ...[{ gid: ME, name: T.asanaMe, email: null }, ...(found?.status === 'ok' ? found.users : [])].map(user =>
                  rowButton(
                    els,
                    { key: `asana-form-user-${user.gid}`, dimColor: true, onPress: () => void setAsanaForm($, { assignee: { gid: user.gid, name: user.name } }) },
                    user.name,
                    user.email ? <Text color={COLORS.muted}>{` ${user.email}`}</Text> : null,
                  ),
                ),
                // 프로젝트도 상위도 없는 태스크는 담당자가 있어야 어디엔가 보인다
                ...(isLoose ? [] : [rowButton(els, { key: 'asana-form-user-none', dimColor: true, onPress: () => void setAsanaForm($, { assignee: null }) }, T.asanaNobody)]),
              ])}
            {pickRow('due', T.asanaDueLabel, form.dueOn, T.asanaNobody)}
            {picking === 'due' && duePicker(form.dueOn, dueOn => setAsanaForm($, { dueOn }))}
          </Box>
          {form.isSaving ? (
            <Text color={COLORS.muted}>{T.asanaCreating}</Text>
          ) : (
            <Box columnGap={2}>
              <Button key="asana-form-create" plain label={T.asanaCreate} onPress={() => void createAsana($, server)} />
              <Button key="asana-form-cancel" plain dimColor hotkey="b" label={T.cancel} onPress={() => void closeAsanaForm($)} />
            </Box>
          )}
        </Box>
      ))
    }

    if (view !== null && server !== null) {
      const task = view.task
      const backLabel = (view.trail ?? []).length > 0 ? T.asanaBackTask : T.asanaBack
      // 설명·하위 태스크·댓글을 가르는 줄: "── 댓글 3 ─────" 을 패널 폭까지. 그 묶음의 버튼은 이름 바로 뒤에.
      const rule = (label: string, button?: { key: string; label: string; onPress: () => void }) => (
        <Box>
          <Text color={COLORS.muted}>{'── '}</Text>
          <Text color={COLORS.text} weight="semibold">
            {label}
          </Text>
          {button && <Text> </Text>}
          {button && <Button key={button.key} plain dimColor label={button.label} onPress={button.onPress} />}
          <Text color={COLORS.muted} wrap="truncate-end">{` ${'─'.repeat(Math.max(2, columns - cellWidth(label) - (button ? cellWidth(button.label) + 1 : 0) - 4))}`}</Text>
        </Box>
      )
      const head = (
        <Box columnGap={1}>
          <Button key="asana-back" plain dimColor hotkey="b" label={backLabel} onPress={() => void backAsanaTask($, server)} />
          <Button key="asana-reload" plain dimColor hotkey="r" label={view.status === 'loading' ? '…' : '↻'} onPress={() => void openAsanaTask($, server, view.gid)} />
        </Box>
      )
      if (task === null) {
        return (
          <Box flexDirection="column" rowGap={1}>
            {head}
            <Text color={COLORS.muted}>{view.status === 'failed' ? T.asanaFailed(view.error ?? '') : T.asanaLoading}</Text>
          </Box>
        )
      }
      const isAssigning = armed['asana:assign'] ?? false
      const isMentioning = armed['asana:mention'] ?? false
      const mentionRow = (user: AsanaUser) =>
        rowButton(
          els,
          { key: `asana-mention-${user.gid}`, dimColor: true, onPress: () => void pickMention($, task.gid, user) },
          `@${user.name}`,
          user.email ? <Text color={COLORS.muted}>{` ${user.email}`}</Text> : null,
        )
      const userRow = (user: { gid: string; name: string; email?: string | null }) => {
        const isArmed = armed[`asana:arm:${user.gid}`] ?? false
        return rowButton(
          els,
          { key: `asana-user-${user.gid}`, dimColor: !isArmed, onPress: () => void armAssign($, server, task, user, isArmed) },
          isArmed ? T.asanaAssignConfirm(user.name) : user.name,
          !isArmed && user.email ? <Text color={COLORS.muted}>{` ${user.email}`}</Text> : null,
        )
      }
      const fields = task.fields.filter(field => field.value !== null || field.options !== null)
      // 0.72.0 전에 연 상세(asanaView atom)에는 둘 다 없다.
      const parent = task.parent ?? null
      const subtasks = task.subtasks ?? []
      const canPickStatus = task.status !== null && task.statuses.length > 0
      const isStatusPicking = armed['asana:status'] ?? false
      const isDuePicking = armed['asana:due'] ?? false
      const isFixing = (what: 'name' | 'notes') => fixing?.task === task.gid && fixing.what === what
      const fixLabel = (what: 'name' | 'notes', label: string) => (!isFixing(what) ? label : fixing?.status === 'ready' ? T.cancel : '…')
      // 제목·설명 고치는 칸. 설명 원문을 읽는 동안(loading)은 칸 대신 지금 내용을 그대로 둔다.
      const fixer = (what: 'name' | 'notes') => (
        <Input
          key={`asana-task-edit-${asanaTaskRound}`}
          label={what === 'name' ? T.asanaNameLabel : T.asanaNotes}
          {...(what === 'notes' ? { rows: Math.min(16, Math.max(COMMENT_ROWS, asanaTaskDraft.split('\n').length + 1)) } : {})}
          value={asanaTaskDraft}
          submitLabel={T.asanaEditSave}
          onInput={value => (asanaTaskDraft = value)}
          onSubmit={value => void saveAsanaTaskEdit($, server, value)}
        />
      )
      const hasNotes = typeof task.richNotes === 'string' ? task.richNotes !== '' : task.notes.trim() !== ''
      return pane(() => (
        <Box flexDirection="column" rowGap={1}>
          {head}
          <Box flexDirection="column">
            {parent &&
              rowButton(els, { key: 'asana-parent', dimColor: true, onPress: () => void enterAsanaTask($, server, parent.gid) }, `↑ ${clip(parent.name, Math.max(8, columns - 2))}`)}
            {isFixing('name') ? (
              fixer('name')
            ) : (
              <Text color={COLORS.text} weight="semibold">
                {task.name}
              </Text>
            )}
            <Box columnGap={1}>
              {task.status !== null ? (
                <Text color={task.completed ? COLORS.success : COLORS.accent}>{`● ${task.status}`}</Text>
              ) : (
                task.completed && <Text color={COLORS.success}>{T.asanaDone}</Text>
              )}
              {canPickStatus && <Button key="asana-status" plain dimColor label={isStatusPicking ? T.cancel : T.asanaChange} onPress={() => void toggle($, 'asana:status')} />}
              {!canPickStatus && task.places.length > 0 && (
                <Text color={COLORS.muted} wrap="truncate-end">
                  {task.places.join(' · ')}
                </Text>
              )}
            </Box>
            {isStatusPicking &&
              (asanaToken === '' ? (
                <Text color={COLORS.warning}>{T.asanaNeedToken(T.asanaStatusWhat)}</Text>
              ) : (
                <Box paddingLeft={2} columnGap={2} flexWrap="wrap">
                  {task.statuses.map(option => (
                    <Button
                      key={`asana-status-${option.gid}`}
                      plain
                      dimColor={option.name !== task.status}
                      label={option.name === task.status ? `✓ ${option.name}` : option.name}
                      onPress={() => void changeAsanaStatus($, server, task.gid, option.gid)}
                    />
                  ))}
                </Box>
              ))}
            {/* 상태 옆 바꾸기 버튼과 장소의 › 가 한 줄에 섞이지 않게 장소를 다음 줄로 내린다. */}
            {canPickStatus && task.places.length > 0 && (
              <Text color={COLORS.muted} wrap="truncate-end">
                {task.places.join(' · ')}
              </Text>
            )}
            <Box columnGap={2} flexWrap="wrap">
              <Button key="asana-claude" plain label={T.handToClaude} onPress={() => void fillPrompt($, asanaPrompt(task))} />
              <Button key="asana-complete" plain dimColor label={task.completed ? T.asanaReopen : T.asanaComplete} onPress={() => void changeAsanaDone($, server, task.gid, !task.completed)} />
              <Button key="asana-fix-name" plain dimColor label={fixLabel('name', T.asanaEditName)} onPress={() => void startAsanaTaskEdit($, server, task, 'name')} />
              {task.url && <Link href={task.url}>{T.asanaOpenOn}</Link>}
            </Box>
          </Box>
          <Box flexDirection="column">
            <Box columnGap={1}>
              <Text color={COLORS.muted}>{T.asanaAssignee}</Text>
              <Text color={task.assignee ? COLORS.text : COLORS.muted}>{task.assignee?.name ?? T.asanaNobody}</Text>
              <Button key="asana-assign" plain dimColor label={isAssigning ? T.cancel : T.asanaChange} onPress={() => void toggleAsanaFinder($, 'assign')} />
            </Box>
            {isAssigning && finder('asana-user-search', [userRow({ gid: 'me', name: T.asanaMe }), ...(found?.status === 'ok' ? found.users.map(userRow) : [])])}
            <Box columnGap={1}>
              <Text color={COLORS.muted}>{T.asanaDueLabel}</Text>
              <Text color={task.dueOn === null ? COLORS.muted : COLORS.text}>{task.dueOn ?? T.asanaNobody}</Text>
              {due(task.dueOn)}
              <Button key="asana-due" plain dimColor label={isDuePicking ? T.cancel : T.asanaChange} onPress={() => void toggleAsanaDue($)} />
            </Box>
            {isDuePicking && duePicker(task.dueOn, dueOn => changeAsanaDue($, server, task.gid, dueOn))}
            {fields.map(field => {
              const isPicking = armed[`asana:field:${field.gid}`] ?? false
              return (
                <Box key={`asana-fieldrow-${field.gid}`} flexDirection="column">
                  <Box columnGap={1}>
                    <Text color={COLORS.muted}>{clip(field.name, Math.max(8, Math.floor(columns / 3)))}</Text>
                    <Text color={field.value ? COLORS.text : COLORS.muted}>{field.value ?? '—'}</Text>
                    {field.options && (
                      <Button key={`asana-field-${field.gid}`} plain dimColor label={isPicking ? '⌄' : '›'} onPress={() => void toggle($, `asana:field:${field.gid}`)} />
                    )}
                  </Box>
                  {isPicking && field.options && (
                    <Box paddingLeft={2} columnGap={2} flexWrap="wrap">
                      {field.options.map(option => (
                        <Button
                          key={`asana-option-${field.gid}-${option.gid}`}
                          plain
                          dimColor={option.name !== field.value}
                          label={option.name === field.value ? `✓ ${option.name}` : option.name}
                          onPress={() => void changeAsanaField($, server, task.gid, field.gid, option.gid)}
                        />
                      ))}
                    </Box>
                  )}
                </Box>
              )
            })}
          </Box>
          {/* 0.48 이 열어 둔 상세(asanaView atom)는 /reload-plugins 뒤에도 남고 richNotes 가 없다. */}
          <Box flexDirection="column">
            {rule(T.asanaNotes, { key: 'asana-fix-notes', label: fixLabel('notes', hasNotes ? T.asanaEdit : T.asanaWriteNotes), onPress: () => void startAsanaTaskEdit($, server, task, 'notes') })}
            {isFixing('notes') && fixing?.status !== 'loading'
              ? fixer('notes')
              : hasNotes &&
                (typeof task.richNotes === 'string' ? renderMarkdown(task.richNotes, els, COLORS, columns, { document: true }) : <Text color={COLORS.text}>{task.notes.trim()}</Text>)}
          </Box>
          <Box flexDirection="column">
            {rule(T.asanaSubtasks(subtasks.length), { key: 'asana-new-sub', label: T.asanaNewSub, onPress: () => void openAsanaForm($, { gid: task.gid, name: task.name }) })}
            {/* v2 는 완료 여부를 주지 않아(null) 모두 같은 모양. v1 은 완료한 것을 흐리게 ✓ 로. 줄마다 버튼이라 SUBTASK_ROWS 까지만. */}
            {subtasks.slice(0, SUBTASK_ROWS).map(sub =>
              rowButton(
                els,
                { key: `asana-sub-${sub.gid}`, dimColor: sub.completed === true, onPress: () => void enterAsanaTask($, server, sub.gid) },
                `${sub.completed === true ? '✓' : '›'} ${clip(sub.name, Math.max(8, columns - 2))}`,
              ),
            )}
            {subtasks.length > SUBTASK_ROWS && <Text color={COLORS.muted}>{T.asanaSubtasksMore(subtasks.length - SUBTASK_ROWS)}</Text>}
          </Box>
          <Box flexDirection="column" rowGap={1}>
            {rule(T.asanaComments(task.comments.length))}
            {task.comments.map(comment => (
              <Box key={`asana-comment-${comment.gid}`} flexDirection="column">
                <Box columnGap={1}>
                  <Text color={COLORS.accent} weight="semibold">{`● ${comment.author}`}</Text>
                  <Text color={COLORS.muted}>{Number.isNaN(Date.parse(comment.at)) ? '' : ago(Date.parse(comment.at), now)}</Text>
                  {asanaMe !== null && comment.authorGid === asanaMe && (
                    <Button
                      key={`asana-edit-${comment.gid}`}
                      plain
                      dimColor
                      label={editing?.comment === comment.gid ? (editing.status === 'loading' || editing.status === 'saving' ? '…' : T.cancel) : T.asanaEdit}
                      onPress={() => void startAsanaEdit($, comment.gid)}
                    />
                  )}
                </Box>
                {/* 본문과 헷갈리지 않게 댓글 글은 작성자 줄 아래로 두 칸 들인다. */}
                <Box flexDirection="column" paddingLeft={2}>
                  {editing?.comment === comment.gid && editing.story !== null ? (
                    <Box flexDirection="column">
                      <Input
                        key={`asana-editing-${comment.gid}-${asanaEditRound}`}
                        label={T.asanaEditLabel}
                        rows={Math.min(12, Math.max(COMMENT_ROWS, editing.story.text.split('\n').length + 1))}
                        value={asanaEditDraft}
                        submitLabel={editing.status === 'saving' ? '…' : T.asanaEditSave}
                        onInput={value => (asanaEditDraft = value)}
                        onSubmit={value => void saveAsanaEdit($, server, task.gid, value)}
                      />
                      <Box>
                        <Button key={`asana-edit-clear-${comment.gid}`} plain dimColor label={T.inputClear} onPress={() => void keepAsanaEdit($, comment.gid, '', true)} />
                      </Box>
                    </Box>
                  ) : typeof comment.richText === 'string' ? (
                    // 0.49 가 열어 둔 상세(asanaView atom)의 댓글에는 richText 가 없다.
                    comment.richText !== '' && renderMarkdown(comment.richText, els, COLORS, columns - 2, { document: true })
                  ) : (
                    <Text color={COLORS.text}>{comment.text.trim()}</Text>
                  )}
                  {editing?.comment === comment.gid && editing.status === 'notoken' && <Text color={COLORS.warning}>{T.asanaNeedToken(T.asanaEditWhat)}</Text>}
                </Box>
              </Box>
            ))}
            <Input
              key={`asana-write-${task.gid}-${asanaWriteRound}`}
              label={T.asanaCommentLabel}
              placeholder={T.asanaCommentPlaceholder}
              rows={COMMENT_ROWS}
              value={asanaDraft}
              submitLabel={T.asanaSend}
              onInput={value => (asanaDraft = value)}
              onSubmit={value => void postAsanaComment($, server, task.gid, value)}
            />
            <Box columnGap={2}>
              <Button key="asana-mention" plain dimColor label={isMentioning ? T.cancel : T.asanaMention} onPress={() => void toggleAsanaFinder($, 'mention')} />
              <Button key="asana-write-clear" plain dimColor label={T.inputClear} onPress={() => void clearAsanaDraft($, task.gid)} />
            </Box>
            {isMentioning && finder('asana-mention-search', found?.status === 'ok' ? found.users.map(mentionRow) : [])}
          </Box>
          <Box>
            <Button key="asana-back-end" plain dimColor label={backLabel} onPress={() => void backAsanaTask($, server)} />
          </Box>
        </Box>
      ))
    }

    const room = Math.max(16, columns - 10)
    const owner = (name: string | null) => name !== null && <Text color={COLORS.muted}>{` ${clip(name, 12)}`}</Text>
    // 완료된 태스크는 흐리게, 마감일 대신 상태(없으면 ✓)를 붙인다. 태스크 키는 제목 바로 뒤에 흐리게.
    const taskRow = (task: AsanaTask) => {
      const key = task.key ?? null
      return rowButton(
        els,
        { key: `asana-task-${task.gid}`, dimColor: task.isDone, onPress: () => void (server && openAsanaTask($, server, task.gid)) },
        clip(task.name, Math.max(12, room - (task.assignee === null ? 0 : 13) - (key === null ? 0 : key.length + 1))),
        key !== null && <Text color={COLORS.muted}>{` ${key}`}</Text>,
        owner(task.assignee),
        task.isDone ? <Text color={COLORS.success}>{` ${task.status === null ? '✓' : `● ${task.status}`}`}</Text> : due(task.dueOn),
      )
    }
    // 탭은 diff 패널의 범위 고르기와 같은 모양. allow 규칙 안내는 두 탭 모두에.
    const tabs = (
      <Box key="asana-tabs" columnGap={2}>
        {(['mine', 'projects'] as const).map(name => (
          <Button
            key={`asana-tab-${name}`}
            plain
            dimColor={name !== tab}
            label={`${name === tab ? '●' : '○'} ${name === 'mine' ? T.asanaTabMine : T.asanaTabProjects}`}
            onPress={() => void switchAsanaTab($, name)}
          />
        ))}
      </Box>
    )
    const isUnready = state === null || state.status === 'none' || (state.status === 'loading' && state.server === null)

    // 프로젝트 탭: 펼친 프로젝트가 있으면 그 열린 태스크를 섹션별로(담당자 누구든), 아니면 내가 멤버인 프로젝트.
    if (tab === 'projects' && !isUnready) {
      if (project !== null) {
        const openTasks = project.tasks.filter(task => !task.isDone)
        const doneTasks = project.tasks.filter(task => task.isDone)
        const groups = groupTasks(openTasks, 'section')
        const foldOf = (name: string | null) => `asana:fold:${project.project.gid}:${name ?? ''}`
        const doneFold = `asana:done:${project.project.gid}`
        // 하나라도 펴져 있으면 모두 접고, 다 접혀 있으면 모두 편다(diff 패널의 모두 접기와 같다).
        const folds = [...groups.map(group => foldOf(group.name)), ...(doneTasks.length > 0 ? [doneFold] : [])]
        const anyOpen = folds.some(fold => !(armed[fold] ?? false))
        const foldAll = () => update($, open, state => ({ ...state, ...Object.fromEntries(folds.map(fold => [fold, anyOpen])) }))
        const message =
          project.status === 'failed'
            ? T.asanaFailed(project.error ?? '')
            : openTasks.length === 0
              ? project.status === 'loading'
                ? T.asanaLoading
                : T.asanaProjectEmpty
              : null
        return kept(() => (
          <Box flexDirection="column" rowGap={1}>
            {tabs}
            <Box flexDirection="column">
              <Box columnGap={1}>
                <Button key="asana-project-back" plain dimColor hotkey="b" label={T.asanaProjectsBack} onPress={() => void closeAsanaProject($)} />
                <Button key="asana-project-refresh" plain dimColor hotkey="r" label={project.status === 'loading' ? '…' : '↻'} onPress={() => void openAsanaProject($, project.project)} />
                <Button key="asana-new" plain hotkey="n" label={T.asanaNew} onPress={() => void openAsanaForm($, null)} />
                {folds.length > 1 && (
                  <Button key="asana-fold-all" plain dimColor hotkey="z" label={anyOpen ? T.foldAll : T.unfoldAll} onPress={() => void foldAll()} />
                )}
              </Box>
              <Box columnGap={1}>
                <Text color={COLORS.text} weight="semibold" wrap="truncate-end">
                  {clip(project.project.name, Math.max(8, columns - 16))}
                </Text>
                <Text color={COLORS.muted}>{T.asanaOpenCount(openTasks.length)}</Text>
              </Box>
              {project.project.url && <Link href={project.project.url}>{T.asanaOpenOn}</Link>}
            </Box>
            {message !== null && <Text color={COLORS.muted}>{message}</Text>}
            {groups.map((group, index) => {
              const fold = foldOf(group.name)
              const isFolded = armed[fold] ?? false
              return (
                <Box key={`asana-sectionbox-${index}`} flexDirection="column">
                  {rowButton(
                    els,
                    { key: `asana-section-${index}`, onPress: () => void toggle($, fold) },
                    isFolded ? '› ' : '⌄ ',
                    <Text color={COLORS.muted} weight="semibold">
                      {clip(group.name === null || group.name === 'Untitled section' ? T.asanaNoSection : group.name, Math.max(8, columns - 12))}
                    </Text>,
                    <Text color={COLORS.muted}>{` · ${group.tasks.length}`}</Text>,
                  )}
                  {!isFolded && group.tasks.map(taskRow)}
                </Box>
              )
            })}
            {doneTasks.length > 0 && (
              <Box key="asana-sectionbox-done" flexDirection="column">
                {rowButton(
                  els,
                  { key: 'asana-section-done', onPress: () => void toggle($, doneFold) },
                  (armed[doneFold] ?? false) ? '› ' : '⌄ ',
                  <Text color={COLORS.muted} weight="semibold">
                    {T.asanaRecentDone(DONE_DAYS, doneTasks.length)}
                  </Text>,
                )}
                {!(armed[doneFold] ?? false) && doneTasks.map(taskRow)}
              </Box>
            )}
            {project.isPartial && <Text color={COLORS.muted}>{T.asanaProjectPartial(project.tasks.length)}</Text>}
            {/* 목록이 길면 위로 되돌아가지 않도록 맨 아래에도 같은 버튼 */}
            <Box>
              <Button key="asana-project-back-end" plain dimColor label={T.asanaProjectsBack} onPress={() => void closeAsanaProject($)} />
            </Box>
          </Box>
        ))
      }
      const mine = (projects?.projects ?? []).filter(item => item.isMine)
      const message =
        projects === null || (projects.status === 'loading' && mine.length === 0)
          ? T.asanaLoading
          : projects.status === 'failed'
            ? T.asanaFailed(projects.error ?? '')
            : mine.length === 0
              ? T.asanaNoProjects
              : null
      return pane(() => (
        <Box flexDirection="column" rowGap={1}>
          {tabs}
          <Box columnGap={1}>
            <Text color={COLORS.text} weight="semibold">
              {T.asanaMyProjects(mine.length)}
            </Text>
            <Button key="asana-projects-refresh" plain dimColor hotkey="r" label={projects?.status === 'loading' ? '…' : '↻'} onPress={() => void refreshAsanaProjects($)} />
          </Box>
          {message !== null && <Text color={COLORS.muted}>{message}</Text>}
          <Box flexDirection="column">
            {mine.map(item =>
              rowButton(
                els,
                { key: `asana-project-${item.gid}`, onPress: () => void openAsanaProject($, item) },
                clip(item.name, Math.max(12, room - 16)),
                <Text color={COLORS.muted}>{` ${T.asanaProjectMeta(item.members, item.open)}`}</Text>,
              ),
            )}
          </Box>
        </Box>
      ))
    }

    // 검색 중이면 찾은 태스크를, 아니면 내 태스크를 같은 모양(프로젝트 묶음)으로 보인다.
    const listed = (search ?? state)?.tasks ?? []
    const tasks = listed.filter(task => !task.isDone)
    const doneTasks = listed.filter(task => task.isDone)
    const message =
      state === null || (state.status === 'loading' && listed.length === 0 && search === null)
        ? T.asanaLoading
        : state.status === 'none'
          ? T.asanaNoServer
          : search?.status === 'loading'
            ? T.asanaSearching
            : (search ?? state).status === 'failed'
              ? T.asanaFailed((search ?? state).error ?? '')
              : tasks.length === 0
                ? search
                  ? T.asanaNoMatch
                  : T.asanaEmpty
                : null
    return pane(() => (
      <Box flexDirection="column" rowGap={1}>
        {!isUnready && tabs}
        <Box columnGap={1}>
          <Text color={COLORS.text} weight="semibold" wrap="truncate-end">
            {search ? T.asanaFound(clip(search.query, Math.max(8, columns - 20)), tasks.length) : T.asanaMine(tasks.length)}
          </Text>
          <Button
            key="asana-refresh"
            plain
            dimColor
            hotkey="r"
            label={(search ?? state)?.status === 'loading' ? '…' : '↻'}
            onPress={() => void (search && server ? searchAsana($, server, search.query) : refreshAsana($))}
          />
          {server && !search && <Button key="asana-new" plain hotkey="n" label={T.asanaNew} onPress={() => void openAsanaForm($, null)} />}
          {search && <Button key="asana-search-clear" plain dimColor label={T.asanaSearchClear} onPress={() => void clearAsanaSearch($)} />}
        </Box>
        {state?.server && (
          <Input
            key={`asana-search-${asanaFindRound}`}
            label={T.asanaSearchLabel}
            placeholder={asanaKeyFields.length === 0 ? T.asanaSearchPlaceholder : T.asanaSearchPlaceholderKey(asanaKeyFields.join('·'))}
            value={asanaFindText}
            submitLabel={T.asanaFind}
            onInput={value => (asanaFindText = value)}
            onSubmit={value => void (server && searchAsana($, server, value))}
          />
        )}
        {message !== null && <Text color={COLORS.muted}>{message}</Text>}
        {groupTasks(tasks).map(group => (
          <Box key={`asana-group-${group.name ?? ''}`} flexDirection="column">
            <Text color={COLORS.muted} weight="semibold" wrap="truncate-end">
              {group.name ?? T.asanaNoProject}
            </Text>
            {group.tasks.map(taskRow)}
          </Box>
        ))}
        {doneTasks.length > 0 && (
          <Box key="asana-group-done" flexDirection="column">
            <Text color={COLORS.muted} weight="semibold">
              {T.asanaRecentDone(DONE_DAYS, doneTasks.length)}
            </Text>
            {doneTasks.map(taskRow)}
          </Box>
        )}
      </Box>
    ))
  })
}
