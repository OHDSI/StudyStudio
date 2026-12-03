/**
 * Session record: who unlocked which signing key, failed attempts, and when keys were locked
 * (requirements R1.7). There are no accounts in an offline single-file tool, so "logging in" is
 * unlocking a key file with its passphrase; the record travels inside the files that already leave
 * the device (the site's audit_report.json, which manifest.json and the signatures cover, and the
 * coordinator's submission package). Nothing is stored or sent.
 *
 * The inactivity lock and this record are user-interface controls, not a security boundary: closing
 * the page discards both. Access to the workstation is controlled by the operating system login
 * (SOP-8); the key file + passphrase protect each signature (R1.1).
 */
import type { SignerInfo } from './signer'

/** Signing keys are forgotten after this many minutes without keyboard or pointer input. */
export const IDLE_LOCK_MINUTES = 15

export type SessionEventKind = 'unlock' | 'unlock-failed' | 'lock' | 'auto-lock'

export interface SessionEvent {
  /** ISO-8601 UTC from the device clock (R2.2). */
  at: string
  tzOffsetMinutes: number
  event: SessionEventKind
  kid: string
  /**
   * As written in the key file. For a failed attempt the key file was not opened, so the name is
   * what the file claims, not a verified identity.
   */
  signer: SignerInfo
  /** Failed attempt: the error shown. Lock: who or what locked the key. */
  detail?: string
}

export interface SessionRecord {
  format: 'studystudio-session/1'
  /** Random per page load, so records from one session can be matched across exported files. */
  sessionId: string
  startedAt: string
  idleLockMinutes: number
  timeSource: 'device-clock'
  events: SessionEvent[]
}

export function newSession(now = new Date()): SessionRecord {
  return { format: 'studystudio-session/1', sessionId: crypto.randomUUID(), startedAt: now.toISOString(), idleLockMinutes: IDLE_LOCK_MINUTES, timeSource: 'device-clock', events: [] }
}

export function sessionEvent(event: SessionEventKind, key: { kid: string; signer: SignerInfo }, detail?: string, now = new Date()): SessionEvent {
  return {
    at: now.toISOString(),
    tzOffsetMinutes: -now.getTimezoneOffset(),
    event,
    kid: key.kid,
    signer: { name: key.signer.name, organization: key.signer.organization, role: key.signer.role },
    ...(detail ? { detail } : {}),
  }
}

export interface SessionSummary {
  unlocks: number
  failed: number
  autoLocks: number
}

/** Counts by kind. Tolerates a record read from an untrusted file (returns undefined when it is not one). */
export function summarizeSession(r: unknown): SessionSummary | undefined {
  const events = (r as Partial<SessionRecord> | undefined)?.events
  if (!Array.isArray(events)) return undefined
  const n = (k: SessionEventKind) => events.filter((e) => (e as Partial<SessionEvent> | undefined)?.event === k).length
  return { unlocks: n('unlock'), failed: n('unlock-failed'), autoLocks: n('auto-lock') }
}

/** Has the session been idle long enough to lock? */
export function idleExpired(lastActivity: number, now: number, minutes = IDLE_LOCK_MINUTES): boolean {
  return now - lastActivity >= minutes * 60_000
}
