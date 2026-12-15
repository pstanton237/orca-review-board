// Reads the per-pane turn signal written by the Pi extension `orca-turn-signal.ts`
// (~/.pi/agent/extensions). It records who started the last turn and how many
// background tasks the session still waits on, so a turn woken by a background
// notice does not resurface a card, and an interim progress turn stays in progress.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { LiveSession } from './protocol'

export interface TurnSignal {
  origin: string
  pendingAtEnd: number | null
  prevPendingAtEnd: number | null
  endedAt: number
}

export const SIGNAL_DIR = path.join(homedir(), '.pi', 'agent', 'state', 'orca-turn-signal')

// Notices that only report background work; other wake-ups (peer messages, review answers) keep surfacing.
const QUIET_ORIGINS = new Set([
  'custom:background-completion-batch',
  'custom:background-task-stall',
  'custom:background-wait-review'
])
const ATTENTION = /\[\[(?:Needs you|Decision|Blocked|Failed|Broken|Unsafe|At risk)\b/
// Orca stamps `updatedAt` when the turn's done status arrives; a signal farther away belongs to another turn.
const SIGNAL_MATCH_MS = 15_000

export function signalPath(paneKey: string, dir = SIGNAL_DIR): string {
  return path.join(dir, `${createHash('sha256').update(paneKey).digest('hex').slice(0, 32)}.json`)
}

export function readTurnSignal(paneKey: string, dir = SIGNAL_DIR): TurnSignal | null {
  if (!paneKey) return null
  try {
    const raw = JSON.parse(readFileSync(signalPath(paneKey, dir), 'utf8'))
    if (raw?.paneKey !== paneKey || typeof raw.endedAt !== 'number' || typeof raw.origin !== 'string') return null
    const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)
    return { origin: raw.origin, pendingAtEnd: count(raw.pendingAtEnd), prevPendingAtEnd: count(raw.prevPendingAtEnd), endedAt: raw.endedAt }
  } catch {
    return null
  }
}

/** Any doubt (no signal, unknown count, another turn, a request for the user) leaves the session unchanged. */
export function applyTurnSignal(s: LiveSession, signal: TurnSignal | null): LiveSession {
  if (!signal || s.rawState !== 'done' || signal.pendingAtEnd === null) return s
  if (Math.abs(s.updatedAt - signal.endedAt) > SIGNAL_MATCH_MS) return s
  if (ATTENTION.test(s.lastAssistantMessage)) return s
  if (signal.pendingAtEnd > 0) return { ...s, activeChildCount: (s.activeChildCount ?? 0) + signal.pendingAtEnd }
  if (QUIET_ORIGINS.has(signal.origin) && signal.prevPendingAtEnd === 0) return { ...s, quietTurn: true }
  return s
}
