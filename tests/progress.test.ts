import { expect, test } from 'claude-code/testing'

import { progressRow } from '../hooks/progress'

const MIN = 60000
const now = Date.parse('2026-12-23T12:00:00Z')
const p = { done: 2, total: 10, label: '試験', remainMin: null, startedAt: now - 4 * MIN, updatedAt: now }

test('P-meter の％・件数・残り時間を出す', async () => {
  expect(progressRow(p, now)).toEqual({ percent: 20, title: 'P-meter・20%', note: '試験 2/10・残り約16分' })
  expect(progressRow({ ...p, remainMin: 5 }, now)?.note).toBe('試験 2/10・残り約5分')
  expect(progressRow({ ...p, done: 0 }, now)?.note).toBe('試験 0/10')
})

test('完了は2分、更新なしは3時間で消え、作業が無ければ出さない', async () => {
  const done = { ...p, done: 10 }
  expect(progressRow(done, now)?.title).toBe('P-meter・完了')
  expect(progressRow(done, now + 2 * MIN)).toBe(null)
  expect(progressRow(p, now + 31 * MIN)?.note).toBe('試験 2/10・更新なし（31分）')
  expect(progressRow(p, now + 180 * MIN)).toBe(null)
  expect(progressRow(null, now)).toBe(null)
  expect(progressRow(undefined, now)).toBe(null)
})

test('右のパネルに P-meter が並ぶ', async ($, on) => {
  on('command.register', () => ({ value: { command: 'usage-ring' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, apiUsage: null },
      rateLimits: [{ kind: 'five_hour', percentUsed: 9 }],
    },
  }))
  const live = { ...p, startedAt: Date.now() - 4 * MIN, updatedAt: Date.now() }
  on('state.get', { plugin: 'progress-meter', key: 'current' }, () => ({ value: { value: live, version: 1 } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({
    plugin: 'usage-ring',
    component: 'Pane',
    requestId: 'usage-ring',
    surface: 'desktop',
    props: { title: '使用量', isFocused: false, bodyColumns: 40, scroll: { offset: 0, bodyRows: 20 }, view: {}, placement: 'dock' },
  } as any)
  expect((await ui.find({ type: 'Text', text: /P-meter/ }))?.text).toContain('20%')
  expect((await ui.find({ type: 'Text', text: /残り91%/ }))?.text).toContain('5時間')
  await ui.unmount()
})
