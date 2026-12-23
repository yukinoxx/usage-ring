// P-meter（progress-meter）の進み具合を、右のパネルにも出す。
// 値は progress-meter が持つ。どの mod からも読めるので、読むだけで書き換えない。
// progress-meter を入れていない人には何も出ない。
type Progress = {
  done: number
  total: number
  label: string
  remainMin: number | null
  startedAt: number
  updatedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'progress-meter': { current: Progress | null }
  }
}

export type ProgressRow = { percent: number; title: string; note: string }

// 消える時間・切り替わる時間は progress-meter と同じ
const DONE_HIDE_MS = 2 * 60 * 1000
const STALE_MS = 30 * 60 * 1000
const STALE_HIDE_MS = 3 * 60 * 60 * 1000

export function progressRow(p: Progress | null | undefined, now: number): ProgressRow | null {
  if (!p || typeof p.done !== 'number' || typeof p.total !== 'number' || p.total <= 0) return null
  const idle = now - p.updatedAt
  const isDone = p.done >= p.total
  if (idle >= (isDone ? DONE_HIDE_MS : STALE_HIDE_MS)) return null
  const percent = Math.max(0, Math.min(100, Math.round((p.done / p.total) * 100)))
  const count = `${p.label} ${p.done}/${p.total}`
  if (isDone) return { percent, title: 'P-meter・完了', note: count }
  const title = `P-meter・${percent}%`
  if (idle >= STALE_MS) return { percent, title, note: `${count}・更新なし（${Math.floor(idle / 60000)}分）` }
  // 残り時間の指定が無ければ、これまでの速さから見積もる（progress-meter と同じ計算）
  const spent = (p.updatedAt - p.startedAt) / 60000
  const remain =
    p.remainMin ?? (p.done > 0 && spent > 0 ? Math.ceil((spent / p.done) * (p.total - p.done)) : null)
  return { percent, title, note: remain === null ? count : `${count}・残り約${remain}分` }
}
