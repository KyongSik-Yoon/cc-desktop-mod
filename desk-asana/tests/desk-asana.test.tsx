import type { On } from 'claude-code'
import { describe, expect, test, type TestBody } from 'claude-code/testing'

import { asanaPrompt, commentCall, createCall, createdGid, doneSince, dueChip, duePresets, findAsanaServer, groupTasks, keyFieldNames, keySearchCalls, keyFieldGids, listCalls, mentionHtml, nextOffset, notesMarkdown, parseDue, patchTask, projectTasksCall, searchCall, sectionsCall, storyPatch, storyView, textDiff, toDetail, toProjects, toSections, toStory, toTasks, updateCall, updateProblem } from '../hooks/asana'
import { setLang } from '../hooks/i18n'
import { parseBlocks, parseInline, plainText } from '../hooks/shared/markdown'
import { treeRows } from '../hooks/shared/jumps'

const KO = { options: { language: 'ko' } }
const VIEWPORT = { columns: 100, rows: 40 }
// 테스트 환경의 실제 시간 대기(타입 정의에 setTimeout 이 없어 globalThis 로).
const wait = (ms: number) =>
  new Promise<void>(resolve => (globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => void }).setTimeout(resolve, ms))


describe('Asana 패널', () => {
  const V2 = ['get_my_tasks', 'search_tasks', 'get_task', 'get_task_stories', 'add_comment', 'update_tasks', 'search_objects', 'get_me', 'get_projects', 'get_tasks'].map(tool => `mcp__asana-v2__${tool}`)
  const V1 = [
    'asana_search_tasks',
    'asana_get_task',
    'asana_get_stories_for_task',
    'asana_create_task_story',
    'asana_update_task',
    'asana_typeahead_search',
    'asana_get_user',
    'asana_get_projects',
    'asana_get_tasks',
  ].map(
    tool => `mcp__claude_ai_asana__${tool}`,
  )

  test('서버는 v2(get_my_tasks)를 먼저, 없으면 claude.ai 커넥터를 쓰고, 패널이 쓰는 도구가 다 있어야 한다', () => {
    expect(findAsanaServer(['Read', ...V1, ...V2])).toEqual({ name: 'asana-v2', dialect: 'v2' })
    expect(findAsanaServer(V1)).toEqual({ name: 'claude_ai_asana', dialect: 'v1' })
    expect(findAsanaServer(V2.filter(name => !name.endsWith('add_comment')))).toBeNull()
    expect(findAsanaServer(['mcp__other__get_my_tasks'])).toBeNull()
  })

  test('상세는 v2 댓글과 v1 활동에서 댓글만 고르고, 드롭다운 필드만 바꿀 수 있게 둔다', () => {
    const task = {
      data: {
        gid: '1',
        name: 'API 25',
        notes: '본문',
        completed: false,
        assignee: { gid: 'u1', name: 'Sam' },
        memberships: [{ project: { name: 'Support' }, section: { name: '이슈' } }],
        custom_type_status_option: { name: 'Open' },
        custom_type: { status_options: [{ gid: 's1', name: 'Open' }, { gid: 's2', name: 'Done' }, { gid: 's3', name: '옛 상태', enabled: false }] },
        custom_fields: [
          { gid: 'f1', name: 'Issue Type', type: 'enum', display_value: '질문', enum_options: [{ gid: 'o1', name: '질문' }, { gid: 'o2', name: '옛것', enabled: false }] },
          { gid: 'f2', name: '고객사', type: 'text', display_value: 'ACME' },
        ],
        comments: [{ gid: 'c1', text: '확인바랍니다', created_at: '2026-10-14T07:33:47Z', created_by: { name: 'Alex' }, resource_subtype: 'comment_added' }],
      },
    }
    const v2 = toDetail(task)
    expect(v2?.status).toBe('Open')
    expect(v2?.statuses).toEqual([{ gid: 's1', name: 'Open' }, { gid: 's2', name: 'Done' }])
    expect(v2?.places).toEqual(['Support › 이슈'])
    expect(v2?.comments.map(c => c.author)).toEqual(['Alex'])
    expect(v2?.fields[0]?.options).toEqual([{ gid: 'o1', name: '질문' }])
    expect(v2?.fields[1]?.options).toBeNull()
    const stories = {
      data: [
        { gid: 's1', text: 'X added this task', resource_subtype: 'added_to_project', created_by: { name: 'X' } },
        { gid: 's2', text: '첫 댓글', resource_subtype: 'comment_added', created_by: { name: 'Y' }, created_at: '2026-10-15T00:00:00Z' },
      ],
    }
    expect(toDetail(task, stories)?.comments.map(c => c.text)).toEqual(['첫 댓글'])
    // v2 stories 는 최근 것부터, html_text 를 서식으로. stories 가 목록이 아니면 get_task 의 평문 댓글
    const latest = {
      data: [
        { gid: 'c3', text: 'https://app.asana.com/0/9/ 둘째', html_text: '<body><a href="https://app.asana.com/0/9/" data-asana-type="user">@Albert</a> 둘째<ul><li><strong>본문</strong>: <code>a=b</code></li></ul></body>', resource_subtype: 'comment_added', created_at: '2026-10-16T00:00:00Z' },
        { gid: 'c2', text: '첫째', html_text: '<body>첫째</body>', resource_subtype: 'comment_added', created_at: '2026-10-15T00:00:00Z' },
      ],
    }
    expect(toDetail(task, latest)?.comments.map(c => [c.gid, c.richText])).toEqual([
      ['c2', '첫째'],
      ['c3', '[@Albert](https://app.asana.com/0/9/) 둘째\n\n- **본문**: `a=b`'],
    ])
    expect(toDetail(task, { data: { gid: 'x' } })?.comments.map(c => [c.text, c.richText])).toEqual([['확인바랍니다', null]])
  })

  test('Asana 본문 html_notes 를 마크다운으로 옮겨 서식을 살린다', () => {
    const html =
      '<body><h2>목적</h2>CH 저장량을 줄이려고 <strong>프로파일 샘플링</strong>을 씁니다.\n두 번째 문단 *별* a_b\n' +
      '<ul><li>버퍼(<code>profile_buffer_size</code>)마다 <a href="https://app.asana.com/0/0/1/f/" data-asana-gid="1" data-asana-type="task">[의견] 정리</a> 참고' +
      '<ul><li>안쪽</li></ul></li></ul><ol><li>에러 → 저장</li><li>나머지</li></ol>' +
      '<pre>map&lt;int64, int64&gt; a = 2;  // 기존</pre>- 줄 머리 대시\n1. 번호 같은 글<hr/><blockquote>인용</blockquote></body>'
    const md = notesMarkdown(html)
    expect(md).toBe(
      [
        '## 목적',
        'CH 저장량을 줄이려고 **프로파일 샘플링**을 씁니다.',
        '두 번째 문단 \\*별\\* a\\_b',
        '- 버퍼(`profile_buffer_size`)마다 [\\[의견\\] 정리](https://app.asana.com/0/0/1/f/) 참고\n  - 안쪽',
        '1. 에러 → 저장\n2. 나머지',
        '```\nmap<int64, int64> a = 2;  // 기존\n```',
        '\\- 줄 머리 대시',
        '1\\. 번호 같은 글',
        '***',
        '> 인용',
      ].join('\n\n'),
    )
    const blocks = parseBlocks(md)
    expect(blocks.map(block => block.kind)).toEqual(['heading', 'paragraph', 'paragraph', 'list', 'list', 'code', 'paragraph', 'paragraph', 'rule', 'quote'])
    const text = (index: number) => {
      const block = blocks[index]
      return block?.kind === 'paragraph' ? plainText(parseInline(block.text)) : null
    }
    expect(text(2)).toBe('두 번째 문단 *별* a_b')
    expect(text(6)).toBe('- 줄 머리 대시')
    expect(text(7)).toBe('1. 번호 같은 글')
    const list = blocks[3]
    const link = list?.kind === 'list' ? parseInline(list.items[0]?.blocks[0]?.kind === 'paragraph' ? list.items[0].blocks[0].text : '').find(node => node.kind === 'link') : undefined
    expect(link?.kind === 'link' ? [link.href, plainText(link.children)] : null).toEqual(['https://app.asana.com/0/0/1/f/', '[의견] 정리'])
    expect(toDetail({ data: { gid: '1', html_notes: '<body>a</body>' } })?.richNotes).toBe('a')
    expect(toDetail({ data: { gid: '1', notes: 'a' } })?.richNotes).toBeNull()
  })

  test('바꾸기 호출 모양과, v2 가 키를 버려 0건이면 실패로 본다', () => {
    const v2 = { name: 'asana-v2', dialect: 'v2' } as const
    const v1 = { name: 'claude_ai_asana', dialect: 'v1' } as const
    expect(updateCall(v2, '1', { field: 'f1', option: 'o1' })).toEqual({ tool: 'update_tasks', args: { tasks: [{ task: '1', custom_fields: { f1: 'o1' } }] } })
    expect(updateCall(v1, '1', { field: 'f1', option: 'o1' })).toEqual({ tool: 'asana_update_task', args: { task_id: '1', custom_fields: '{"f1":"o1"}' } })
    expect(updateCall(v1, '1', { assignee: 'me' }).args).toEqual({ task_id: '1', assignee: 'me' })
    expect(updateProblem(v2, { data: [], failed: [], summary: 'Updated 0 of 1 tasks.' })).toBe('Updated 0 of 1 tasks.')
    expect(updateProblem(v2, { data: [{ gid: '1' }], failed: [] })).toBeNull()
    expect(updateProblem(v2, { data: [], failed: [{ errors: ['Not a user'] }] })).toContain('Not a user')
  })

  test('마감일 칩과 프로젝트 묶음', () => {
    expect(dueChip('2026-10-15', '2026-10-16')).toEqual({ text: '10/15', level: 'danger' })
    expect(dueChip('2026-10-16', '2026-10-16')?.level).toBe('warning')
    expect(dueChip('2027-01-02', '2026-10-16')).toEqual({ text: '2027/1/2', level: 'muted' })
    expect(dueChip(null, '2026-10-16')).toBeNull()
    const task = (gid: string, project: string | null) => ({ gid, name: gid, key: null, dueOn: null, project, section: null, url: null, assignee: null, isDone: false, status: null })
    expect(groupTasks([task('a', null), task('b', 'P'), task('c', 'Q'), task('d', 'P')]).map(g => [g.name, g.tasks.map(t => t.gid)])).toEqual([
      ['P', ['b', 'd']],
      ['Q', ['c']],
      [null, ['a']],
    ])
  })

  test('목록 → 상세 → 댓글 달기·Claude 에게 맡기기·담당자 두 번 눌러 넘기기', KO, async ($, on) => {
    const calls: Array<{ server: string; tool: string; args: Record<string, unknown> }> = []
    const filled: string[] = []
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-16T03:00:00Z') }))
    on('clock.after', () => new Promise(() => undefined) as never)
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.toast', () => ({ value: undefined as never }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('prompt.fill', ($, e) => {
      filled.push((e as { text: string }).text)
      return { isFilled: true } as never
    })
    on('tool.list', () => ({ value: [...V1, ...V2].map(name => ({ name, description: '', mcp: true })) }))
    // 세션 판정은 ask 여도 플러그인의 $.mcp.call 은 창 없이 돈다(2.1.321). 판정으로 안내하지 않는다
    on('tool.check', ($, e) => ({ decision: e.tool === 'mcp__asana-v2__add_comment' ? 'ask' : 'allow' }) as never)
    on('mcp.call', ($, e) => {
      calls.push({ server: e.server, tool: e.tool, args: e.args })
      switch (e.tool) {
        case 'get_my_tasks':
          return text({
            data: [
              { gid: '1', name: 'API 25 문의', due_on: '2026-10-10', memberships: [{ project: { name: 'Support' } }] },
              { gid: '2', name: '혼자 하는 일', due_on: null, memberships: [] },
            ],
          })
        case 'get_task':
          return text({
            data: {
              gid: '1',
              name: 'API 25 문의',
              notes: '운영 제약 확인',
              assignee: { gid: 'u1', name: 'Sam' },
              custom_type_status_option: { name: 'Open' },
              permalink_url: 'https://app.asana.com/x/1',
              comments: [{ gid: 'c1', text: '확인바랍니다', created_by: { name: 'Alex' }, resource_subtype: 'comment_added' }],
            },
          })
        case 'get_task_stories':
          return text({ data: [{ gid: 'c1', text: '확인바랍니다', html_text: '<body>확인<strong>바랍니다</strong></body>', created_by: { name: 'Alex' }, resource_subtype: 'comment_added' }] })
        case 'search_objects':
          return text({ data: [{ gid: 'u9', name: 'Alex', email: 'alex@example.com' }] })
        case 'update_tasks':
          return text({ data: [{ gid: '1' }], failed: [] })
        default:
          return text({ data: { gid: 'new' } })
      }
    })

    await $.command.run({ command: 'desk-asana', args: '' } as never)
    expect(calls[0]).toMatchObject({ server: 'asana-v2', tool: 'get_my_tasks' })
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('내 태스크 2')
    expect(drawn).toContain('Support')
    expect(drawn).toContain('프로젝트 없음')
    expect(drawn).toContain('10/10')
    expect(drawn).not.toContain('desk-grant')

    await pane.press({ key: 'asana-task-1' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('● Open')
    expect(drawn).toContain('운영 제약 확인')
    // 댓글은 stories 의 html_text 를 서식으로
    expect(calls.find(call => call.tool === 'get_task_stories')?.args).toMatchObject({ task_id: '1', resource_subtype: 'comment_added', sort_ascending: false })
    expect(drawn).toContain('["확인",{"type":"Text","props":{"weight":"semibold"},"children":["바랍니다"]}]')

    await pane.press({ key: 'asana-claude' })
    expect(filled[0]).toContain('Asana 태스크 "API 25 문의"')
    expect(filled[0]).toContain('- Alex: 확인바랍니다')

    await pane.input({ key: 'asana-write-1-0', text: '확인했습니다\n내일 답변' })
    await wait(50)
    expect(calls.find(call => call.tool === 'add_comment')?.args).toEqual({ task_id: '1', text: '확인했습니다\n내일 답변' })

    // 지우기: 쓴 글을 비운 칸을 새 키로 그린다
    await pane.input({ key: 'asana-write-1-1', text: '붙여 넣은\n긴 글', kind: 'change' })
    await pane.press({ key: 'asana-write-clear' })
    expect(JSON.stringify(await pane.find({ key: 'asana-write-1-2' }))).toContain('"value":""')

    // 멘션: 찾은 사람을 누르면 댓글 칸에 "@이름 " 이 끼워지고, 보내면 html_text 의 <a data-asana-gid/> 가 된다
    await pane.press({ key: 'asana-mention' })
    await pane.input({ key: 'asana-mention-search', text: 'nom' })
    await wait(50)
    await pane.press({ key: 'asana-mention-u9' })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('asana-write-1-3')
    expect(drawn).toContain('@Alex ')
    expect(drawn).not.toContain('asana-mention-search')
    await pane.input({ key: 'asana-write-1-3', text: '@Alex 확인 <부탁>\n내일' })
    await wait(50)
    expect(calls.filter(call => call.tool === 'add_comment').at(-1)?.args).toEqual({ task_id: '1', html_text: '<body><a data-asana-gid="u9"/> 확인 &lt;부탁&gt;\n내일</body>' })

    // 담당자: 찾고, 한 번 누르면 확인 문구, 다시 눌러야 넘긴다
    await pane.press({ key: 'asana-assign' })
    await pane.input({ key: 'asana-user-search', text: 'nom' })
    await wait(50)
    await pane.press({ key: 'asana-user-u9' })
    expect(calls.some(call => call.tool === 'update_tasks')).toBe(false)
    expect(JSON.stringify(await pane.drawn())).toContain('Alex 에게 넘길까요?')
    await pane.press({ key: 'asana-user-u9' })
    await wait(50)
    expect(calls.find(call => call.tool === 'update_tasks')?.args).toEqual({ tasks: [{ task: '1', assignee: 'u9' }] })

    await pane.press({ key: 'asana-back' })
    expect(JSON.stringify(await pane.drawn())).toContain('내 태스크')
    await pane.unmount()
  })

  test('하위 태스크: v1 은 완료 여부까지, v2 는 이름만, 상위 태스크도', () => {
    const v1 = toDetail({ data: { gid: 'p', name: '부모', parent: { gid: 'g', name: '할아버지' }, subtasks: [{ gid: 's1', name: '하나', completed: true }, { gid: 's2', name: '둘', completed: false }, { name: 'gid 없음' }] } })
    expect(v1?.parent).toEqual({ gid: 'g', name: '할아버지' })
    expect(v1?.subtasks).toEqual([{ gid: 's1', name: '하나', completed: true }, { gid: 's2', name: '둘', completed: false }])
    const v2 = toDetail({ data: { gid: 'p', name: '부모', parent: null, subtasks: [{ gid: 's1', name: '하나', resource_type: 'task' }] } })
    expect(v2?.parent).toBeNull()
    expect(v2?.subtasks).toEqual([{ gid: 's1', name: '하나', completed: null }])
    expect(toDetail({ data: { gid: 'p', name: '부모' } })?.subtasks).toEqual([])
  })

  test('댓글이 많은 태스크는 창 둘레만 그리되 높이와 버튼은 그대로, 쓰던 댓글은 굴려도 남는다', KO, async ($, on) => {
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-16T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('tool.check', () => ({ decision: 'allow' }) as never)
    on('mcp.call', ($, e) => {
      switch (e.tool) {
        case 'get_my_tasks':
          return text({ data: [{ gid: 'p', name: '큰 태스크', memberships: [] }] })
        case 'get_task':
          return text({ data: { gid: 'p', name: '큰 태스크', notes: Array.from({ length: 30 }, (_, i) => `설명${i}줄`).join('\n\n'), parent: null, subtasks: [] } })
        case 'get_task_stories':
          return text({ data: Array.from({ length: 40 }, (_, i) => ({ gid: `m${i}`, text: `댓글${i}번`, html_text: `<body>댓글${i}번 ${'낱말 '.repeat(i)}</body>`, created_by: { name: 'Alex' }, resource_subtype: 'comment_added' })) })
        default:
          return text({ data: { gid: 'me' } })
      }
    })
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const mount = (scroll?: { offset: number; bodyRows: number }) => $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 60, ...(scroll ? { scroll } : {}) } as never })
    const pane = await mount()
    await pane.press({ key: 'asana-task-p' })
    await wait(50)
    const all = await pane.drawn()
    await pane.unmount()
    const rows = treeRows(all, 60) + 2
    const at = async (offset: number) => {
      const near = await mount({ offset, bodyRows: 20 })
      const tree = await near.drawn()
      await near.unmount()
      return { rows: treeRows(tree, 60), text: JSON.stringify(tree) }
    }
    for (const offset of [0, rows - 20]) {
      const seen = await at(offset)
      expect(seen.rows).toBe(rows)
      expect(seen.text.length).toBeLessThan(JSON.stringify(all).length / 2)
      expect([seen.text.includes('설명0줄'), seen.text.includes('댓글39번')]).toEqual([offset === 0, offset > 0])
      expect(seen.text).toContain('asana-write-p-')
      expect(seen.text).toContain('asana-back-end')
    }
    const last = await mount({ offset: rows - 20, bodyRows: 20 })
    const key = /"key":"(asana-write-p-\d+)"/.exec(JSON.stringify(await last.drawn()))?.[1] ?? ''
    await last.input({ key, text: '쓰던 댓글', kind: 'change' } as never)
    await last.unmount()
    expect((await at(rows - 20)).text).toContain('쓰던 댓글')
    expect((await at(0)).text).toContain('쓰던 댓글')
  })

  test('하위 태스크로 들어가고 뒤로 나오면 상위 태스크, 다시 뒤로는 목록. 설명·하위 태스크·댓글은 줄로 나눈다', KO, async ($, on) => {
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    const tasks: Record<string, unknown> = {
      p: { gid: 'p', name: '부모 태스크', notes: '부모 본문', parent: null, subtasks: [{ gid: 'c', name: '자식 태스크' }] },
      c: { gid: 'c', name: '자식 태스크', notes: '', parent: { gid: 'p', name: '부모 태스크' }, subtasks: [{ gid: 'g', name: '손자 태스크' }] },
      g: { gid: 'g', name: '손자 태스크', notes: '', parent: { gid: 'c', name: '자식 태스크' }, subtasks: [] },
    }
    on('clock.now', () => ({ value: Date.parse('2026-10-16T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('tool.check', () => ({ decision: 'allow' }) as never)
    on('mcp.call', ($, e) => {
      switch (e.tool) {
        case 'get_my_tasks':
          return text({ data: [{ gid: 'p', name: '부모 태스크', memberships: [] }] })
        case 'get_task':
          expect(e.args.include_subtasks).toBe(true)
          return text({ data: tasks[e.args.task_id as string] })
        case 'get_task_stories':
          return text({ data: e.args.task_id === 'p' ? [{ gid: 'm1', text: '부모 댓글', html_text: '<body>부모 댓글</body>', created_by: { name: 'Alex' }, resource_subtype: 'comment_added' }] : [] })
        default:
          return text({ data: { gid: 'me' } })
      }
    })
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 60 } as never })
    await pane.press({ key: 'asana-task-p' })
    await wait(50)
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('"설명"')
    expect(drawn).toContain('"하위 태스크 1"')
    expect(drawn).toContain('"댓글 1"')
    expect(drawn).toContain('● Alex')
    expect(drawn).toContain('› 자식 태스크')
    expect(drawn).toContain('← 목록')
    expect(drawn).not.toContain('asana-parent')

    await pane.press({ key: 'asana-sub-c' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('↑ 부모 태스크')
    expect(drawn).toContain('← 이전 태스크')
    expect(drawn).toContain('› 손자 태스크')
    // 설명이 없어도 쓰는 버튼은 있다
    expect(drawn).toContain('✎ 쓰기')
    expect(drawn).not.toContain('✎ 고치기')

    await pane.press({ key: 'asana-sub-g' })
    await wait(50)
    // ↑ 로 바로 앞 태스크(자식)에 가면 뒤로 가기와 같아 경로가 쌓이지 않는다
    await pane.press({ key: 'asana-parent' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('› 손자 태스크')

    await pane.press({ key: 'asana-back' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('부모 본문')
    expect(drawn).toContain('← 목록')

    await pane.press({ key: 'asana-back' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('내 태스크 1')
    await pane.unmount()
  })

  test('하위 태스크: 늦게 온 다시 읽기는 옮겨 간 태스크를 끌어오지 않고, 펼친 드롭다운은 따라가지 않으며, 50줄까지만', KO, async ($, on) => {
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    const field = { gid: 'f1', name: '우선순위', type: 'enum', display_value: '높음', enum_options: [{ gid: 'o1', name: '높음' }, { gid: 'o2', name: '낮음' }] }
    const many = Array.from({ length: 53 }, (_, index) => ({ gid: `m${index}`, name: `많은 ${index}` }))
    const tasks: Record<string, unknown> = {
      p: { gid: 'p', name: '부모 태스크', notes: '', parent: null, custom_fields: [field], subtasks: [{ gid: 'c', name: '자식 태스크' }, ...many] },
      c: { gid: 'c', name: '자식 태스크', notes: '', parent: { gid: 'p', name: '부모 태스크' }, custom_fields: [field], subtasks: [] },
    }
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => (release = resolve))
    on('clock.now', () => ({ value: Date.parse('2026-10-16T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.toast', () => ({ value: undefined as never }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('tool.check', () => ({ decision: 'allow' }) as never)
    on('mcp.call', async ($, e) => {
      switch (e.tool) {
        case 'get_my_tasks':
          return text({ data: [{ gid: 'p', name: '부모 태스크', memberships: [] }] })
        case 'get_task':
          return text({ data: tasks[e.args.task_id as string] })
        case 'add_comment':
          await gate
          return text({ data: { gid: 'new' } })
        default:
          return text({ data: [] })
      }
    })
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 60 } as never })
    await pane.press({ key: 'asana-task-p' })
    await wait(50)
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('"하위 태스크 54"')
    expect(drawn).toContain('asana-sub-m48')
    expect(drawn).not.toContain('asana-sub-m49')
    expect(drawn).toContain('외 4개는 Asana 에서')

    await pane.press({ key: 'asana-field-f1' })
    expect(JSON.stringify(await pane.drawn())).toContain('asana-option-f1-o2')
    // 부모에 댓글을 보내 놓고, 답이 오기 전에 자식으로 들어간다
    void pane.input({ key: 'asana-write-p-0', text: '보낸다' })
    await wait(20)
    await pane.press({ key: 'asana-sub-c' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('↑ 부모 태스크')
    expect(drawn).not.toContain('asana-option-f1-o2')
    release()
    await wait(80)
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('↑ 부모 태스크')
    expect(drawn).toContain('← 이전 태스크')
    await pane.unmount()
  })

  test('멘션 html: 긴 이름부터, 지운 멘션은 그냥 글, 특수 문자는 이스케이프', () => {
    const kim = { gid: '1', name: 'Kim', email: null }
    const kimLee = { gid: '2', name: 'Kim Lee', email: null }
    expect(mentionHtml('@Kim Lee 와 @Kim 확인', [kim, kimLee])).toBe('<body><a data-asana-gid="2"/> 와 <a data-asana-gid="1"/> 확인</body>')
    expect(mentionHtml('그냥 글 & 끝', [kim])).toBeNull()
    expect(mentionHtml('@A.B 와 @AxB', [{ gid: '3', name: 'A.B', email: null }])).toBe('<body><a data-asana-gid="3"/> 와 @AxB</body>')
    expect(mentionHtml('@R&D 팀', [{ gid: '4', name: 'R&D', email: null }])).toBe('<body><a data-asana-gid="4"/> 팀</body>')
    const v1 = { name: 'claude_ai_asana', dialect: 'v1' as const }
    expect(commentCall(v1, '9', '@Kim 봐 주세요', [kim])).toEqual({ tool: 'asana_create_task_story', args: { task_id: '9', html_text: '<body><a data-asana-gid="1"/> 봐 주세요</body>' } })
    expect(commentCall(v1, '9', '봐 주세요', [kim]).args).toEqual({ task_id: '9', text: '봐 주세요' })
  })

  test('글자 diff: 바뀐 덩어리만, 옛 글 자리로', () => {
    expect(textDiff('abc', 'abc')).toEqual([])
    expect(textDiff('굵게 둔 글', '굵게 고친 글')).toEqual([{ start: 3, end: 4, text: '고친' }])
    expect(textDiff('하나 둘 셋', '하나 둘째 셋 넷')).toEqual([
      { start: 4, end: 4, text: '째' },
      { start: 6, end: 6, text: ' 넷' },
    ])
    expect(textDiff('지울 글', '글')).toEqual([{ start: 0, end: 3, text: '' }])
    expect(textDiff('', '새 글')).toEqual([{ start: 0, end: 0, text: '새 글' }])
    // 거의 새로 쓴 긴 글은 가운데를 통째로 바꾸는 한 덩어리로(기억이 D² 로 불지 않게)
    const old = `머리 ${'가나다라'.repeat(800)} 꼬리`
    const rewritten = `머리 ${'마바사아'.repeat(800)} 꼬리`
    const started = Date.now()
    expect(textDiff(old, rewritten)).toEqual([{ start: 3, end: old.length - 3, text: '마바사아'.repeat(800) }])
    expect(Date.now() - started).toBeLessThan(2000)
    expect(storyPatch(`<body>${old}</body>`, rewritten)).toEqual({ html: `<body>${rewritten}</body>` })
  })

  test('댓글 고치기 원문: 서식은 그대로 두고 바뀐 글자만 html_text 에 끼운다', () => {
    // 실제 Asana 모양(2026-10-19): text 는 멘션을 프로필 URL 로 풀고 서식을 버려 html_text 에서 만든다. 줄바꿈은 \n 그대로
    const html =
      '<body><a href="https://app.asana.com/1/1/profile/2" data-asana-gid="9" data-asana-accessible="true" data-asana-type="user" data-asana-dynamic="true">@Arnold</a> 결론은 <strong>굵게 둔 글</strong> 입니다 &amp; 끝.\n<ul><li>하나</li><li>둘</li></ul>마지막</body>'
    expect(storyView(html)?.text).toBe('@Arnold 결론은 굵게 둔 글 입니다 & 끝.\n• 하나\n• 둘\n마지막')
    // 굵은 글 안·목록 안·끝을 고치면 그 자리만 바뀌고 태그·멘션은 바이트 그대로
    expect(storyPatch(html, '@Arnold 결론은 굵게 고친 글 입니다 & 끝.\n• 하나\n• 둘째\n마지막 (고침)')).toEqual({
      html: '<body><a href="https://app.asana.com/1/1/profile/2" data-asana-gid="9" data-asana-accessible="true" data-asana-type="user" data-asana-dynamic="true">@Arnold</a> 결론은 <strong>굵게 고친 글</strong> 입니다 &amp; 끝.\n<ul><li>하나</li><li>둘째</li></ul>마지막 (고침)</body>',
    })
    // 멘션은 통째로 지울 수 있다
    expect(storyPatch(html, '결론은 굵게 둔 글 입니다 & 끝.\n• 하나\n• 둘\n마지막')).toEqual({
      html: '<body>결론은 <strong>굵게 둔 글</strong> 입니다 &amp; 끝.\n<ul><li>하나</li><li>둘</li></ul>마지막</body>',
    })
    // 멘션 글자 일부, 목록 기호는 못 바꾼다
    expect(storyPatch(html, '@Arnol 결론은 굵게 둔 글 입니다 & 끝.\n• 하나\n• 둘\n마지막')).toEqual({ error: 'format' })
    expect(storyPatch(html, '@Arnold 결론은 굵게 둔 글 입니다 & 끝.\n• 하나\n둘\n마지막')).toEqual({ error: 'format' })
    expect(storyPatch(html, storyView(html)?.text ?? '')).toBeNull()
    // 멘션 바로 뒤에 붙인 글은 멘션 밖, 앞 글 조각에
    expect(storyPatch(html, '@Arnold님 결론은 굵게 둔 글 입니다 & 끝.\n• 하나\n• 둘\n마지막')).toMatchObject({ html: expect.stringContaining('</a>님 결론은') })
  })

  test('댓글 고치기 원문: 이미지·번호 목록·코드 블록·인용도 자리를 지킨다', () => {
    setLang('ko')
    const image = '<body><img src="https://x/a.png" data-asana-gid="1" data-asana-type="attachment" />분석 X-View</body>'
    expect(storyView(image)?.text).toBe('[이미지]분석 X-View')
    expect(storyPatch(image, '[이미지]분석된 X-View')).toEqual({ html: '<body><img src="https://x/a.png" data-asana-gid="1" data-asana-type="attachment" />분석된 X-View</body>' })
    expect(storyPatch(image, '분석 X-View')).toEqual({ error: 'format' })

    const blocks = '<body>머리\n<ol><li>첫째</li><li>둘째</li></ol><pre>a &lt; b\nc</pre><blockquote>인용 <a href="https://e.x/">https://e.x/</a></blockquote>꼬리</body>'
    expect(storyView(blocks)?.text).toBe('머리\n1. 첫째\n2. 둘째\na < b\nc\n인용 https://e.x/\n꼬리')
    expect(storyPatch(blocks, '머리말\n1. 첫째\n2. 둘째\na <= b\nc\n인용문 https://e.x/\n꼬리')).toEqual({
      html: '<body>머리말\n<ol><li>첫째</li><li>둘째</li></ol><pre>a &lt;= b\nc</pre><blockquote>인용문 <a href="https://e.x/">https://e.x/</a></blockquote>꼬리</body>',
    })
    expect(storyPatch('<body></body>', '새 글')).toEqual({ html: '<body>새 글</body>' })

    // 고친 조각 안의 안 바꾼 글자는 원래 모양(&quot;)을 지킨다
    expect(storyPatch('<body>&quot;기획&quot; 확인</body>', '"기획" 다시 확인')).toEqual({ html: '<body>&quot;기획&quot; 다시 확인</body>' })
    // 줄 첫머리 목록 기호 바로 앞에 쓴 글은 앞 문단 끝으로 갈 수밖에 없어 거절하고, 줄로 끝나면(새 줄 넣기) 받는다
    const list = '<body>머리\n<ul><li>하나</li></ul></body>'
    expect(storyPatch(list, '머리\n앞• 하나')).toEqual({ error: 'format' })
    expect(storyPatch(list, '머리\n새 줄\n• 하나')).toEqual({ html: '<body>머리\n새 줄\n<ul><li>하나</li></ul></body>' })
  })

  const editMock = (
    on: On,
    fetched: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }>,
    { tokenOwner = 'u1', toasts = [] as string[], storyHtml = (): string => '<body><a data-asana-gid="u9" data-asana-type="user">@Alex</a> 확인</body>', putStatus = (): number => 200, tools = [] as string[] } = {},
  ) => {
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-16T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.toast', ($, e) => {
      toasts.push(JSON.stringify(e))
      return { value: undefined as never }
    })
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('mcp.call', ($, e) => {
      tools.push(e.tool)
      if (e.tool === 'get_my_tasks') return text({ data: [{ gid: '1', name: 'API 25 문의', memberships: [] }] })
      if (e.tool === 'get_me') return text({ data: { gid: 'u1', name: 'Sam' } })
      // stories 를 못 읽으면 get_task 의 평문 댓글을 쓴다
      if (e.tool === 'get_task_stories') return { value: { content: [{ type: 'text', text: 'boom' }], isError: true } }
      return text({
        data: {
          gid: '1',
          name: 'API 25 문의',
          custom_type_status_option: { name: '검토 중' },
          custom_type: { status_options: [{ gid: 'st1', name: '검토 중' }, { gid: 'st2', name: '진행 중' }] },
          comments: [
            { gid: 'c1', text: '@Alex 확인', created_by: { gid: 'u1', name: 'Sam' }, resource_subtype: 'comment_added' },
            { gid: 'c2', text: '남의 댓글', created_by: { gid: 'u9', name: 'Alex' }, resource_subtype: 'comment_added' },
          ],
        },
      })
    })
    on('http.fetch', ($, e) => {
      // 이 플러그인은 글 본문만 보낸다(base64 본문은 없음)
      fetched.push({ url: e.url, init: e.init && { ...e.init, body: typeof e.init.body === 'string' ? e.init.body : undefined } })
      const body = e.url.includes('/users/me')
        ? { data: { gid: tokenOwner } }
        : e.init?.method === 'PUT'
          ? { data: { gid: 'c1', text: '고친 글' } }
          : { data: { gid: 'c1', html_text: storyHtml(), created_by: { gid: 'u1' } } }
      if (e.init?.method === 'PUT' && putStatus() !== 200) return { value: { status: putStatus(), ok: false, headers: {}, text: JSON.stringify({ errors: [{ message: 'Forbidden' }] }) } } as never
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(body) } } as never
    })
  }
  const openTask = async ($: Parameters<TestBody>[0]) => {
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    await pane.press({ key: 'asana-task-1' })
    await wait(50)
    return pane
  }

  test('댓글 고치기: 토큰이 있으면 내 댓글만 ✎, REST 로 원문을 읽어 멘션을 지키며 고친다', { options: { language: 'ko', asanaToken: ' pat-1 ' } }, async ($, on) => {
    const fetched: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = []
    const tools: string[] = []
    editMock(on, fetched, { tools })
    const pane = await openTask($)
    expect(tools).toContain('get_task_stories')
    expect(await pane.find({ key: 'asana-edit-c1' })).toBeDefined()
    expect(await pane.find({ key: 'asana-edit-c2' })).toBeUndefined()

    await pane.press({ key: 'asana-edit-c1' })
    await wait(50)
    expect(fetched.map(call => call.url).sort()).toEqual([
      'https://app.asana.com/api/1.0/stories/c1?opt_fields=html_text,created_by.gid',
      'https://app.asana.com/api/1.0/users/me?opt_fields=gid',
    ])
    expect(fetched[0]?.init?.headers?.Authorization).toBe('Bearer pat-1')
    expect(JSON.stringify(await pane.drawn())).toContain('asana-editing-c1')

    // 지우기: 원문을 비운 칸을 새 키로 그린다
    await pane.press({ key: 'asana-edit-clear-c1' })
    expect(JSON.stringify(await pane.find({ key: 'asana-editing-c1-1' }))).toContain('"value":""')

    await pane.input({ key: 'asana-editing-c1-1', text: '@Alex 다시 확인' })
    await wait(50)
    const put = fetched.find(call => call.init?.method === 'PUT')
    expect(put?.url).toBe('https://app.asana.com/api/1.0/stories/c1?opt_fields=text')
    expect(JSON.parse(put?.init?.body ?? '{}')).toEqual({ data: { html_text: '<body><a data-asana-gid="u9" data-asana-type="user">@Alex</a> 다시 확인</body>' } })
    expect(JSON.stringify(await pane.drawn())).not.toContain('asana-editing-c1')
    await pane.unmount()
  })

  test('댓글 고치기: 토큰 주인이 쓴 댓글이 아니면 열지 않는다', { options: { language: 'ko', asanaToken: 'pat-2' } }, async ($, on) => {
    const fetched: Array<{ url: string; init?: { method?: string } }> = []
    const toasts: string[] = []
    editMock(on, fetched, { tokenOwner: 'someone-else', toasts })
    const pane = await openTask($)
    await pane.press({ key: 'asana-edit-c1' })
    await wait(50)
    expect(toasts.join()).toContain('내가 쓴 댓글만')
    expect(JSON.stringify(await pane.drawn())).not.toContain('asana-editing-c1')
    expect(fetched.some(call => call.init?.method === 'PUT')).toBe(false)
    await pane.unmount()
  })

  test('댓글 고치기: 서식이 있어도 열고 바뀐 글자만 보내며, 서식 자리를 건드리거나 저장이 실패하면 고치던 글을 둔다', { options: { language: 'ko', asanaToken: 'pat-3' } }, async ($, on) => {
    const fetched: Array<{ url: string; init?: { method?: string; body?: string } }> = []
    const toasts: string[] = []
    let status = 403
    editMock(on, fetched, { toasts, storyHtml: () => '<body>목록\n<ul><li><strong>하나</strong></li></ul></body>', putStatus: () => status })
    const pane = await openTask($)
    await pane.press({ key: 'asana-edit-c1' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('목록\\n• 하나')

    // 목록 기호를 지우면 보내지 않는다
    await pane.input({ key: 'asana-editing-c1-0', text: '목록\n하나' })
    await wait(50)
    expect(toasts.join()).toContain('목록 기호')
    expect(fetched.some(call => call.init?.method === 'PUT')).toBe(false)
    // 칸은 Enter 뒤에 비므로 고치던 글을 새 키로 다시 그린다
    expect(JSON.stringify(await pane.find({ key: 'asana-editing-c1-1' }))).toContain('목록\\n하나')

    // 저장이 거절되면 고치던 글을 둔다
    await pane.input({ key: 'asana-editing-c1-1', text: '목록\n• 하나둘' })
    await wait(50)
    expect(toasts.join()).toContain('Forbidden')
    expect(JSON.stringify(await pane.find({ key: 'asana-editing-c1-2' }))).toContain('하나둘')

    status = 200
    await pane.input({ key: 'asana-editing-c1-2', text: '목록\n• 하나둘' })
    await wait(50)
    expect(JSON.parse(fetched.filter(call => call.init?.method === 'PUT').at(-1)?.init?.body ?? '{}')).toEqual({
      data: { html_text: '<body>목록\n<ul><li><strong>하나둘</strong></li></ul></body>' },
    })
    expect(JSON.stringify(await pane.drawn())).not.toContain('asana-editing-c1')
    await pane.unmount()
  })

  test('댓글 고치기: 토큰이 없으면 REST 를 부르지 않고 넣는 법을 알린다', KO, async ($, on) => {
    const fetched: Array<{ url: string }> = []
    editMock(on, fetched)
    const pane = await openTask($)
    await pane.press({ key: 'asana-edit-c1' })
    await wait(50)
    const drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('개인 토큰(PAT)이 있어야')
    expect(drawn).toContain('/plugin configure desk-asana@cc-desktop-mod')
    expect(fetched).toEqual([])
    await pane.press({ key: 'asana-edit-c1' })
    expect(JSON.stringify(await pane.drawn())).not.toContain('개인 토큰(PAT)이 있어야')
    await pane.unmount()
  })

  test('상태 바꾸기: 토큰이 있으면 고른 상태를 REST 로 바꾸고 상세를 다시 읽는다', { options: { language: 'ko', asanaToken: 'pat-4' } }, async ($, on) => {
    const fetched: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = []
    editMock(on, fetched)
    const pane = await openTask($)
    expect(await pane.find({ key: 'asana-status-st2' })).toBeUndefined()
    await pane.press({ key: 'asana-status' })
    expect(JSON.stringify(await pane.find({ key: 'asana-status-st1' }))).toContain('✓ 검토 중')
    await pane.press({ key: 'asana-status-st2' })
    await wait(50)
    expect(fetched.map(call => call.url)).toEqual(['https://app.asana.com/api/1.0/tasks/1?opt_fields=gid'])
    expect(fetched[0]?.init?.method).toBe('PUT')
    expect(fetched[0]?.init?.headers?.Authorization).toBe('Bearer pat-4')
    expect(JSON.parse(fetched[0]?.init?.body ?? '{}')).toEqual({ data: { custom_type_status_option: 'st2' } })
    expect(await pane.find({ key: 'asana-status-st2' })).toBeUndefined()
    await pane.unmount()
  })

  test('상태 바꾸기: 토큰이 없으면 REST 를 부르지 않고 넣는 법을 알린다', KO, async ($, on) => {
    const fetched: Array<{ url: string }> = []
    editMock(on, fetched)
    const pane = await openTask($)
    await pane.press({ key: 'asana-status' })
    const drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('상태 바꾸기는 Asana 개인 토큰(PAT)이 있어야')
    expect(drawn).not.toContain('asana-status-st2')
    expect(fetched).toEqual([])
    await pane.unmount()
  })

  test('내 태스크: 최근 14일 안에 완료된 것도 읽어 끝에 상태와 함께 묶는다(v1 은 완료 쪽을 따로 부른다)', KO, async ($, on) => {
    const since = doneSince(Date.parse('2026-10-17T03:00:00Z'))
    expect(since).toBe('2026-10-03T03:00:00.000Z')
    expect(listCalls({ name: 'a', dialect: 'v2' }, since).map(call => call.args.completed_since)).toEqual([since])
    expect(listCalls({ name: 'a', dialect: 'v1' }, since).map(call => [call.args.completed, call.args.completed_at_after])).toEqual([
      [false, undefined],
      [true, since],
    ])

    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-17T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('mcp.call', () =>
      text({
        data: [
          { gid: '1', name: '진행하는 일', memberships: [] },
          { gid: '2', name: '멈춘 일', completed: true, custom_type_status_option: { name: '보류' }, memberships: [] },
          { gid: '3', name: '끝낸 일', completed: true, memberships: [] },
        ],
      }),
    )
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    await wait(50)
    const drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('내 태스크 1')
    expect(drawn).toContain('최근 14일 완료 · 2')
    expect(drawn).toContain('● 보류')
    expect(drawn.indexOf('진행하는 일')).toBeLessThan(drawn.indexOf('최근 14일 완료'))
    expect(JSON.stringify(await pane.find({ key: 'asana-task-2' }))).toContain('"dimColor":true')
    await pane.unmount()
  })

  test('태스크 키: 설정한 필드가 없으면 제목만, 있으면 목록·검색·맡기기에 키를', () => {
    const v2 = { name: 'asana-v2', dialect: 'v2' } as const
    const v1 = { name: 'asana', dialect: 'v1' } as const
    expect(keyFieldNames(undefined)).toEqual([])
    expect(keyFieldNames(' JKD , ,J5S ')).toEqual(['JKD', 'J5S'])
    // 설정이 없으면 목록 응답을 예전 그대로(필드를 읽지 않는다)
    for (const call of [...listCalls(v2, 'x'), ...listCalls(v1, 'x'), projectTasksCall(v2, 'p', 'x', []), searchCall(v2, 'a')]) {
      expect(String(call.args.opt_fields)).not.toContain('custom_fields')
    }
    for (const call of [...listCalls(v2, 'x', ['JKD']), ...listCalls(v1, 'x', ['JKD']), projectTasksCall(v2, 'p', 'x', ['JKD']), searchCall(v2, 'a', ['JKD'])]) {
      expect(String(call.args.opt_fields)).toContain('custom_fields.name,custom_fields.display_value')
    }
    const json = {
      data: [
        { gid: '1', name: 'a', custom_fields: [{ gid: 'f1', name: 'JKD', display_value: 'ABC-12' }] },
        { gid: '2', name: 'b', custom_fields: [{ gid: 'f2', name: 'J5S', display_value: 'XY-3' }, { gid: 'f1', name: 'JKD', display_value: null }] },
        { gid: '3', name: 'c', custom_fields: [{ gid: 'f9', name: '메모', display_value: 'ABC-99' }] },
        { gid: '4', name: 'd' },
      ],
    }
    expect(toTasks(json).map(task => task.key)).toEqual([null, null, null, null])
    expect(toTasks(json, ['JKD', 'J5S']).map(task => task.key)).toEqual(['ABC-12', 'XY-3', null, null])
    // 필드 이름은 대소문자를 가리지 않는다
    expect(toTasks(json, ['jkd']).map(task => task.key)).toEqual(['ABC-12', null, null, null])
    expect(keyFieldGids(json, ['jkd'])).toEqual(['f1'])
    expect(keyFieldGids(json, ['JKD', 'J5S'])).toEqual(['f1', 'f2'])
    // 키 모양 검색어만 키 필드마다 값으로 찾는다(대문자로, 글자 검색처럼 열린 것만)
    expect(keySearchCalls(v2, '각 제품', ['JKD'], ['f1'])).toEqual([])
    expect(keySearchCalls(v1, 'abc-12', ['JKD'], ['f1', 'f2']).map(call => [call.tool, call.args.custom_fields, call.args.completed])).toEqual([
      ['asana_search_tasks', '{"f1.value":"ABC-12"}', false],
      ['asana_search_tasks', '{"f2.value":"ABC-12"}', false],
    ])
    const detail = (keyFields: string[]) => toDetail({ data: { gid: '1', name: '조사', custom_fields: [{ gid: 'f1', name: 'JKD', type: 'text', display_value: 'ABC-12' }] } }, undefined, keyFields)
    expect(detail([])?.key).toBeNull()
    expect(asanaPrompt(detail(['JKD'])!).split('\n')[0]).toContain('ABC-12 "조사"')
    expect(asanaPrompt(detail([])!).split('\n')[0]).not.toContain('ABC-12')
    // 0.55.2 전에 연 상세(리로드 뒤 남은 atom)에는 key 가 없다
    expect(asanaPrompt({ ...detail([])!, key: undefined }).split('\n')[0]).toBe('Asana 태스크 "조사" 을(를) 함께 봐 주세요.')
  })

  test('태스크 키: 제목 뒤에 흐리게, 키로 찾은 태스크를 검색 결과 맨 앞에', { options: { language: 'ko', asanaKeyField: 'JKD' } }, async ($, on) => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    const jkd = (value: string) => [{ gid: 'f1', name: 'JKD', display_value: value }]
    on('clock.now', () => ({ value: Date.parse('2026-10-17T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('mcp.call', ($, e) => {
      calls.push({ tool: e.tool, args: e.args })
      if (e.tool === 'get_my_tasks') return text({ data: [{ gid: '1', name: '키 있는 일', custom_fields: jkd('ABC-12'), memberships: [] }] })
      if (e.tool === 'search_tasks' && e.args.custom_fields !== undefined) {
        return text({ data: [{ gid: '9', name: '남의 일', custom_fields: jkd('ABC-7'), memberships: [] }] })
      }
      return text({ data: [{ gid: '8', name: 'ABC-7 을 말하는 일', custom_fields: jkd('ABC-8'), memberships: [] }, { gid: '9', name: '남의 일', custom_fields: jkd('ABC-7'), memberships: [] }] })
    })
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    await wait(50)
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('키 있는 일')
    expect(drawn).toContain(' ABC-12')
    expect(drawn.indexOf('키 있는 일')).toBeLessThan(drawn.indexOf('ABC-12'))
    expect(drawn).toContain('또는 JKD 키로')
    await pane.input({ key: 'asana-search-0', text: 'abc-7' })
    await wait(50)
    expect(calls.filter(call => call.tool === 'search_tasks').map(call => call.args.custom_fields)).toEqual([undefined, '{"f1.value":"ABC-7"}'])
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('검색 \\"abc-7\\" 2')
    expect(drawn.indexOf('남의 일')).toBeLessThan(drawn.indexOf('ABC-7 을 말하는 일'))
    await pane.unmount()
  })

  test('검색창: 워크스페이스 태스크를 담당자와 함께, 상세에서 돌아오면 검색 결과, ✕ 나 빈 검색이면 내 태스크', KO, async ($, on) => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-16T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('mcp.call', ($, e) => {
      calls.push({ tool: e.tool, args: e.args })
      if (e.tool === 'get_my_tasks') return text({ data: [{ gid: '1', name: '내 일', memberships: [] }] })
      if (e.tool === 'search_tasks') {
        return text({ data: [{ gid: '7', name: 'API 25 문의', assignee: { gid: 'u9', name: 'Alex' }, memberships: [{ project: { name: 'Product Support' } }] }] })
      }
      return text({ data: { gid: '7', name: 'API 25 문의', assignee: { gid: 'u9', name: 'Alex' } } })
    })

    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    await pane.input({ key: 'asana-search-0', text: ' API ' })
    await wait(50)
    expect(calls.find(call => call.tool === 'search_tasks')?.args).toMatchObject({ text: 'API', completed: false })
    expect(String(calls.find(call => call.tool === 'search_tasks')?.args.opt_fields)).toContain('assignee.name')
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('검색 \\"API\\" 1')
    expect(drawn).toContain('Product Support')
    expect(drawn).toContain(' Alex')
    expect(drawn).not.toContain('내 일')

    await pane.press({ key: 'asana-task-7' })
    await wait(50)
    expect(calls.filter(call => call.tool === 'get_task').at(-1)).toMatchObject({ tool: 'get_task', args: { task_id: '7' } })
    await pane.press({ key: 'asana-back' })
    expect(JSON.stringify(await pane.drawn())).toContain('API 25 문의')

    // ↻ 는 검색을 다시 한다
    await pane.press({ key: 'asana-refresh' })
    await wait(50)
    expect(calls.filter(call => call.tool === 'search_tasks').length).toBe(2)

    await pane.press({ key: 'asana-search-clear' })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('내 태스크 1')
    expect(drawn).toContain('내 일')

    await pane.input({ key: 'asana-search-1', text: 'API' })
    await wait(50)
    await pane.input({ key: 'asana-search-1', text: '  ' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('내 태스크 1')
    await pane.unmount()
  })

  test('프로젝트 응답: 내가 멤버인지, 최근에 바뀐 것부터, 태스크는 고른 프로젝트의 섹션으로', () => {
    const projects = toProjects(
      {
        data: [
          { gid: 'p1', name: '옛 일', members: [{ gid: 'me' }], modified_at: '2026-01-01T00:00:00Z' },
          { gid: 'p2', name: 'Platform', members: [{ gid: 'u2' }, { gid: 'me' }], modified_at: '2026-10-16T00:00:00Z', task_counts: { num_incomplete_tasks: 77 } },
          { gid: 'p3', name: '남의 일', members: [{ gid: 'u2' }], modified_at: '2026-10-17T00:00:00Z' },
        ],
      },
      'me',
    )
    expect(projects.map(p => [p.gid, p.isMine, p.members, p.open])).toEqual([
      ['p3', false, 1, null],
      ['p2', true, 2, 77],
      ['p1', true, 1, null],
    ])
    // 두 프로젝트에 걸친 태스크는 고른 프로젝트의 섹션을 쓴다
    const tasks = toTasks(
      { data: [{ gid: 't1', name: 'x', memberships: [{ project: { gid: 'p9', name: 'Other' }, section: { name: '딴 섹션' } }, { project: { gid: 'p2', name: 'Platform' }, section: { name: '백엔드' } }] }] },
      [],
      'p2',
    )
    expect(tasks[0]).toMatchObject({ project: 'Platform', section: '백엔드' })
    expect(nextOffset({ data: [], next_page: { offset: 'abc' } })).toBe('abc')
    expect(nextOffset({ data: [], next_page: null })).toBeNull()
    const v2 = { name: 'asana-v2', dialect: 'v2' } as const
    expect(projectTasksCall(v2, 'p2', '2026-10-17T03:00:00.000Z', [])).toMatchObject({ tool: 'get_tasks', args: { project: 'p2', completed_since: '2026-10-17T03:00:00.000Z', limit: 100 } })
    // 사용자 정의 필드를 실으면 응답이 커져 반 쪽으로 시작한다
    expect(projectTasksCall(v2, 'p2', '2026-10-17T03:00:00.000Z', ['JKD']).args.limit).toBe(50)
  })

  test('프로젝트 탭: 내 프로젝트 → 섹션별 모든 사람의 열린 태스크 → 상세 → 돌아오면 그 프로젝트', KO, async ($, on) => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-17T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    on('mcp.call', ($, e) => {
      calls.push({ tool: e.tool, args: e.args })
      const apm = (gid: string, name: string, section: string, assignee: string) => ({
        gid,
        name,
        assignee: { gid: assignee, name: assignee },
        memberships: [{ project: { gid: 'p2', name: 'Platform' }, section: { name: section } }],
      })
      switch (e.tool) {
        case 'get_my_tasks':
          return text({ data: [] })
        case 'get_me':
          return text({ data: { gid: 'me', name: 'Sam' } })
        case 'get_projects':
          return e.args.offset === undefined
            ? text({ data: [{ gid: 'p2', name: 'Platform', members: [{ gid: 'me' }], modified_at: '2026-10-16T00:00:00Z', task_counts: { num_incomplete_tasks: 3 } }], next_page: { offset: 'pg2' } })
            : text({ data: [{ gid: 'p3', name: '남의 프로젝트', members: [{ gid: 'u2' }], modified_at: '2026-10-17T00:00:00Z' }], next_page: null })
        case 'get_tasks':
          return e.args.offset === undefined
            ? text({ data: [apm('t1', '정리', 'Untitled section', 'Aiden'), apm('t2', '통계 api', '백엔드', 'Sam')], next_page: { offset: 'tp2' } })
            : text({ data: [apm('t3', '세션 관리', '백엔드', 'Jordan'), { ...apm('t4', '멈춘 일', '백엔드', 'Sam'), completed: true, custom_type_status_option: { name: '보류' } }], next_page: null })
        default:
          return text({ data: { gid: 't3', name: '세션 관리', assignee: { gid: 'Jordan', name: 'Jordan' } } })
      }
    })

    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    await pane.press({ key: 'asana-tab-projects' })
    await wait(50)
    expect(calls.filter(call => call.tool === 'get_projects').map(call => call.args.offset)).toEqual([undefined, 'pg2'])
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('● 프로젝트')
    expect(drawn).toContain('내 프로젝트 1')
    expect(drawn).toContain('멤버 1 · 열린 3')
    expect(drawn).not.toContain('남의 프로젝트')

    await pane.press({ key: 'asana-project-p2' })
    await wait(50)
    const tasksCalls = calls.filter(call => call.tool === 'get_tasks')
    // 열린 태스크와 최근 14일 안에 완료된 태스크(보류처럼 완료로 치는 상태)를 함께 읽는다
    expect(tasksCalls[0]?.args).toMatchObject({ project: 'p2', completed_since: '2026-10-03T03:00:00.000Z' })
    expect(tasksCalls[0]?.args).not.toHaveProperty('assignee')
    expect(tasksCalls[1]?.args.offset).toBe('tp2')
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('열린 태스크 3')
    expect(drawn).toContain('섹션 없음')
    expect(drawn).toContain('백엔드')
    expect(drawn).toContain(' Jordan')
    expect(drawn.indexOf('섹션 없음')).toBeLessThan(drawn.indexOf('백엔드'))
    // 완료된 태스크는 섹션이 아니라 끝의 최근 완료 묶음에 상태와 함께
    expect(drawn).toContain('최근 14일 완료 · 1')
    expect(drawn).toContain('● 보류')
    expect(drawn.indexOf('세션 관리')).toBeLessThan(drawn.indexOf('멈춘 일'))

    // 섹션을 접으면 그 태스크가 빠진다
    await pane.press({ key: 'asana-section-1' })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).not.toContain('세션 관리')
    await pane.press({ key: 'asana-section-1' })

    // 모두 접기(z): 하나라도 펴져 있으면 다 접고, 다 접혔으면 다 편다. 다시 읽기는 r
    expect(JSON.stringify(await pane.find({ type: 'Button', key: 'asana-fold-all' }))).toContain('"hotkey":"z"')
    expect(JSON.stringify(await pane.find({ type: 'Button', key: 'asana-project-refresh' }))).toContain('"hotkey":"r"')
    await pane.press({ key: 'asana-section-0' })
    await pane.press({ key: 'asana-fold-all' })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).not.toContain('정리')
    expect(drawn).not.toContain('세션 관리')
    expect(drawn).toContain('모두 펴기')
    await pane.press({ key: 'asana-fold-all' })
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('정리')
    expect(drawn).toContain('세션 관리')
    expect(drawn).toContain('모두 접기')

    await pane.press({ key: 'asana-task-t3' })
    await wait(50)
    expect(calls.filter(call => call.tool === 'get_task').at(-1)).toMatchObject({ tool: 'get_task', args: { task_id: 't3' } })
    await pane.press({ key: 'asana-back-end' })
    expect(JSON.stringify(await pane.drawn())).toContain('세션 관리')

    await pane.press({ key: 'asana-project-back-end' })
    expect(JSON.stringify(await pane.drawn())).toContain('내 프로젝트 1')
    await pane.press({ key: 'asana-tab-mine' })
    expect(JSON.stringify(await pane.drawn())).toContain('내 태스크 0')
    await pane.unmount()
  })

  test('MCP 결과 한도에 걸리면 쪽을 반으로 줄여 이어 읽고, 그 크기를 기억한다', { options: { language: 'ko', asanaKeyField: 'JKD' } }, async ($, on) => {
    const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-10-17T03:00:00Z') }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: V2.map(name => ({ name, description: '', mcp: true })) }))
    const task = (gid: string) => ({ gid, name: `일 ${gid}`, custom_fields: [{ gid: 'f1', name: 'JKD', display_value: `ABC-${gid}` }], memberships: [{ project: { gid: 'p2', name: 'Platform' }, section: { name: '백엔드' } }] })
    on('mcp.call', ($, e) => {
      calls.push({ tool: e.tool, args: e.args })
      switch (e.tool) {
        case 'get_my_tasks':
          return text({ data: [] })
        case 'get_me':
          return text({ data: { gid: 'me', name: 'Sam' } })
        case 'get_projects':
          return text({ data: [{ gid: 'p2', name: 'Platform', members: [{ gid: 'me' }], modified_at: '2026-10-16T00:00:00Z' }], next_page: null })
        default:
          // 25개를 넘게 달라면 엔진이 결과를 버린다
          if (Number(e.args.limit) > 25) {
            return { value: { content: [{ type: 'text', text: 'Error: result (56,232 characters) exceeds maximum allowed tokens. Output has been saved to /tmp/x' }], isError: true } }
          }
          return e.args.offset === undefined ? text({ data: [task('1'), task('2')], next_page: { offset: 'tp2' } }) : text({ data: [task('3')], next_page: null })
      }
    })
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    const pane = await $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 96 } as never })
    await pane.press({ key: 'asana-tab-projects' })
    await wait(50)
    await pane.press({ key: 'asana-project-p2' })
    await wait(50)
    const pages = () => calls.filter(call => call.tool === 'get_tasks').map(call => [call.args.limit, call.args.offset])
    expect(pages()).toEqual([
      [50, undefined],
      [25, undefined],
      [25, 'tp2'],
    ])
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('열린 태스크 3')
    expect(drawn).toContain(' ABC-3')
    expect(drawn).not.toContain('exceeds')
    // 다시 펼치면 줄인 크기로 바로 읽는다
    await pane.press({ key: 'asana-project-back-end' })
    calls.length = 0
    await pane.press({ key: 'asana-project-p2' })
    await wait(50)
    expect(pages()).toEqual([
      [25, undefined],
      [25, 'tp2'],
    ])
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('열린 태스크 3')
    await pane.unmount()
  })

  test('새 태스크 호출: 비운 값은 보내지 않고, 갈 곳이 없으면 내 태스크로, 섹션은 프로젝트가 있을 때만', () => {
    const v2 = { name: 'asana-v2', dialect: 'v2' } as const
    const v1 = { name: 'claude_ai_asana', dialect: 'v1' } as const
    const blank = { name: '새 일', notes: '', parent: null, project: null, section: null, assignee: null, dueOn: null }
    expect(createCall(v2, { ...blank, assignee: 'me', dueOn: '2026-12-24' })).toEqual({ tool: 'create_tasks', args: { default_assignee: 'me', tasks: [{ name: '새 일', assignee: 'me', due_on: '2026-12-24' }] } })
    expect(createCall(v2, { ...blank, notes: '자세히', project: 'p1', section: 's1' }).args).toEqual({ tasks: [{ name: '새 일', notes: '자세히', project_id: 'p1', section_id: 's1' }] })
    expect(createCall(v2, { ...blank, parent: 't1', section: 's1' }).args).toEqual({ tasks: [{ name: '새 일', parent: 't1' }] })
    expect(createCall(v1, { ...blank, project: 'p1' })).toEqual({ tool: 'asana_create_task', args: { name: '새 일', project_id: 'p1' } })
    expect([createdGid({ data: [{ gid: '9' }], failed: [] }), createdGid({ data: { gid: '8' } }), createdGid({ data: [], failed: [{ errors: ['x'] }] })]).toEqual(['9', '8', null])
    // 만들기 도구가 막혀 있어도(deny) 패널은 열린다
    expect(findAsanaServer(V2)?.dialect).toBe('v2')

    expect(sectionsCall(v2, 'p1')).toEqual({ tool: 'get_project', args: { project_id: 'p1', include_sections: true, opt_fields: 'gid' } })
    expect(toSections({ data: { gid: 'p1', sections: [{ gid: 's0', name: 'Untitled section' }, { gid: 's1', name: '버그' }] } })).toEqual([{ gid: 's1', name: '버그' }])
    expect(toSections({ data: [{ gid: 's2', name: '개선' }] })).toEqual([{ gid: 's2', name: '개선' }])
    expect(toSections({ data: { gid: 'p1', sections: null } })).toEqual([])
  })

  test('제목·마감·완료·설명 바꾸기 호출과, 이미 읽은 줄에 바꾼 값 넣기', () => {
    const v2 = { name: 'asana-v2', dialect: 'v2' } as const
    const v1 = { name: 'claude_ai_asana', dialect: 'v1' } as const
    expect(updateCall(v2, '1', { due_on: null }).args).toEqual({ tasks: [{ task: '1', due_on: null }] })
    expect(updateCall(v2, '1', { html_notes: '<body>a</body>' }).args).toEqual({ tasks: [{ task: '1', html_notes: '<body>a</body>' }] })
    expect(updateCall(v1, '1', { completed: true }).args).toEqual({ task_id: '1', completed: true })
    const task = { gid: '1', name: '옛', key: null, dueOn: null, project: null, section: null, url: null, assignee: null, isDone: false, status: 'Open' }
    expect(patchTask(task, { name: '새' }).name).toBe('새')
    expect(patchTask(task, { due_on: '2026-12-24' }).dueOn).toBe('2026-12-24')
    expect(patchTask(task, { completed: true })).toMatchObject({ isDone: true, status: null })
    expect(patchTask(task, { assignee: 'u1' })).toEqual(task)
  })

  test('마감일 글 읽기: 해가 없으면 오늘에서 가까운 쪽, 없는 날짜는 거절. 다음 주 월요일', () => {
    const today = '2026-12-22'
    expect(['12/24', '12-24', '12월 24일', ' 2027.1.5 ', '1/5', '12/20'].map(text => parseDue(text, today))).toEqual(['2026-12-24', '2026-12-24', '2026-12-24', '2027-01-05', '2027-01-05', '2026-12-20'])
    expect(parseDue('12/30', '2027-01-02')).toBe('2026-12-30')
    expect(['', '내일', '2/30', '13/1', '24', '2026-12'].map(text => parseDue(text, today))).toEqual([null, null, null, null, null, null])
    expect(duePresets(today)).toEqual({ today, tomorrow: '2026-12-23', monday: '2026-12-28' })
    expect(duePresets('2026-12-28').monday).toBe('2027-01-04')
    expect(duePresets('2026-12-27')).toMatchObject({ tomorrow: '2026-12-28', monday: '2026-12-28' })
  })

  // 태스크 하나를 진짜처럼 간직하는 가짜 Asana. calls 에는 읽기 말고 쓴 것만 남긴다.
  type Written = { tool: string; args: Record<string, unknown> }
  const fakeAsana = (on: On, state: { task: Record<string, unknown>; failCreate?: boolean; hold?: Promise<void> }) => {
    const writes: Written[] = []
    const toasts: string[] = []
    const text = (value: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } })
    on('clock.now', () => ({ value: Date.parse('2026-12-22T03:00:00Z') }))
    on('clock.after', () => new Promise(() => undefined) as never)
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.toast', ($, e) => {
      toasts.push(String((e as { text?: string }).text ?? JSON.stringify(e)))
      return { value: undefined as never }
    })
    on('tool.list', () => ({ value: [...V2, 'mcp__asana-v2__create_tasks', 'mcp__asana-v2__get_project'].map(name => ({ name, description: '', mcp: true })) }))
    on('mcp.call', async ($, e) => {
      switch (e.tool) {
        case 'get_my_tasks':
          return text({ data: [{ gid: '1', name: state.task.name, memberships: [] }] })
        case 'get_task':
          return text({ data: e.args.task_id === 'new' ? { gid: 'new', name: '만든 태스크' } : state.task })
        case 'get_projects':
          return text({ data: [{ gid: 'p1', name: '서버', members: [{ gid: 'u1' }] }, { gid: 'p2', name: '남의 것', members: [] }] })
        case 'get_project':
          return text({ data: { gid: 'p1', sections: [{ gid: 's1', name: '버그' }, { gid: 's2', name: '개선' }] } })
        case 'get_me':
          return text({ data: { gid: 'u1' } })
        case 'search_objects':
          return text({ data: [{ gid: 'u9', name: 'Alex', email: 'alex@example.com' }] })
        case 'create_tasks':
          writes.push({ tool: e.tool, args: e.args })
          await state.hold
          return text(state.failCreate ? { data: [], failed: [{ errors: ['Not allowed'] }] } : { data: [{ gid: 'new' }], failed: [] })
        case 'update_tasks': {
          writes.push({ tool: e.tool, args: e.args })
          const [{ task: _task, ...change }] = e.args.tasks as [Record<string, unknown>]
          Object.assign(state.task, change)
          return text({ data: [{ gid: '1' }], failed: [] })
        }
        default:
          return text({ data: [] })
      }
    })
    return { writes, toasts }
  }
  const openPane = async ($: Parameters<TestBody>[0]) => {
    await $.command.run({ command: 'desk-asana', args: '' } as never)
    return $.ui.mount({ plugin: 'desk-asana', surface: 'terminal', component: 'Pane', requestId: 'desk-asana', viewport: VIEWPORT, props: { title: 'Asana', isFocused: true, bodyColumns: 60 } as never })
  }
  // 칸의 키는 차례가 붙어 바뀌므로 지금 그려진 것을 찾는다.
  const keyOf = async (pane: { drawn: () => Promise<unknown> }, start: string) => new RegExp(`"(${start}-\\d+)"`).exec(JSON.stringify(await pane.drawn()))?.[1] ?? `${start} 없음`

  test('새 태스크: 제목·설명·프로젝트·섹션·담당자·마감을 골라 만들고 연다. 실패하면 쓴 글을 두고, 두 번 눌러도 하나만', KO, async ($, on) => {
    const state = { task: { gid: '1', name: '있던 일' } as Record<string, unknown>, failCreate: true, hold: undefined as Promise<void> | undefined }
    const { writes, toasts } = fakeAsana(on, state)
    const pane = await openPane($)
    await pane.press({ key: 'asana-new' })
    await wait(50)
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('새 태스크')
    expect(drawn).toContain('없음 (내 태스크에만)')
    expect(drawn).not.toContain('asana-form-section')

    // 제목 없이 만들면 부르지 않는다
    await pane.press({ key: 'asana-form-create' })
    await wait(50)
    expect(writes).toEqual([])
    expect(toasts.join()).toContain('제목을 먼저')

    await pane.input({ key: await keyOf(pane, 'asana-new-name'), text: '로그인 버그' })
    await wait(50)
    await pane.input({ key: await keyOf(pane, 'asana-new-notes'), text: '첫 줄\n둘째 줄', kind: 'change' })
    await pane.press({ key: 'asana-form-project' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).not.toContain('남의 것')
    await pane.press({ key: 'asana-form-project-p1' })
    await pane.press({ key: 'asana-form-section' })
    await wait(50)
    await pane.press({ key: 'asana-form-section-s1' })
    await pane.press({ key: 'asana-form-assignee' })
    await pane.input({ key: 'asana-user-search', text: 'al' })
    await wait(50)
    await pane.press({ key: 'asana-form-user-u9' })
    await pane.press({ key: 'asana-form-due' })
    await pane.input({ key: await keyOf(pane, 'asana-due'), text: '섣달' })
    await wait(50)
    expect(toasts.at(-1)).toContain('섣달')
    await pane.input({ key: await keyOf(pane, 'asana-due'), text: '12/24' })
    await wait(50)
    drawn = JSON.stringify(await pane.drawn())
    for (const shown of ['로그인 버그', '첫 줄', '서버', '버그', 'Alex', '2026-12-24']) expect(drawn).toContain(shown)

    await pane.press({ key: 'asana-form-create' })
    await wait(50)
    const args = { tasks: [{ name: '로그인 버그', notes: '첫 줄\n둘째 줄', project_id: 'p1', section_id: 's1', assignee: 'u9', due_on: '2026-12-24' }] }
    expect(writes).toEqual([{ tool: 'create_tasks', args }])
    expect(toasts.at(-1)).toContain('Not allowed')
    drawn = JSON.stringify(await pane.drawn())
    for (const shown of ['로그인 버그', '첫 줄', '서버', 'Alex', 'asana-form-create']) expect(drawn).toContain(shown)

    // 만드는 중에 또 눌러도 한 번만 보낸다
    state.failCreate = false
    let release = () => undefined as void
    state.hold = new Promise<void>(resolve => (release = resolve))
    const presses = [pane.press({ key: 'asana-form-create' }), pane.press({ key: 'asana-form-create' }).catch(() => undefined)]
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('만드는 중…')
    release()
    await Promise.all(presses)
    await wait(50)
    expect(writes).toEqual([{ tool: 'create_tasks', args }, { tool: 'create_tasks', args }])
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('만든 태스크')
    expect(drawn).not.toContain('asana-form-create')
    await pane.unmount()
  })

  test('새 태스크: 프로젝트를 바꾸면 섹션을 비우고, 내 태스크로 되돌리면 담당자는 나. 취소하면 아무것도 안 보낸다', KO, async ($, on) => {
    const { writes } = fakeAsana(on, { task: { gid: '1', name: '있던 일' } })
    const pane = await openPane($)
    await pane.press({ key: 'asana-tab-projects' })
    await wait(50)
    await pane.press({ key: 'asana-project-p1' })
    await wait(50)
    await pane.press({ key: 'asana-new' })
    await wait(50)
    // 펼친 프로젝트에서 열면 그 프로젝트가 골라져 있다
    await pane.press({ key: 'asana-form-section' })
    await wait(50)
    await pane.press({ key: 'asana-form-section-s2' })
    expect(JSON.stringify(await pane.drawn())).toContain('개선')
    await pane.press({ key: 'asana-form-project' })
    await wait(50)
    await pane.press({ key: 'asana-form-project-none' })
    const drawn = JSON.stringify(await pane.drawn())
    expect(drawn).not.toContain('개선')
    expect(drawn).toContain('["나"]')
    // 갈 곳이 없는 태스크는 담당자를 비울 수 없다
    await pane.press({ key: 'asana-form-assignee' })
    expect(JSON.stringify(await pane.drawn())).not.toContain('asana-form-user-none')
    await pane.press({ key: 'asana-form-cancel' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('← 프로젝트')
    expect(writes).toEqual([])
    await pane.unmount()
  })

  test('하위 태스크 추가: 상위로 보내고, 만든 뒤 상위 태스크로 돌아온다. 쓰던 댓글은 남는다', KO, async ($, on) => {
    const { writes } = fakeAsana(on, { task: { gid: '1', name: '상위 일', subtasks: [] } })
    const pane = await openPane($)
    await pane.press({ key: 'asana-task-1' })
    await wait(50)
    await pane.input({ key: 'asana-write-1-0', text: '쓰다 만 댓글', kind: 'change' })
    await pane.press({ key: 'asana-new-sub' })
    await wait(50)
    let drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('새 하위 태스크 · ↑ 상위 일')
    expect(drawn).not.toContain('"asana-form-project"')
    await pane.input({ key: await keyOf(pane, 'asana-new-name'), text: '작은 일' })
    await wait(50)
    await pane.input({ key: await keyOf(pane, 'asana-new-notes'), text: '설명' })
    await wait(50)
    expect(writes).toEqual([{ tool: 'create_tasks', args: { tasks: [{ name: '작은 일', notes: '설명', parent: '1' }] } }])
    drawn = JSON.stringify(await pane.drawn())
    expect(drawn).toContain('asana-new-sub')
    expect(drawn).toContain('쓰다 만 댓글')
    await pane.unmount()
  })

  test('고치기: 완료·제목·마감일을 바꾸면 상세와 목록에 보인다', KO, async ($, on) => {
    const { writes, toasts } = fakeAsana(on, { task: { gid: '1', name: '옛 제목', completed: false, due_on: null } })
    const pane = await openPane($)
    await pane.press({ key: 'asana-task-1' })
    await wait(50)
    await pane.press({ key: 'asana-complete' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('↺ 다시 열기')
    await pane.press({ key: 'asana-complete' })
    await wait(50)

    await pane.press({ key: 'asana-fix-name' })
    await wait(50)
    // 빈 제목은 보내지 않고 칸을 둔다
    await pane.input({ key: await keyOf(pane, 'asana-task-edit'), text: '  ' })
    await wait(50)
    expect(toasts.at(-1)).toContain('제목을 먼저')
    await pane.input({ key: await keyOf(pane, 'asana-task-edit'), text: '새 제목' })
    await wait(50)

    await pane.press({ key: 'asana-due' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).not.toContain('마감 없애기')
    await pane.press({ key: 'asana-due-tomorrow' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('2026-12-23')
    await pane.press({ key: 'asana-due' })
    await wait(50)
    await pane.press({ key: 'asana-due-clear' })
    await wait(50)
    expect(writes.map(write => (write.args.tasks as unknown[])[0])).toEqual([
      { task: '1', completed: true },
      { task: '1', completed: false },
      { task: '1', name: '새 제목' },
      { task: '1', due_on: '2026-12-23' },
      { task: '1', due_on: null },
    ])
    await pane.press({ key: 'asana-back' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('새 제목')
    await pane.unmount()
  })

  test('설명 고치기: 서식은 두고 바뀐 글자만 보내고, 그사이 설명이 바뀌었으면 덮어쓰지 않는다', KO, async ($, on) => {
    const task: Record<string, unknown> = { gid: '1', name: '일', html_notes: '<body><strong>굵은</strong> 글</body>' }
    const { writes, toasts } = fakeAsana(on, { task })
    const pane = await openPane($)
    await pane.press({ key: 'asana-task-1' })
    await wait(50)
    await pane.press({ key: 'asana-fix-notes' })
    await wait(50)
    expect(JSON.stringify(await pane.drawn())).toContain('"value":"굵은 글"')
    await pane.input({ key: await keyOf(pane, 'asana-task-edit'), text: '굵은 글씨' })
    await wait(50)
    expect(writes).toEqual([{ tool: 'update_tasks', args: { tasks: [{ task: '1', html_notes: '<body><strong>굵은</strong> 글씨</body>' }] } }])
    expect(JSON.stringify(await pane.drawn())).not.toContain('asana-task-edit')

    await pane.press({ key: 'asana-fix-notes' })
    await wait(50)
    task.html_notes = '<body>다른 사람이 고침</body>'
    await pane.input({ key: await keyOf(pane, 'asana-task-edit'), text: '내가 고친 글' })
    await wait(50)
    expect(writes.length).toBe(1)
    expect(toasts.at(-1)).toContain('그사이 Asana 에서 설명이 바뀌어')
    expect(JSON.stringify(await pane.drawn())).toContain('"value":"내가 고친 글"')

    // 빈 설명에도 쓴다
    task.html_notes = '<body></body>'
    await pane.press({ key: 'asana-fix-notes' })
    await pane.press({ key: 'asana-reload' })
    await wait(50)
    await pane.press({ key: 'asana-fix-notes' })
    await wait(50)
    await pane.input({ key: await keyOf(pane, 'asana-task-edit'), text: '첫 설명\n<둘째>' })
    await wait(50)
    expect(writes.at(-1)?.args).toEqual({ tasks: [{ task: '1', html_notes: '<body>첫 설명\n&lt;둘째&gt;</body>' }] })
    await pane.unmount()
  })

  test('Asana 서버가 없으면 연결하라고 알린다', KO, async ($, on) => {
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('tool.list', () => ({ value: [{ name: 'Read', description: '', mcp: false }] }))
    const result = JSON.stringify(await $.command.run({ command: 'desk-asana', args: '' } as never))
    expect(result).toContain('Asana MCP 서버가 연결돼 있지 않아요')
  })
})
