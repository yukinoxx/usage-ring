export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type CodexJob = { id: string; startedAt?: string; elapsed: string }
export type QuotaLine = { text: string }

declare module 'claude-code' {
  interface PluginState {
    'usage-ring': { limits: Shaped<Limit[]>; codex: Shaped<CodexJob[]>; quota: QuotaLine | null }
  }
}
