import { beforeEach, describe, expect, it } from 'vitest'
import { useStudyStore } from '@/store/useStudyStore'
import { IDLE_LOCK_MINUTES, idleExpired, newSession, sessionEvent, summarizeSession } from './session'
import { createKeyFile, unlockKeyFile } from './signer'

const PASS = 'long enough passphrase'

describe('session record (R1.7)', () => {
  it('starts empty with a random session id, the idle period and the device-clock time source', () => {
    const a = newSession(new Date('2026-12-03T00:00:00Z'))
    expect(a).toMatchObject({ format: 'studystudio-session/1', startedAt: '2026-12-03T00:00:00.000Z', idleLockMinutes: IDLE_LOCK_MINUTES, timeSource: 'device-clock', events: [] })
    expect(newSession().sessionId).not.toBe(a.sessionId)
  })

  it('records who, when (UTC + offset) and what; only the public signer fields are kept', () => {
    const e = sessionEvent('auto-lock', { kid: 'k', signer: { name: 'N', organization: 'O', role: 'site-pi', extra: 'x' } as never }, 'idle', new Date('2026-12-03T01:02:03Z'))
    expect(e).toMatchObject({ at: '2026-12-03T01:02:03.000Z', event: 'auto-lock', kid: 'k', signer: { name: 'N', organization: 'O', role: 'site-pi' }, detail: 'idle' })
    expect(e.signer).not.toHaveProperty('extra')
    expect(Number.isInteger(e.tzOffsetMinutes)).toBe(true)
  })

  it('summarises counts and ignores something that is not a session record', () => {
    const key = { kid: 'k', signer: { name: 'N', organization: 'O', role: 'operator' as const } }
    expect(summarizeSession({ events: [sessionEvent('unlock-failed', key), sessionEvent('unlock', key), sessionEvent('auto-lock', key)] })).toEqual({ unlocks: 1, failed: 1, autoLocks: 1 })
    expect(summarizeSession(undefined)).toBeUndefined()
    expect(summarizeSession({ events: 'nope' })).toBeUndefined()
  })

  it('expires after the idle period, not before', () => {
    expect(idleExpired(0, IDLE_LOCK_MINUTES * 60_000 - 1)).toBe(false)
    expect(idleExpired(0, IDLE_LOCK_MINUTES * 60_000)).toBe(true)
  })
})

describe('store: unlock, failed attempt, manual and idle lock', () => {
  beforeEach(() => useStudyStore.setState({ signers: [], lockedKeys: [], session: newSession() }))

  it('records each step and keeps an idle-locked key file for re-unlocking with the passphrase only', async () => {
    const file = await createKeyFile({ name: 'Op', organization: 'A', role: 'operator' }, PASS, { iterations: 1000 })
    const s = useStudyStore.getState()
    s.noteUnlockFailed(file, 'Wrong passphrase or corrupted key file')
    s.addSigner(await unlockKeyFile(file, PASS), file)
    useStudyStore.getState().lockIdle()
    let st = useStudyStore.getState()
    expect(st.signers).toEqual([])
    expect(st.lockedKeys.map((k) => k.kid)).toEqual([file.kid])
    // Locking again with nothing unlocked records nothing.
    st.lockIdle()
    st.addSigner(await unlockKeyFile(st.lockedKeys[0], PASS), st.lockedKeys[0])
    st = useStudyStore.getState()
    expect(st.lockedKeys).toEqual([])
    st.removeSigner(file.kid)
    expect(useStudyStore.getState().session.events.map((e) => e.event)).toEqual(['unlock-failed', 'unlock', 'auto-lock', 'unlock', 'lock'])
    expect(useStudyStore.getState().session.events.every((e) => e.kid === file.kid && e.signer.name === 'Op')).toBe(true)
  })
})
