import { expect, mock, test } from 'claude-code/testing'

// エンジン本来の SessionMode の描画の代わり（next(e) が返すもの）
const engine = (on: any) =>
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

// クレジット使用中のテスト用：Codex なしで残量だけ入れて始める
const startWith = async ($: any, on: any, rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]) => {
  on('command.register', () => ({ value: { command: 'usage-ring' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, apiUsage: null }, rateLimits },
  }))
  on('ui.status', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '/home/test\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('session.id', () => ({ value: 'test-session' }))
  on('fs.list', () => ({ value: [] }))
  engine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

const base = {
  plugin: 'usage-ring',
  component: 'Pane',
  requestId: 'usage-ring',
  surface: 'desktop',
} as const
const props = {
  title: '使用量',
  isFocused: false,
  bodyColumns: 40,
  scroll: { offset: 0, bodyRows: 20 },
  view: {},
} as const

test('ring draws in widget and dock', async ($, on) => {
  on('command.register', () => ({ value: { command: 'usage-ring' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, apiUsage: null },
      rateLimits: [
        { kind: 'seven_day', percentUsed: 82 },
        { kind: 'five_hour', percentUsed: 9 },
      ],
    },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const placement of ['widget', 'dock'] as const) {
    const ui = await $.ui.mount({ ...base, props: { ...props, placement, anchoredEdges: placement === 'widget' ? ['bottom', 'right'] : undefined } } as any)
    const t = await ui.find({ type: 'Text', text: /週間/ })
    expect(t?.text).toContain('残り18%')
    await ui.unmount()
  }
})

test('SessionMode shows short limit names', async ($, on) => {
  on('command.register', () => ({ value: { command: 'usage-ring' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, apiUsage: null },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 10 },
        { kind: 'seven_day', percentUsed: 82 },
        { kind: 'spend_limit', percentUsed: 25 },
        { kind: 'other', percentUsed: 50 },
      ],
    },
  }))
  on('ui.status', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('process.run', () => ({
    value: {
      exitCode: 0,
      stdout: '/home/test\n',
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('session.id', () => ({ value: 'test-session' }))
  on('fs.list', () => ({ value: [] }))
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } } as any)
  for (const [pattern, label] of [
    [/^ ?5h 90%$/, '5h 90%'],
    [/^ ?週 18%$/, '週 18%'],
    [/^ ?上限 75%$/, '上限 75%'],
    [/^ ?other 50%$/, 'other 50%'],
  ] as const) {
    const t = await ui.find({ type: 'Text', text: pattern })
    expect(t?.text?.trim()).toBe(label)
  }
  await ui.unmount()
})

const currentSession = 'test-session'
for (const [name, sessionIds] of [
  ['codex badge advances while the same job runs', [currentSession]],
  ['codex badge counts only the current session in a mixed job list', [currentSession, 'other-session']],
  ['codex badge is hidden when only another session has a job', ['other-session']],
  ['codex badge is hidden when a job has no session id', [undefined]],
] as const) {
  test(name, async ($, on) => {
    on('command.register', () => ({ value: { command: 'usage-ring' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.usage', () => ({
      value: {
        startedAt: 0,
        context: { window: 200000, apiUsage: null },
        rateLimits: [{ kind: 'five_hour', percentUsed: 10 }],
      },
    }))
    on('process.run', (_, e: any) => ({
      value: {
        exitCode: 0,
        stdout: e.argv[0] === 'printenv' ? '/home/test\n' : e.argv[0] === 'powershell'
          ? [...e.argv[4].matchAll(/ProcessId=(\d+)/g)].map((match: RegExpMatchArray) => `${match[1]} node /x/codex-companion.mjs task-worker\r\n`).join('')
          : e.argv[4].split(',').map((pid: string) => `  ${pid} node /x/codex-companion.mjs task-worker\n`).join(''),
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }))
    on('ui.status', () => ({ value: undefined }))
    const now = Date.now()
    const clock = mock.clock(on, { now })
    const startedAt = new Date(now - 355_000).toISOString()
    on('fs.list', () => ({ value: [{ name: 'ws-1', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }))
    on('session.id', () => ({ value: currentSession }))
    const jobs = sessionIds.map((sessionId, index) => ({
      id: `task-${index}`,
      sessionId,
      status: 'running',
      pid: 4242 + index,
      startedAt,
    }))
    on('fs.read', () => ({ value: JSON.stringify({ jobs }) }))
    engine(on)
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
    const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } })
    try {
      const badge = await ui.find({ type: 'Text', text: /^◉$/ })
      if (!sessionIds.some(sessionId => sessionId === currentSession)) {
        expect(badge).toBeUndefined()
        return
      }
      expect(badge?.text).toBe('◉')
      expect(await ui.find({ type: 'Text', text: /^×2$/ })).toBeUndefined()
      expect((await ui.find({ type: 'Text', text: /^5分$/ }))?.text).toBe('5分')
      await clock.advance(5000)
      expect((await ui.find({ type: 'Text', text: /^6分$/ }))?.text).toBe('6分')
    } finally {
      await ui.unmount()
    }
  })
}

const windowsCodexCommandLine = '"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\x\\.claude\\plugins\\cache\\openai-codex\\codex\\1.0.6\\scripts\\codex-companion.mjs task-worker'
const windowsSession = 'windows-session'
const windowsSession2 = 'windows-session-2'


test('Windows Codex badge advances while the same job runs', async ($, on) => {
  on('command.register', () => ({ value: { command: 'usage-ring' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, apiUsage: null }, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] } }))
  on('process.run', (_, e: any) => {
    return ({
    value: {
      exitCode: e.argv[0] === 'ps' ? 1 : 0,
      stdout: e.argv[0] === 'printenv' ? '/home/test\n' : e.argv[0] === 'powershell' ? `4242 ${windowsCodexCommandLine}\r\n` : '',
      // Windows の ps（Git 付属）は -o を受け付けずエラー文を返す
      stderr: e.argv[0] === 'ps' ? 'ps: unknown option -- o\n' : '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  })
  })
  on('ui.status', () => ({ value: undefined }))
  const now = Date.now()
  const clock = mock.clock(on, { now })
  const startedAt = new Date(now - 355_000).toISOString()
  on('fs.list', () => ({ value: [{ name: 'ws-1', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }))
  on('session.id', () => ({ value: windowsSession }))
  on('fs.read', () => ({ value: JSON.stringify({ jobs: [{ id: 'task-0', sessionId: windowsSession, status: 'running', pid: 4242, startedAt }] }) }))
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } })
  try {
    expect((await ui.find({ type: 'Text', text: /^◉/ }))?.text).toBe('◉')
    expect((await ui.find({ type: 'Text', text: /^5分/ }))?.text).toBe('5分')
    await clock.advance(5000)
    expect((await ui.find({ type: 'Text', text: /^6分/ }))?.text).toBe('6分')
  } finally {
    await ui.unmount()
  }
})

test('Windows Codex badge is hidden for an unrelated process', async ($, on) => {
  on('command.register', () => ({ value: { command: 'usage-ring' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, apiUsage: null }, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] } }))
  on('process.run', (_, e: any) => {
    return ({
    value: {
      exitCode: e.argv[0] === 'ps' ? 1 : 0,
      stdout: e.argv[0] === 'printenv' ? '/home/test\n' : e.argv[0] === 'powershell' ? '4242 C:\\Windows\\System32\\notepad.exe\r\n' : '',
      // Windows の ps（Git 付属）は -o を受け付けずエラー文を返す
      stderr: e.argv[0] === 'ps' ? 'ps: unknown option -- o\n' : '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  })
  })
  on('ui.status', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [{ name: 'ws-1', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }))
  on('session.id', () => ({ value: windowsSession2 }))
  on('fs.read', () => ({ value: JSON.stringify({ jobs: [{ id: 'task-0', sessionId: windowsSession2, status: 'running', pid: 4242 }] }) }))
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } })
  expect(await ui.find({ type: 'Text', text: /^◉/ })).toBeUndefined()
  await ui.unmount()
})

test('with credits off an exhausted window stays at 0%', async ($, on) => {
  await startWith($, on, [
    { kind: 'five_hour', percentUsed: 100 },
    { kind: 'seven_day', percentUsed: 40 },
  ])
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } } as any)
  expect((await ui.find({ type: 'Text', text: /5h 0%/ }))?.text?.trim()).toBe('5h 0%')
  expect(await ui.find({ type: 'Text', text: /ｸﾚ/ })).toBeUndefined()
  await ui.unmount()
})

const creditsOn = { options: { useCredits: true } }

test('weekly window on credits shows ｸﾚ使用中 in its place', creditsOn, async ($, on) => {
  await startWith($, on, [
    { kind: 'seven_day', percentUsed: 100 },
    { kind: 'five_hour', percentUsed: 43 },
  ])
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } } as any)
  expect((await ui.find({ type: 'Text', text: /5h 57%/ }))?.text?.trim()).toBe('5h 57%')
  expect((await ui.find({ type: 'Text', text: /ｸﾚ使用中/ }))?.text?.trim()).toBe('ｸﾚ使用中')
  expect((await ui.find({ type: 'Text', text: /^◆$/ }))?.text).toBe('◆')
  expect(await ui.find({ type: 'Text', text: /週 0%/ })).toBeUndefined()
  await ui.unmount()
})

test('both windows on credits show ｸﾚ使用中 once', creditsOn, async ($, on) => {
  await startWith($, on, [
    { kind: 'five_hour', percentUsed: 100 },
    { kind: 'seven_day', percentUsed: 100 },
  ])
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } } as any)
  expect(await ui.findAll({ type: 'Text', text: /ｸﾚ使用中/ })).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: /0%/ })).toBeUndefined()
  await ui.unmount()
})

test('pane shows クレジット使用中 for an exhausted window', creditsOn, async ($, on) => {
  await startWith($, on, [
    { kind: 'seven_day', percentUsed: 100, resetsAt: '2026-12-03T00:00:00Z' },
    { kind: 'five_hour', percentUsed: 43 },
  ])
  for (const placement of ['widget', 'dock'] as const) {
    const ui = await $.ui.mount({ ...base, props: { ...props, placement, anchoredEdges: placement === 'widget' ? ['bottom', 'right'] : undefined } } as any)
    expect((await ui.find({ type: 'Text', text: /週間/ }))?.text).toBe('週間・クレジット使用中')
    expect((await ui.find({ type: 'Text', text: /5時間/ }))?.text).toBe('5時間・残り57%')
    await ui.unmount()
  }
})

test('display returns to normal when the window comes back', async ($, on) => {
  await startWith($, on, [
    { kind: 'seven_day', percentUsed: 99 },
    { kind: 'five_hour', percentUsed: 43 },
  ])
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } } as any)
  expect((await ui.find({ type: 'Text', text: /週 1%/ }))?.text?.trim()).toBe('週 1%')
  expect(await ui.find({ type: 'Text', text: /ｸﾚ/ })).toBeUndefined()
  await ui.unmount()
})
