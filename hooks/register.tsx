import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { CodexJob, Limit } from '../types'
import { md, QUOTA_POLL_MS, quotaLine, readAgyQuota, readCodexQuota } from './quota'
import type { AgyQuota, CodexQuota } from './quota'
import { progressRow } from './progress'

const PANE = 'usage-ring'
const TITLE = '使用量'
const limits = atom({ plugin: 'usage-ring', key: 'limits' } as const, [], {
  shape: 'limits-1',
})

// Codex（codex プラグイン）が作業中かどうか
const codex = atom({ plugin: 'usage-ring', key: 'codex' } as const, [], {
  shape: 'codex-2',
})
const CODEX_POLL_MS = 5000

// P-meter（progress-meter）の進み具合。読むだけ
const progress = { plugin: 'progress-meter', key: 'current' } as const
const PROGRESS_COLOR = '#8e8cf0'

// Codex・agy の残り枠（行に出す短い文字）
const quota = atom({ plugin: 'usage-ring', key: 'quota' } as const, null)
let codexQuota: CodexQuota = null
let agyQuota: AgyQuota = null
let quotaBusy = false
const CODEX_COLOR = '#10a37f'
const AGY_COLOR = '#4285f4' // agy（Google Antigravity CLI）
// ps が -o に対応していない（Windows の Git 付属の ps など）と分かったら、以後は PowerShell で調べる
let psUnusable = false

type RawJob = { id?: string; sessionId?: string; status?: string; pid?: number; startedAt?: string }

// Codex プラグインが作業の記録（state.json）を置く場所
let codexRoot: string | undefined
async function codexStateRoot($: EngineInterface) {
  if (codexRoot === undefined) {
    // 会話記録（〜/.claude/projects/<フォルダ>/<id>.jsonl）の場所から .claude フォルダを割り出す
    // Windows のアプリからは printenv が見つからないため、こちらを先に使う
    let claudeDir: string | undefined
    try {
      const t = (await $.session.info()).transcriptPath.replace(/\\/g, '/')
      claudeDir = t.match(/^(.*)\/projects\/[^/]+\/[^/]+$/)?.[1]
    } catch {
      claudeDir = undefined
    }
    if (claudeDir === undefined) {
      const r = await $.process.run(['printenv', 'HOME'])
      claudeDir = `${r.stdout.trim()}/.claude`
    }
    codexRoot = `${claudeDir}/plugins/data/codex-openai-codex/state`
  }
  return codexRoot
}

// ホームフォルダ（〜/.claude の1つ上）
async function homeDir($: EngineInterface) {
  return (await codexStateRoot($)).replace(/\/\.claude\/plugins\/data\/codex-openai-codex\/state$/, '')
}

// Codex・agy の残り枠を取り直す（失敗した方は前の値のまま）
async function refreshQuota($: EngineInterface) {
  if (quotaBusy) return
  quotaBusy = true
  try {
    const home = await homeDir($)
    try {
      codexQuota = await readCodexQuota($, home)
    } catch {
      // 前の値のまま
    }
    try {
      agyQuota = await readAgyQuota($, home)
    } catch {
      // 前の値のまま
    }
  } finally {
    quotaBusy = false
  }
  await redrawQuota($)
}

// 枠が戻る時刻を過ぎたら 100% に変えるため、表示だけ見直す
async function redrawQuota($: EngineInterface) {
  const next = quotaLine(codexQuota, agyQuota, await $.clock.now())
  const prev = await read($, quota)
  // 前の版が残した形の違う値もあるので、全体を比べて違えば入れ替える
  if (JSON.stringify(prev) !== JSON.stringify(next)) await update($, quota, () => next)
}

// このチャットで開始され、記録上「作業中」で実際に動いている Codex だけを数える
// 記録の読み取りに失敗したとき（Codex が書き込み中など）は undefined を返し、前の表示を保つ
async function scanCodex($: EngineInterface): Promise<CodexJob[] | undefined> {
  let root: string
  let sessionId: string
  let dirs
  try {
    sessionId = await $.session.id()
    root = await codexStateRoot($)
    dirs = await $.fs.list(root)
  } catch {
    return []
  }
  const found: (RawJob & { pid: number })[] = []
  for (const d of dirs) {
    if (d.kind !== 'dir') continue
    try {
      const jobs: RawJob[] = JSON.parse(await $.fs.read(`${root}/${d.name}/state.json`)).jobs ?? []
      for (const j of jobs) {
        if (j.sessionId === sessionId && (j.status === 'running' || j.status === 'queued') && typeof j.pid === 'number') {
          found.push(j as RawJob & { pid: number })
        }
      }
    } catch {
      // state.json が無いフォルダは飛ばす。あるのに読めないときは今回の確認を見送る
      if (await $.fs.exists(`${root}/${d.name}/state.json`).catch(() => false)) return undefined
    }
  }
  if (found.length === 0) return []
  const alive = new Set<number>()
  try {
    if (!psUnusable) {
      let r: { exitCode: number; stdout: string; stderr: string } | undefined
      try {
        r = await $.process.run(['ps', '-o', 'pid=,command=', '-p', found.map(j => j.pid).join(',')])
      } catch {
        r = undefined
      }
      // Mac の ps は該当なしでも終了コード1を返すが、エラー文は出さない。エラー文があるときだけ使えないとみなす
      if (r === undefined || (r.exitCode !== 0 && r.stderr.trim() !== '')) {
        psUnusable = true
      } else {
        for (const line of r.stdout.split('\n')) {
          const m = line.trim().match(/^(\d+)\s+(.*)$/)
          if (m && m[1] && m[2]?.includes('codex')) alive.add(Number(m[1]))
        }
      }
    }
    if (psUnusable) {
      // Windows では Codex のプロセス名は node なので、コマンドライン全体に codex が含まれるかで見る
      const filter = found.map(j => `ProcessId=${j.pid}`).join(' OR ')
      const command = `Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`
      const r = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', command])
      // PowerShell が失敗したときは「止まった」と決めつけず、前の表示を保つ
      if (r.exitCode !== 0) return undefined
      for (const line of r.stdout.split('\n')) {
        const m = line.replace(/\r/g, '').match(/^(\d+)\s+(.*)$/)
        if (m && m[1] && m[2]?.toLowerCase().includes('codex')) alive.add(Number(m[1]))
      }
    }
  } catch {
    return undefined
  }
  const now = await $.clock.now()
  return found.filter(j => alive.has(j.pid)).map(j => ({
    id: j.id ?? String(j.pid),
    startedAt: j.startedAt,
    elapsed: elapsed(j.startedAt, now),
  }))
}

// 経過時間（分）が変わったときも書き直すので、表示の「〇分」が進む
const keyOf = (list: readonly CodexJob[]) =>
  JSON.stringify(list.map(j => [j.id, j.startedAt, j.elapsed]))

async function refreshCodex($: EngineInterface) {
  const next = await scanCodex($)
  if (next === undefined) return
  const prev = await read($, codex)
  if (keyOf(prev) !== keyOf(next)) await update($, codex, () => next)
}

// 作業を始めてからの時間（「12分」「1h5m」）
const elapsed = (iso?: string, now = Date.now()) => {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const min = Math.max(0, Math.floor((now - t) / 60000))
  return min < 60 ? `${min}分` : `${Math.floor(min / 60)}h${min % 60}m`
}

const NAMES: Record<string, string> = {
  seven_day: '週間',
  five_hour: '5時間',
  spend_limit: '利用上限',
}

const nameOf = (kind: string) => NAMES[kind] ?? kind

const SHORT_NAMES = new Map([
  ['five_hour', '5h'],
  ['seven_day', '週'],
  ['spend_limit', '上限'],
])

const shortNameOf = (kind: string) => SHORT_NAMES.get(kind) ?? kind
const leftOf = (l: Limit) => Math.min(100, Math.max(0, Math.round(100 - l.percentUsed)))

// 枠を使い切ってクレジット（使用クレジット）で動いている枠
// 残高はアプリから受け取れないので、「使用中」だけを示す
const CREDIT_COLOR = '#8e4ec6'
const CREDIT_KINDS = ['five_hour', 'seven_day']
// 使用クレジットがオフなら、上限に達すると止まるだけなので「5h 0%」のまま示す（設定の useCredits）
let creditsOn = false
const isOnCredit = (l: Limit) => creditsOn && CREDIT_KINDS.includes(l.kind) && l.percentUsed >= 100
const labelOf = (l: Limit) =>
  isOnCredit(l) ? `${nameOf(l.kind)}・クレジット使用中` : `${nameOf(l.kind)}・残り${leftOf(l)}%`

const colorOf = (left: number) =>
  left <= 10 ? '#e5484d' : left <= 30 ? '#f5a524' : '#4f8cff'

// リセット日時を日本時間で「11/25(火) 9:00」の形に
const WEEK = ['日', '月', '火', '水', '木', '金', '土']
const resetText = (iso?: string) => {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const d = new Date(t + 9 * 3600 * 1000)
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEK[d.getUTCDay()]}) ${d.getUTCHours()}:${mm} リセット`
}

// 残りの割合を円の記号で（多いほど塗りつぶし）
// ◕◑◔ は文字の種類によって ● より小さく描かれ、円の大きさがそろわない。
// 残りの量は色と数字で分かるので、行ではいつも同じ大きさの ● にする
// 残りに応じて満ち欠けする円（12/20 佐藤さん「満ち欠けの記号に戻す」。0.4.4 で大きさをそろえるため●だけにしたのを戻した）
// ◕◔ は日本語フォント（ヒラギノ）に無く、Menlo の小さい字（約7.8）で描かれるため使わない（12/20 佐藤さん「5hの円が小さい」）。
// ◕◔ だけ文字の大きさ（size を heading・title）を上げる案は、この行では効かなかった（12/20 0.4.10〜0.4.11 で確認）。
// 絵（Svg）もこの行では描かれない。ほかに手がないので、満ち欠けの5段階を小さいまま使う（12/20 佐藤さん了承）
const glyphOf = (left: number) =>
  left >= 88 ? '●' : left >= 63 ? '◕' : left >= 38 ? '◑' : left >= 13 ? '◔' : '○'

// 円形アイコン（残りの割合だけ色の弧を描く）
// credit のときは紫の円を一周描き、中に「ｸﾚ」
// opt.color で弧の色を変え、opt.bare で中の数字を省く（入力欄の下の小さい円用）
const ring = (left: number | null, size: number, credit = false, opt: { color?: string; bare?: boolean } = {}) => {
  const r = 15
  const c = 2 * Math.PI * r
  const arc = credit ? c : left === null ? 0 : (c * left) / 100
  const color = credit ? CREDIT_COLOR : left === null ? '#888888' : opt.color ?? colorOf(left)
  const label = credit ? 'ｸﾚ' : left === null ? '–' : String(left)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40">
<circle cx="20" cy="20" r="${r}" fill="none" stroke="#8888884d" stroke-width="4"/>
<circle cx="20" cy="20" r="${r}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"
 stroke-dasharray="${arc.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 20 20)"/>
${opt.bare ? '' : `<text x="20" y="24.5" text-anchor="middle" font-family="-apple-system, Helvetica, sans-serif" font-size="12" font-weight="600" fill="#888888">${label}</text>`}
</svg>`
}


async function save($: EngineInterface, list: readonly Limit[]) {
  const copy = list.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt }))
  await update($, limits, () => copy)
  // 入力欄の下の行は SessionMode の描画で出すので、文字だけの行は消す
  $.ui.status(undefined)
}

// 5時間 → 週間 → その他 の順で全部の枠を並べる
const ORDER = ['five_hour', 'seven_day']
const sorted = (list: readonly Limit[]) =>
  [...list].sort((a, b) => {
    const ia = ORDER.indexOf(a.kind)
    const ib = ORDER.indexOf(b.kind)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
  })
// 入力欄の下の行：5h・週の両方がクレジットなら「ｸﾚ使用中」は1つだけ出す
const shown = (list: readonly Limit[]) => {
  let seen = false
  return sorted(list).filter(l => {
    if (!isOnCredit(l)) return true
    if (seen) return false
    seen = true
    return true
  })
}
const allText = (list: readonly Limit[]) =>
  list.length
    ? sorted(list).map(labelOf).join(' ／ ')
    : '使用量：未取得'

export const register: Register = (on, options) => {
  creditsOn = options.useCredits === true
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'usage-ring',
      description: '使用量（利用上限の残り）の表示を開く',
    })
    const ran = await next(e)
    try {
      const u = await $.session.usage()
      if (u.rateLimits.length) await save($, u.rateLimits)
    } catch {
      // 取得できなくても表示は続ける
    }
    await refreshCodex($)
    $.clock.every(CODEX_POLL_MS, () => refreshCodex($))
    await $.command.register({
      name: 'quota',
      description: 'Codex と agy の残り枠を今すぐ取り直して表示する',
    })
    void refreshQuota($).catch(() => {})
    $.clock.every(QUOTA_POLL_MS, () => refreshQuota($).catch(() => {}))
    $.clock.every(60 * 1000, () => {
      // P-meter の「更新なし（○分）」は時間だけで変わるので、値が同じでも描き直す
      $.ui.invalidate('ui.render')
      return redrawQuota($).catch(() => {})
    })
    void $.ui.open({ id: PANE, title: TITLE, placement: 'widget' })
    return ran
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await save($, e.rateLimits)
    return next(e)
  })

  on('command.run', { command: 'usage-ring' }, async $ => {
    const r = await $.ui.open({ id: PANE, title: TITLE })
    return {
      text: r.isPlaced
        ? '使用量の表示を開きました（右側のパネル）。'
        : `表示できませんでした: ${r.reason}`,
    }
  })

  on('command.run', { command: 'quota' }, async $ => {
    await refreshQuota($)
    const q = await read($, quota)
    const seen = codexQuota === null ? '' : `（Codex の値は ${md(codexQuota.seenAt)} 時点の記録）`
    return {
      text: q === null
        ? 'Codex・agy の残り枠は取れませんでした。'
        : `${q.rows.map(r => `${r.name}：残り${r.left === null ? '？' : `${Math.round(r.left)}%`}${r.note ? `　${r.note}` : ''}`).join('\n')}${seen ? `\n${seen}` : ''}`,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    const Svg = 'Svg' in els ? els.Svg : undefined
    const list = await read($, limits)

    // 隅の小さなアイコン（デスクトップで最小化した形）
    if (e.props.placement === 'widget') {
      if (list.length === 0) return <Text bold>{allText(list)}</Text>
      return (
        <Box flexDirection="row" alignItems="center" gap={2}>
          {sorted(list).map(l => (
            <Box flexDirection="row" alignItems="center" gap={1}>
              {Svg ? (
                <Svg source={ring(leftOf(l), 32, isOnCredit(l))} alt={labelOf(l)} width={32} height={32} />
              ) : null}
              <Text bold>{labelOf(l)}</Text>
            </Box>
          ))}
        </Box>
      )
    }

    // 広げたときの詳細（Claude の枠の下に Codex・agy の枠も並べる）
    const q = await read($, quota)
    const work = progressRow((await $.state.get(progress)).value, Date.now())
    const workRow = work ? (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {Svg ? (
          <Svg source={ring(work.percent, 40, false, { color: PROGRESS_COLOR })} alt={work.title} width={40} height={40} />
        ) : null}
        <Box flexDirection="column">
          <Text bold>{work.title}</Text>
          <Text dimColor>{work.note}</Text>
        </Box>
      </Box>
    ) : null
    if (list.length === 0) {
      return (
        <Box flexDirection="column">
          <Text>まだ使用量が届いていません。</Text>
          <Text dimColor>1回やり取りすると表示されます（サブスクリプション契約時のみ）。</Text>
          {workRow}
        </Box>
      )
    }
    return (
      <Box flexDirection="column" gap={1}>
        {sorted(list).map(l => {
          const left = leftOf(l)
          return (
            <Box flexDirection="row" alignItems="center" gap={1}>
              {Svg ? <Svg source={ring(left, 40, isOnCredit(l))} alt={labelOf(l)} width={40} height={40} /> : null}
              <Box flexDirection="column">
                <Text bold>{labelOf(l)}</Text>
                <Text dimColor>{resetText(l.resetsAt) || `使用 ${l.percentUsed}%`}</Text>
              </Box>
            </Box>
          )
        })}
        {(q?.rows ?? []).filter(r => r && typeof r.name === 'string').map(r => (
          <Box flexDirection="row" alignItems="center" gap={1}>
            {Svg ? <Svg source={ring(r.left === null ? null : Math.round(r.left), 40)} alt={r.name} width={40} height={40} /> : null}
            <Box flexDirection="column">
              <Text bold>{`${r.name}・残り${r.left === null ? '？' : `${Math.round(r.left)}%`}`}</Text>
              {r.note ? <Text dimColor>{r.note}</Text> : null}
            </Box>
          </Box>
        ))}
        {workRow}
      </Box>
    )
  })

  // 入力欄の下（「自動」などが並ぶ行）に、残量に応じた円の記号と%を出す
  // この行は絵（Svg）が描かれないので、文字の円記号で表す
  // Codex が作業中なら、その右に「◉3分」を足す（行が狭いので短く）
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const list = await read($, limits)
    const jobs = await read($, codex)
    const q = await read($, quota)
    if (list.length === 0 && jobs.length === 0 && q === null) return next(e)
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    // 12/20 パネルと同じ円グラフ（Svg）を試したが、この行では Svg があっても何も描かれなかった（0.4.7）。
    // 文字の円記号に戻す。行で絵が描けるようになったら、Svg を els から取れば円グラフになる
    const Svg = undefined as undefined | ((p: { source: string; alt: string; width: number; height: number }) => unknown)
    const mark = (left: number, color: string, alt: string) =>
      Svg ? (
        <Svg source={ring(left, 16, false, { color, bare: true })} alt={alt} width={16} height={16} />
      ) : (
        <Text color={color} bold>
          {glyphOf(left)}
        </Text>
      )
    const engine = await next(e)
    const time = jobs[0]?.elapsed ?? elapsed(jobs[0]?.startedAt)
    // 行の幅に限りがあるので「◉3分」「◉×2」と最小限に（緑の◉＝Codex。残量の●○と同じ大きさの図形）
    const codexLabel = jobs.length > 1 ? `×${jobs.length}` : time
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {shown(list).map((l, i) => {
          const left = leftOf(l)
          if (isOnCredit(l)) {
            return (
              <Box flexDirection="row" alignItems="center">
                {i > 0 ? <Text>{'  '}</Text> : null}
                <Text color={CREDIT_COLOR} bold>
                  ◆
                </Text>
                <Text dimColor> ｸﾚ使用中</Text>
              </Box>
            )
          }
          return (
            <Box flexDirection="row" alignItems="center">
              {i > 0 ? <Text>{'  '}</Text> : null}
              {mark(left, colorOf(left), labelOf(l))}
              <Text dimColor>
                {' '}
                {shortNameOf(l.kind)} {left}%
              </Text>
            </Box>
          )
        })}
        {jobs.length > 0 ? (
          <Box flexDirection="row" alignItems="center">
            <Text color={CODEX_COLOR} bold>
              ◉
            </Text>
            {codexLabel ? <Text dimColor>{codexLabel}</Text> : null}
          </Box>
        ) : null}
        {/* 行は幅が狭い（Codex の文字まで入らない）ので、色つきの円記号と数字だけにする。
            緑＝Codex（5時間/週間の残り）、青＝agy（週間の残り）。名前と詳しい値は右のパネル */}
        {q?.short?.codex ? (
          <Box flexDirection="row" alignItems="center">
            {mark(q.short.codex.five ?? 0, CODEX_COLOR, 'Codex')}
            <Text dimColor>{`${q.short.codex.five ?? '？'}/${q.short.codex.week ?? '？'}`}</Text>
          </Box>
        ) : null}
        {/* agy は行の幅に入りきらないので、枠が残っている（0%でない）ときだけ出す。0%の間は右のパネルだけ */}
        {q?.short && typeof q.short.agy === 'number' && q.short.agy > 0 ? (
          <Box flexDirection="row" alignItems="center">
            {mark(q.short.agy, AGY_COLOR, 'agy')}
            <Text dimColor>{`${q.short.agy}`}</Text>
          </Box>
        ) : null}
        {engine}
      </Box>
    )
  })
}
