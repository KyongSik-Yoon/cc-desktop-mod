import type { Elements } from 'claude-code'

import { sameValue } from './same'

// 긴 패널의 맨 위에 "끝으로", 맨 아래에 "처음으로" 버튼을 두고(사람의 End·Home 키와 같은 곳으로 간다),
// 오른쪽 끝 한 칸에 지금 보는 위치를 막대로 그린다(엔진은 패널 스크롤바를 그리지 않는다. 누를 수는 없다).
// 원본은 desk-look/hooks/jumps.tsx 이고 scripts/sync-shared.sh 가 형제 플러그인의 hooks/shared/ 로 복사한다.
// $ 는 쓰지 않는다: 스크롤하는 클로저($.ui.scroll)는 각 플러그인의 register.tsx 가 만들어 넘긴다.

type Els = Elements['terminal']

// 패널이 그리는 범위(ui.render 의 e 에서 쓰는 것만). 테스트 하네스처럼 창을 모르는 곳(scroll 없음)에서는 그대로 그린다.
export type PaneSite = { requestId: string; props: { scroll?: { offset: number; bodyRows: number }; bodyColumns?: number } }

// 버튼 문구와, 창을 옮기는 클로저($.ui.scroll 을 부르는 register.tsx 의 것)
export type Jumps = { toEnd: string; toStart: string; scroll: (to: 'start' | 'end') => void }

// 사람이 스크롤할 때 엔진이 알려 준 트리 높이(ui.scroll 의 contentRows)를 그때 그린 트리의 어림과 함께 둔다.
// 어림이 달라지면(내용이 바뀌면) 버리고 다시 어림한다. $.ui.scroll 은 ui.scroll 을 거치지 않는다(2.1.318).
// top 은 마지막으로 그린 트리 위에 더한 줄 수(jumpsTop).
const heights = new Map<string, { estimate: number; contentRows?: number; top?: number }>()

// 각 플러그인의 ui.scroll 훅이 부른다. 돌려주는 값은 마지막 어림이 엔진이 잰 높이와 같았는지(그린 적이 없으면 같다고 본다).
export function learnRows(requestId: string, contentRows: number): boolean {
  const known = heights.get(requestId)
  if (known) known.contentRows = contentRows
  const isExact = !known || known.estimate === contentRows
  const kept = trees.get(requestId)
  if (kept && !isExact) kept.isExact = false
  return isExact
}

// 버튼과 막대는 트리가 창보다 길 때만. 엔진은 트리 높이를 사람이 스크롤할 때만 알려 주므로 그리기 전에 어림한다.
// 어림이 몇 줄 틀려도 창 높이 언저리에서 버튼이 보이고 말고가 바뀌거나 막대 손잡이가 조금 어긋날 뿐이다.
// 렌더는 스크롤마다 새 창 위치(offset)로 다시 불리므로, 막대를 창 첫 줄에 절대 위치로 붙이면 창을 따라온다.
export function withJumps(els: Els, tree: unknown, e: PaneSite, jumps: Jumps) {
  const { Box, Button, Text } = els
  const { at, rows, isLong } = measure(tree, e)
  // 엔진이 세는 높이는 위 여백 줄과 "처음으로" 줄까지
  const estimate = isLong ? rows + 2 : rows
  let known = heights.get(e.requestId)
  if (known?.estimate !== estimate) heights.set(e.requestId, (known = { estimate }))
  known.top = isLong ? 1 : 0
  const total = Math.max(known.contentRows ?? estimate, at.offset + at.bodyRows)
  const bar = scrollBar(total, at.offset, at.bodyRows)
  // 버튼과 막대는 트리 뒤에 둔다: 입력칸 앞 요소가 생기거나 사라지면 입력칸이 포커스를 잃는다.
  // "끝으로"는 위 여백 한 줄에 절대 위치로 올린다. 막대는 오른쪽 끝 칸에 겹쳐 그린다: 여백을 두면 패널 폭에 맞춰 만든
  // 줄(Slack 날짜 구분선, 마크다운 표)이 한 칸 모자라 접힌다. 겹쳐 가리는 것은 그런 줄의 끝 한 칸이다.
  return (
    <Box flexDirection="column" paddingTop={isLong ? 1 : 0}>
      {tree as never}
      {isLong && (
        <Box key="pane-jump-start-row" justifyContent="flex-end" paddingRight={1}>
          <Button key="pane-jump-start" plain dimColor label={jumps.toStart} onPress={() => jumps.scroll('start')} />
        </Box>
      )}
      {isLong && (
        <Box key="pane-jump-end-row" position="absolute" top={0} right={1}>
          <Button key="pane-jump-end" plain dimColor label={jumps.toEnd} onPress={() => jumps.scroll('end')} />
        </Box>
      )}
      {isLong && (
        <Box key="pane-scroll-bar" position="absolute" top={at.offset} left={at.columns - 1} width={1} height={at.bodyRows} flexDirection="column">
          {bar.above > 0 && <Text color="subtle">{Array(bar.above).fill('│').join('\n')}</Text>}
          <Text color="inactive">{Array(bar.thumb).fill('█').join('\n')}</Text>
          {bar.below > 0 && <Text color="subtle">{Array(bar.below).fill('│').join('\n')}</Text>}
        </Box>
      )}
    </Box>
  )
}

// withJumps 가 트리 위에 더하는 줄 수: 창보다 긴 패널은 "끝으로" 줄 하나. 트리 안 위치를 창 위치(scroll.offset)와
// 견줄 때 더한다(diff 패널의 파일 머리 위치). 트리를 다시 재지 않고 그 패널에 마지막으로 그린 withJumps 의 값을 읽는다.
export function jumpsTop(requestId: string): number {
  return heights.get(requestId)?.top ?? 0
}

function measure(tree: unknown, e: PaneSite) {
  const at = { offset: e.props.scroll?.offset ?? 0, bodyRows: e.props.scroll?.bodyRows ?? 0, columns: e.props.bodyColumns ?? 80 }
  const rows = treeRows(tree, Math.max(1, at.columns))
  return { at, rows, isLong: at.bodyRows > 0 && rows > at.bodyRows }
}

// 막대: 손잡이 길이는 창이 트리에서 차지하는 몫, 위치는 창이 내려간 몫. 끝에 닿으면 손잡이도 바닥에.
export function scrollBar(total: number, offset: number, bodyRows: number): { above: number; thumb: number; below: number } {
  const thumb = Math.max(1, Math.min(bodyRows, Math.round((bodyRows * bodyRows) / Math.max(1, total))))
  const room = Math.max(0, bodyRows - thumb)
  const above = Math.round(room * Math.min(1, Math.max(0, offset) / Math.max(1, total - bodyRows)))
  return { above, thumb, below: room - above }
}

type Node = { type?: unknown; props?: Record<string, unknown>; children?: unknown }

const STEP: Record<string, number> = { xs: 1, sm: 1, md: 2, lg: 3, xl: 4 }

function space(value: unknown): number {
  return typeof value === 'number' ? Math.max(0, value) : typeof value === 'string' ? (STEP[value] ?? 0) : 0
}

// 한 축의 여백: 개별 값이 있으면 그것, 없으면 축 값, 없으면 전체 값.
function edge(props: Record<string, unknown>, kind: 'padding' | 'margin', side: 'Top' | 'Bottom' | 'Left' | 'Right'): number {
  const axis = side === 'Top' || side === 'Bottom' ? 'Y' : 'X'
  return space(props[`${kind}${side}`] ?? props[`${kind}${axis}`] ?? props[kind])
}

function childrenOf(node: Node): unknown[] {
  const raw = node.children ?? node.props?.children
  return (Array.isArray(raw) ? raw.flat(Infinity) : [raw]).filter(child => child !== null && child !== undefined && child !== false && child !== '')
}

// 터미널 칸 수: markdown.tsx 의 cellWidth 와 같아야 한다(sync-shared.sh --check 가 본다). desk-review 에는 markdown.tsx
// 복사본이 없어 가져오지 않고 같은 것을 둔다.
export function cellWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    const isWide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff)
    width += isWide ? 2 : 1
  }
  return width
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  return childrenOf(node as Node).map(textOf).join('')
}

function wrapped(text: string, columns: number, isWrapping: boolean): number {
  return text.split('\n').reduce((rows, line) => rows + (isWrapping ? wrapRows(line, Math.max(1, columns)) : 1), 0)
}

// 엔진 Code 는 낱말을 가리지 않고 칸이 차면 접는다.
function codeRows(source: string, columns: number): number {
  let rows = 0
  for (const line of source.split('\n')) {
    rows++
    if (cellWidth(line) <= columns) continue
    let used = 0
    for (const ch of line) {
      const cell = cellWidth(ch)
      if (used + cell > columns) {
        rows++
        used = 0
      }
      used += cell
    }
  }
  return rows
}

// 한 줄이 접혀 차지할 행 수: 엔진처럼 낱말 단위로 접고(빈칸은 줄 끝에 남는다), 폭보다 긴 낱말은 글자에서 자른다.
export function wrapRows(line: string, columns: number): number {
  if (cellWidth(line) <= columns) return 1
  let rows = 1
  let used = 0
  for (const [index, word] of line.split(' ').entries()) {
    if (index > 0) {
      if (used >= columns) {
        rows++
        used = 0
      }
      used++
    }
    const width = cellWidth(word)
    if (width > columns) {
      // 긴 낱말은 새 줄에서 시작하는 편이 줄이 적으면 새 줄에서, 아니면 남은 칸부터 채운다.
      const room = columns - used
      if (Math.floor((width - 1) / columns) < 1 + Math.floor((width - room - 1) / columns)) {
        rows++
        used = 0
      }
      for (const ch of word) {
        const cell = cellWidth(ch)
        if (used + cell > columns) {
          rows++
          used = 0
        }
        used += cell
      }
      continue
    }
    if (used + width > columns && used > 0 && width > 0) {
      rows++
      used = 0
    }
    used += width
  }
  return rows
}

// 창 둘레만 그리는 패널이 그릴 구간. 엔진은 굴릴 때마다 새 위치로 그리기 훅을 다시 부르므로(props.scroll) 위치를 따로
// 적지 않는다. 위치를 반 화면 단위로 끊어, 그 안에서 굴리는 동안은 구간이 같아 만든 트리를 다시 쓸 수 있다.
// [offset, offset + bodyRows) 는 그 구간 안 어디로 굴려도 보일 수 있는 줄, margin 은 그 위아래로 더 그려 둘 줄.
export type PaneSpan = { offset: number; bodyRows: number; margin: number }
export function paneSpan(scroll: { offset: number; bodyRows: number } | undefined): PaneSpan | null {
  if (!scroll || scroll.bodyRows <= 0) return null
  const half = Math.ceil(scroll.bodyRows / 2)
  return { offset: Math.floor(scroll.offset / half) * half, bodyRows: scroll.bodyRows + half, margin: half }
}

// 댓글을 쓰는 동안의 구간. 입력칸보다 앞에 있는 버튼이 바뀌면 엔진이 입력칸의 초점을 놓쳐, 이어 친 Enter 가 다른 버튼을
// 누른다. 그래서 창이 위아래로 반 화면 움직일 때까지는 앞서 정한 구간(held)을 그대로 둔다.
export function draftSpan(scroll: { offset: number; bodyRows: number } | undefined, held: PaneSpan | null): PaneSpan | null {
  if (!scroll || scroll.bodyRows <= 0) return null
  const half = Math.ceil(scroll.bodyRows / 2)
  const bodyRows = scroll.bodyRows + 2 * half
  if (held?.bodyRows === bodyRows && scroll.offset >= held.offset && scroll.offset <= held.offset + 2 * half) return held
  return { offset: scroll.offset - half, bodyRows, margin: half }
}

// 내용이 줄어 창이 끝을 넘으면 엔진은 다시 묻지 않고 창을 끝으로 깎는다. 그 자리를 미리 그리게 구간도 깎는다.
export const clampSpan = (offset: number, bodyRows: number, total: number) => Math.max(0, Math.min(offset, total - bodyRows))

// 트리가 차지할 줄 수 어림(Yoga 를 흉내 낸 대강): 세로 Box 는 자식 합과 간격, 가로 Box 는 가장 높은 자식,
// 높이가 정해진 Box 는 그 높이, 절대 위치·숨긴 Box 는 0, 글은 폭으로 나눠 접는다.
// keepRows 로 맡긴 덩어리는 같은 폭이면 다시 세지 않는다: 같은 트리를 굴릴 때마다 다시 내는 패널에서
// 줄바꿈 흉내가 휠 한 칸 비용의 큰 몫이었다. 트리는 만든 뒤 고치지 않으므로 값이 낡지 않는다.
const keptRows = new WeakMap<object, { columns: number; rows: number }>()
export function keepRows<T extends object>(node: T): T {
  keptRows.set(node, { columns: -1, rows: 0 })
  return node
}

export function treeRows(node: unknown, columns: number): number {
  const kept = node !== null && typeof node === 'object' ? keptRows.get(node) : undefined
  if (!kept) return countRows(node, columns)
  if (kept.columns !== columns) {
    kept.rows = countRows(node, columns)
    kept.columns = columns
  }
  return kept.rows
}

// 숨겼거나 절대 위치라 줄을 차지하지 않는 자식(간격도 세지 않는다).
function isOutOfFlow(node: unknown): boolean {
  const props = (node as Node)?.props
  return props?.display === 'none' || props?.position === 'absolute'
}

function countRows(node: unknown, columns: number): number {
  if (typeof node === 'string' || typeof node === 'number') return wrapped(String(node), columns, true)
  if (!node || typeof node !== 'object') return 0
  if (Array.isArray(node)) return node.reduce((sum: number, child) => sum + treeRows(child, columns), 0)
  const element = node as Node
  const props = element.props ?? {}
  if (props.display === 'none' || props.position === 'absolute') return 0
  const outer = edge(props, 'margin', 'Top') + edge(props, 'margin', 'Bottom')
  if (typeof props.height === 'number') return props.height + outer
  switch (element.type) {
    case 'Text':
    case 'Link':
      return outer + wrapped(textOf(element), columns, !String(props.wrap ?? 'wrap').startsWith('truncate'))
    case 'Button':
      return outer + 1
    case 'Input':
    case 'Image':
      return outer + (typeof props.rows === 'number' ? props.rows : 1)
    case 'Code':
      return outer + codeRows(String(props.source ?? ''), props.wrap === 'wrap' ? Math.max(1, columns) : Infinity)
    case 'Markdown':
      return outer + wrapped(String(props.text ?? ''), columns, true)
  }
  // 인용 테두리(quote)는 왼쪽 막대만 보이지만 자리는 다른 테두리처럼 네 변 모두 한 칸씩 쓴다(폭 57·71·73칸 실측).
  const border = props.borderStyle ? 2 : 0
  const own = typeof props.width === 'number' ? Math.min(props.width, columns) : columns
  const inner = Math.max(1, own - edge(props, 'padding', 'Left') - edge(props, 'padding', 'Right') - border)
  const kids = childrenOf(element).filter(child => !isOutOfFlow(child))
  const isRow = props.flexDirection === undefined || props.flexDirection === 'row' || props.flexDirection === 'row-reverse'
  const body = isRow
    ? kids.reduce((most: number, child) => Math.max(most, treeRows(child, inner)), 0)
    : kids.reduce((sum: number, child) => sum + treeRows(child, inner), 0) + space(props.rowGap ?? props.gap) * Math.max(0, kids.length - 1)
  return outer + border + edge(props, 'padding', 'Top') + edge(props, 'padding', 'Bottom') + body
}

// 패널마다 마지막으로 만든 트리. 엔진은 휠 한 칸마다 그리기 훅을 다시 부르고 트리를 통째로 다시 받아 재므로, 글이 많은 패널은
// 굴릴 때마다 모든 글을 새로 만들고 재느라 무거웠다(글 60개인 Slack 방이 문서 미리보기의 일곱 배). 그리는 데 쓰는 값
// (inputs)이 그대로면 만든 트리를 다시 쓰고, 그 트리에서 창 둘레만 남긴다.
// isExact 는 높이 어림이 엔진이 잰 것과 맞았는지(learnRows): 어긋나면 빈 상자가 진짜 글로 바뀔 때 글이 튀므로 다 그린다.
type KeptTree = { inputs: unknown[]; tree: JSX.Element; isExact: boolean; rows: number; columns: number; near?: { key: string; tree: JSX.Element } }
const trees = new Map<string, KeptTree>()

// inputs 에는 build 가 읽는 것을 모두 넣는다(atom 값, 모듈 변수, 폭, 언어). 빠뜨리면 옛 그림이 남는다.
// isAborted: 버려진 그리기의 $ 는 호출이 취소되므로, 그 $ 를 쥔 버튼이 든 트리는 남기지 않는다.
export function keptTree(requestId: string, inputs: unknown[], build: () => JSX.Element, isAborted: () => boolean): JSX.Element {
  const kept = trees.get(requestId)
  if (kept && sameValue(kept.inputs, inputs)) return kept.tree
  const tree = keepRows(build())
  // 어림이 어긋난 트리를 같은 높이로 다시 만들었으면(1분마다 "3분 전" 이 바뀔 때) 여전히 어긋난다.
  const isExact = !kept || kept.isExact || kept.rows !== treeRows(tree, kept.columns)
  if (isAborted()) trees.delete(requestId)
  else trees.set(requestId, { inputs, tree, isExact, rows: kept?.rows ?? 0, columns: kept?.columns ?? 80 })
  return tree
}

// keptTree 가 준 트리에서 창 둘레만 남긴 것. 창을 모르거나(테스트 하네스) 높이 어림이 어긋난 트리는 그대로.
export function nearTree(els: Els, e: PaneSite, tree: JSX.Element): JSX.Element {
  const kept = trees.get(e.requestId)
  const span = paneSpan(e.props.scroll)
  if (kept?.tree !== tree || !span) return tree
  const columns = Math.max(1, e.props.bodyColumns ?? 80)
  kept.columns = columns
  kept.rows = treeRows(tree, columns)
  if (!kept.isExact) return tree
  const top = jumpsTop(e.requestId)
  const key = [span.offset, span.bodyRows, top, columns].join()
  if (kept.near?.key !== key) {
    const from = clampSpan(span.offset - top, span.bodyRows, kept.rows)
    kept.near = { key, tree: keepRows(blankFar(els, tree, 0, columns, from - span.margin, from + span.bodyRows + span.margin) as JSX.Element) }
  }
  return kept.near.tree
}

// [from, to) 줄에 걸치지 않는 덩어리를 높이만 같은 빈 상자로 바꾼다(연달은 것은 하나로). at 은 이 트리의 첫 줄.
// 버튼과 입력칸은 멀어도 남긴다: 단축키는 그려진 버튼만 받고, 앞에 있는 버튼이 바뀌면 입력칸이 초점을 잃는다.
function blankFar(els: Els, node: unknown, at: number, columns: number, from: number, to: number): unknown {
  const { Box } = els
  const rows = treeRows(node, columns)
  if (rows === 0 || (at >= from && at + rows <= to)) return node
  const element = node as Node
  const props = element.props ?? {}
  if ((at >= to || at + rows <= from) && !holdsPress(node)) return <Box height={rows} flexShrink={0} />
  if (element.type !== 'Box' || props.flexDirection !== 'column' || props.borderStyle || typeof props.height === 'number') return node
  const inner = Math.max(1, (typeof props.width === 'number' ? Math.min(props.width, columns) : columns) - edge(props, 'padding', 'Left') - edge(props, 'padding', 'Right'))
  const gap = space(props.rowGap ?? props.gap)
  const kids: unknown[] = []
  let row = at + edge(props, 'margin', 'Top') + edge(props, 'padding', 'Top')
  let blank = 0
  const flush = () => {
    if (blank > 0) kids.push(<Box height={blank} flexShrink={0} />)
    blank = 0
  }
  for (const kid of childrenOf(element)) {
    if (isOutOfFlow(kid)) {
      kids.push(kid)
      continue
    }
    if (typeof kid === 'object' && kid !== null && !keptRows.has(kid)) keepRows(kid)
    const height = treeRows(kid, inner)
    if (height > 0 && (row >= to || row + height <= from) && !holdsPress(kid)) blank += height + (blank > 0 ? gap : 0)
    else {
      flush()
      kids.push(blankFar(els, kid, row, inner, from, to))
    }
    row += height + gap
  }
  flush()
  return element.children === undefined ? { ...element, props: { ...props, children: kids } } : { ...element, children: kids }
}

function holdsPress(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(holdsPress)
  if (!node || typeof node !== 'object') return false
  const { type } = node as Node
  return type === 'Button' || type === 'Input' || childrenOf(node as Node).some(holdsPress)
}
