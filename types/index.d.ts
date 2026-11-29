export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type CodexJob = { id: string; startedAt?: string; elapsed: string }

declare module 'claude-code' {
  interface PluginState {
    'usage-ring': { limits: Shaped<Limit[]>; codex: Shaped<CodexJob[]> }
  }
}
