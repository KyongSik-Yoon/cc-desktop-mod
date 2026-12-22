import type { CommentDraft, LineComment, LineRef } from '../types'
import { untab } from './diffview'
import type { DiffLine, DiffRow } from './diffview'
import { isAnswer, isDocComment } from './preview'

// diff 줄 댓글: 데스크톱 Code 탭처럼 줄(또는 범위)에 남긴 말을 다음 프롬프트에 보이지 않는 context 로 붙인다.
// 줄은 패치 안 행 번호가 아니라 종류·옛 번호·새 번호로 기억한다: 파일이 더 바뀌어 행이 밀려도 같은 줄을 찾는다.
export type LinePress = { patch: string; path: string; scope: string; line: DiffLine }

export const lineRef = (line: DiffLine): LineRef => ({ kind: line.kind, oldNo: line.oldNo, newNo: line.newNo })
const isSame = (a: LineRef, b: LineRef) => a.kind === b.kind && a.oldNo === b.oldNo && a.newNo === b.newNo
// 화면에 보이는 번호: 지운 줄은 옛 파일, 나머지는 새 파일 번호.
export const shownNo = (line: LineRef) => (line.kind === '-' ? line.oldNo : line.newNo)

export function rowOf(rows: DiffRow[], ref: LineRef): number {
  return rows.findIndex(row => row.kind === 'line' && isSame(lineRef(row.line), ref))
}

// 두 줄 사이(순서 무관)의 행 범위. 둘 중 하나라도 패치에서 사라졌으면 null.
export function rangeOf(rows: DiffRow[], a: LineRef, b: LineRef): [number, number] | null {
  const from = rowOf(rows, a)
  const to = rowOf(rows, b)
  if (from === -1 || to === -1) return null
  return from <= to ? [from, to] : [to, from]
}

export function linesIn(rows: DiffRow[], [from, to]: [number, number]): DiffLine[] {
  return rows.slice(from, to + 1).flatMap(row => (row.kind === 'line' ? [row.line] : []))
}

// "61" 또는 "57–61".
export function rangeLabel(lines: ReadonlyArray<LineRef>): string {
  const first = lines[0]
  const last = lines[lines.length - 1]
  if (!first || !last) return ''
  const [a, b] = [shownNo(first), shownNo(last)]
  return a === b ? String(a) : `${a}–${b}`
}

// 줄 번호를 눌렀을 때: 처음이거나 다른 패치면 그 줄에서 시작, 같은 패치면 범위 끝을 옮긴다.
// 한 줄만 고른 상태에서 그 줄을 다시 누르면 닫는다.
export function pressLine(draft: CommentDraft | null, at: LinePress): CommentDraft | null {
  const ref = lineRef(at.line)
  if (!draft || draft.patch !== at.patch) return { patch: at.patch, path: at.path, scope: at.scope, anchor: ref, end: ref }
  if (isSame(ref, draft.anchor) && isSame(draft.end, draft.anchor)) return null
  return { ...draft, end: ref }
}

// 그려진 문서에서 덩어리의 ✎ 를 눌렀을 때: 그 덩어리의 줄 전체가 범위. 이미 고른 덩어리면 닫는다.
export function pressBlock(draft: CommentDraft | null, at: Omit<LinePress, 'line'>, [from, to]: readonly [number, number]): CommentDraft | null {
  const ref = (line: number): LineRef => ({ kind: ' ', oldNo: line + 1, newNo: line + 1 })
  const next = { patch: at.patch, path: at.path, scope: at.scope, anchor: ref(from), end: ref(to) }
  return draft && draft.patch === at.patch && isSame(draft.anchor, next.anchor) && isSame(draft.end, next.end) ? null : next
}

// 입력칸 키: 범위가 바뀌면 입력칸이 다른 자리에 새로 그려지므로 키도 바꾼다. 같은 키면 포커스가 곧 사라질
// 옛 입력칸에 가서, 다시 그릴 때 프롬프트로 빠진다.
const refKey = (ref: LineRef) => `${ref.kind === ' ' ? 'c' : ref.kind === '+' ? 'a' : 'd'}${ref.oldNo}.${ref.newNo}`
export const draftKey = (draft: CommentDraft) => `comment-input-${refKey(draft.anchor)}-${refKey(draft.end)}`

const mark = (line: DiffLine) => (line.kind === ' ' ? ' ' : line.kind)

// 모델이 읽을 블록 하나: 파일:줄, 그 줄들(diff 표시 포함), 댓글. 모델에게 가는 글이라 영어로 둔다.
// 미리보기 패널의 원문 줄 보기에서 단 댓글(문서 줄)은 diff 표시 없이 파일 줄 번호와 그 줄 원문으로, 답변 줄은 또 따로 모은다.
export function commentContext(comments: ReadonlyArray<LineComment>): string {
  const diffs = comments.filter(comment => !isDocComment(comment))
  const docs = comments.filter(comment => isDocComment(comment) && !isAnswer(comment.path))
  const answers = comments.filter(comment => isDocComment(comment) && isAnswer(comment.path))
  const diffBlocks = diffs.map(comment => `${comment.path}:${rangeLabel(comment.lines)} (${comment.scope})\n\`\`\`diff\n${numbered(comment, true)}\n\`\`\`\n${comment.body}`)
  return [
    ...(diffs.length > 0
      ? [
          'The user left these comments on lines of a diff in the desk-look diff pane, as part of this message. Removed (-) lines use old-file line numbers; added (+) and unchanged lines use new-file numbers.',
          ...diffBlocks,
        ]
      : []),
    ...(docs.length > 0 ? [DOC_COMMENTS_HEAD, ...docs.map(docBlock)] : []),
    ...(answers.length > 0 ? [ANSWER_COMMENTS_HEAD, ...answers.map(answerBlock)] : []),
  ].join('\n\n')
}

export const DOC_COMMENTS_HEAD =
  "The user left these comments on lines of a document in the desk-look preview pane, as part of this message. Line numbers are the file's, and each comment quotes the lines as they were when it was written."

// 문서 줄 댓글 하나: 파일:줄, 그 줄 원문, 댓글.
export const docBlock = (comment: LineComment) => `${comment.path}:${rangeLabel(comment.lines)}\n\`\`\`\n${numbered(comment, false)}\n\`\`\`\n${comment.body}`

const ANSWER_COMMENTS_HEAD =
  'The user left these comments on lines of your own earlier answers in this conversation, as part of this message. Each comment quotes the Markdown lines of the answer it is about; line numbers count from the start of that answer.'

// 답변 줄 댓글 하나: 파일이 없으니 줄 범위만.
const answerBlock = (comment: LineComment) => `${comment.lines.length > 1 ? 'Lines' : 'Line'} ${rangeLabel(comment.lines)}\n\`\`\`\n${numbered(comment, false)}\n\`\`\`\n${comment.body}`

// 댓글이 짚은 줄들: 번호를 오른쪽에 맞추고, diff 면 +·- 표시를 둔다.
function numbered(comment: LineComment, isDiff: boolean): string {
  const width = String(Math.max(...comment.lines.map(shownNo))).length
  return comment.lines.map(line => `${String(shownNo(line)).padStart(width)} ${isDiff ? `${mark(line)} ` : ''}${line.text}`).join('\n')
}

// 문서 줄 댓글이 지금 문서와 어긋났는지: 짚은 줄 가운데 하나라도 그 번호의 줄 글이 달라졌거나 사라졌으면.
// 댓글이 적어 둔 줄 글은 diff 줄처럼 탭을 펴고 제어 문자를 지운 것이라 지금 줄도 그렇게 견준다.
export function isStale(comment: LineComment, lines: ReadonlyArray<string>): boolean {
  return comment.lines.some(line => {
    const now = lines[shownNo(line) - 1]
    return now === undefined || untab(now) !== line.text
  })
}

// 보낸 댓글을 프롬프트 밑에 남기는 줄(대화 기록의 desk-look.comments 행)에 적는 것: 어디에 단 말인지와 그 말.
export type SentComment = { at: string; body: string }
// 행 하나의 data 한도(10만 자)를 넘기지 않게 말마다 자른다. 모델에게 간 원문은 그대로다.
const SENT_BODY_MAX = 2000
const SENT_MAX = 40

// 답변 줄은 파일이 없어 줄 범위만, 나머지는 파일 이름과 범위.
export function sentComments(comments: ReadonlyArray<LineComment>): SentComment[] {
  return comments.slice(0, SENT_MAX).map(comment => {
    const range = rangeLabel(comment.lines)
    const at = isAnswer(comment.path) ? range : `${comment.path.split('/').at(-1) ?? comment.path}:${range}`
    return { at, body: comment.body.length > SENT_BODY_MAX ? `${comment.body.slice(0, SENT_BODY_MAX)}…` : comment.body }
  })
}

// 대화 기록에서 읽은 data. 모양이 다르면 빈 목록(부르는 쪽은 행의 글을 그대로 둔다).
export function readSent(data: unknown): SentComment[] {
  const list = (data as { comments?: unknown } | null | undefined)?.comments
  if (!Array.isArray(list)) return []
  return list.filter((item): item is SentComment => typeof item?.at === 'string' && typeof item?.body === 'string')
}
