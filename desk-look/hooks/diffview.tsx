import type { Elements } from 'claude-code'

import { cellWidth, codeSource } from './markdown'
import { mix } from './theme'

// 데스크톱 Code 탭 diff 모양: 줄 전체 폭 연초록·연분홍, 왼쪽 색 세로줄, 번호 한 칸, 추가·삭제 모두 문법 색,
// 바뀐 단어는 더 진하게, 안 바뀐 구간은 "N unmodified lines" 한 줄로.
// 엔진 Code 는 색을 바꿀 수 없어 줄마다 배경 Box 를 깔고 그 위에 문법 색만 Code 로 그린다(줄당 Code 하나라 비싸다:
// 패널은 보이는 행만 그린다). 모든 행 높이가 정해져 있어(줄은 한 행으로 자르거나, 줄바꿈 때는 직접 칸 폭으로 나눈다) 행 번호로 위치를 셀 수 있다.

type Els = Elements['terminal']

export type DiffLine = { kind: ' ' | '+' | '-'; text: string; oldNo: number; newNo: number }
export type Hunk = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: DiffLine[] }

// 그릴 행: 줄 하나(1행), 또는 안 바뀐 구간 표시(위아래 빈 줄을 포함해 GAP_ROWS 행).
// 구간은 숨은 첫 줄의 옛·새 번호를 갖는다(누르면 그 자리에 문맥 줄로 편다).
export type Gap = { kind: 'gap'; count: number; oldStart: number; newStart: number }
export type DiffRow = { kind: 'line'; line: DiffLine; span?: [number, number] } | Gap
export const GAP_ROWS = 3
export const rowHeight = (row: DiffRow) => (row.kind === 'gap' ? GAP_ROWS : 1)

export type DiffPalette = { addBg: string; delBg: string; addStrong: string; delStrong: string; addBar: string; delBar: string; muted: string }

// 틴트는 터미널 바탕에 초록·빨강을 섞어 만든다: 고정 색은 바탕(흰색·회색·짙은 색)에 따라 묻히거나 튄다.
// 256색으로 그려질 때(엔진이 줄인다)는 섞은 색이 가까운 팔레트 칸으로 뭉개진다: 진한 강조가 바탕과 같은 칸이 되거나
// 초록이 청록 칸으로 간다. 그래서 xterm 256색 팔레트에 있는 색을 그대로 골라 둔다(줄여도 제자리).
const PALETTE_256 = {
  light: { addBg: '#d7ffd7', delBg: '#ffd7d7', addStrong: '#afd7af', delStrong: '#ffafaf', addBar: '#5faf5f', delBar: '#d75f5f' },
  dark: { addBg: '#005f00', delBg: '#5f0000', addStrong: '#008700', delStrong: '#870000', addBar: '#5fd75f', delBar: '#ff5f5f' },
} as const

// 엔진이 truecolor 로 그리는지: COLORTERM 이 truecolor·24bit 이고 tmux 밖일 때(tmux 안에서는 FORCE_COLOR=3 이어도 256색으로 줄였다).
export function isTruecolor(env: { COLORTERM?: string; TMUX?: string }): boolean {
  return /^(truecolor|24bit)$/i.test(env.COLORTERM ?? '') && !env.TMUX
}

export function diffPalette(mode: 'light' | 'dark', background: string, muted: string, truecolor = true): DiffPalette {
  if (!truecolor) return { ...PALETTE_256[mode], muted }
  const add = mode === 'light' ? '#2da44e' : '#3fb950'
  const del = mode === 'light' ? '#d1242f' : '#f85149'
  return {
    addBg: mix(background, add, 0.16),
    delBg: mix(background, del, 0.13),
    addStrong: mix(background, add, 0.38),
    delStrong: mix(background, del, 0.32),
    addBar: add,
    delBar: del,
    muted,
  }
}

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

// 탭은 네 칸으로 펴 둔다: 조각 폭을 칸 수로 재기 때문. Code 는 탭·줄바꿈 밖의 제어 문자(CRLF 파일의 \r 등)와
// 10000자 넘는 글을 거절해서 지우고 자른다(한 행으로 잘려 보이므로 뒤는 어차피 안 보인다).
const LINE_ROOM = 4000
export const untab = (text: string) => text.replace(/\t/g, '    ').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').slice(0, LINE_ROOM)

export function parseHunks(patch: string): Hunk[] {
  const hunks: Hunk[] = []
  let current: Hunk | null = null
  let oldNo = 0
  let newNo = 0
  for (const raw of patch.split('\n')) {
    const header = HEADER.exec(raw)
    if (header) {
      oldNo = Number(header[1])
      newNo = Number(header[3])
      current = { oldStart: oldNo, oldLines: Number(header[2] ?? 1), newStart: newNo, newLines: Number(header[4] ?? 1), lines: [] }
      hunks.push(current)
      continue
    }
    if (!current || raw.startsWith('\\')) continue
    const kind = raw[0] === '+' || raw[0] === '-' ? raw[0] : ' '
    const text = untab(raw.slice(1))
    if (kind === '+') current.lines.push({ kind, text, oldNo: 0, newNo: newNo++ })
    else if (kind === '-') current.lines.push({ kind, text, oldNo: oldNo++, newNo: 0 })
    else current.lines.push({ kind, text, oldNo: oldNo++, newNo: newNo++ })
  }
  return hunks
}

// 붙어 있는 −줄 묶음과 바로 뒤 +줄 묶음을 차례로 짝지어 바뀐 가운데 구간을 찾는다. 줄 대부분이 바뀌었으면 강조하지 않는다.
const TOKEN = /\w+|\s+|[^\w\s]/g

export function wordSpan(before: string, after: string): { before: [number, number]; after: [number, number] } | null {
  const a = before.match(TOKEN) ?? []
  const b = after.match(TOKEN) ?? []
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  if (head === 0 && tail === 0) return null
  const chars = (tokens: string[], from: number, to: number) => tokens.slice(from, to).join('').length
  const span = (tokens: string[], text: string): [number, number] => [chars(tokens, 0, head), text.length - chars(tokens, tokens.length - tail, tokens.length)]
  const x = span(a, before)
  const y = span(b, after)
  // 바뀐 부분이 없거나(공백만 다름) 줄의 대부분이면 강조가 오히려 시끄럽다.
  const share = Math.max((x[1] - x[0]) / Math.max(1, before.length), (y[1] - y[0]) / Math.max(1, after.length))
  if (share > 0.7) return null
  return { before: x, after: y }
}

// gaps: 첫 hunk 앞과 hunk 사이의 안 바뀐 줄 수를 행으로 넣을지(패널은 넣고, 대화 속 편집 행은 뺀다).
export function diffRows(hunks: Hunk[], gaps = true): DiffRow[] {
  const rows: DiffRow[] = []
  let oldEnd = 1
  for (const hunk of hunks) {
    const skipped = hunk.oldStart - oldEnd
    if (gaps && hunk.oldStart > 0 && skipped > 0) rows.push({ kind: 'gap', count: skipped, oldStart: oldEnd, newStart: hunk.newStart - skipped })
    oldEnd = hunk.oldStart + hunk.oldLines
    const lines = hunk.lines
    for (let i = 0; i < lines.length; ) {
      const line = lines[i]
      if (!line || line.kind !== '-') {
        if (line) rows.push({ kind: 'line', line })
        i++
        continue
      }
      // −줄 묶음 뒤 +줄 묶음: 같은 순번끼리 단어 강조를 짝짓는다.
      let j = i
      while (lines[j]?.kind === '-') j++
      let k = j
      while (lines[k]?.kind === '+') k++
      const minus = lines.slice(i, j)
      const plus = lines.slice(j, k)
      const spans = minus.map((m, n) => (plus[n] ? wordSpan(m.text, plus[n].text) : null))
      minus.forEach((m, n) => rows.push({ kind: 'line', line: m, ...(spans[n] ? { span: spans[n].before } : {}) }))
      plus.forEach((p, n) => rows.push({ kind: 'line', line: p, ...(spans[n] ? { span: spans[n].after } : {}) }))
      i = k
    }
  }
  return rows
}

// 편 구간: opened 는 새 번호 start 부터 읽은 줄들(새 파일에서). 안 바뀐 구간 안에 드는 줄만 문맥 줄로 펴고,
// 구간을 일부만 열면(리뷰 항목 줄 둘레) 남은 앞뒤는 작은 구간으로 남긴다. 마지막 hunk 뒤에 든 줄은 끝에 붙이고
// 그 앞 틈은 구간으로 둔다(파일 끝까지의 줄 수는 모르니 뒤 틈은 없다). hunk 안의 줄은 이미 보이니 건너뛴다.
export function openGaps(rows: DiffRow[], opened: ReadonlyMap<number, ReadonlyArray<string>>): DiffRow[] {
  if (opened.size === 0) return rows
  const ranges = [...opened].map(([start, lines]) => ({ start, lines })).sort((a, b) => a.start - b.start)
  const spread = (oldStart: number, newStart: number, count: number | null): DiffRow[] => {
    const out: DiffRow[] = []
    const end = count === null ? Infinity : newStart + count
    const gap = (from: number, to: number): DiffRow => ({ kind: 'gap', count: to - from, oldStart: oldStart + (from - newStart), newStart: from })
    let at = newStart
    for (const range of ranges) {
      const from = Math.max(range.start, at)
      const to = Math.min(range.start + range.lines.length, end)
      if (from >= to) continue
      if (from > at) out.push(gap(at, from))
      for (let n = from; n < to; n++) out.push({ kind: 'line', line: { kind: ' ', text: range.lines[n - range.start] ?? '', oldNo: oldStart + (n - newStart), newNo: n } })
      at = to
    }
    if (count !== null && at < end) out.push(gap(at, end))
    return out
  }
  const lines = rows.flatMap(row => (row.kind === 'line' ? [row.line] : []))
  const lastNew = Math.max(0, ...lines.map(line => line.newNo))
  const lastOld = Math.max(0, ...lines.map(line => line.oldNo))
  const body = rows.flatMap(row => (row.kind === 'gap' ? spread(row.oldStart, row.newStart, row.count) : [row]))
  return [...body, ...spread(lastOld + 1, lastNew + 1, null)]
}

// 그리는 단위: 안 바뀐 구간 표시, 또는 같은 종류(추가·삭제·문맥)로 이어진 줄 덩어리. 덩어리 하나를 배경 Box 하나와
// 여러 줄 Code 하나로 그려 줄마다 그릴 때보다 요소가 몇 분의 일로 준다(실측: 다시 그리기 4~5배 빠름).
// 단어 강조가 있는 줄만 홀로 둔다(조각 Code 가 필요하다). 덩어리는 RUN_LINES 줄까지: 창 밖까지 통째로 그리지 않게.
export type DiffBlock = Gap | { kind: 'lines'; lines: DiffLine[]; span?: [number, number] }
export const RUN_LINES = 16
// wrap: 줄바꿈할 본문 폭(textRoom), 0 이면 줄마다 한 행으로 자른다.
export const blockHeight = (block: DiffBlock, wrap = 0) => (block.kind === 'gap' ? GAP_ROWS : wrap > 0 ? wrappedHeight(block.lines, wrap) : block.lines.length)

// 줄바꿈(패널 w): 넓은 줄을 칸 폭으로 직접 나눠 여러 행으로 그린다. 엔진 Code 의 wrap 에 맡기면 행 수를 미리 몰라
// 가상 스크롤·번호 칸·줄로 가기가 어긋난다. 한 줄은 WRAP_ROWS 행까지: 압축된 파일의 긴 줄이 화면을 덮지 않게,
// 마지막 행에 나머지를 통째로 두어 Code 가 … 로 자른다.
export const WRAP_ROWS = 10

export function wrapLine(text: string, room: number): string[] {
  if (cellWidth(text) <= room) return [text]
  const pieces: string[] = []
  let start = 0
  let width = 0
  let at = 0
  for (const ch of text) {
    const w = cellWidth(ch)
    if (width + w > room && at > start) {
      pieces.push(text.slice(start, at))
      start = at
      width = 0
      if (pieces.length === WRAP_ROWS - 1) break
    }
    width += w
    at += ch.length
  }
  pieces.push(text.slice(start))
  return pieces
}

// 본문 폭: 막대 한 칸·번호 칸을 빼고, 줄바꿈 때는 오른쪽 끝 한 칸(위치 막대 자리, jumps.tsx)도 비운다.
export const textRoom = (columns: number, gutter: number) => Math.max(4, columns - 1 - gutter)
export const wrapRoom = (columns: number, gutter: number) => Math.max(4, textRoom(columns, gutter) - 1)

const lineHeights = new WeakMap<DiffLine[], { wrap: number; heights: number[] }>()

// 줄마다 행 수(덩어리 줄 배열마다 기억한다: 스크롤할 때마다 모든 덩어리 높이를 다시 잰다).
export function wrappedHeights(lines: DiffLine[], wrap: number): number[] {
  const hit = lineHeights.get(lines)
  if (hit && hit.wrap === wrap && hit.heights.length === lines.length) return hit.heights
  const heights = lines.map(line => wrapLine(codeSource(line.text), wrap).length)
  lineHeights.set(lines, { wrap, heights })
  return heights
}

const wrappedHeight = (lines: DiffLine[], wrap: number) => wrappedHeights(lines, wrap).reduce((sum, rows) => sum + rows, 0)

export function diffBlocks(rows: DiffRow[], max = RUN_LINES): DiffBlock[] {
  const blocks: DiffBlock[] = []
  for (const row of rows) {
    if (row.kind === 'gap') {
      blocks.push(row)
      continue
    }
    const last = blocks[blocks.length - 1]
    if (!row.span && last?.kind === 'lines' && !last.span && last.lines.length < max && last.lines[0]?.kind === row.line.kind) last.lines.push(row.line)
    else blocks.push(row.span ? { kind: 'lines', lines: [row.line], span: row.span } : { kind: 'lines', lines: [row.line] })
  }
  return blocks
}

// 패치 하나의 행과 덩어리: 스크롤할 때마다 패널이 다시 그려지므로 패치 글 기준으로 기억해 둔다.
const patchCache = new Map<string, { rows: DiffRow[]; blocks: DiffBlock[] }>()
const PATCH_CACHE = 400

export function patchBlocks(patch: string): { rows: DiffRow[]; blocks: DiffBlock[] } {
  const hit = patchCache.get(patch)
  if (hit) return hit
  const rows = diffRows(parseHunks(patch))
  const made = { rows, blocks: diffBlocks(rows) }
  if (patchCache.size >= PATCH_CACHE) patchCache.clear()
  patchCache.set(patch, made)
  return made
}

// 댓글을 끼울 줄(cuts, 오름차순)에서 나눈 덩어리. 패치 행마다 마지막 것을 기억한다: 덩어리가 새로 생기면 줄바꿈 높이도
// 다시 재야 해서, 댓글을 쓰는 동안 굴릴 때마다 문서 전체를 다시 쟀다.
const cutCache = new WeakMap<DiffRow[], { cuts: string; blocks: DiffBlock[] }>()
export function blocksCutAt(rows: DiffRow[], blocks: DiffBlock[], cuts: readonly number[]): DiffBlock[] {
  if (cuts.length === 0) return blocks
  const key = cuts.join()
  const hit = cutCache.get(rows)
  if (hit?.cuts === key) return hit.blocks
  const made = [...cuts, rows.length - 1].flatMap((cut, index) => diffBlocks(rows.slice(index === 0 ? 0 : (cuts[index - 1] ?? 0) + 1, cut + 1)))
  cutCache.set(rows, { cuts: key, blocks: made })
  return made
}

// 보이는 곳만 그리기: 항목마다 높이가 있을 때, 창(첫 행·보이는 행 수) 앞뒤 margin 행(없으면 한 화면)과 always 인 항목만 그리고
// 나머지 연달은 항목은 높이를 합친 빈 칸 하나로.
export type WindowStep = { draw: number } | { skip: number }

export function windowPlan(items: ReadonlyArray<{ height: number; always?: boolean }>, offset: number, bodyRows: number, margin = bodyRows): WindowStep[] {
  const from = offset - margin
  const to = offset + bodyRows + margin
  const steps: WindowStep[] = []
  let row = 0
  let skipped = 0
  items.forEach((item, index) => {
    const isShown = item.always || (row + item.height > from && row < to)
    if (isShown) {
      if (skipped > 0) steps.push({ skip: skipped })
      skipped = 0
      steps.push({ draw: index })
    } else skipped += item.height
    row += item.height
  })
  if (skipped > 0) steps.push({ skip: skipped })
  return steps
}

// 번호 칸 폭: 가장 큰 줄 번호 자릿수 + 표시(+/−) + 사이 칸.
export function gutterWidth(rows: DiffRow[]): number {
  const most = rows.reduce((max, row) => (row.kind === 'line' ? Math.max(max, row.line.oldNo, row.line.newNo) : max), 0)
  return String(most).length + 3
}

// 줄 고르기(댓글): 번호 칸을 줄마다 누를 수 있게 하고, 고른 줄은 mark 색으로 뒤집어 그린다(줄 색으로 뒤집으면 번호가 틴트에 묻힌다).
// row 는 패치 안 행 번호(first 가 덩어리 첫 줄). 포인터가 올라가면 버튼이 뒤집혀 누를 곳이 보인다.
export type LinePick = { Button: Els['Button']; first: number; mark: string; isPicked: (row: number) => boolean; onPress: (row: number) => void }
// 안 바뀐 구간 펴기: 구간 글을 버튼으로(누를 수 있는 파일만, 새 파일 내용을 읽을 수 있는 git 파일).
export type GapOpen = { Button: Els['Button']; onPress: (gap: Gap) => void }
// wrap: 넓은 줄을 여러 행으로 나눈다(높이는 blockHeight(block, wrapRoom(columns, gutter)) 와 같다).
type RowOptions = { path?: string; gutter: number; columns: number; wrap?: boolean; unmodified: (count: number) => string; pick?: LinePick; gap?: GapOpen }

const mark = (line: DiffLine) => (line.kind === '+' ? '+' : line.kind === '-' ? '-' : ' ')
const lineNo = (line: DiffLine) => (line.kind === '-' ? line.oldNo : line.newNo)
// 줄바꿈된 줄의 이어지는 행은 번호 칸을 비운다(빈 줄 대신 공백: 끝의 빈 줄은 행으로 치지 않을 수 있다).
const numberText = (line: DiffLine, gutter: number, rows = 1) => `${String(lineNo(line)).padStart(gutter - 3)} ${mark(line)} ` + '\n '.repeat(rows - 1)

// 누를 수 있는 번호 칸: 줄마다 버튼 하나(색 있는 번호 글자). 막대 칸의 hover + 는 줄마다 요소가 둘 더 들어 스크롤이 무거워져 뺐다.
function pickGutter(els: Pick<Els, 'Box' | 'Text'>, pick: LinePick, lines: DiffLine[], key: string, gutter: number, color: string, heights: number[] | null) {
  const { Box, Text } = els
  const { Button } = pick
  return (
    <Box width={gutter} flexShrink={0} flexDirection="column">
      {lines.map((line, index) => {
        const row = pick.first + index
        const isPicked = pick.isPicked(row)
        return (
          <Button key={`${key}.p${index}`} plain onPress={() => pick.onPress(row)}>
            <Text color={isPicked ? pick.mark : color} inverse={isPicked}>
              {numberText(line, gutter, heights?.[index] ?? 1)}
            </Text>
          </Button>
        )
      })}
    </Box>
  )
}

// 덩어리 하나. key 는 패널 안에서 겹치지 않게 부르는 쪽이 준다. 높이는 늘 blockHeight 와 같다.
export function diffBlock(els: Pick<Els, 'Box' | 'Text' | 'Code'>, palette: DiffPalette, block: DiffBlock, key: string, options: RowOptions) {
  const { Box, Text, Code } = els
  if (block.kind === 'gap') {
    const { gap } = options
    return (
      <Box key={key} height={GAP_ROWS} flexDirection="column" justifyContent="center">
        {gap ? (
          <gap.Button key={`${key}.g`} plain onPress={() => gap.onPress(block)}>
            <Text color={palette.muted}>{options.unmodified(block.count)}</Text>
          </gap.Button>
        ) : (
          <Text color={palette.muted} wrap="truncate-end">
            {options.unmodified(block.count)}
          </Text>
        )}
      </Box>
    )
  }
  const { lines } = block
  const first = lines[0]
  if (!first) return <Box key={key} />
  const isAdd = first.kind === '+'
  const isDel = first.kind === '-'
  const bg = isAdd ? palette.addBg : isDel ? palette.delBg : undefined
  const numberColor = isAdd ? palette.addBar : isDel ? palette.delBar : palette.muted
  const room = textRoom(options.columns, options.gutter)
  const wrap = options.wrap ? wrapRoom(options.columns, options.gutter) : 0
  const heights = wrap > 0 ? wrappedHeights(lines, wrap) : null
  const height = heights ? heights.reduce((sum, rows) => sum + rows, 0) : lines.length
  const code = (text: string, codeKey: string) => <Code key={codeKey} source={codeSource(text)} path={options.path} wrap="truncate-end" />
  const body: ReturnType<typeof code>[] = []
  // 바뀐 단어(한 줄 덩어리): 앞·가운데·뒤 세 조각. 조각마다 폭을 정해야 앞 Code 가 남은 폭을 다 먹지 않는다. 앞부분이 칸을 넘기면 강조를 뺀다.
  // 줄바꿈된 줄은 조각이 행을 넘나들어 강조를 뺀다.
  const span = height === lines.length ? block.span : undefined
  const source = codeSource(first.text)
  const pre = span ? cellWidth(source.slice(0, span[0])) : 0
  const mid = span ? cellWidth(source.slice(span[0], span[1])) : 0
  if (span && mid > 0 && pre < room) {
    if (pre > 0) {
      body.push(
        <Box key={`${key}.a`} width={pre} flexShrink={0}>
          {code(source.slice(0, span[0]), `${key}.ac`)}
        </Box>,
      )
    }
    body.push(
      <Box key={`${key}.b`} width={Math.min(mid, room - pre)} flexShrink={0} backgroundColor={isAdd ? palette.addStrong : palette.delStrong}>
        {code(source.slice(span[0], span[1]), `${key}.bc`)}
      </Box>,
    )
    if (pre + mid < room && span[1] < source.length) body.push(code(source.slice(span[1]), `${key}.cc`))
  } else {
    // 빈 줄은 공백 하나로: Code 가 빈 줄을 접어 행이 모자라지 않게.
    // 줄바꿈은 나눈 조각을 줄처럼 잇는다: 한 Code 라 문법 색이 행을 넘어 이어진다.
    const text = (line: DiffLine) => (wrap > 0 ? wrapLine(codeSource(line.text), wrap).join('\n') : codeSource(line.text))
    body.push(code(lines.map(text).join('\n'), `${key}.c`))
  }
  return (
    <Box key={key} flexDirection="row" height={height} overflow="hidden" {...(bg ? { backgroundColor: bg } : {})}>
      {/* 막대는 칸 왼쪽 1/4 만(▎): 칸 전체를 칠하면 데스크탑의 가는 선보다 훨씬 굵어 시선을 끈다. 나머지는 줄 틴트가 비친다. */}
      <Box width={1} height={height} flexShrink={0}>
        {isAdd || isDel ? <Text color={isAdd ? palette.addBar : palette.delBar}>{Array(height).fill('▎').join('\n')}</Text> : null}
      </Box>
      {options.pick ? (
        pickGutter(els, options.pick, lines, key, options.gutter, numberColor, heights)
      ) : (
        <Box width={options.gutter} flexShrink={0}>
          <Text color={numberColor}>{lines.map((line, index) => numberText(line, options.gutter, heights?.[index] ?? 1)).join('\n')}</Text>
        </Box>
      )}
      {body}
    </Box>
  )
}
