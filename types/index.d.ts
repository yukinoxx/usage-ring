export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type CodexJob = { id: string; startedAt?: string; elapsed: string }
export type QuotaRow = { name: string; left: number | null; note: string }
export type QuotaShort = { codex: { five: number | null; week: number | null } | null; agy: number | null }
export type QuotaLine = { text: string; long: string; rows: QuotaRow[]; short: QuotaShort }

declare module 'claude-code' {
  interface PluginState {
    'usage-ring': { limits: Shaped<Limit[]>; codex: Shaped<CodexJob[]>; quota: QuotaLine | null }
  }
}
