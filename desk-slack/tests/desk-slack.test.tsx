import type { On, RenderSurface } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { AWAY_MS, LEASE_MS, closeRoom, emptyInbox, findSlackServer, forgetUnread, holdsLease, inboxCall, mergeInbox, notices, parseHistory, parseMe, parseSearch, parseThread, readRoom, repliesCall, resultText, roomList, sendCall, slackFiles, slackMarkdown, slackText, snippet, tsCompare, unreadCount } from '../hooks/slack'
import { parseBlocks } from '../hooks/shared/markdown'
import { treeRows } from '../hooks/shared/jumps'

const KO = { options: { language: 'ko' } }
const VIEWPORT = { columns: 100, rows: 40 }
// 테스트 환경의 실제 시간 대기(타입 정의에 setTimeout 이 없어 globalThis 로).
const wait = (ms: number) =>
  new Promise<void>(resolve => (globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => void }).setTimeout(resolve, ms))

describe('Slack 패널', () => {
  // claude.ai Slack 커넥터가 주는 글 모양 그대로(이름·주소는 가짜).
  const ME = 'U0ME'
  const result = (i: number, n: number, m: { channel: string; kind: 'DM' | 'Group DM'; people: string; from: string; fromId: string; ts: string; text: string; thread?: string }) =>
    [
      `### Result ${i} of ${n}`,
      `Channel: ${m.kind} (ID: ${m.channel})`,
      `Participants: ${m.people}`,
      `From: ${m.from} (ID: ${m.fromId}) `,
      'Time: 2026-10-16 15:24:20 KST',
      `Message_ts: ${m.ts}`,
      `Permalink: [link](https://example.slack.com/archives/${m.channel}/p${m.ts.replace('.', '')}${m.thread ? `?thread_ts=${m.thread}&cid=${m.channel}` : ''})`,
      'Text: ',
      m.text,
      '',
      '---',
      '',
    ].join('\n')
  const KEVIN = { channel: 'D01', kind: 'DM' as const, people: 'Me Myself (ID: U0ME), kevin (ID: U0KV)', from: 'kevin <kevin@example.com>', fromId: 'U0KV' }
  const GROUP = { channel: 'C02', kind: 'Group DM' as const, people: 'alvin (ID: U0AL), Me Myself (ID: U0ME), bot-x (ID: U0BX)', from: 'alvin <alvin@example.com>', fromId: 'U0AL' }
  const search = (...items: Array<Parameters<typeof result>[2]>) =>
    `# Search Results for: \n\n## Messages (${items.length} results)\n${items.map((item, index) => result(index + 1, items.length, item)).join('\n')}`
  const HISTORY = [
    'Channel: DM (D01)',
    '',
    '=== Message from me <me@example.com> (U0ME) at 2026-10-16 15:34:52 KST === ',
    'Message TS: 1792132492.915909',
    '오오... <https://example.com/a|링크>',
    '',
    '=== Message from kevin <kevin@example.com> (U0KV) at 2026-10-16 15:24:20 KST === ',
    'Message TS: 1792131860.241069',
    '{"pid":12029}',
    'Files: a.jpg (ID: F01, image/jpeg, 1.0 KB)',
    'Thread: 2 replies (latest: 2026-10-16 15:40:00 KST)',
  ].join('\n')
  const THREAD = [
    '=== THREAD PARENT MESSAGE ===',
    'From: kevin <kevin@example.com> (U0KV)',
    'Time: 2026-10-16 15:24:20 KST',
    'Message TS: 1792131860.241069',
    '{"pid":12029}',
    '',
    '=== THREAD REPLIES (2 total) ===',
    '',
    '--- Reply 1 of 2 ---',
    'From: me <me@example.com> (U0ME)',
    'Time: 2026-10-16 15:30:00 KST',
    'Message TS: 1792132200.000001',
    '봤어요',
    '',
    '--- Reply 2 of 2 ---',
    'From: kevin <kevin@example.com> (U0KV)',
    'Time: 2026-10-16 15:40:00 KST',
    'Message TS: 1792132800.000001',
    '스레드 새 글',
    '',
  ].join('\n')

  test('응답 읽기: 검색은 DM·그룹 DM 만, 기록은 오래된 것부터, 링크 글, ts 비교', async () => {
    const got = parseSearch(search({ ...KEVIN, ts: '1792131860.241069', text: '{"a":1}\n둘째 줄' }, { ...GROUP, ts: '1790756351.080449', text: '이거봐요' }))
    expect(got).toHaveLength(2)
    expect(got[0]).toEqual({
      channel: 'D01',
      kind: 'dm',
      participants: [
        { id: 'U0ME', name: 'Me Myself' },
        { id: 'U0KV', name: 'kevin' },
      ],
      from: { id: 'U0KV', name: 'kevin' },
      ts: '1792131860.241069',
      text: '{"a":1}\n둘째 줄',
      permalink: 'https://example.slack.com/archives/D01/p1792131860241069',
      thread: null,
    })
    // 스레드 답글은 Permalink 의 thread_ts 로 부모를 안다
    expect(parseSearch(search({ ...KEVIN, ts: '1792132800.000001', text: 'x', thread: '1792131860.241069' }))[0]?.thread).toBe('1792131860.241069')
    expect(got[1]?.kind).toBe('group')
    // 채널 메시지는 범위 밖이라 버린다
    expect(parseSearch(search({ ...KEVIN, kind: 'DM', ts: '1.1', text: 'x' }).replace('Channel: DM (ID: D01)', 'Channel: #general (ID: C9)'))).toEqual([])
    const posts = parseHistory(HISTORY)
    expect(posts.map(post => [post.from.name, post.ts])).toEqual([
      ['kevin', '1792131860.241069'],
      ['me', '1792132492.915909'],
    ])
    // 답글 수 줄은 본문에서 빠져 replies 로
    expect(posts[0]?.text).toBe('{"pid":12029}\nFiles: a.jpg (ID: F01, image/jpeg, 1.0 KB)')
    expect(posts.map(post => post.replies)).toEqual([2, 0])
    expect(parseThread(THREAD).map(post => [post.from.name, post.ts, post.text, post.at])).toEqual([
      ['kevin', '1792131860.241069', '{"pid":12029}', '2026-10-16 15:24:20 KST'],
      ['me', '1792132200.000001', '봤어요', '2026-10-16 15:30:00 KST'],
      ['kevin', '1792132800.000001', '스레드 새 글', '2026-10-16 15:40:00 KST'],
    ])
    expect(sendCall('D01', 'a', '1.2').args).toEqual({ channel_id: 'D01', message: 'a', thread_ts: '1.2' })
    expect(slackText(posts[1]!.text)).toBe('오오... 링크')
    expect(parseMe('User ID: U0ME\nUsername: me\n')).toBe('U0ME')
    expect(resultText({ content: [{ type: 'text', text: JSON.stringify({ messages: HISTORY }) }], isError: false }, 'messages')).toEqual({ ok: true, text: HISTORY })
    expect(resultText({ content: [{ type: 'text', text: 'channel_not_found' }], isError: true }, 'messages')).toEqual({ ok: false, error: 'channel_not_found' })
    expect(tsCompare('1792131860.241069', '1792131860.24107')).toBeLessThan(0)
    expect(tsCompare('999.9', '1000.0')).toBeLessThan(0)
    expect(findSlackServer(['mcp__claude_ai_Slack__slack_read_channel', 'mcp__asana-v2__get_me'])).toBeNull()
    // deny 규칙이 걸린 도구는 목록에 없어도 서버는 찾는다(빠진 도구는 규칙 안내로)
    expect(findSlackServer(['mcp__claude_ai_Slack__slack_search_public_and_private', 'mcp__claude_ai_Slack__slack_read_channel'])).toEqual({ name: 'claude_ai_Slack' })
  })

  test('방 안 글: Slack mrkdwn 을 마크다운으로, 첨부 줄은 따로', () => {
    // 한 줄 안에서 열고 닫는 코드 블록, 여는 ``` 바로 뒤 코드(언어로 읽으면 안 된다), 코드 안 * 는 그대로
    expect(slackMarkdown('```[   0][15:21:53 539] void a.is(()V) [2688 ms]```')).toBe('```\n[   0][15:21:53 539] void a.is(()V) [2688 ms]\n```')
    expect(slackMarkdown('보세요\n```if (a * b > 1) {\n  x()\n}```\n어때요')).toBe('보세요\n\n```\nif (a * b > 1) {\n  x()\n}\n```\n\n어때요')
    // *굵게* _기울임_ ~취소~, 낱말 안의 _ 와 이어진 ~ 는 글자
    expect(slackMarkdown('*Sent using* Claude')).toBe('**Sent using** Claude')
    expect(slackMarkdown('_정말_ ~틀림~ heap_used 야~~~~')).toBe('*정말* ~~틀림~~ heap\\_used 야\\~\\~\\~\\~')
    expect(slackMarkdown('`a*b*c` 그대로')).toBe('`a*b*c` 그대로')
    // 링크·멘션·채널·@here, 사람이 쓴 <host> 는 글자
    expect(slackMarkdown('<https://example.com/a_b|example.com/a…> <https://x.io> <mailto:a@b.c|a@b.c>')).toBe('[example.com/a…](https://example.com/a_b) <https://x.io> [a@b.c](mailto:a@b.c)')
    expect(slackMarkdown('<@U0KV> <@U0ZZ> <#C01|dev> <!here> http://<gateway-host>:17800/x', { U0KV: 'kevin' })).toBe('**@kevin** **@U0ZZ** **#dev** **@here** http://<gateway-host>:17800/x')
    // 글자 < > & 는 엔티티로 온다: 코드 안팎 모두 푼다
    expect(slackMarkdown('a &lt;b&gt; &amp;amp;\n```x &gt; 1```')).toBe('a <b> &amp;\n\n```\nx > 1\n```')
    expect(slackMarkdown('<https://x.io|a &amp;lt; b>')).toBe('[a &lt; b](https://x.io)')
    // 줄 앞 • 는 목록
    // 굵게·기울임 안의 멘션은 ** 를 겹치지 않는다
    expect(slackMarkdown('*cc <@U1>* _to <!here>_', { U1: 'a' })).toBe('**cc @a** *to @here*')
    // Slack 에는 제목 밑줄·들여쓴 코드가 없다: 글 바로 밑 --- 는 가로줄, === 는 글자, 4칸 들인 줄은 글로
    const blocks = (text: string) => parseBlocks(slackMarkdown(text), true)
    expect(blocks('돌려봤어\n---\n먼저 직답')).toEqual([{ kind: 'paragraph', text: '돌려봤어' }, { kind: 'rule' }, { kind: 'paragraph', text: '먼저 직답' }])
    expect(blocks('  경로입니다.\n  ──────\n  그룹 1').map(block => block.kind)).toEqual(['paragraph', 'rule', 'paragraph'])
    expect(blocks('글\n===\n본문')).toEqual([{ kind: 'paragraph', text: '글\n\\===\n본문' }])
    expect(blocks('f() {\n    x;\n\n      // y\n    }')).toEqual([{ kind: 'paragraph', text: 'f() {\n\u00a0\u00a0\u00a0\u00a0x;' }, { kind: 'paragraph', text: '\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0// y\n\u00a0\u00a0\u00a0\u00a0}' }])
    // 들여 쓴 목록 표시는 공백 그대로(중첩 목록)
    expect(slackMarkdown('글\n    - b\n    2. c')).toBe('글\n    - b\n    2. c')
    // 목록 미리보기·알림은 평문: ``` 와 엔티티를 걷는다
    expect(snippet('```[ 0] a &gt; b```')).toBe('[ 0] a > b')
    // 줄 앞 • 는 목록, ─ 줄은 가로줄. 터미널에서 복사해 둘째 줄부터 같이 들인 칸은 걷는다
    expect(slackMarkdown('개요\n  • 클러스터: jennifer\n    • 네임스페이스: orphan\n  ──────\n  다음')).toBe('개요\n- 클러스터: jennifer\n  - 네임스페이스: orphan\n\n---\n다음')
    // 펜스 없이 붙여 넣은 코드는 들여쓰기 그대로
    expect(slackMarkdown('f() {\n    if (a) {\n      b()\n    }')).toBe(`f() {\n${'\u00a0'.repeat(4)}if (a) {\n${'\u00a0'.repeat(6)}b()\n${'\u00a0'.repeat(4)}}`)
    // 펜스 안 상자 표(터미널 출력 붙여 넣기): 글로 그리고 표는 마크다운 표로. 접힌 행은 칸마다 잇되
    // 칸 폭을 꽉 채운 조각 뒤는 낱말 가운데서 접힌 것이라 붙인다. 줄 앞 │ 는 인용
    const BOX = [
      '```  그룹 1. 묶어 보내야 하는 경로',
      '',
      '   도메인      │ Proto 필드                │ 파생',
      '  ─────────────┼───────────────────────────┼──────────────',
      '   JVM 메모리  │ heap_committed            │ heapUsage (heap',
      '               │ (heapCommitted)heapMemory │ / 100)',
      '               │ SizeBytes                 │',
      '   GC          │ gc_activity               │ -',
      '',
      '  │ 이 *필드*는 함께 보낸다```',
    ].join('\n')
    expect(slackMarkdown(BOX)).toBe(
      [
        '그룹 1. 묶어 보내야 하는 경로',
        '',
        '',
        '| 도메인 | Proto 필드 | 파생 |',
        '| --- | --- | --- |',
        '| JVM 메모리 | heap\\_committed (heapCommitted)heapMemorySizeBytes | heapUsage (heap / 100) |',
        '| GC | gc\\_activity | - |',
        '',
        '',
        '> 이 \\*필드\\*는 함께 보낸다',
      ].join('\n'),
    )
    expect(slackFiles('{"pid":12029}\nFiles: a.jpg (ID: F01, image/jpeg, 1.0 KB)')).toEqual({ text: '{"pid":12029}', files: ['a.jpg · 1.0 KB'], reactions: [] })
    expect(slackFiles('\nFiles: image.png (ID: F0C, image/png, 51.1 KB), b c.pdf (ID: F0D, application/pdf, 492.4 KB)')).toEqual({ text: '', files: ['image.png · 51.1 KB', 'b c.pdf · 492.4 KB'], reactions: [] })
    // 리액션 줄도 본문에서 뺀다. 그 모양이 아닌 글("Reactions: 좋아요")은 본문으로 남는다
    expect(slackFiles('올릴게요\nReactions: +1 (2), man-gesturing-ok (1)')).toEqual({ text: '올릴게요', files: [], reactions: [':+1: 2', ':man-gesturing-ok: 1'] })
    expect(slackFiles('Reactions: 좋아요').text).toBe('Reactions: 좋아요')
  })

  test('커넥터가 본문 줄마다 "> " 를 붙여 줘도 글은 인용이 되지 않는다(글 안의 진짜 인용만 남는다)', () => {
    const history = [
      'Channel: DM (D01)',
      '',
      '=== Message from me <me@example.com> (U0ME) at 2026-10-16 15:34:52 KST === ',
      'Message TS: 1792132492.915909',
      '> <https://example.com/a|example.com/a>',
      '> Thread: 1 replies (latest: 2026-10-16 15:40:00 KST)',
      '> Reactions: +1 (1)',
      '',
      '=== Message from kevin <kevin@example.com> (U0KV) at 2026-10-16 15:24:20 KST === ',
      'Message TS: 1792131860.241069',
      '> > 공개해도 될까?',
      '> 첫 줄',
      '>',
      '> • 둘째 문단',
    ].join('\n')
    const posts = parseHistory(history)
    expect(posts.map(post => post.text)).toEqual(['> 공개해도 될까?\n첫 줄\n\n• 둘째 문단', '<https://example.com/a|example.com/a>\nReactions: +1 (1)'])
    expect(posts.map(post => post.replies)).toEqual([0, 1])
    expect(parseBlocks(slackMarkdown(posts[0]!.text)).map(block => block.kind)).toEqual(['quote', 'paragraph', 'list'])
    const thread = ['=== THREAD PARENT MESSAGE ===', 'From: kevin <kevin@example.com> (U0KV)', 'Time: 2026-10-16 15:24:20 KST', 'Message TS: 1792131860.241069', '> 부모 글', '> Reactions: +1 (1)', '', '=== THREAD REPLIES (1 total) ===', '', '--- Reply 1 of 1 ---', 'From: me <me@example.com> (U0ME)', 'Time: 2026-10-16 15:30:00 KST', 'Message TS: 1792132200.000001', '> 답글', ''].join('\n')
    expect(parseThread(thread).map(post => post.text)).toEqual(['부모 글\nReactions: +1 (1)', '답글'])
    expect(parseSearch(search({ ...KEVIN, ts: '1792131860.241069', text: '> 첫 줄\n>\n> 둘째 줄' }))[0]?.text).toBe('첫 줄\n\n둘째 줄')
    // 붙이지 않던 모양에서 줄 하나만 > 로 시작하면 벗기지 않는다
    expect(parseSearch(search({ ...KEVIN, ts: '1792131860.241069', text: '글\n> 인용' }))[0]?.text).toBe('글\n> 인용')
  })

  test('대화방: 처음 채우기는 알리지 않고, 그 뒤 새 메시지만 방에, 닫은 방은 새 메시지가 와야 다시', () => {
    const now = 1792200000
    const first = mergeInbox(emptyInbox(), parseSearch(search({ ...KEVIN, ts: '1792131860.241069', text: 'a' })), ME, now)
    expect(first.fresh).toEqual([])
    expect(first.inbox.watermark).toBe('1792131860.241069')
    expect(first.inbox.rooms.D01).toMatchObject({ title: 'kevin', unread: 0, link: 'https://example.slack.com/archives/D01' })
    // 받은 게 없어도 워터마크는 지금으로: 다음 메시지는 알린다
    expect(mergeInbox(emptyInbox(), [], ME, now).inbox.watermark).toBe(`${now}.000000`)

    const again = parseSearch(search({ ...GROUP, ts: '1792131900.000001', text: '새 글' }, { ...KEVIN, ts: '1792131860.241069', text: 'a' }))
    const second = mergeInbox(first.inbox, again, ME, now)
    expect(second.fresh.map(message => message.ts)).toEqual(['1792131900.000001'])
    expect(second.inbox.rooms.C02).toMatchObject({ title: 'alvin, bot-x', lastFrom: 'alvin', preview: '새 글', unread: 1 })
    expect(roomList(second.inbox).map(room => room.id)).toEqual(['C02', 'D01'])
    expect(unreadCount(second.inbox)).toBe(1)
    expect(notices(second.fresh, second.inbox, n => ` +${n}`)).toEqual([{ title: 'alvin, bot-x', text: 'alvin: 새 글' }])

    const closed = closeRoom(second.inbox, 'D01')
    expect(closed.rooms.D01).toBeUndefined()
    // 같은 메시지를 다시 받아도 닫은 방은 그대로 닫혀 있고, 새 메시지면 다시 생긴다
    expect(mergeInbox(closed, again, ME, now).inbox.rooms.D01).toBeUndefined()
    const reopened = mergeInbox(closed, parseSearch(search({ ...KEVIN, ts: '1792132000.5', text: '또' })), ME, now)
    expect(reopened.inbox.rooms.D01).toMatchObject({ unread: 1, preview: '또' })

    // 방을 읽으면 안 읽음 0, 기록의 마지막 글이 내 답장이면 lastFrom null
    const read = readRoom(reopened.inbox, 'D01', [{ ts: '1792132100.1', from: { id: ME, name: 'me' }, at: '', text: '답장', replies: 0 }], ME)
    expect(read.rooms.D01).toMatchObject({ unread: 0, lastFrom: null, lastThread: null, preview: '답장' })

    // 마지막 글이 스레드 답글이면 방이 그 스레드를 기억한다
    const threaded = mergeInbox(read, parseSearch(search({ ...KEVIN, ts: '1792132800.000001', text: '스레드 새 글', thread: '1792131860.241069' })), ME, now)
    expect(threaded.inbox.rooms.D01).toMatchObject({ unread: 1, lastThread: '1792131860.241069', preview: '스레드 새 글' })
  })

  test('다른 데서 답장한 방은 읽은 방: 그 뒤에 온 것만 센다. 닫은 방은 열지 않는다', () => {
    const now = 1792200000
    const mine = { from: 'Me Myself <me@example.com>', fromId: ME }
    const seen = mergeInbox({ ...emptyInbox(), watermark: '1792131000.0' }, parseSearch(search({ ...KEVIN, ts: '1792131100.1', text: '하나' }, { ...KEVIN, ts: '1792131200.1', text: '둘' }, { ...GROUP, ts: '1792131300.1', text: '셋' })), ME, now).inbox
    expect(unreadCount(seen)).toBe(3)
    // D01 에는 휴대폰으로, C02 에는 커넥터로([BOT] 이 붙는다) 답했다
    const bot = search({ ...GROUP, ...mine, ts: '1792131400.1', text: '커넥터로 답함' }).replace(`(ID: ${ME}) \n`, `(ID: ${ME})  [BOT]\n`)
    expect(bot).toContain('[BOT]')
    const replied = mergeInbox(seen, [...parseSearch(search({ ...KEVIN, ...mine, ts: '1792131250.1', text: '답했음' })), ...parseSearch(bot)], ME, now)
    expect(replied.inbox.rooms.D01).toMatchObject({ unread: 0, lastFrom: null, preview: '답했음' })
    expect(replied.inbox.rooms.C02).toMatchObject({ unread: 0, lastFrom: null, preview: '커넥터로 답함' })
    expect(replied.inbox.watermark).toBe(seen.watermark)
    // 한 번에 같이 읽어도: 내 답장 앞의 글은 세지도 알리지도 않고, 뒤의 글만
    const mixed = mergeInbox(seen, parseSearch(search({ ...KEVIN, ts: '1792132000.1', text: '넷' }, { ...KEVIN, ...mine, ts: '1792132100.1', text: '응' }, { ...KEVIN, ts: '1792132200.1', text: '다섯' })), ME, now)
    expect(mixed.inbox.rooms.D01).toMatchObject({ unread: 1, lastFrom: 'kevin', preview: '다섯' })
    expect(mixed.fresh.map(message => message.ts)).toEqual(['1792132200.1'])
    // 이미 본 답장을 다시 받아도 그 뒤의 안 읽음은 그대로
    expect(mergeInbox(mixed.inbox, parseSearch(search({ ...KEVIN, ...mine, ts: '1792132100.1', text: '응' })), ME, now).inbox.rooms.D01).toMatchObject({ unread: 1 })
    expect(mergeInbox(closeRoom(seen, 'D01'), parseSearch(search({ ...KEVIN, ...mine, ts: '1792131250.1', text: '답했음' })), ME, now).inbox.rooms.D01).toBeUndefined()
    expect(repliesCall(ME, 100).args).toMatchObject({ filters: 'from:<@U0ME>', channel_types: 'im,mpim', after: '100', sort: 'timestamp' })
  })

  test('지켜보지 않은 동안 온 글과 그 전의 안 읽음은 세지 않고 표시만 한다', () => {
    const nowMs = 1792200000_000
    const inbox = { ...mergeInbox({ ...emptyInbox(), watermark: '1792131000.0' }, parseSearch(search({ ...KEVIN, ts: '1792131100.1', text: '하나' })), ME, 0).inbox, checkedAt: nowMs - AWAY_MS }
    expect(forgetUnread(inbox, nowMs)).toBe(inbox)
    const back = forgetUnread(inbox, nowMs + 1)
    expect(back.rooms.D01).toMatchObject({ unread: 0, isAway: true })
    // 버전을 올리기 전에 저장된 것(checkedAt 없음)도 마찬가지
    expect(unreadCount(forgetUnread({ ...inbox, checkedAt: undefined }, nowMs))).toBe(0)
    const merged = mergeInbox(back, parseSearch(search({ ...KEVIN, ts: '1792199000.1', text: '꺼진 동안' }, { ...GROUP, ts: '1792199970.1', text: '방금' })), ME, 1792200000, 1792199940)
    expect(merged.inbox.rooms.D01).toMatchObject({ unread: 0, isAway: true, preview: '꺼진 동안' })
    expect(merged.inbox.rooms.C02).toMatchObject({ unread: 1, isAway: false })
    expect(merged.fresh.map(message => message.ts)).toEqual(['1792199970.1'])
    // 방을 읽으면 표시도 지운다
    expect(readRoom(merged.inbox, 'D01', [], ME).rooms.D01).toMatchObject({ unread: 0, isAway: false })
  })

  test('다시 켜면 쌓여 있던 안 읽음이 바로 내려가고, 꺼진 동안 온 글은 ○ 로만, 답장한 방은 읽음으로', KO, async ($, on) => {
    const room = (id: string, title: string) => ({ id, kind: 'dm', title, lastTs: '1792100000.1', lastFrom: title, lastThread: null, preview: '옛 글', unread: 4, link: null })
    const slackMe = { server: 'claude_ai_Slack', id: ME }
    const slackInbox = { watermark: '1792100000.1', notified: '1792100000.1', checkedAt: 1792100000_000, rooms: { D01: room('D01', 'kevin'), D09: room('D09', 'mina') } }
    const mina = { channel: 'D09', kind: 'DM' as const, people: 'Me Myself (ID: U0ME), mina (ID: U0MN)', from: 'Me Myself <me@example.com>', fromId: ME }
    const { calls, notified } = slackEngine(on, () => search({ ...KEVIN, ts: '1792190000.1', text: '꺼진 동안' }), { store: { slackMe, slackInbox }, replies: () => search({ ...mina, ts: '1792190500.1', text: '휴대폰 답장' }) })
    let unread: unknown
    on('state.set', { plugin: 'desk-slack', key: 'unread' }, ($, e, next) => {
      unread = e.value
      return next(e)
    })
    on('session.start', ($, e) => e as never)
    on('command.register', () => ({ value: undefined as never }))
    on('clock.every', () => ({ value: undefined }) as never)
    // 확인하기 전, 세션이 켜질 때부터 0 이다
    await $.session.start({ source: 'startup', cwd: '/repo' } as never)
    await wait(50)
    expect(unread).toBe(0)
    await $.command.run({ command: 'desk-slack', args: '' } as never)
    expect(calls.slice(0, 2).map(call => call.args.filters)).toEqual(['to:<@U0ME>', 'from:<@U0ME>'])
    // 새 글도 안 읽음도 없으면 내 답장은 더 묻지 않는다(검색은 워터마크의 글을 늘 다시 준다)
    const asked = calls.length
    await $.command.run({ command: 'desk-slack', args: '' } as never)
    expect(calls.slice(asked).map(call => call.args.filters)).toEqual(['to:<@U0ME>'])
    expect(unread).toBe(0)
    expect(notified).toEqual([])
    const pane = await $.ui.mount({ plugin: 'desk-slack', surface: 'terminal', component: 'Pane', requestId: 'desk-slack', viewport: VIEWPORT, props: { title: 'Slack', isFocused: true, bodyColumns: 96 } as never })
    const drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('○ kevin')
    expect(drawn).toContain('꺼진 동안')
    expect(drawn).toContain('  mina')
    expect(drawn).toContain('휴대폰 답장')
    await pane.unmount()
  })

  test('받은 편지를 읽을 세션(임대)과 받은 편지 호출 모양', () => {
    expect(holdsLease(null, 's1', 0)).toBe(true)
    expect(holdsLease({ session: 's1', at: 0 }, 's1', 10)).toBe(true)
    expect(holdsLease({ session: 's2', at: 0 }, 's1', LEASE_MS)).toBe(false)
    expect(holdsLease({ session: 's2', at: 0 }, 's1', LEASE_MS + 1)).toBe(true)
    expect(inboxCall(ME, 100).args).toMatchObject({ filters: 'to:<@U0ME>', channel_types: 'im,mpim', after: '100', sort: 'timestamp' })
  })

  // 엔진 흉내: 도구 목록·판정·MCP 응답. rules 가 false 인 도구는 세션 판정이 ask 다.
  // isClockMocked: 시계는 테스트가 mock.clock 으로 따로 돌린다.
  function slackEngine(on: On, inbox: () => string, options: { rules?: (tool: string) => boolean; surfaces?: () => RenderSurface[]; isClockMocked?: boolean; store?: Record<string, unknown>; history?: () => string; replies?: () => string } = {}) {
    const { rules = () => true, surfaces = () => ['terminal'] } = options
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const notified: Array<{ text: string; title?: string }> = []
    const text = (value: unknown, isError = false) => ({ value: { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], isError } })
    // 받은 편지·내 UID·임대는 $.store 에
    mock.store(on, options.store)
    if (!options.isClockMocked) {
      on('clock.now', () => ({ value: 1792200000 * 1000 }))
      on('clock.after', () => new Promise(() => undefined) as never)
    }
    on('session.id', () => ({ value: 'sess-1' }))
    on('session.surfaces', () => ({ value: surfaces() }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.toast', () => ({ value: undefined as never }))
    on('ui.notify', ($, e) => {
      notified.push(e)
      return { value: { isSent: true, channel: 'ghostty' } }
    })
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('tool.list', () => ({
      value: ['slack_search_public_and_private', 'slack_read_channel', 'slack_read_thread', 'slack_send_message', 'slack_read_user_profile'].map(name => ({ name: `mcp__claude_ai_Slack__${name}`, description: '', mcp: true })),
    }))
    on('tool.check', ($, e) => ({ decision: rules(e.tool) ? 'allow' : 'ask' }) as never)
    on('mcp.call', ($, e) => {
      calls.push({ tool: e.tool, args: e.args })
      switch (e.tool) {
        case 'slack_read_user_profile':
          return text({ result: `User ID: ${ME}\nUsername: me\n` })
        case 'slack_search_public_and_private':
          return text({ results: String(e.args.filters).startsWith('from:') ? (options.replies?.() ?? search()) : inbox() })
        case 'slack_read_channel':
          return text({ messages: options.history?.() ?? HISTORY })
        case 'slack_read_thread':
          return text({ messages: THREAD })
        default:
          return text({ ok: true })
      }
    })
    return { calls, notified }
  }

  // 세션 판정이 ask 여도 플러그인의 $.mcp.call 은 창 없이 돈다(2.1.321 실측). 판정을 보고 멈추거나 안내하지 않는다.
  test('도구 판정이 ask 여도 Slack 을 부르고 허용 안내를 띄우지 않는다', KO, async ($, on) => {
    const { calls } = slackEngine(on, () => search(), { rules: () => false })
    await $.command.run({ command: 'desk-slack', args: '' } as never)
    expect(calls.map(call => call.tool)).toContain('slack_search_public_and_private')
    const pane = await $.ui.mount({ plugin: 'desk-slack', surface: 'terminal', component: 'Pane', requestId: 'desk-slack', viewport: VIEWPORT, props: { title: 'Slack', isFocused: true, bodyColumns: 96 } as never })
    const drawn = JSON.stringify(await pane.drawn())
    expect(drawn).not.toContain('desk-grant')
    await pane.unmount()
  })

  test('1분 확인: 맡은 세션이 3분 넘게 소식이 없으면 넘겨받되, 터미널이 없는 세션은 맡지 않는다', KO, async ($, on) => {
    let surfaces: RenderSurface[] = []
    const clock = mock.clock(on, { now: 1792200000 * 1000 })
    const { calls } = slackEngine(on, () => search(), { surfaces: () => surfaces, isClockMocked: true, store: { slackPoller: { session: 'other', at: 0 } } })
    on('command.register', () => ({ value: undefined as never }))
    on('session.start', ($, e) => e as never)
    await $.session.start({ source: 'startup', cwd: '/repo', surface: 'terminal' } as never)
    await clock.advance(60_000)
    expect(calls).toEqual([])
    surfaces = ['terminal']
    await clock.advance(60_000)
    expect(calls.map(call => call.tool)).toEqual(['slack_read_user_profile', 'slack_search_public_and_private'])
  })

  test('글이 많은 방은 창 둘레만 그리되 높이와 버튼은 그대로, 새 글·쓰던 답장은 바로 보인다', KO, async ($, on) => {
    let count = 60
    const history = () =>
      ['Channel: DM (D01)', '', ...Array.from({ length: count }, (_, i) => [`=== Message from kevin <kevin@example.com> (U0KV) at 2026-10-16 15:24:20 KST === `, `Message TS: ${1792131860 + i * 400}.000001`, `글${i}번 ${'낱말 '.repeat(i % 40)}`, ...(i === 2 ? ['Thread: 2 replies (latest: 2026-10-16 15:40:00 KST)'] : []), ''].join('\n')).reverse()].join('\n')
    slackEngine(on, () => search({ ...KEVIN, ts: '1792131860.241069', text: '안녕' }), { history })
    await $.command.run({ command: 'desk-slack', args: '' } as never)
    const mount = (scroll?: { offset: number; bodyRows: number }) => $.ui.mount({ plugin: 'desk-slack', surface: 'terminal', component: 'Pane', requestId: 'desk-slack', viewport: VIEWPORT, props: { title: 'Slack', isFocused: true, bodyColumns: 70, ...(scroll ? { scroll } : {}) } as never })
    const pane = await mount()
    await pane.press({ key: 'slack-room-D01' })
    await wait(50)
    const all = await pane.drawn()
    await pane.unmount()
    const rows = treeRows(all, 70) + 2
    const at = async (offset: number) => {
      const near = await mount({ offset, bodyRows: 20 })
      const tree = await near.drawn()
      await near.unmount()
      return { rows: treeRows(tree, 70), text: JSON.stringify(tree) }
    }
    for (const offset of [0, Math.floor(rows / 2), rows - 20]) {
      const seen = await at(offset)
      expect(seen.rows).toBe(rows)
      expect(seen.text.length).toBeLessThan(JSON.stringify(all).length / 2)
      expect([seen.text.includes('글0번'), seen.text.includes('글59번')]).toEqual([offset === 0, offset === rows - 20])
      // 먼 글의 답글 버튼과 답장 칸은 남는다
      expect(seen.text).toContain('slack-thread-1792132660.000001')
      expect(seen.text).toContain('"type":"Input"')
    }
    // 굴리는 사이에 친 답장도 입력칸에 그대로, 새로 읽은 글도 바로
    const last = await mount({ offset: rows - 20, bodyRows: 20 })
    const input = JSON.stringify(await last.find({ type: 'Input' }))
    await last.input({ key: /"key":"([^"]+)"/.exec(input)?.[1] ?? '', text: '쓰던 답장', kind: 'change' } as never)
    await last.unmount()
    expect((await at(rows - 20)).text).toContain('쓰던 답장')
    count = 61
    const again = await mount({ offset: rows - 20, bodyRows: 20 })
    await again.press({ key: 'slack-reload' })
    await wait(50)
    expect(JSON.stringify(await again.drawn())).toContain('글60번')
    await again.unmount()
  })

  test('목록 → 대화방 → 답장, 닫기는 두 번, 새 메시지는 알림과 칩', KO, async ($, on) => {
    let inbox = search({ ...KEVIN, ts: '1792131860.241069', text: '등록이 안 돼요' })
    const { calls, notified } = slackEngine(on, () => inbox)
    // desk-look 의 아래턱 ✉ 칩이 읽는 안 읽은 수: desk-slack 이 쓴 마지막 값
    let unread: unknown = undefined
    on('state.set', { plugin: 'desk-slack', key: 'unread' }, ($, e, next) => {
      unread = e.value
      return next(e)
    })
    await $.command.run({ command: 'desk-slack', args: '' } as never)
    expect(calls.map(call => call.tool)).toEqual(['slack_read_user_profile', 'slack_search_public_and_private'])
    // 처음 채우기는 알리지 않는다
    expect(notified).toEqual([])
    const pane = await $.ui.mount({ plugin: 'desk-slack', surface: 'terminal', component: 'Pane', requestId: 'desk-slack', viewport: VIEWPORT, props: { title: 'Slack', isFocused: true, bodyColumns: 96 } as never })
    let drawn = JSON.stringify(await pane.drawn())
    // 처음 채운 것은 읽은 것으로(Slack 의 읽음을 알 수 없다): 안 읽음 표시·칩 없음
    expect(drawn).toContain('대화방 1')
    expect(drawn).not.toContain('안 읽음')
    expect(drawn).toContain('  kevin')
    expect(drawn).toContain('등록이 안 돼요')
    expect(unread).toBe(0)

    await pane.press({ key: 'slack-room-D01' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(calls.at(-1)).toEqual({ tool: 'slack_read_channel', args: { channel_id: 'D01', limit: 30, response_format: 'detailed' } })
    expect(drawn).toContain('{\\"pid\\":12029}')
    // 본문은 마크다운으로: <주소|글> 은 누르는 링크, 첨부는 📎 줄, 이름 옆은 시각
    expect(drawn).toContain('"href":"https://example.com/a"},"children":["링크"]')
    expect(drawn).toContain('📎 a.jpg · 1.0 KB')
    expect(drawn).not.toContain('Files:')
    expect(drawn).toMatch(/"children":\["kevin"\]\},\{"type":"Text","props":\{"color":"inactive"\},"children":\["\d\d:\d\d"\]/)
    // 패널을 골라도 답장 칸이 고리를 가져가지 않아야 r·b 가 눌린다
    expect(drawn).not.toContain('autoFocus')

    // 답글이 달린 글은 "답글 N개" 버튼, 누르면 스레드, ← 는 방으로
    expect(drawn).toContain('답글 2개')
    await pane.press({ key: 'slack-thread-1792131860.241069' })
    await wait(50)
    expect(calls.at(-1)).toEqual({ tool: 'slack_read_thread', args: { channel_id: 'D01', message_ts: '1792131860.241069', limit: 30, response_format: 'detailed' } })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('스레드 새 글')
    expect(drawn).toContain('← kevin')
    await pane.input({ key: 'slack-write-D01-1792131860.241069-0', text: '스레드 답장' })
    await wait(50)
    expect(calls.findLast(call => call.tool === 'slack_send_message')?.args).toEqual({ channel_id: 'D01', message: '스레드 답장', thread_ts: '1792131860.241069' })
    expect(calls.at(-1)?.tool).toBe('slack_read_thread')
    await pane.press({ key: 'slack-back-end' })
    await wait(50)
    expect(calls.at(-1)?.tool).toBe('slack_read_channel')

    await pane.input({ key: 'slack-write-D01-room-1', text: '확인해 볼게요\n잠시만요' })
    await wait(50)
    expect(calls.findLast(call => call.tool === 'slack_send_message')?.args).toEqual({ channel_id: 'D01', message: '확인해 볼게요\n잠시만요' })
    // 지우기: 쓴 답장을 비운 칸을 새 키로 그린다
    await pane.input({ key: 'slack-write-D01-room-2', text: '붙여 넣은\n긴 글', kind: 'change' })
    await pane.press({ key: 'slack-clear' })
    expect(JSON.stringify(await pane.find({ key: 'slack-write-D01-room-3' }))).toContain('"value":""')

    // 새 글이 스레드 답글이면 목록에서 방을 눌러도 그 스레드로 바로 연다(채널 기록에는 답글이 없다)
    inbox = search({ ...KEVIN, ts: '1792198500.000001', text: '스레드 새 글', thread: '1792131860.241069' })
    await pane.press({ key: 'slack-back' })
    await pane.press({ key: 'slack-refresh' })
    await wait(50)
    expect(notified).toEqual([{ text: '스레드 새 글', title: 'kevin' }])
    await pane.press({ key: 'slack-room-D01' })
    await wait(50)
    expect(calls.at(-1)?.tool).toBe('slack_read_thread')
    await pane.press({ key: 'slack-back' })
    await wait(50)

    // 새 메시지: 방마다 알림 하나
    inbox = search({ ...GROUP, ts: '1792199000.000001', text: '이거봐요' }, { ...GROUP, ts: '1792199100.000001', text: '<https://example.com|여기>' })
    await pane.press({ key: 'slack-back' })
    await pane.press({ key: 'slack-refresh' })
    await wait(50)
    expect(notified.slice(1)).toEqual([{ text: 'alvin: 여기 (외 1개)', title: 'alvin, bot-x' }])
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('대화방 2 · 안 읽음 2')
    expect(drawn).toContain('● alvin, bot-x')
    // desk-look 의 아래턱 칩이 읽는 안 읽음 수
    expect(unread).toBe(2)
    // 같은 결과를 다시 받아도 또 알리지 않는다
    await pane.press({ key: 'slack-refresh' })
    await wait(50)
    expect(notified).toHaveLength(2)

    // 닫기: 한 번 누르면 확인 문구, 다시 눌러야 닫힌다
    expect(((await pane.find({ type: 'Button', key: 'slack-close-C02' })) as { props?: { label?: string } } | undefined)?.props?.label).toBe(' ✕ ')
    await pane.press({ key: 'slack-close-C02' })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('닫을까요?')
    await pane.press({ key: 'slack-close-C02' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).not.toContain('alvin')
    expect(drawn).toContain('kevin')

    // 모두 닫기도 두 번 눌러야, 닫은 방은 새 메시지가 와야 다시 뜬다
    await pane.press({ key: 'slack-close-all' })
    expect(JSON.stringify(await pane.drawn())).toContain('모두 닫을까요?')
    await pane.press({ key: 'slack-close-all' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).not.toContain('kevin')
    expect(drawn).toContain('대화방 0')
    expect(await pane.find({ type: 'Button', key: 'slack-close-all' })).toBeUndefined()
    inbox = search({ ...KEVIN, ts: '1792199200.000001', text: '다시 왔어요' })
    await pane.press({ key: 'slack-refresh' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('kevin')
    expect(drawn).not.toContain('alvin')
    await pane.unmount()
  })
})
