import { expect, test } from 'claude-code/testing'

import { quotaLine, readCodexQuota, untilText } from '../hooks/quota'

const now = Date.parse('2026-12-20T12:00:00Z')

test('Codex と agy の残りを短く並べ、0%は戻る日時を添える', async () => {
  const q = quotaLine(
    { five: { left: 93, resetsAt: null }, week: { left: 39, resetsAt: null }, seenAt: now },
    { left: 0, resetsAt: Date.parse('2026-12-22T00:24:15Z') },
    now,
  )
  expect(q?.text).toBe('Codex 93/39% agy 0%')
  expect(q?.long).toBe('Codex 93%/39% ｜ agy 0%→22日9:24')
  expect(q?.rows.map(r => r.name)).toEqual(['Codex 5時間', 'Codex 週間', 'agy 週間'])
  expect(q?.short).toEqual({ codex: { five: 93, week: 39 }, agy: 0 })
  expect(q?.rows[2]?.note).toBe('12/22 9:24 リセット（あと1日12時間）')
})

test('戻る時刻を過ぎたら100%とみなす', async () => {
  const later = Date.parse('2026-12-22T01:00:00Z')
  const q = quotaLine(null, { left: 0, resetsAt: Date.parse('2026-12-22T00:24:15Z') }, later)
  expect(q?.text).toBe('agy 100%')
  expect(q?.rows[0]?.note).toBe('')
})

test('どちらも無ければ何も出さない', async () => {
  expect(quotaLine(null, null, now)).toBe(null)
})

test('解除までの長さを日・時間・分で出す', async () => {
  const min = 60000
  expect(untilText(now + 110 * min, now)).toBe('あと1時間50分')
  expect(untilText(now + 60 * min, now)).toBe('あと1時間')
  expect(untilText(now + 5 * min, now)).toBe('あと5分')
  expect(untilText(now + 76 * 60 * min, now)).toBe('あと3日4時間')
  expect(untilText(now - min, now)).toBe('')
})

test('使い切った直後の空の記録（premium）は飛ばし、その前の残り0%と解除時刻を読む', async () => {
  const rec = (rate_limits: object) => JSON.stringify({ payload: { rate_limits } })
  const text = [
    rec({
      limit_id: 'codex',
      primary: { used_percent: 100, resets_at: 1798044403 },
      secondary: { used_percent: 80, resets_at: 1798327257 },
    }),
    rec({ limit_id: 'premium', primary: null, secondary: null }),
  ].join('\n')
  const dir = (name: string) => [{ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }]
  const tree: Record<string, unknown> = {
    '/h/.codex/sessions': dir('2026'),
    '/h/.codex/sessions/2026': dir('12'),
    '/h/.codex/sessions/2026/12': dir('23'),
    '/h/.codex/sessions/2026/12/23': [
      { name: 'a.jsonl', kind: 'file', size: text.length, mtimeMs: 1, isLink: false },
    ],
  }
  const fake = { fs: { list: async (p: string) => tree[p], read: async () => text } }
  const c = await readCodexQuota(fake as never, '/h')
  expect(c?.five).toEqual({ left: 0, resetsAt: 1798044403000 })
  expect(c?.week).toEqual({ left: 20, resetsAt: 1798327257000 })
})
