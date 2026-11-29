import { expect, mock, test } from 'claude-code/testing'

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
  on('fs.list', () => ({ value: [] }))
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

test('codex badge advances while the same job runs', async ($, on) => {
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
      stdout: e.argv[0] === 'printenv' ? '/home/test\n' : '  4242 node /x/codex-companion.mjs task-worker\n',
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
  on('fs.read', () => ({
    value: JSON.stringify({ jobs: [{ id: 'task-1', status: 'running', pid: 4242, startedAt }] }),
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...base, component: 'SessionMode', props: { modes: [] } })
  try {
    expect((await ui.find({ type: 'Text', text: /^5分$/ }))?.text).toBe('5分')
    await clock.advance(5000)
    expect((await ui.find({ type: 'Text', text: /^6分$/ }))?.text).toBe('6分')
  } finally {
    await ui.unmount()
  }
})
