/**
 * Single Zustand store: current role mode, site artifacts + audit state, and admin workspace.
 * Everything lives in memory only (no persistence, no network).
 */
import { create } from 'zustand'
import { auditWorkbook, remediateCsvText, remediateWorkbook, type AuditOptions, type AuditResult } from '@/lib/audit/cellAuditor'
import { redactLog } from '@/lib/audit/logAuditor'
import { sha256Hex } from '@/lib/integrity/hasher'
import { SLOT_BY_ID, type SlotId } from '@/lib/studypack/slots'
import type { FileModification } from '@/lib/studypack/builder'
import { validateStudyConfig, type IssuedProtocol, type ProtocolRead, type StudyRepo } from '@/lib/strategus/protocol'
import { executionSettingsMinCellCount, inputMinCellCount, protectedSectionHash } from '@/lib/strategus/executeScript'
import { auditResultFiles, collectRdms, auditOptionsFor, type ResultFile } from '@/lib/strategus/results'
import { loadStudyPack, type LoadedSitePack } from '@/lib/network/aggregator'
import { DEFAULT_REASON_CODES, DispositionError, DispositionLog, unaccountedSites, type Actor } from '@/lib/network/dispositionLog'
import { clockDiscrepancy, type ClockDiscrepancy } from '@/lib/provenance/deviceClock'
import { newSession, sessionEvent, type SessionRecord } from '@/lib/security/session'
import { addSignature, protocolIssuerKids, rosterBytes, verifyRoster, type DetachedJws, type KeyFile, type RosterStatus, type SignatureCheck, type SignatureMeaning, type SignerRoster, type UnlockedSigner } from '@/lib/security/signer'
import type { RoleMode, StudyConfig } from '@/types/studypack'
import type { RunRecordHashes } from '@/lib/strategus/runRecord'

export interface SlotFile {
  name: string
  bytes: Uint8Array
  sha256: string
  /** SHA-256 of the protocol-protected section (ExecuteAnalyses.R). */
  protectedSha256?: string
  size: number
  remediated: boolean
  fromProtocol: boolean
  audit?: AuditResult
  error?: string
  /** The file before masking/redaction. Stays in memory; only a salted commitment is packed. */
  original?: Uint8Array
  /** SHA-256 of `original` (compared with the run record at the site). */
  originalSha256?: string
  modification?: FileModification
}

export interface ResultsBundle {
  /** Name of the dropped ZIP or folder. */
  source: string
  /** Keyed by path relative to the results root, e.g. "CohortMethodModule/cm_result.csv". */
  files: Record<string, SlotFile>
}

/** The protocol as received at the site (sealed into the pack as-is). */
export interface ReceivedProtocol {
  bytes: Uint8Array
  signatureBytes?: Uint8Array
  signatureChecks?: SignatureCheck[]
  /** Pinned files that came with it (protocol ZIP), keyed by StudyPack path. */
  files?: Record<string, Uint8Array>
}

export interface ActiveSigner {
  signer: UnlockedSigner
  meaning: SignatureMeaning
  /** The (still encrypted) key file it was unlocked from, kept so a locked key needs only the passphrase. */
  file?: KeyFile
}

interface StudyState {
  mode: RoleMode
  siteId: string
  config?: StudyConfig
  protocol?: ReceivedProtocol
  slots: Partial<Record<SlotId, SlotFile>>
  results?: ResultsBundle
  busy: Partial<Record<SlotId | 'results', boolean>>
  /** Signing keys unlocked in this session (site: operator / PI; admin: coordinator). */
  signers: ActiveSigner[]
  /** Key files locked after inactivity: re-entering the passphrase unlocks them again. */
  lockedKeys: KeyFile[]
  /** Unlocks, failed attempts and locks in this page session (R1.7). */
  session: SessionRecord

  // admin workspace
  repo?: StudyRepo
  issued?: IssuedProtocol
  sites: LoadedSitePack[]
  roster?: SignerRoster
  /** Exact bytes the roster signature covers, the signature, and its trust status. */
  rosterBytes?: Uint8Array
  rosterSignature?: DetachedJws
  rosterStatus?: RosterStatus
  /** Who is making disposition entries in this session. */
  actor?: Actor
  log: DispositionLog
  /** Bumped on every log change so subscribers re-render. */
  logRev: number
  /** A dropped file dated in this device's future: the device clock appears to run behind. */
  clockDiscrepancy?: ClockDiscrepancy
  noteDroppedFiles: (files: readonly { name: string; lastModified?: number }[]) => void

  setMode: (m: RoleMode) => void
  setSiteId: (s: string) => void
  setConfig: (c: StudyConfig | undefined, protocolFiles?: Record<string, Uint8Array>, received?: ProtocolRead) => Promise<void>
  ingest: (slotId: SlotId, name: string, bytes: Uint8Array, opts?: { fromProtocol?: boolean; remediated?: boolean; original?: Uint8Array; modification?: FileModification }) => Promise<void>
  remove: (slotId: SlotId) => void
  ingestResults: (source: string, files: ResultFile[]) => Promise<void>
  removeResults: () => void
  remediate: (slotId: SlotId) => Promise<void>
  remediateAll: () => Promise<void>
  resetSite: () => void
  addSigner: (s: UnlockedSigner, file?: KeyFile) => void
  removeSigner: (kid: string) => void
  /** A passphrase was rejected for this key file. */
  noteUnlockFailed: (file: KeyFile, error: string) => void
  /** Forget every unlocked key after inactivity; their key files stay listed for re-unlocking. */
  lockIdle: () => void

  setRepo: (r?: StudyRepo) => void
  setIssued: (p?: IssuedProtocol) => void
  /** Load a roster file (and its signature) exactly as saved. */
  loadRoster: (bytes: Uint8Array, signature?: DetachedJws) => Promise<void>
  /** Change the roster (enroll / revoke). Any existing signature no longer applies. */
  updateRoster: (r: SignerRoster) => Promise<void>
  /** Sign the current roster with the unlocked coordinator key. */
  signRoster: () => Promise<void>
  setActor: (a?: Actor) => void
  addSitePacks: (files: { name: string; bytes: Uint8Array }[]) => Promise<string[]>
  removeSite: (key: string) => Promise<void>
  decide: (key: string, to: 'adopt' | 'exclude', recommended: 'adopt' | 'exclude', reasonCode?: string, reasonText?: string, warnings?: string[]) => Promise<void>
  /** Earlier issues of the protocol loaded as additional references (P1), by SHA-256 of their bytes. */
  earlierIssues: { sha256: string; config: StudyConfig }[]
  addEarlierIssue: (bytes: Uint8Array) => Promise<string | undefined>
  clearEarlierIssues: () => void
  lockDispositions: (statement: string) => Promise<void>
  /** Record that no pack was received from a site in the protocol's site list (A1). */
  recordNotReceived: (siteId: string, reasonCode: string, reasonText: string) => Promise<void>
  logExport: (details: Record<string, unknown>) => Promise<void>
  importLog: (jsonl: string, head?: { headHash: string; entries: number }) => Promise<void>
  clearSites: () => Promise<void>
}

const dec = new TextDecoder()
const enc = new TextEncoder()

function auditOpts(config?: StudyConfig): AuditOptions {
  return { minCellCount: config?.minCellCount ?? 5, countColumnPatterns: config?.countColumnPatterns }
}

function validate(slotId: SlotId, bytes: Uint8Array): string | undefined {
  if (bytes.byteLength === 0) return 'File is empty'
  const path = SLOT_BY_ID[slotId].path
  if (path.endsWith('.json') || path.endsWith('.lock')) {
    try {
      JSON.parse(dec.decode(bytes))
    } catch {
      return 'Not valid JSON'
    }
  }
  return undefined
}

async function toSlotFile(name: string, bytes: Uint8Array, extra: Partial<SlotFile> = {}): Promise<SlotFile> {
  const originalSha256 = extra.original ? extra.originalSha256 ?? (await sha256Hex(extra.original)) : undefined
  return { name, bytes, sha256: await sha256Hex(bytes), size: bytes.byteLength, remediated: false, fromProtocol: false, ...extra, originalSha256 }
}

const maskingRecord = (audit: AuditResult | undefined, min: number): FileModification => ({
  kind: 'small-cell-masking',
  rule: `Counts with 0 < n < ${min} replaced by -${min}; direct-identifier columns dropped`,
  counts: { maskedCells: audit?.smallCellCount ?? 0, droppedIdentifierColumns: audit?.identifierCount ?? 0 },
  reason: `Small-cell suppression required by the protocol (minCellCount ${min})`,
})

const meaningFor = (s: UnlockedSigner): SignatureMeaning => (s.signer.role === 'site-pi' ? 'approved-for-release' : 'sealed')

/** minCellCount the site actually exported with: executionSettings.json wins over the ExecuteAnalyses.R INPUTS block. */
export function exportedMinCellCount(slots: Partial<Record<SlotId, SlotFile>>): number | undefined {
  const es = slots.executionSettings
  if (es && !es.error) {
    try {
      const n = executionSettingsMinCellCount(JSON.parse(dec.decode(es.bytes)))
      if (n !== undefined) return n
    } catch {
      /* fall through */
    }
  }
  return slots.executeAnalyses ? inputMinCellCount(dec.decode(slots.executeAnalyses.bytes)) : undefined
}

/** StudyPack path → bytes for everything loaded at the site (input to evaluateEvidence). */
export function siteFiles(s: Pick<StudyState, 'slots' | 'results'>): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {}
  for (const [id, f] of Object.entries(s.slots) as [SlotId, SlotFile][]) out[SLOT_BY_ID[id].path] = f.bytes
  for (const [p, f] of Object.entries(s.results?.files ?? {})) out[`results/${p}`] = f.bytes
  return out
}

/** Hashes of everything loaded at the site, of masked originals and of the protected section (run-record check). */
export function siteHashes(s: Pick<StudyState, 'slots' | 'results'>): RunRecordHashes {
  const file: Record<string, string> = {}
  const original: Record<string, string> = {}
  const section: Record<string, string> = {}
  const add = (path: string, f: SlotFile) => {
    file[path] = f.sha256
    if (f.originalSha256) original[path] = f.originalSha256
  }
  for (const [id, f] of Object.entries(s.slots) as [SlotId, SlotFile][]) {
    add(SLOT_BY_ID[id].path, f)
    if (f.protectedSha256) section[SLOT_BY_ID[id].path] = f.protectedSha256
  }
  for (const [p, f] of Object.entries(s.results?.files ?? {})) add(`results/${p}`, f)
  return { file, original, section }
}

export const useStudyStore = create<StudyState>((set, get) => {
  /** Append to the disposition log; the actor defaults to the session's identified coordinator. */
  const append = async (e: Parameters<DispositionLog['append']>[0]) => {
    const codes = get().config?.adoptionPolicy?.reasonCodes ?? DEFAULT_REASON_CODES
    await get().log.append(e, codes)
    set((s) => ({ logRev: s.logRev + 1 }))
  }
  /** Regulatory studies require a named person for every entry; standard studies record "not identified". */
  const actorOrThrow = (): Actor => {
    const a = get().actor
    if (!a?.name.trim()) {
      if (get().config?.assurance === 'regulatory') throw new Error('Identify yourself (name, role, organisation) before recording decisions')
      return { name: 'Not identified', role: '', organization: '' }
    }
    const kid = get().signers.find((x) => x.signer.signer.role === 'coordinator')?.signer.kid
    return kid ? { ...a, kid } : a
  }
  /** The roster is trusted against the key that signed the protocol. */
  const refreshRoster = async () => {
    const { rosterBytes: bytes, rosterSignature, protocol } = get()
    if (!bytes) return set({ rosterStatus: undefined })
    const issuerKids = protocolIssuerKids(protocol?.signatureChecks)
    set({ rosterStatus: await verifyRoster(bytes, rosterSignature, issuerKids) })
  }

  return {
    mode: 'site',
    siteId: '',
    slots: {},
    busy: {},
    signers: [],
    lockedKeys: [],
    session: newSession(),
    sites: [],
    earlierIssues: [],
    log: new DispositionLog(),
    logRev: 0,
    noteDroppedFiles: (files) => {
      const d = clockDiscrepancy(files)
      if (d && (!get().clockDiscrepancy || d.behindMinutes > get().clockDiscrepancy!.behindMinutes)) set({ clockDiscrepancy: d })
    },

    setMode: (mode) => set({ mode }),
    setSiteId: (siteId) => set({ siteId }),

    setConfig: async (config, protocolFiles, received) => {
      set({
        config,
        protocol: config && received?.configBytes ? { bytes: received.configBytes, signatureBytes: received.signatureBytes, signatureChecks: received.signatureChecks, files: received.files } : undefined,
      })
      // Pre-fill protocol-distributed artifacts (analysis specification, execution script, renv.lock).
      for (const [path, bytes] of Object.entries(protocolFiles ?? {})) {
        const slot = Object.values(SLOT_BY_ID).find((s) => s.path === path)
        if (slot) await get().ingest(slot.id, path.split('/').pop()!, bytes, { fromProtocol: true })
      }
      // Re-audit with the protocol's minCellCount.
      const slots = { ...get().slots }
      if (slots.scanReport) slots.scanReport = { ...slots.scanReport, audit: auditWorkbook(slots.scanReport.bytes, slots.scanReport.name, auditOpts(config)) }
      set({ slots })
      const r = get().results
      if (r) await get().ingestResults(r.source, Object.entries(r.files).map(([path, f]) => ({ path, bytes: f.bytes })))
      await refreshRoster()
    },

    ingest: async (slotId, name, bytes, opts = {}) => {
      set((s) => ({ busy: { ...s.busy, [slotId]: true } }))
      try {
        let error = validate(slotId, bytes)
        let audit: AuditResult | undefined
        let content = bytes
        let original = opts.original
        let modification = opts.modification
        if (!error && slotId === 'executionLog' && !original) {
          // Redact credentials/hosts/user names; the original never leaves memory (R5.2–R5.4).
          const r = redactLog(dec.decode(bytes))
          if (r.redactions.length) {
            content = enc.encode(r.text)
            original = bytes
            modification = {
              kind: 'log-redaction',
              rule: 'Passwords, JDBC URLs, server/host, user names, home-directory names, e-mail and IP addresses replaced by [REDACTED]',
              counts: r.summary,
              reason: 'Remove credentials and identifying infrastructure details before the log leaves the site',
            }
          }
        }
        if (!error && SLOT_BY_ID[slotId].audited) {
          try {
            audit = auditWorkbook(content, name, auditOpts(get().config))
          } catch (e) {
            error = `Audit failed: ${String(e)}`
          }
        }
        const section = get().config?.protectedSections?.[SLOT_BY_ID[slotId].path]
        const protectedSha256 = slotId === 'executeAnalyses' ? await protectedSectionHash(dec.decode(content), section?.marker) : undefined
        const file = await toSlotFile(name, content, { remediated: !!opts.remediated, fromProtocol: !!opts.fromProtocol, audit, error, protectedSha256, original, modification })
        set((s) => ({ slots: { ...s.slots, [slotId]: file } }))
      } finally {
        set((s) => ({ busy: { ...s.busy, [slotId]: false } }))
      }
    },

    remove: (slotId) =>
      set((s) => {
        const slots = { ...s.slots }
        delete slots[slotId]
        return { slots }
      }),

    ingestResults: async (source, files) => {
      set((s) => ({ busy: { ...s.busy, results: true } }))
      try {
        const prev = get().results?.files ?? {}
        const audits = auditResultFiles(files, auditOpts(get().config))
        const out: Record<string, SlotFile> = {}
        for (const f of files) {
          const audit = audits.get(f.path)
          const old = prev[f.path]
          const keep = !!old && old.remediated && old.bytes === f.bytes
          out[f.path] = await toSlotFile(f.path.split('/').pop()!, f.bytes, {
            audit,
            remediated: keep,
            ...(keep ? { original: old.original, originalSha256: old.originalSha256, modification: old.modification } : {}),
          })
        }
        set({ results: { source, files: out } })
      } finally {
        set((s) => ({ busy: { ...s.busy, results: false } }))
      }
    },

    removeResults: () => set({ results: undefined }),

    remediate: async (slotId) => {
      const f = get().slots[slotId]
      if (!f || slotId !== 'scanReport') return
      const min = get().config?.minCellCount ?? 5
      const fixed = new Uint8Array(remediateWorkbook(f.bytes, auditOpts(get().config)))
      await get().ingest(slotId, f.name, fixed, { remediated: true, fromProtocol: f.fromProtocol, original: f.original ?? f.bytes, modification: maskingRecord(f.audit, min) })
    },

    remediateAll: async () => {
      const scan = get().slots.scanReport
      if (scan?.audit && !scan.audit.passed) await get().remediate('scanReport')
      const r = get().results
      if (!r) return
      const base = auditOpts(get().config)
      const min = base.minCellCount ?? 5
      const list = Object.entries(r.files).map(([path, f]) => ({ path, bytes: f.bytes }))
      const rdms = collectRdms(list)
      const changed = new Map<string, Pick<SlotFile, 'original' | 'originalSha256' | 'modification'>>()
      const fixed = list.map((f) => {
        const old = r.files[f.path]
        if (!old.audit || old.audit.passed) return f
        changed.set(f.path, { original: old.original ?? old.bytes, originalSha256: old.originalSha256 ?? old.sha256, modification: maskingRecord(old.audit, min) })
        return { path: f.path, bytes: enc.encode(remediateCsvText(dec.decode(f.bytes), auditOptionsFor(f.path, rdms, base))) }
      })
      await get().ingestResults(r.source, fixed)
      set((s) => {
        if (!s.results) return {}
        const files = { ...s.results.files }
        for (const [p, c] of changed) if (files[p]) files[p] = { ...files[p], remediated: true, ...c }
        for (const [p, old] of Object.entries(r.files))
          if (old.remediated && files[p] && !changed.has(p)) files[p] = { ...files[p], remediated: true, original: old.original, originalSha256: old.originalSha256, modification: old.modification }
        return { results: { ...s.results, files } }
      })
    },

    resetSite: () => set({ slots: {}, results: undefined }),

    addSigner: (signer, file) =>
      set((s) => ({
        signers: [...s.signers.filter((x) => x.signer.kid !== signer.kid), { signer, meaning: meaningFor(signer), file }],
        lockedKeys: s.lockedKeys.filter((k) => k.kid !== signer.kid),
        session: { ...s.session, events: [...s.session.events, sessionEvent('unlock', signer)] },
      })),
    removeSigner: (kid) =>
      set((s) => {
        const gone = s.signers.find((x) => x.signer.kid === kid)
        return {
          signers: s.signers.filter((x) => x.signer.kid !== kid),
          lockedKeys: s.lockedKeys.filter((k) => k.kid !== kid),
          ...(gone ? { session: { ...s.session, events: [...s.session.events, sessionEvent('lock', gone.signer, 'locked by the user')] } } : {}),
        }
      }),
    noteUnlockFailed: (file, error) => set((s) => ({ session: { ...s.session, events: [...s.session.events, sessionEvent('unlock-failed', file, error)] } })),
    lockIdle: () =>
      set((s) => {
        if (!s.signers.length) return {}
        const detail = `no keyboard or pointer input for ${s.session.idleLockMinutes} minutes`
        return {
          signers: [],
          lockedKeys: [...s.lockedKeys, ...s.signers.flatMap((x) => (x.file && !s.lockedKeys.some((k) => k.kid === x.file!.kid) ? [x.file] : []))],
          session: { ...s.session, events: [...s.session.events, ...s.signers.map((x) => sessionEvent('auto-lock', x.signer, detail))] },
        }
      }),

    setRepo: (repo) => set({ repo, issued: undefined }),
    setIssued: (issued) => set({ issued }),
    loadRoster: async (bytes, signature) => {
      const { parseRoster } = await import('@/lib/security/signer')
      const roster = parseRoster(JSON.parse(dec.decode(bytes)))
      set({ roster, rosterBytes: bytes, rosterSignature: signature })
      await refreshRoster()
    },
    updateRoster: async (roster) => {
      set({ roster, rosterBytes: rosterBytes(roster), rosterSignature: undefined })
      await refreshRoster()
    },
    signRoster: async () => {
      const coordinator = get().signers.find((x) => x.signer.signer.role === 'coordinator')?.signer
      const bytes = get().rosterBytes
      if (!coordinator) throw new Error('Unlock the coordinator key to sign the roster')
      if (!bytes) return
      set({ rosterSignature: await addSignature(undefined, bytes, coordinator, 'roster-approved') })
      await refreshRoster()
    },
    setActor: (actor) => set({ actor }),

    addSitePacks: async (files) => {
      const actor = actorOrThrow()
      const min = get().config?.minCellCount ?? 5
      const markers = Object.fromEntries(Object.entries(get().config?.protectedSections ?? {}).map(([p, x]) => [p, x.marker]))
      const loaded = await Promise.all(files.map((f) => loadStudyPack(f.name, f.bytes, min, undefined, markers)))
      const dupes: string[] = []
      const keys = new Set(get().sites.map((x) => x.key))
      const fresh = loaded.filter((l) => {
        if (keys.has(l.key)) {
          dupes.push(l.fileName)
          return false
        }
        keys.add(l.key)
        return true
      })
      set((s) => ({ sites: [...s.sites, ...fresh] }))
      for (const l of fresh)
        await append({
          actor,
          action: 'received',
          siteId: l.siteId,
          packSha256: l.zipSha256,
          details: { fileName: l.fileName, integrity: l.integrity.status, signatures: l.signatureChecks.filter((c) => c.valid).length, sealedAt: l.manifest?.sealedAt?.utc ?? l.manifest?.generatedAt },
        })
      return dupes
    },

    removeSite: async (key) => {
      const site = get().sites.find((x) => x.key === key)
      set((s) => ({ sites: s.sites.filter((x) => x.key !== key) }))
      if (site && get().actor) await append({ actor: actorOrThrow(), action: 'note', siteId: site.siteId, packSha256: site.zipSha256, reasonText: 'Pack removed from this session (not a disposition decision)' })
    },

    addEarlierIssue: async (bytes) => {
      let config: StudyConfig | undefined
      try {
        config = validateStudyConfig(JSON.parse(dec.decode(bytes))).config
      } catch {
        return 'Not a study_config.json'
      }
      if (!config) return 'Not a study_config.json'
      const sha256 = await sha256Hex(bytes)
      if (!get().earlierIssues.some((e) => e.sha256 === sha256)) set((s) => ({ earlierIssues: [...s.earlierIssues, { sha256, config: config! }] }))
      return undefined
    },
    clearEarlierIssues: () => set({ earlierIssues: [] }),

    decide: async (key, to, recommended, reasonCode, reasonText, warnings) => {
      const site = get().sites.find((x) => x.key === key)
      if (!site) return
      const current = get().log.decisions().get(site.zipSha256) ?? 'undecided'
      if (current === to) return
      await append({
        actor: actorOrThrow(),
        action: to,
        siteId: site.siteId,
        packSha256: site.zipSha256,
        from: current,
        to,
        recommended,
        deviatesFromRecommendation: to !== recommended,
        reasonCode: reasonCode || undefined,
        reasonText: reasonText?.trim() || undefined,
        // Findings that did not exclude the site (e.g. sealed under an earlier issue) are kept with the decision.
        ...(warnings?.length ? { details: { warnings } } : {}),
      })
    },

    lockDispositions: async (statement) => {
      const decisions = get().log.decisions()
      const config = get().config
      // A1: in a regulatory study every site in the protocol's site list is accounted for before the lock.
      const missing = unaccountedSites(config?.sites, get().sites, get().log.entries)
      if (config?.assurance === 'regulatory' && missing.length) throw new DispositionError(`Record a decision or "not received" for ${missing.join(', ')} (protocol site list) before locking`)
      const notReceived = [...get().log.notReceived().keys()]
      await append({
        actor: actorOrThrow(),
        action: 'lock',
        reasonText: statement,
        details: { sites: get().sites.map((s) => ({ siteId: s.siteId, packSha256: s.zipSha256, decision: decisions.get(s.zipSha256) ?? 'undecided' })), ...(notReceived.length ? { notReceived } : {}) },
      })
    },

    recordNotReceived: async (siteId, reasonCode, reasonText) => {
      await append({ actor: actorOrThrow(), action: 'not-received', siteId, reasonCode, reasonText })
    },

    logExport: async (details) => {
      await append({ actor: actorOrThrow(), action: 'export', details })
    },

    importLog: async (jsonl, head) => {
      const log = await DispositionLog.fromJsonl(jsonl, head)
      set((s) => ({ log, logRev: s.logRev + 1 }))
    },

    clearSites: async () => {
      const removed = get().sites
      set({ sites: [] })
      if (get().actor)
        for (const site of removed) await append({ actor: actorOrThrow(), action: 'note', siteId: site.siteId, packSha256: site.zipSha256, reasonText: 'Pack removed from this session (not a disposition decision)' })
    },
  }
})
