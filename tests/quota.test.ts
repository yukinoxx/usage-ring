import { expect, test } from 'claude-code/testing'

import { quotaLine } from '../hooks/quota'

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
  expect(q?.rows[2]?.note).toBe('12/22 9:24 リセット')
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
