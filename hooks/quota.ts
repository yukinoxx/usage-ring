// Codex（5時間・週間）と agy＝Google Antigravity CLI（週間）の残り枠を読む。
// 入力欄の下の行は1つのメーターしか描けないので、usage-ring の行に一緒に出す。
import type { EngineInterface } from 'claude-code'

import type { QuotaLine, QuotaRow } from '../types'

type Dollar = EngineInterface
type Win = { left: number; resetsAt: number | null } // left は残り％、resetsAt はミリ秒
export type CodexQuota = { five: Win | null; week: Win | null; seenAt: number } | null
export type AgyQuota = Win | null

export const QUOTA_POLL_MS = 5 * 60 * 1000 // 5分ごと（agy usage は枠を減らさない）

function dayTime(ms: number): string {
  // 日本時間の短い形「22日9:24」
  const d = new Date(ms + 9 * 3600 * 1000)
  const mm = d.getUTCMinutes().toString().padStart(2, '0')
  return `${d.getUTCDate()}日${d.getUTCHours()}:${mm}`
}

export function md(ms: number): string {
  const d = new Date(ms + 9 * 3600 * 1000)
  const mm = d.getUTCMinutes().toString().padStart(2, '0')
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${d.getUTCHours()}:${mm}`
}

/** 解除までの長さ「あと1時間50分」「あと3日4時間」 */
export function untilText(ms: number, now: number): string {
  const min = Math.ceil((ms - now) / 60000)
  if (min <= 0) return ''
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d > 0) return `あと${d}日${h > 0 ? `${h}時間` : ''}`
  if (h > 0) return `あと${h}時間${m > 0 ? `${m}分` : ''}`
  return `あと${m}分`
}

/** 記録の後に枠が戻っていれば 100% とみなす */
function current(w: Win | null, now: number): Win | null {
  if (w === null) return null
  if (w.resetsAt !== null && now >= w.resetsAt) return { left: 100, resetsAt: null }
  return w
}

function pct(w: Win | null): string {
  if (w === null) return '？'
  const back = w.left <= 0 && w.resetsAt !== null ? `→${dayTime(w.resetsAt)}` : ''
  return `${Math.round(w.left)}%${back}`
}

/**
 * 行に出す短い文字。「Codex 5時間の残り/週間の残り ｜ agy 週間の残り（0%なら戻る日時）」
 * 片方しか無ければ片方だけ。どちらも無ければ null（何も出さない）。
 */
export function quotaLine(c: CodexQuota, a: AgyQuota, now: number): QuotaLine | null {
  const five = c === null ? null : current(c.five, now)
  const week = c === null ? null : current(c.week, now)
  const ag = current(a, now)
  const parts: string[] = []
  const rows: QuotaRow[] = []
  if (c !== null) {
    // 行は幅が狭いので「Codex 93/39%」と短く（左が5時間、右が週間）
    parts.push(`Codex ${num(five)}/${num(week)}%`)
    rows.push({ name: 'Codex 5時間', left: five?.left ?? null, note: back(five, now) })
    rows.push({ name: 'Codex 週間', left: week?.left ?? null, note: back(week, now) })
  }
  if (a !== null) {
    parts.push(`agy ${num(ag)}%`)
    rows.push({ name: 'agy 週間', left: ag?.left ?? null, note: back(ag, now) })
  }
  const round = (w: Win | null) => (w === null ? null : Math.round(w.left))
  const short = {
    codex: c === null ? null : { five: round(five), week: round(week) },
    agy: a === null ? null : round(ag),
  }
  return parts.length ? { text: parts.join(' '), long: full(c, a, now), rows, short } : null
}

function num(w: Win | null): string {
  return w === null ? '？' : `${Math.round(w.left)}`
}

function back(w: Win | null, now: number): string {
  return w !== null && w.resetsAt !== null ? `${md(w.resetsAt)} リセット（${untilText(w.resetsAt, now)}）` : ''
}

/** /quota の返事用の長い形 */
function full(c: CodexQuota, a: AgyQuota, now: number): string {
  const parts: string[] = []
  if (c !== null) parts.push(`Codex ${pct(current(c.five, now))}/${pct(current(c.week, now))}`)
  if (a !== null) parts.push(`agy ${pct(current(a, now))}`)
  return parts.join(' ｜ ')
}

let isWin = false
async function windows($: Dollar): Promise<boolean> {
  try {
    isWin = (await $.session.machine()).sysname.startsWith('Windows')
  } catch {
    // 前の値のまま
  }
  return isWin
}

function win(x: unknown): Win | null {
  if (x === null || typeof x !== 'object') return null
  const o = x as { used_percent?: number; resets_at?: number }
  if (typeof o.used_percent !== 'number') return null
  return {
    left: Math.max(0, 100 - o.used_percent),
    resetsAt: typeof o.resets_at === 'number' ? o.resets_at * 1000 : null,
  }
}

function pick(obj: unknown): Record<string, unknown> | null {
  // JSON のどこかにある rate_limits を探す
  if (obj === null || typeof obj !== 'object') return null
  const o = obj as Record<string, unknown>
  if (o.rate_limits && typeof o.rate_limits === 'object') return o.rate_limits as Record<string, unknown>
  for (const v of Object.values(o)) {
    const f = pick(v)
    if (f !== null) return f
  }
  return null
}

async function sortedDirs($: Dollar, path: string): Promise<string[]> {
  try {
    return (await $.fs.list(path))
      .filter(e => e.kind === 'dir')
      .map(e => e.name)
      .sort()
      .reverse()
  } catch {
    return []
  }
}

/** Codex の最新の会話記録（~/.codex/sessions/年/月/日/*.jsonl）から、最後の残量を読む */
export async function readCodexQuota($: Dollar, home: string): Promise<CodexQuota> {
  const root = `${home}/.codex/sessions`
  let checked = 0
  for (const y of await sortedDirs($, root)) {
    for (const m of await sortedDirs($, `${root}/${y}`)) {
      for (const d of await sortedDirs($, `${root}/${y}/${m}`)) {
        const dir = `${root}/${y}/${m}/${d}`
        let files: { name: string; mtimeMs: number; size: number }[] = []
        try {
          files = (await $.fs.list(dir)).filter(f => f.kind === 'file' && f.name.endsWith('.jsonl'))
        } catch {
          continue
        }
        files.sort((p, q) => q.mtimeMs - p.mtimeMs)
        for (const f of files) {
          if (++checked > 8) return null
          const offset = Math.max(0, f.size - 2 * 1024 * 1024)
          const text = await $.fs.read(`${dir}/${f.name}`, { offset, length: f.size - offset })
          const lines = text.split('\n')
          for (let i = lines.length - 1; i >= 0; i--) {
            const ln = lines[i] ?? ''
            if (!ln.includes('"rate_limits"')) continue
            try {
              const rl = pick(JSON.parse(ln))
              if (rl === null) continue
              const five = win(rl.primary)
              const week = win(rl.secondary)
              // 使い切った直後は、中身が空の別枠（premium）の記録が最後に残る。飛ばして前の記録を読む
              if (five === null && week === null) continue
              return { five, week, seenAt: f.mtimeMs }
            } catch {
              continue
            }
          }
        }
      }
    }
  }
  return null
}

/** agy usage --json で週間の残りを読む（agy が無ければ null） */
export async function readAgyQuota($: Dollar, home: string): Promise<AgyQuota> {
  const exe = (await windows($))
    ? `${home}/AppData/Local/Microsoft/WinGet/Links/agy.exe`
    : `${home}/.local/bin/agy`
  try {
    await $.fs.stat(exe)
  } catch {
    return null
  }
  const r = await $.process.run([exe, 'usage', '--json'], { timeoutMs: 30000 })
  const j = JSON.parse(r.stdout) as {
    command?: { data?: { groups?: { buckets?: { remaining_fraction?: number; reset_time?: string }[] }[] } }
  }
  const b = j.command?.data?.groups?.[0]?.buckets?.[0]
  if (!b || typeof b.remaining_fraction !== 'number') return null
  return { left: b.remaining_fraction * 100, resetsAt: b.reset_time ? Date.parse(b.reset_time) : null }
}
