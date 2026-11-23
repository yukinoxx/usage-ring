import { expect, test } from 'claude-code/testing'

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
