import type { Elements, UiPressArgument } from 'claude-code'

import { renderDiagram } from './diagram'
import { clampSpan, treeRows, type PaneSpan } from './jumps'
import { Lexer, type Token } from './vendor/marked.js'

// 데스크톱 앱 산문 스타일로 마크다운을 Box/Text 트리로 그린다.
// 엔진의 Markdown 요소는 표·인용·코드 블록 모양을 바꿀 수 없어서 직접 그린다. 블록 나누기만 marked 에 맡긴다.

export type Palette = {
  text: string
  muted: string
  border: string
  code: string
  link: string
  // 인라인 코드 바탕. 터미널 배경을 알 때만 칠한다.
  codeBg?: string
  // 다이어그램 화살표 강조색.
  accent: string
}

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold' | 'italic' | 'strike'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }
  | { kind: 'image'; href: string; alt: string }

type Align = 'left' | 'center' | 'right'

export type Block =
  | { kind: 'heading'; level: number; text: string }
  // isRaw: HTML 블록. 태그도 줄바꿈도 쓴 그대로 보인다(엔진과 같다)
  | { kind: 'paragraph'; text: string; isRaw?: true }
  // indented: 펜스 없이 네 칸 들여 쓴 코드(명령 출력의 들여 쓴 줄도 이렇게 읽히니 마크다운 판정에는 넣지 않는다)
  | { kind: 'code'; language?: string; source: string; indented?: true }
  | { kind: 'table'; header: string[]; align: Align[]; rows: string[][] }
  // marker 는 번호 목록일 때 쓴 그대로의 번호(1. 2) 등). 글머리 목록은 그리는 쪽이 깊이마다 고른다.
  | { kind: 'list'; ordered: boolean; items: { marker: string; blocks: Block[] }[] }
  | { kind: 'quote'; blocks: Block[]; raw: string }
  | { kind: 'rule' }

// 한글·CJK·이모지는 터미널에서 두 칸이다.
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

// 폭이 터미널마다 갈릴 수 있는 글자(조합 이모지, 기호, 제어 글자). cellWidth 가 한 칸으로 셌어도 두 칸일 수 있다.
const UNSURE = /[^\x20-\x7e\u00a1-\u00ac\u00ae-\u02ff\u0370-\u04ff\u2010-\u2027\u2190-\u2193\u2500-\u257f\u3000-\u30ff\u3130-\u318f\u4e00-\u9fff\uac00-\ud7a3\uff01-\uff5e]/gu
const unsureCells = (text: string) => text.match(UNSURE)?.length ?? 0

// 이어진 글자 조각을 하나로 모은다.
function joined(parts: (string | JSX.Element)[]): (string | JSX.Element)[] {
  const out: (string | JSX.Element)[] = []
  for (const part of parts) {
    const last = out.at(-1)
    if (part === '') continue
    if (typeof part === 'string' && typeof last === 'string') out[out.length - 1] = last + part
    else out.push(part)
  }
  return out
}

const MARKDOWN_FENCE = /^(markdown|md)$/i

// 엔진 Code 는 빈 줄을 높이 0 으로 그려 빼먹는다. 빈 줄을 공백 한 칸으로 넘긴다.
// 끝 줄바꿈 뒤의 빈 줄은 줄이 아니므로 두고(명령 끝 \n 이 빈 행이 되지 않게), 통째로 빈 글은 한 칸으로.
export function codeSource(source: string): string {
  const text = source.replace(/\r\n?/g, '\n')
  return text === '' ? ' ' : text.replace(/^$(?=\n)/gm, ' ')
}
const BULLETS = ['•', '◦', '▪']
// 코드 블록 최소 폭(테두리 포함). copy 버튼(" ⧉ copy ", 오른쪽 2칸 띄움)과 둥근 모서리가 들어가고, 한 줄 명령이 너무 납작해 보이지 않게.
const CODE_MIN_WIDTH = 24
const COPY_LABEL = ' ⧉ copy '

// 블록도 인라인(parseInline)도 marked(엔진 바이너리에도 들어 있는 파서)의 Lexer 로 읽는다.
// breaks 는 채팅 글용: 문단 안의 줄바꿈을 그대로 둔다(GFM 의 breaks). 아니면 CommonMark 처럼 한 칸으로 잇는다.
// 목록이 많은 8 KB 글이 1.4ms 쯤 걸려 예전 손 파서(0.1ms)보다 느리다. 같은 글을 스크롤·다시 그리기마다 또 읽지 않게
// 최근에 쓴 결과를 둔다. 개수가 아니라 글 길이 합계로 자른다: 긴 대화 전체가 들어가고, 큰 미리보기 글 몇 개로 메모리가
// 커지지 않게. 꺼낼 때 맨 뒤로 옮겨 스트리밍 중 새로 들어오는 앞부분 글들이 화면에 보이는 글을 밀어내지 않게 한다.
// 블록은 그리는 쪽이 고치지 않으므로 나눠 써도 된다.
const parsed = new Map<string, { prose?: Block[]; chat?: Block[] }>()
const PARSED_CHARS = 4_000_000
const PARSED_KEEP = 1000
let parsedChars = 0

export function parseBlocks(markdown: string, breaks = false): Block[] {
  const entry = parsed.get(markdown) ?? {}
  if (parsed.delete(markdown)) parsedChars -= markdown.length
  // 인라인 토큰은 쓰지 않으니 블록 단계만 돈다(lex() 는 인라인까지 만들어 두 배쯤 느리다).
  const blocks = (entry[breaks ? 'chat' : 'prose'] ??= toBlocks(new Lexer({ gfm: true }).blockTokens(markdown.replace(/\r\n?/g, '\n')), breaks))
  parsed.set(markdown, entry)
  parsedChars += markdown.length
  for (const key of parsed.keys()) {
    if (parsed.size === 1 || (parsedChars <= PARSED_CHARS && parsed.size <= PARSED_KEEP)) break
    parsed.delete(key)
    parsedChars -= key.length
  }
  return blocks
}

// 채팅 글은 펜스 없이 붙여 넣은 코드가 많아 breaks 면 줄 앞 들여쓰기를 남긴다. 아니면 줄 끝의 빈칸 둘이나 \\ 만 줄을 바꾼다.
const HARD_BREAK = / {2,}$|(?<!\\)(?:\\\\)*\\$/
const joinLines = (text: string, breaks: boolean) => {
  const lines = text.split('\n')
  if (breaks) return lines.map(line => line.trimEnd()).join('\n')
  return lines.reduce((sum, line, index) => {
    const before = lines[index - 1]
    if (before === undefined) return line.trim()
    return HARD_BREAK.test(before) ? `${sum.replace(/\\$/, '')}\n${line.trim()}` : `${sum} ${line.trim()}`
  }, '')
}

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells: string[] = []
  let current = ''
  let inCode = false
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i++
    } else if (ch === '`') {
      inCode = !inCode
      current += ch
    } else if (ch === '|' && !inCode) {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

// 번호는 marked 가 다시 매기지 않고 글쓴이가 쓴 그대로 둔다.
// 블록과 목록 항목이 원문의 몇 번째 줄부터 몇 번째 줄까지인지(0부터, 끝 줄 포함). 블록 모양은 그대로 두고 옆에 적는다.
export type Lines = readonly [number, number]
const linesOf = new WeakMap<object, Lines>()
const newlines = (text: string) => text.split('\n').length - 1
const spanOf = (raw: string, line: number): Lines => {
  const from = line + newlines(/^\s*/.exec(raw)?.[0] ?? '')
  return [from, Math.max(from, line + newlines(raw.trimEnd()))]
}

const numberOf = (raw: string) => /^\s*(\d+[.)])/.exec(raw)?.[1] ?? ''

function toBlocks(tokens: Token[], breaks: boolean, line = 0): Block[] {
  const blocks: Block[] = []
  let next = line
  for (const token of tokens) {
    const start = next
    next += newlines(token.raw)
    const count = blocks.length
    switch (token.type) {
      case 'space':
      case 'checkbox':
        break
      case 'heading':
        blocks.push({ kind: 'heading', level: token.depth, text: token.text ?? '' })
        break
      case 'paragraph':
      case 'text':
        blocks.push({ kind: 'paragraph', text: joinLines(token.text ?? '', breaks) })
        break
      case 'code':
        blocks.push({
          kind: 'code',
          language: (token.lang ?? '').split(/\s/)[0] || undefined,
          source: token.text ?? '',
          ...(token.codeBlockStyle === 'indented' ? { indented: true as const } : {}),
        })
        break
      case 'hr':
        blocks.push({ kind: 'rule' })
        break
      case 'table': {
        // 칸은 원문에서 다시 나눈다: marked 는 백틱 안 | 에서도 나눠(`a|b`) 코드가 갈리고 뒤 칸이 사라진다.
        const [head = '', , ...rows] = token.raw.split('\n').filter((line: string) => line.trim() !== '')
        blocks.push({ kind: 'table', header: splitRow(head), align: token.align.map((align: Align | null) => align ?? 'left'), rows: rows.map(splitRow) })
        break
      }
      case 'blockquote':
        blocks.push({ kind: 'quote', blocks: toBlocks(token.tokens ?? [], breaks), raw: token.text ?? '' })
        break
      case 'list': {
        let itemLine = start
        blocks.push({
          kind: 'list',
          ordered: token.ordered === true,
          items: token.items.map((item: Token) => {
            const inner = toBlocks(item.tokens ?? [], breaks, itemLine)
            const span = spanOf(item.raw, itemLine)
            itemLine += newlines(item.raw)
            // 할 일 항목은 예전처럼 [ ]·[x] 를 글 앞에 둔다. 빈 줄이 낀 항목은 marked 가 이미 문단 글에 붙여 준다.
            const first = inner[0]
            if (item.tokens?.[0]?.type === 'checkbox' && first?.kind === 'paragraph') first.text = `${item.tokens[0].raw}${first.text}`
            const made = { marker: token.ordered ? numberOf(item.raw) : '', blocks: inner }
            linesOf.set(made, span)
            return made
          }),
        })
        break
      }
      case 'html':
        if (token.raw.trim() !== '') blocks.push({ kind: 'paragraph', text: token.raw.trim(), isRaw: true })
        break
      default:
        // 참조 정의([1]: 주소) 등: 원문을 문단으로. 인라인이 참조 링크를 모르니 정의라도 보이게.
        if (token.raw.trim() !== '') blocks.push({ kind: 'paragraph', text: joinLines(token.raw.trim(), breaks) })
    }
    const made = blocks[count]
    if (made) linesOf.set(made, spanOf(token.raw, start))
  }
  return blocks
}

// 댓글을 달 수 있는 덩어리: 제목·문단·목록 항목의 글·코드·표·인용. 표·코드·인용은 통째로 하나다.
const isNoted = (block: Block) => block.kind !== 'list' && block.kind !== 'rule'

// 문서의 덩어리마다 원문 줄 범위, 문서 순서로(front matter 는 빼되 줄 번호에는 센다).
export function noteLines(markdown: string): Lines[] {
  const { body } = splitFrontMatter(markdown)
  const skipped = headLines(markdown, body)
  const walk = (list: Block[]): Lines[] =>
    list.flatMap(block => {
      if (block.kind === 'list') return block.items.flatMap(item => walk(item.blocks))
      const at = isNoted(block) ? linesOf.get(block) : undefined
      return at ? [[at[0] + skipped, at[1] + skipped] as const] : []
    })
  return walk(parseBlocks(body))
}

const headLines = (markdown: string, body: string) => newlines(markdown.replace(/\r\n?/g, '\n')) - newlines(body.replace(/\r\n?/g, '\n'))

// 따옴표·괄호 안의 외톨이 \ 는 이스케이프가 아니라 글자다: "\" (\) [\]. 엔진(2.1.311)과 같은 조건으로,
// 여는 쪽이 글자·숫자에 붙었거나, 닫는 쪽 뒤에 글자가 이어지거나, 여는 쪽이 다른 토큰 바로 뒤면 이스케이프로 읽는다.
const WRAP_OPEN: Record<string, string> = { '"': '"', "'": "'", ')': '(', ']': '[', '}': '{', '>': '<' }
type Piece = { kind: 'text' | 'kept' | 'other'; raw: string }

function keepsBackslash(close: string, after: string, pieces: Piece[]): boolean {
  const open = WRAP_OPEN[close]
  const last = pieces.at(-1)
  if (open === undefined || last?.kind !== 'text' || !last.raw.endsWith(open)) return false
  if (/[\p{L}\p{N}].$/u.test(last.raw) || /^[\p{L}\p{N}\\*_`~]/u.test(after)) return false
  const before = pieces.at(-2)
  return last.raw !== open || before === undefined || before.kind === 'kept'
}

// 인라인 문법이 있을 만한 글인지. 대부분의 표 칸과 짧은 글에는 없어, 그런 글은 파서를 거치지 않는다.
const MARKED = /[\\`*_~[<@]|&#|https?:|www\./
const inlineLexer = new Lexer({ gfm: true })
// 최근에 읽은 글. 표는 칸마다 폭을 재고 그리느라 같은 글을 서너 번 읽고, 스트리밍은 조각마다 답변 전체를 다시 그린다.
const inlines = new Map<string, Inline[]>()
const INLINE_CHARS = 500_000
let inlineChars = 0

export function parseInline(text: string): Inline[] {
  if (!MARKED.test(text)) return text === '' ? [] : [{ kind: 'text', text }]
  const known = inlines.get(text)
  if (known) return known
  // 닫지 않은 <a> 가 다음 글까지 링크 안으로 치지 않게 되돌린다.
  inlineLexer.state.inLink = inlineLexer.state.inRawBlock = false
  const nodes = toInlines(inlineLexer.inlineTokens(text), false)
  inlines.set(text, nodes)
  inlineChars += text.length
  for (const old of inlines.keys()) {
    if (inlineChars <= INLINE_CHARS || inlines.size === 1) break
    inlines.delete(old)
    inlineChars -= old.length
  }
  return nodes
}

function toInlines(tokens: Token[], inLink: boolean): Inline[] {
  const out: Inline[] = []
  const pieces: Piece[] = []
  const say = (text: string) => {
    const last = out.at(-1)
    if (last?.kind === 'text') last.text += text
    else if (text !== '') out.push({ kind: 'text', text })
  }
  for (const [index, token] of tokens.entries()) {
    let kind: Piece['kind'] = 'other'
    const inner = (within = inLink) => toInlines(token.tokens ?? [], within)
    switch (token.type) {
      case 'escape': {
        const isKept = !inLink && keepsBackslash(token.raw.slice(1), tokens.slice(index + 1).map(item => item.raw).join(''), pieces)
        if (isKept) kind = 'kept'
        say(isKept ? token.raw : (token.text ?? ''))
        break
      }
      case 'codespan':
        out.push({ kind: 'code', text: token.text ?? '' })
        break
      case 'strong':
        out.push({ kind: 'bold', children: inner() })
        break
      case 'em':
        out.push({ kind: 'italic', children: inner() })
        break
      case 'del':
        // 물결 하나(약 ~20개 ~ 30개)는 지운 글이 아니라 글자다.
        if (token.raw.startsWith('~~')) out.push({ kind: 'strike', children: inner() })
        else say(token.raw)
        break
      case 'br':
        say('\n')
        break
      case 'link':
        out.push({ kind: 'link', href: token.href, children: inner(true) })
        break
      case 'image':
        out.push({ kind: 'image', href: token.href, alt: token.text ?? '' })
        break
      case 'text':
        kind = 'text'
        say(token.text ?? '')
        break
      default:
        say(token.raw)
    }
    pieces.push({ kind, raw: token.raw })
  }
  return out
}

// 엔진(2.1.335)이 답변에서 누를 수 있게 하는 파일 경로와 같은 규칙: 글에서는 / 가 든 경로(앞은 빈칸·괄호, 뒤는 빈칸·문장부호),
// 백틱 안에서는 통째로 경로인 것. / 없는 이름(NOTES.md)은 백틱 안에서만 보고, 있는 파일인지는 부르는 쪽(fileHref)이 가린다.
const PROSE_PATH = /(^|[\s(])(\/?[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z]{1,8})(?::(\d+))?(?=[\s).,;:!?]|$)/g
const CODE_PATH = /^(\/?[\w@.-]+(?:\/[\w@.-]+)*\.[A-Za-z]{1,8})(?::(\d+))?$/
const CODE_NAME = /`([\w@.-]+\.[A-Za-z]{1,8})(?::\d+)?`/g

// 백틱 안에 / 없이 적힌 파일 이름들. 있는 파일인지 미리 확인할 것.
export const codeNames = (markdown: string): string[] => (markdown.includes('`') ? [...new Set([...markdown.matchAll(CODE_NAME)].map(match => match[1] ?? ''))] : [])

// 엔진의 파일 보기를 여는 주소: 절대 경로와 #L줄(2.1.358 실측). 경로 글자는 조각마다 이스케이프한다.
export function fileUrl(cwd: string, path: string, line?: string): string {
  const full = path.startsWith('/') ? path : `${cwd.replace(/\/+$/, '')}/${path}`
  return `file://${full.split('/').map(encodeURIComponent).join('/')}${line ? `#L${line}` : ''}`
}

const isUrl = (text: string) => /^https?:\/\/\S+$/.test(text)

// 터미널에서 글자로만 적는 것(아니면 null). 엔진과 같다: 그림은 설명과 주소로, 메일은 누를 수 없는 주소로.
const plainOf = (node: Inline): string | null =>
  node.kind === 'text' || node.kind === 'code'
    ? node.text
    : node.kind === 'image'
      ? node.alt === '' ? node.href : `${node.alt} (${node.href})`
      : node.kind === 'link' && node.href.startsWith('mailto:') ? node.href.slice('mailto:'.length) : null

// 그려질 칸 수. 바탕을 칠한 인라인 코드는 앞뒤 공백 한 칸씩이 더 붙는다.
export function inlineWidth(nodes: Inline[], codePadding: number): number {
  return nodes.reduce((sum, node) => {
    const text = plainOf(node)
    return sum + (text !== null ? cellWidth(text) + (node.kind === 'code' ? codePadding * 2 : 0) : 'children' in node ? inlineWidth(node.children, codePadding) : 0)
  }, 0)
}

export function plainText(nodes: Inline[]): string {
  return nodes.map(node => plainOf(node) ?? ('children' in node ? plainText(node.children) : '')).join('')
}

// 표 열 너비: 자연 너비가 들어가면 그대로, 넘치면 좁은 열은 지키고 넓은 열부터 줄인다.
export function columnWidths(natural: number[], room: number, fill = false): number[] {
  const padding = 2
  const total = natural.reduce((sum, width) => sum + width + padding, 0)
  if (total <= room) {
    if (!fill) return natural
    const content = natural.reduce((sum, width) => sum + width, 0)
    const extra = room - total
    const grown = natural.map(width => width + Math.floor((extra * width) / Math.max(1, content)))
    const last = grown.length - 1
    grown[last] = (grown[last] ?? 0) + room - grown.reduce((sum, width) => sum + width + padding, 0)
    return grown
  }
  let budget = Math.max(natural.length * (4 + padding), room) - natural.length * padding
  const widths = natural.map(() => 0)
  let open = natural.map((_, index) => index)
  while (open.length > 0) {
    const share = Math.floor(budget / open.length)
    const fits = open.filter(index => (natural[index] ?? 0) <= share)
    if (fits.length === 0) {
      open.forEach((index, n) => (widths[index] = Math.max(4, share + (n < budget - share * open.length ? 1 : 0))))
      break
    }
    for (const index of fits) {
      widths[index] = natural[index] ?? 0
      budget -= natural[index] ?? 0
    }
    open = open.filter(index => !fits.includes(index))
  }
  return widths
}

type Els = Elements['terminal']

export const ALERT = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/i

export const ALERTS: Record<string, { title: string; color: string }> = {
  NOTE: { title: 'ⓘ Note', color: 'suggestion' },
  TIP: { title: '✓ Tip', color: 'success' },
  IMPORTANT: { title: '! Important', color: 'claude' },
  WARNING: { title: '⚠ Warning', color: 'warning' },
  CAUTION: { title: '✕ Caution', color: 'error' },
}

// GitHub 알림(> [!NOTE] 등)이면 제목·색과 첫 줄을 뺀 글.
function alertOf(block: Extract<Block, { kind: 'quote' }>): { title: string; color: string; body: string } | null {
  const mark = ALERT.exec(block.raw)
  const style = mark ? ALERTS[(mark[1] ?? '').toUpperCase()] : undefined
  return mark && style ? { ...style, body: block.raw.slice(mark[0].length) } : null
}

// 파일 맨 앞의 YAML front matter(--- … ---)를 떼어 낸다. 키: 값 줄만 모으고, 닫는 줄이 없으면 본문 그대로.
export function splitFrontMatter(markdown: string): { fields: [string, string][]; body: string } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return { fields: [], body: markdown }
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line))
  if (end < 0) return { fields: [], body: markdown }
  const fields = lines
    .slice(1, end)
    .map(line => /^([^\s:#][^:]*):\s*(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(match => [match[1] ?? '', (match[2] ?? '').replace(/^(["'])(.*)\1$/, '$2')] as [string, string])
  return { fields, body: lines.slice(end + 1).join('\n') }
}

// onCopy 가 있으면 코드 블록 오른쪽 위 모서리 옆에 늘 흐린 "⧉ copy" 버튼을 단다(hover 는 포인터가 있어야 해서 키보드·폰에선 못 본다).
// document 는 파일 한 편을 읽는 패널용: 제목 단계를 색·밑줄로 나누고 front matter 를 흐린 머리로 접는다.
// breaks: 한 줄 바꿈도 줄을 바꾼다. 정하지 않으면 엔진처럼 대화의 글은 바꾸고, 문서(document)는 CommonMark 대로 잇는다. cards 는 좁은 패널용: 낱말이 잘릴 만큼 칸이 좁아지는 표를 행마다 카드로.
// notes 는 document 에서만, marginTop 은 document 가 아닐 때만 쓴다.
// fileHref 는 글 속 파일 경로를 누르면 열 주소(null 이면 글자 그대로). 없으면 경로를 찾지 않는다.
export type MarkdownOptions = { marginTop?: number; fileHref?: (path: string, line?: string) => string | null; onCopy?: (source: string, press: UiPressArgument) => void; document?: boolean; breaks?: boolean; cards?: boolean; notes?: MarkdownNotes }

// 그려진 문서에 줄 댓글: 덩어리마다 왼쪽 여백(NOTE_GUTTER 칸)에 mark 를(고른 것이 아니면 포인터를 올린 동안만), 덩어리 바로 밑에 below 의 행들을 문서 폭으로 둔다.
// lines 는 문서 원문의 줄 범위, width 는 문서가 실제로 받는 폭. below 가 있는 덩어리는 창 밖이어도 그린다(쓰던 입력칸이 사라지지 않게).
export const NOTE_GUTTER = 3
export type MarkdownNotes = { width: number; mark: (lines: Lines) => { node: JSX.Element; isPicked: boolean }; below: (lines: Lines) => { height: number; node: JSX.Element }[]; view?: MarkdownView }

// 보이는 곳만 그리기: 엔진은 휠 한 칸마다 트리를 통째로 다시 받아 재고 그려서, 긴 문서는 줄 수만큼 비용이 는다.
// 창에서 위아래로 margin 줄 안에 드는 덩어리만 그리고, 나머지 연달은 덩어리는 높이만 같은 빈 상자 하나로 둔다.
// 높이는 처음 한 번 그려 어림하고(treeRows) heights 에 둔다. top 은 문서 첫 줄의 트리 안 행.
export type MarkdownView = PaneSpan & { top: number; heights: Map<string, number> }

export function renderMarkdown(markdown: string, els: Els, colors: Palette, columns: number, options: MarkdownOptions = {}) {
  const { Box, Text, Code, Link, Button } = els
  const codePadding = colors.codeBg ? 1 : 0
  const breaks = options.breaks ?? !options.document

  const fileHref = options.fileHref
  // 글 속 경로마다 Link 로 나눈다. 대부분의 글에는 경로가 없으니 / 가 없으면 그대로 둔다.
  const withPaths = (text: string): string | (string | JSX.Element)[] => {
    if (!fileHref || !text.includes('/')) return text
    const out: (string | JSX.Element)[] = []
    let from = 0
    for (const match of text.matchAll(PROSE_PATH)) {
      const [whole, before = '', path = '', line] = match
      const href = fileHref(path, line)
      if (href === null) continue
      const at = match.index + before.length
      if (at > from) out.push(text.slice(from, at))
      from = match.index + whole.length
      out.push(<Link href={href}>{text.slice(at, from)}</Link>)
    }
    if (from === 0) return text
    if (from < text.length) out.push(text.slice(from))
    return out
  }
  const codeHref = (text: string): string | null => {
    const match = fileHref && CODE_PATH.exec(text)
    return match ? fileHref(match[1] ?? '', match[2]) : null
  }

  const inline = (nodes: Inline[], key: string, inLink = false): (string | JSX.Element)[] =>
    nodes.flatMap((node, index): string | JSX.Element | (string | JSX.Element)[] => {
      const k = `${key}.${index}`
      switch (node.kind) {
        case 'text':
          return inLink ? node.text : withPaths(node.text)
        case 'image':
          return plainOf(node) ?? ''
        case 'code': {
          // 백틱 안 주소도 누를 수 있게(엔진 Markdown 처럼).
          // 글자는 바탕이 있든 없든 code 색(테마 강조색). 본문색이면 회색 칩만 남아 화면 전체가 단색으로 보였다.
          const path = inLink ? null : codeHref(node.text)
          const text = isUrl(node.text) ? <Link href={node.text}>{node.text}</Link> : path !== null ? <Link href={path}>{node.text}</Link> : node.text
          return colors.codeBg ? (
            <Text color={colors.code} backgroundColor={colors.codeBg}>
              {' '}
              {text}{' '}
            </Text>
          ) : (
            <Text color={colors.code}>{text}</Text>
          )
        }
        case 'bold':
          return <Text weight="semibold">{inline(node.children, k, inLink)}</Text>
        case 'italic':
          return <Text italic>{inline(node.children, k, inLink)}</Text>
        case 'strike':
          return <Text strikethrough>{inline(node.children, k, inLink)}</Text>
        case 'link':
          if (node.href.startsWith('mailto:')) return plainOf(node) ?? ''
          return (
            <Text color={colors.link} underline>
              <Link href={node.href}>{inline(node.children, k, true)}</Link>
            </Text>
          )
      }
    })

  const prose = (text: string, key: string, props: Record<string, unknown> = {}) => (
    <Text color={colors.text} {...props}>
      {inline(parseInline(text), key)}
    </Text>
  )

  // 덩어리들을 세로로 쌓은 상자. 띄우기는 자식마다 상자로 감싸지 않고 부모의 rowGap 으로 준다: 대화를 굴리면 엔진이 화면
  // 가장자리의 답변마다 트리를 통째로 다시 받아 재므로, 요소 수가 곧 굴리기 비용이다. 더 띄울 덩어리만 상자로 감싼다.
  type Spaced = { gap: number; node: JSX.Element }
  const stack = (list: Spaced[], props: Record<string, unknown> = {}, floating?: JSX.Element) => {
    const base = list.length > 1 ? Math.min(...list.slice(1).map(item => item.gap)) : 0
    return (
      <Box flexDirection="column" {...(base > 0 ? { rowGap: base } : {})} {...props}>
        {floating}
        {list.map(({ gap, node }, index) =>
          index === 0 || gap === base ? (
            node
          ) : (
            <Box marginTop={gap - base} flexDirection="column">
              {node}
            </Box>
          ),
        )}
      </Box>
    )
  }

  const table = (block: Extract<Block, { kind: 'table' }>, key: string, room: number) => {
    const count = Math.max(block.header.length, ...block.rows.map(row => row.length))
    // 칸마다 한 번만 읽고 잰다.
    const grid = [block.header, ...block.rows].map(row =>
      Array.from({ length: count }, (_, index) => {
        const nodes = parseInline(row[index] ?? '')
        return { nodes, width: inlineWidth(nodes, codePadding) }
      }),
    )
    const natural = Array.from({ length: count }, (_, index) => Math.max(1, ...grid.map(row => row[index]?.width ?? 0)))
    // 데스크톱 메시지 열처럼 폭을 채우되, 아주 넓은 터미널에서 늘어지지 않게 100칸에서 멈춘다.
    const widths = columnWidths(natural, Math.min(room, 100) - 2, true)
    // cards: 칸이 그 칸의 가장 긴 낱말보다 좁아지면 낱말이 쪼개져 못 읽으니 행마다 카드로 그린다.
    if (options.cards) {
      const longest = Array.from({ length: count }, (_, index) => Math.max(0, ...grid.flatMap(row => plainText(row[index]?.nodes ?? []).split(/\s+/).map(cellWidth))))
      if (widths.some((width, index) => width < (longest[index] ?? 0))) return cards(block, key, room)
    }
    const inner = widths.reduce((sum, width) => sum + width + 2, 0)
    type Cells = (typeof grid)[number]
    const wraps = (cells: Cells) => widths.some((width, index) => (cells[index]?.width ?? 0) > width)
    const row = (cells: Cells, rowKey: string, isHeader: boolean) => {
      const weight = isHeader ? { weight: 'semibold' as const } : {}
      // 칸이 모두 한 줄에 들고 폭이 확실한 글자뿐이면 행을 빈칸으로 맞춘 글 한 줄로 그린다(칸마다 상자와 글이면 요소가 행 × 열 × 2).
      if (!wraps(cells) && !cells.some(cell => unsureCells(plainText(cell.nodes)) > 0)) {
        return (
          <Text color={colors.text} wrap="truncate-end" {...weight}>
            {joined(
              widths.flatMap((width, index) => {
                const { nodes, width: taken } = cells[index] ?? { nodes: [], width: 0 }
                const free = width - taken
                const left = block.align[index] === 'right' ? free : block.align[index] === 'center' ? Math.floor(free / 2) : 0
                return [' '.repeat(left + 1), ...inline(nodes, `${rowKey}.${index}`), ' '.repeat(free - left + 1)]
              }),
            )}
          </Text>
        )
      }
      return (
        <Box flexDirection="row">
          {widths.map((width, index) => (
            <Box width={width + 2} paddingX={1} justifyContent={block.align[index] === 'right' ? 'flex-end' : block.align[index] === 'center' ? 'center' : 'flex-start'}>
              <Text color={colors.text} {...weight}>
                {inline(cells[index]?.nodes ?? [], `${rowKey}.${index}`)}
              </Text>
            </Box>
          ))}
        </Box>
      )
    }
    const rule = (char: string) => <Text color={colors.border}>{char.repeat(inner)}</Text>
    const [head = [], ...body] = grid
    // 행 사이 줄은 접히는 행이 있을 때만, 점선으로 긋는다. 한 줄짜리 행뿐이면 줄 없이도 행이 갈리고, 줄마다 그으면 표 높이가 두 배가 된다.
    const isRuled = body.some(wraps)

    return (
      <Box flexDirection="column" alignSelf="flex-start" borderStyle="round" borderColor={colors.border}>
        {row(head, `${key}.h`, true)}
        {rule('─')}
        {body.flatMap((cells, index) => [...(isRuled && index > 0 ? [rule('┈')] : []), row(cells, `${key}.${index}`, false)])}
      </Box>
    )
  }

  // 카드: 첫 칸을 제목으로, 나머지는 "머리  값" 줄로. 머리 폭은 가장 긴 머리에 맞추되 폭의 1/3 을 넘지 않는다.
  const cards = (block: Extract<Block, { kind: 'table' }>, key: string, room: number) => {
    const labels = block.header.slice(1)
    const labelWidth = Math.min(Math.floor(room / 3), Math.max(0, ...labels.map(label => inlineWidth(parseInline(label), codePadding))))
    return (
      <Box flexDirection="column">
        {block.rows.map((row, index) => (
          <Box marginTop={index === 0 ? 0 : 1} flexDirection="column">
            {prose(row[0] ?? '', `${key}.${index}.t`, { weight: 'semibold' })}
            {labels.map((label, n) =>
              (row[n + 1] ?? '') === '' ? null : (
                <Box flexDirection="row" paddingLeft={2} columnGap={2}>
                  <Box width={labelWidth} flexShrink={0}>
                    {prose(label, `${key}.${index}.${n}.l`, { color: colors.muted })}
                  </Box>
                  {prose(row[n + 1] ?? '', `${key}.${index}.${n}`)}
                </Box>
              ),
            )}
          </Box>
        ))}
      </Box>
    )
  }

  const blocks = (list: Block[], key: string, room: number, tone?: string, depth = 0): Spaced[] =>
    list.map((block, index) => ({ gap: gapOf(list, index, tone, depth), node: drawBlock(block, `${key}.${index}`, room, tone, depth) }))

  // 덩어리 위에 비울 줄. 목록 항목 안에서 글 바로 뒤 코드 블록은 붙인다: 테두리가 이미 띄우고, 블록 뒤 다음 항목도 붙으니 위아래가 같아진다.
  // 하위 목록도 글 바로 밑에 붙인다. 문서의 제목은 한 줄 더 띄워 절이 갈리게 한다.
  // 막대만 보이는 인용은 엔진이 위아래 테두리 자리를 빈 줄로 남기니, 그 줄이 곧 간격이다.
  const isBar = (block: Block | undefined) => block?.kind === 'quote' && alertOf(block) === null
  const gapOf = (list: Block[], index: number, tone: string | undefined, depth: number): number => {
    const kind = list[index]?.kind
    if (index === 0) return 0
    if (depth > 0 && (kind === 'code' || kind === 'list') && list[index - 1]?.kind === 'paragraph') return 0
    const gap = kind === 'heading' && options.document && !tone ? 2 : 1
    return isBar(list[index]) || isBar(list[index - 1]) ? gap - 1 : gap
  }

  // 항목이 모두 한 줄에 드는 목록(하위 목록까지)은 글 하나로 그린다. 항목마다 상자 셋과 글 둘이던 것이다.
  // 접히는 항목은 접힌 줄을 글머리 뒤에 맞춰야 하고 글 말고 다른 덩어리는 글로 못 그리니, 그런 항목이면 null.
  const itemLines = (item: Extract<Block, { kind: 'list' }>['items'][number], marker: string, key: string, room: number, tone: string | undefined, depth: number, indent: number): (string | JSX.Element)[] | null => {
    const lead = [' '.repeat(indent), <Text color={colors.muted}>{`${marker} `}</Text>]
    const [first, ...rest] = item.blocks
    if (first === undefined) return lead
    if (first.kind !== 'paragraph' || first.isRaw || rest.some(block => block.kind !== 'list')) return null
    const nodes = parseInline(first.text)
    const plain = plainText(nodes)
    const left = indent + cellWidth(marker) + 1
    if (/[\x00-\x1f]/.test(plain) || left + inlineWidth(nodes, codePadding) + unsureCells(plain) > room) return null
    const out = [...lead, ...inline(nodes, `${key}.0`)]
    for (const [index, block] of rest.entries()) {
      if (block.kind !== 'list') return null
      const below = listLines(block, `${key}.${index + 1}`, room, tone, depth + 1, left)
      if (below === null) return null
      out.push('\n', ...below)
    }
    return out
  }
  const markerOf = (block: Extract<Block, { kind: 'list' }>, n: number, depth: number) => (block.ordered ? (block.items[n]?.marker ?? '') : (BULLETS[depth % BULLETS.length] ?? '•'))
  const listLines = (block: Extract<Block, { kind: 'list' }>, key: string, room: number, tone: string | undefined, depth: number, indent: number): (string | JSX.Element)[] | null => {
    const out: (string | JSX.Element)[] = []
    for (const [n, item] of block.items.entries()) {
      const lines = itemLines(item, markerOf(block, n, depth), `${key}.${n}`, room, tone, depth, indent)
      if (lines === null) return null
      if (n > 0) out.push('\n')
      out.push(...lines)
    }
    return out
  }

  const drawBlock = (block: Block, k: string, room: number, tone: string | undefined, depth: number): JSX.Element => {
    const toned = tone ? { color: tone } : {}
    switch (block.kind) {
      case 'heading':
        // 문서: H1 은 강조색, H1·H2 는 아래에 가로줄.
        if (options.document && !tone) {
          const title = prose(block.text, k, { weight: 'semibold', ...(block.level === 1 ? { color: colors.accent } : {}) })
          if (block.level > 2) return title
          return (
            <Box flexDirection="column">
              {title}
              <Text color={colors.border}>{'─'.repeat(Math.max(4, Math.min(room, 100)))}</Text>
            </Box>
          )
        }
        return prose(block.text, k, { weight: 'semibold', ...toned })
      case 'paragraph':
        return block.isRaw ? <Text color={tone ?? colors.text}>{block.text}</Text> : prose(block.text, k, toned)
      case 'rule':
        return <Text color={colors.border}>{'─'.repeat(Math.max(4, Math.min(room, 80)))}</Text>
      // mermaid 는 박스 문자 그림으로 그린다(lovely-mermaid). 폭이 모자라거나 못 그리는 문법이면 코드 블록으로.
      case 'code':
        if (block.language === 'mermaid') {
          const diagram = renderDiagram(block.source)
          if (diagram !== null && diagram.width + 6 <= room) {
            const tone = { border: colors.muted, line: colors.muted, arrow: colors.accent, label: colors.muted, text: colors.text }
            return (
              <Box flexDirection="column" alignSelf="flex-start" borderStyle="round" borderColor={colors.border} paddingX={2} paddingY={1}>
                {diagram.rows.map(row => (
                  <Text wrap="truncate-end">
                    {row.length === 0
                      ? ' '
                      : row.map(seg =>
                          seg.href ? (
                            <Text color={colors.link} underline>
                              <Link href={seg.href}>{seg.text}</Link>
                            </Text>
                          ) : (
                            <Text color={tone[seg.kind]} italic={seg.kind === 'label'}>
                              {seg.text}
                            </Text>
                          ),
                        )}
                  </Text>
                ))}
              </Box>
            )
          }
        }
        {
          // markdown 펜스(이슈·MR 초안 등)는 올라갈 모습으로 그린다. 원문은 copy 로.
          // 데스크톱처럼 내용 폭에 맞춘다: 가장 긴 줄 + 테두리·여백 4칸, 최소 폭, 화면 폭(복사 버튼 자리를 뺀)이 상한.
          // 내용 폭을 Yoga 에 맡기면(alignSelf 만) 엔진 Code 가 80칸쯤에서 접어 재므로 직접 센다(엔진 Box 는 maxWidth 를 받지 않는다).
          // markdown 펜스는 그린 모양(표·안쪽 코드 블록 테두리)이 원문 줄 폭과 달라, 버튼과 나란할 때만 상한 폭으로 늘린다.
          const onCopy = options.onCopy
          const limit = room - (onCopy ? COPY_LABEL.length : 0)
          const width = MARKDOWN_FENCE.test(block.language ?? '')
            ? onCopy
              ? limit
              : undefined
            : Math.min(limit, Math.max(CODE_MIN_WIDTH, Math.max(0, ...block.source.split('\n').map(cellWidth)) + 4))
          const box = { alignSelf: 'flex-start', borderStyle: 'round', borderColor: colors.border, paddingX: 1, ...(width === undefined ? {} : { width }) } as const
          // 톤을 넘겨 인용 안이면 흐리게, 문서 모드여도 바깥 문서의 절 모양(강조색·밑줄)을 쓰지 않게 한다.
          const code = MARKDOWN_FENCE.test(block.language ?? '') ? (
            stack(blocks(parseBlocks(block.source, breaks), k, (width ?? room) - 4, tone ?? colors.text), box)
          ) : (
            <Box flexDirection="column" {...box}>
              <Code source={codeSource(block.source)} language={block.language} wrap="wrap" />
            </Box>
          )
          if (!onCopy) return code
          // 버튼은 흐름 안, 상자 오른쪽 위 모서리 옆(데스크톱도 오른쪽에 버튼 자리를 비워 둔다). 위 테두리에 절대 위치로 얹으면
          // 대화를 굴려 테두리가 화면 위로 나갈 때 엔진이 버튼을 첫 보이는 줄의 코드 위에 겹쳐 그린다(2.1.322 실측).
          return (
            <Box key={`code${k}`} flexDirection="row" alignItems="flex-start">
              {code}
              <Button key={`copy${k}`} plain dimColor label={COPY_LABEL} onPress={press => onCopy(block.source, press)} />
            </Box>
          )
        }
      case 'table':
        return table(block, k, room)
      case 'quote':
        // GitHub 알림(> [!NOTE] 등): 종류 색 테두리 + 제목 줄.
        {
          const alert = alertOf(block)
          if (alert) {
            return (
              <Box flexDirection="column" borderStyle="round" borderColor={alert.color} paddingX={1}>
                <Text color={alert.color} weight="semibold">
                  {alert.title}
                </Text>
                {stack(blocks(parseBlocks(alert.body, breaks), k, room - 4))}
              </Box>
            )
          }
        }
        return stack(blocks(block.blocks, k, room - 2, colors.muted), { borderStyle: 'quote', borderColor: colors.border, paddingLeft: 1 })
      // 글머리는 깊이마다 •◦▪. 이어진 한 줄 항목들은 글 하나로 모은다.
      case 'list': {
        const out: JSX.Element[] = []
        let lines: (string | JSX.Element)[] = []
        const flush = () => {
          if (lines.length > 0) out.push(<Text color={tone ?? colors.text}>{joined(lines)}</Text>)
          lines = []
        }
        block.items.forEach((item, n) => {
          const marker = markerOf(block, n, depth)
          const flat = itemLines(item, marker, `${k}.${n}`, room, tone, depth, 0)
          if (flat) {
            lines.push(...(lines.length > 0 ? ['\n'] : []), ...flat)
            return
          }
          flush()
          const width = cellWidth(marker) + 1
          // 글머리는 띄워 두고 본문은 왼쪽 여백만 준다(room 어림값에 기대지 않고 부모 폭을 그대로 쓴다).
          out.push(
            stack(
              blocks(item.blocks, `${k}.${n}`, room - width, tone, depth + 1),
              { paddingLeft: width },
              <Box position="absolute" top={0} left={0}>
                <Text color={colors.muted}>{marker}</Text>
              </Box>,
            ),
          )
        })
        flush()
        return out.length === 1 && out[0] ? out[0] : <Box flexDirection="column">{out}</Box>
      }
    }
  }

  // 댓글을 다는 문서는 덩어리를 한 줄로 늘어놓는다: 목록 항목도 상자를 겹치지 않고 들여쓴 만큼 왼쪽을 비운 덩어리가 된다.
  // 그래야 항목 밑 입력칸이 문서 폭을 다 쓰고(엔진은 칸 글을 패널 폭으로 접는다), 목록 안에서도 보이는 덩어리만 그릴 수 있다.
  // 문서 왼쪽 끝에 떠 있는 상자(position absolute)로 두면 굴릴 때 엔진이 그 글자를 다른 줄 위에 남긴다(2.1.354 실측).
  type Piece = { key: string; block: Block | undefined; indent: number; lead: string; gap: number; above: number; draw: () => JSX.Element }
  const flat = (list: Block[], key: string, room: number, depth: number, indent: number): Piece[] =>
    list.flatMap((block, index): Piece[] => {
      const k = `${key}.${index}`
      const above = gapOf(list, index, undefined, depth)
      if (block.kind !== 'list') return [{ key: k, block, indent, lead: '', gap: 0, above, draw: () => drawBlock(block, k, room, undefined, depth) }]
      return block.items.flatMap((item, n) => {
        const marker = markerOf(block, n, depth)
        const width = cellWidth(marker) + 1
        const inner = flat(item.blocks, `${k}.${n}`, room - width, depth + 1, indent + width)
        const [first = { key: `${k}.${n}`, block: undefined, indent: indent + width, lead: '', gap: 0, above: 0, draw: () => <Text> </Text> }, ...rest] = inner
        // 항목이 바로 하위 목록으로 시작하면(- - 글) 글머리 둘이 한 줄에 선다.
        const lead = `${marker} ${first.lead}`
        return [{ ...first, lead, gap: first.gap + (n === 0 ? above : 0) }, ...rest]
      })
    })

  const annotated = (notes: MarkdownNotes, pieces: Piece[], skipped: number, top: number): JSX.Element[] => {
    const { view, width } = notes
    const out: JSX.Element[] = []
    let row = top
    let blank = 0
    const draw = (piece: Piece, lines: Lines | undefined) => {
      const left = NOTE_GUTTER + piece.indent
      // 요소 수가 곧 스크롤 비용이라 상자는 꼭 필요한 곳에만 둔다. mark 는 NOTE_GUTTER 칸을 채운다.
      // 자리는 줄 상자의 안쪽 여백이 지키고, mark 상자는 제 폭만큼 왼쪽으로 당겨 나고 들어도 글이 밀리지 않는다.
      // 줄 상자의 key 는 hover 범위다: 포인터가 그 덩어리 위에 있을 때 엔진이 훅 없이 mark 를 보인다.
      const mark = lines && notes.mark(lines)
      return (
        <Box key={`row-${piece.key}`} marginTop={piece.gap} paddingLeft={NOTE_GUTTER} flexDirection="row">
          {mark && (
            <Box marginLeft={-NOTE_GUTTER} marginTop={piece.above} flexShrink={0} {...(mark.isPicked ? {} : { display: 'none', hover: { display: 'flex' } })}>
              {mark.node}
            </Box>
          )}
          {piece.indent > 0 && <Text color={colors.muted}>{' '.repeat(Math.max(0, piece.indent - cellWidth(piece.lead))) + piece.lead}</Text>}
          <Box width={width - left} marginTop={piece.above} flexShrink={0} flexDirection="column">
            {piece.draw()}
          </Box>
        </Box>
      )
    }
    const rows = pieces.map(piece => {
      const at = piece.block && isNoted(piece.block) ? linesOf.get(piece.block) : undefined
      const lines = at && ([at[0] + skipped, at[1] + skipped] as const)
      let node: JSX.Element | undefined
      let height = 0
      if (view) {
        const known = view.heights.get(piece.key)
        height = known ?? treeRows((node = draw(piece, lines)), width)
        if (known === undefined) view.heights.set(piece.key, height)
      }
      return { piece, lines, height, node, below: lines ? notes.below(lines) : [] }
    })
    const total = rows.reduce((sum, { height, below }) => sum + height + below.reduce((more, note) => more + note.height, 0), top)
    const from = view ? clampSpan(view.offset, view.bodyRows, total) : 0
    for (const { piece, lines, height, node, below } of rows) {
      const isNear = !view || (row + height > from - view.margin && row < from + view.bodyRows + view.margin)
      if (isNear || below.length > 0) {
        if (blank > 0) out.push(<Box height={blank} flexShrink={0} />)
        blank = 0
        out.push(node ?? draw(piece, lines))
      } else blank += height
      row += height
      for (const note of below) {
        out.push(
          <Box height={note.height} flexShrink={0} flexDirection="column">
            {note.node}
          </Box>,
        )
        row += note.height
      }
    }
    if (blank > 0) out.push(<Box height={blank} flexShrink={0} />)
    return out
  }

  const notes = options.document ? options.notes : undefined
  const room = Math.max(20, columns - (notes ? NOTE_GUTTER : 0))
  if (!options.document) {
    return stack(blocks(parseBlocks(markdown, breaks), 'md', room), options.marginTop ? { marginTop: options.marginTop } : {})
  }
  const { fields, body } = splitFrontMatter(markdown)
  const keyWidth = Math.max(0, ...fields.map(([name]) => cellWidth(name)))
  const list = parseBlocks(body)
  const top = (notes?.view?.top ?? 0) + (fields.length > 0 ? fields.length + 3 : 0)
  if (fields.length === 0 && !notes) return stack(blocks(list, 'md', room))
  return (
    <Box flexDirection="column">
      {fields.length > 0 && (
        <Box flexDirection="column" marginBottom={1} marginLeft={notes ? NOTE_GUTTER : 0} borderStyle="round" borderColor={colors.border} paddingX={1} alignSelf="flex-start">
          {fields.map(([name, value]) => (
            <Text>
              <Text color={colors.muted}>{name + ' '.repeat(keyWidth - cellWidth(name) + 2)}</Text>
              <Text color={colors.text}>{value}</Text>
            </Text>
          ))}
        </Box>
      )}
      {notes ? annotated(notes, flat(list, 'md', room, 0, 0), headLines(markdown, body), top) : stack(blocks(list, 'md', room))}
    </Box>
  )
}
