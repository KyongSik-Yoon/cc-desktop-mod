import type { LiveSession, SessionEntry } from '../types'
import { cellWidth } from './markdown'
import { T } from './i18n'

// ~/.claude/projects/<프로젝트>/<세션>.jsonl 하나에서 세션 줄 하나. 작업 폴더는 파일 앞(head)의 첫 값,
// 사용자가 붙인 제목·자동 제목·마지막 프롬프트는 파일 끝(tail)의 마지막 값을 쓴다(기록 파일은 수십 MB 까지 커진다).
// 제목도 프롬프트도 없는 세션은 대화가 한 번도 없었던 빈 세션이라 null.
export function sessionOf(id: string, updatedAt: number, head: string, tail: string): SessionEntry | null {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null
  const field = (key: string) => new RegExp(`"${key}":"([^"]*)"`, 'g')
  const last = (key: string) => [...tail.matchAll(field(key))].at(-1)?.[1] ?? ''
  const title = last('customTitle') || last('aiTitle') || last('lastPrompt').slice(0, 120)
  if (!title) return null
  return { id, updatedAt, cwd: field('cwd').exec(head)?.[1] ?? '', title }
}

// 패널에 그리는 순서(묶음 순서)대로 번호를 매긴다. 현재 세션은 번호 없이 ● 로 그리므로 뺀다.
// `/desk-sessions <번호>` 가 이 순서를 쓴다.
export function numbered(list: SessionEntry[], currentCwd: string, perGroup: number, currentId = ''): SessionEntry[] {
  return groupSessions(list, currentCwd)
    .flatMap(group => group.sessions.slice(0, perGroup))
    .filter(entry => entry.id !== currentId)
}

// 프로젝트(작업 폴더)별로 묶는다. 현재 폴더가 맨 위, 나머지는 최근 활동 순.
export function groupSessions(list: SessionEntry[], currentCwd: string): Array<{ cwd: string; sessions: SessionEntry[] }> {
  const groups = new Map<string, SessionEntry[]>()
  for (const entry of list) {
    const key = entry.cwd || T.unknownFolder
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  return [...groups]
    .map(([cwd, sessions]) => ({ cwd, sessions }))
    .sort((a, b) => (a.cwd === currentCwd ? -1 : b.cwd === currentCwd ? 1 : 0))
}

export function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  if (minutes < 1) return T.justNow
  if (minutes < 60) return T.minutesShort(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return T.hoursShort(hours)
  return T.daysShort(Math.floor(hours / 24))
}

// 칸 수 기준으로 자르고 말줄임표를 붙인다.
export function clip(text: string, width: number): string {
  if (cellWidth(text) <= width) return text
  let out = ''
  for (const ch of text) {
    if (cellWidth(out + ch) > width - 1) break
    out += ch
  }
  return `${out}…`
}

// 검색: 띄어 쓴 낱말이 모두 제목이나 폴더에 들어 있는 세션만(대소문자 무시).
export function filterSessions(list: SessionEntry[], query: string): SessionEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return list
  return list.filter(entry => {
    const hay = `${entry.title} ${entry.cwd}`.toLowerCase()
    return words.every(word => hay.includes(word))
  })
}

// `claude agents --json` 에서 지금 떠 있는(pid 있는) 세션만, 세션 id 로. 끝난 백그라운드 세션은 pid 가 없다.
export function liveSessionsOf(json: string): Record<string, LiveSession> {
  let rows: unknown
  try {
    rows = JSON.parse(json)
  } catch {
    return {}
  }
  if (!Array.isArray(rows)) return {}
  const live: Record<string, LiveSession> = {}
  for (const row of rows as Array<Record<string, unknown>>) {
    if (typeof row.pid !== 'number' || typeof row.sessionId !== 'string') continue
    const status = row.status === 'busy' || row.status === 'waiting' ? row.status : 'idle'
    const waitingFor = status === 'waiting' && typeof row.waitingFor === 'string' && row.waitingFor !== '' ? { waitingFor: row.waitingFor } : {}
    live[row.sessionId] = { kind: row.kind === 'background' ? 'background' : 'interactive', job: typeof row.id === 'string' ? row.id : null, status, ...waitingFor }
  }
  return live
}

// 묶음을 접었는지: 사람이 고른 값이 없으면 지금 폴더만 펴 둔다.
export const isGroupFolded = (folds: Record<string, boolean>, cwd: string, currentCwd: string) => folds[`sessions:fold:${cwd}`] ?? cwd !== currentCwd

// `herdr pane list` 에서 그 세션이 열린 패널의 작업공간·탭. herdr 의 claude 연동이 세션을 시작할 때 알린 id 로 찾는다.
export function herdrPaneOf(json: string, sessionId: string): { workspace: string; tab: string } | null {
  let panes: unknown
  try {
    panes = (JSON.parse(json) as { result?: { panes?: unknown } }).result?.panes
  } catch {
    return null
  }
  if (!Array.isArray(panes)) return null
  const pane = (panes as Array<Record<string, unknown>>).find(item => (item.agent_session as { value?: unknown } | undefined)?.value === sessionId)
  return pane && typeof pane.workspace_id === 'string' && typeof pane.tab_id === 'string' ? { workspace: pane.workspace_id, tab: pane.tab_id } : null
}
