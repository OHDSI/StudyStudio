import * as React from 'react'
import { BookOpen, Download, FileCode2, FolderGit2, Loader2, Stamp } from 'lucide-react'
import { useStudyStore } from '@/store/useStudyStore'
import { issueProtocol, issueRefusals, locateStudyRepo, parseSiteList, protocolZip, PROTOCOL_PATHS, repoErrors, unzipRepo, type RepoFile } from '@/lib/strategus/protocol'
import { parseAnalysisSpecification, type AnalysisSpecSummary } from '@/lib/strategus/spec'
import { commentLines, protectedSection, inputMinCellCount, PROTECTED_MARKER, suggestMarker } from '@/lib/strategus/executeScript'
import { describeCohort } from '@/lib/codegen/circe'
import { safeId } from '@/lib/studypack/builder'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { SigningKeys } from '@/features/common/SigningKeys'
import { verifyDetachedJws } from '@/lib/security/signer'
import { pinnedFileHashes, type AssuranceLevel } from '@/types/studypack'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DropZone, type DroppedFile } from '@/features/common/DropZone'
import { Hash } from '@/features/common/Hash'
import { download } from '@/lib/utils'
import { EMPTY_PLAN, PlanFields, planMeta, type PlanInput } from './PlanFields'
import { KNOWN_PROFILES, PROFILE_NOTE, PROFILES, type ProtocolProfile } from '@/lib/strategus/profiles'

const num = (v: string, d: number) => (v === '' || Number.isNaN(Number(v)) ? d : Number(v))
const TEMPLATE_URL = 'https://github.com/ohdsi-studies/StrategusStudyRepoTemplate'

export function ProtocolIssuer() {
  const repo = useStudyStore((s) => s.repo)
  const setRepo = useStudyStore((s) => s.setRepo)
  const issued = useStudyStore((s) => s.issued)
  const setIssued = useStudyStore((s) => s.setIssued)
  const setConfig = useStudyStore((s) => s.setConfig)

  const [meta, setMeta] = React.useState({ studyId: '', studyTitle: '', description: '', principalInvestigator: '', sponsor: '', cdmVersion: '5.4', minCellCount: 5, assurance: 'standard' as AssuranceLevel, vocabularyVersion: '', sites: '', profile: 'general', issueNumber: '' })
  const coordinator = useStudyStore((s) => s.signers.find((x) => x.signer.signer.role === 'coordinator')?.signer)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string>()
  const [preview, setPreview] = React.useState<string>(PROTOCOL_PATHS.executeAnalyses)
  const [plan, setPlan] = React.useState<PlanInput>(EMPTY_PLAN)
  // Update from the latest state: the repository is read asynchronously and fills the Study ID, so a handler holding
  // the meta of an earlier render must not write it back.
  const patchMeta = (patch: Partial<typeof meta>) => setMeta((m) => ({ ...m, ...patch }))
  // Dropping the previous issue proposes its number + 1 (editable before signing).
  const previousNumber = plan.amends?.previous.issueNumber
  React.useEffect(() => {
    if (previousNumber !== undefined) setMeta((m) => ({ ...m, issueNumber: String(previousNumber + 1) }))
  }, [previousNumber])
  const issueNumber = meta.issueNumber.trim() ? Number(meta.issueNumber) : undefined

  const summary = React.useMemo<{ spec?: AnalysisSpecSummary; error?: string }>(() => {
    if (!repo?.specText) return {}
    try {
      return { spec: parseAnalysisSpecification(repo.specText) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }, [repo])
  const spec = summary.spec
  const rScript = repo?.kind === 'R script'
  /** R script studies: the comment line the script is pinned below ('' = whole file); undefined = suggested. */
  const [markerChoice, setMarkerChoice] = React.useState<string>()
  const suggested = rScript && repo?.executeText ? suggestMarker(repo.executeText) : undefined
  const marker = rScript ? (markerChoice === undefined ? suggested : markerChoice || undefined) : PROTECTED_MARKER
  const hasMarker = repo?.executeText && marker ? protectedSection(repo.executeText, marker) !== undefined : false
  const scriptMin = repo?.executeText ? inputMinCellCount(repo.executeText) : undefined

  const onFiles = async (files: DroppedFile[]) => {
    setError(undefined)
    let list: RepoFile[] = []
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) list.push(...(await unzipRepo(f.bytes)))
      else list.push({ path: f.name, bytes: f.bytes })
    }
    // Merge with already-loaded artifacts so the repo can be assembled from several drops.
    const merged = locateStudyRepo(list)
    const specText = merged.specText ?? repo?.specText
    const next = {
      // A specification from any drop makes it a Strategus study.
      kind: specText ? ('Strategus' as const) : merged.executeText ? merged.kind : repo?.kind,
      specText,
      executeText: merged.executeText ?? repo?.executeText,
      renvText: merged.renvText ?? repo?.renvText,
      studyName: merged.studyName ?? repo?.studyName,
      sources: { ...repo?.sources, ...Object.fromEntries(Object.entries(merged.sources).filter(([, v]) => v)) },
      errors: [] as string[],
    }
    next.errors = repoErrors(next)
    setMarkerChoice(undefined)
    setRepo(next)
    if (next.kind === 'R script') setMeta((m) => ({ ...m, assurance: 'standard' }))
    const studyName = next.studyName
    if (studyName) setMeta((m) => (m.studyId ? m : { ...m, studyId: studyName, studyTitle: m.studyTitle || studyName }))
  }

  const issue = async () => {
    if (!repo) return
    setBusy(true)
    setError(undefined)
    try {
      const p = await issueProtocol(repo, { ...meta, ...planMeta(plan), issueNumber, profile: meta.assurance === 'regulatory' ? meta.profile : undefined, sites: parseSiteList(meta.sites), studyId: meta.studyId.trim(), studyTitle: meta.studyTitle.trim(), signer: coordinator, ...(rScript ? { marker: marker ?? null } : {}) })
      setIssued(p)
      const signatureChecks = p.signature ? await verifyDetachedJws(p.signature, p.configBytes) : undefined
      const signatureBytes = p.signature ? new TextEncoder().encode(JSON.stringify(p.signature, null, 2) + '\n') : undefined
      await setConfig(p.config, undefined, { config: p.config, configBytes: p.configBytes, signatureBytes, signatureChecks, files: p.files, errors: [] })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const blockers = [
    ...(repo?.errors ?? []),
    ...(summary.error ? [summary.error] : []),
    ...(!meta.studyId.trim() ? ['Enter a Study ID'] : []),
    ...(meta.assurance === 'regulatory' && !coordinator ? ['Regulatory protocols must be signed: unlock the coordinator key'] : []),
    ...issueRefusals({ assurance: meta.assurance, sites: parseSiteList(meta.sites), studyId: meta.studyId, ...planMeta(plan), issueNumber, profile: meta.assurance === 'regulatory' ? meta.profile : undefined }),
  ]
  const id = safeId(meta.studyId || 'study')
  const dec = new TextDecoder()

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="flex flex-col gap-4 lg:col-span-3">
        <Card>
          <CardHeader>
            <CardTitle><FolderGit2 className="size-5" /> 1. Study repository</CardTitle>
            <CardDescription>
              Design the study in R with the OHDSI{' '}
              <a className="underline" href={TEMPLATE_URL} target="_blank" rel="noreferrer">StrategusStudyRepoTemplate</a>{' '}
              or your own Strategus layout, then drop the repository ZIP (GitHub “Download ZIP”) or its files here: the analysis specification JSON,
              the R script that calls <code>Strategus::execute()</code> (e.g. <code>ExecuteAnalyses.R</code>), <code>renv.lock</code> (and optionally <code>config.yml</code>).
              A repository without an analysis specification is taken as an <strong>R script study</strong>: one script (e.g. <code>CodeToRun.R</code>) that writes aggregated CSVs, with <code>renv.lock</code> optional.
              OHDSI Study Studio does not generate analysis code — it pins and distributes these artifacts.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <DropZone multiple accept=".zip,.json,.R,.r,.lock,.yml" onFiles={onFiles} title="Drop the study repository ZIP or files" hint="Files can be added over several drops" compact />
            {repo && (
              <Table>
                <TableBody>
                  {(Object.keys(PROTOCOL_PATHS) as (keyof typeof PROTOCOL_PATHS)[]).filter((k) => !rScript || k !== 'analysisSpecifications').map((k) => (
                    <TableRow key={k} className="text-xs">
                      <TableCell className="font-mono">{PROTOCOL_PATHS[k]}</TableCell>
                      <TableCell>
                        {repo.sources[k] ? <span className="text-muted-foreground">from {repo.sources[k]}</span> : rScript ? <Badge variant="outline">optional</Badge> : <Badge variant="destructive">missing</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {rScript && <Badge variant="secondary" className="w-fit">R script study · standard assurance</Badge>}
            {repo && (
              <Button variant="ghost" size="sm" className="w-fit" onClick={() => setRepo(undefined)}>Clear</Button>
            )}
          </CardContent>
        </Card>

        {spec && (
          <Card>
            <CardHeader>
              <CardTitle><BookOpen className="size-5" /> 2. Analysis specification</CardTitle>
              <CardDescription>Read-only summary of the specification every site is asked to run. Edit the design in R and re-drop to change it.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Modules</span>
                {spec.modules.map((m) => <Badge key={m} variant="secondary">{m}</Badge>)}
              </div>
              {spec.cohortMethod && (
                <div className="rounded-md border p-3 text-xs">
                  <div className="mb-1 font-medium">CohortMethod — {spec.cohortMethod.analyses.length} analysis setting(s)</div>
                  {spec.cohortMethod.targetComparatorOutcomes.map((t, i) => (
                    <div key={i}>
                      T {t.targetId} vs C {t.comparatorId} → outcomes {t.outcomesOfInterest.join(', ') || '—'} · {t.negativeControlOutcomes} negative controls · {t.excludedCovariateConcepts.toLocaleString()} excluded covariate concepts
                      {t.excludedCovariateConcepts === 0 && <Badge variant="warning" className="ml-2">no covariate exclusions — exposure concepts may enter the PS model</Badge>}
                    </div>
                  ))}
                  {spec.cohortMethod.analyses.map((a) => <div key={a.analysisId} className="text-muted-foreground">#{a.analysisId} {a.description}</div>)}
                </div>
              )}
              {spec.sccs && (
                <div className="rounded-md border p-3 text-xs">
                  <div className="mb-1 font-medium">Self-Controlled Case Series — {spec.sccs.analyses.length} analysis setting(s)</div>
                  {spec.sccs.exposures.map((e) => (
                    <div key={e.exposureId}>Exposure {e.exposureId} → outcomes {e.outcomesOfInterest.join(', ') || '—'} · {e.negativeControlOutcomes} negative controls</div>
                  ))}
                  {spec.sccs.analyses.map((a) => <div key={a.analysisId} className="text-muted-foreground">#{a.analysisId} {a.description}</div>)}
                </div>
              )}
              <div className="text-xs text-muted-foreground">{spec.negativeControlOutcomes} negative control outcome(s) in shared resources</div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>Cohort</TableHead>
                    <TableHead>Roles</TableHead>
                    <TableHead>Entry criteria</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {spec.cohorts.map((c) => (
                    <TableRow key={c.cohortId} className="text-xs">
                      <TableCell className="font-mono">{c.cohortId}</TableCell>
                      <TableCell className="font-medium">{c.cohortName}{c.subset && <Badge variant="outline" className="ml-1">subset</Badge>}</TableCell>
                      <TableCell>{c.roles.join(', ') || '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{c.expression ? describeCohort(c.expression) : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>3. Study metadata</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <Field label="Study ID *"><Input value={meta.studyId} onChange={(e) => patchMeta({ studyId: e.target.value })} placeholder="from config.yml studyName" /></Field>
            <Field label="Study title" className="md:col-span-2"><Input value={meta.studyTitle} onChange={(e) => patchMeta({ studyTitle: e.target.value })} /></Field>
            <Field label="Principal investigator"><Input value={meta.principalInvestigator} onChange={(e) => patchMeta({ principalInvestigator: e.target.value })} /></Field>
            <Field label="Sponsor"><Input value={meta.sponsor} onChange={(e) => patchMeta({ sponsor: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="CDM Version"><Input value={meta.cdmVersion} onChange={(e) => patchMeta({ cdmVersion: e.target.value })} /></Field>
              <Field label="Min cell count"><Input type="number" min={1} value={meta.minCellCount} onChange={(e) => patchMeta({ minCellCount: num(e.target.value, 5) })} /></Field>
            </div>
            <Field label="Description" className="md:col-span-3"><Textarea value={meta.description} onChange={(e) => patchMeta({ description: e.target.value })} /></Field>
            <Field label="Assurance level">
              <Select value={meta.assurance} onChange={(e) => patchMeta({ assurance: e.target.value as AssuranceLevel })}>
                <option value="standard">Standard (academic network study)</option>
                <option value="regulatory" disabled={rScript}>Regulatory (pre-specified gates, signatures, run record){rScript ? ' — Strategus studies only' : ''}</option>
              </Select>
            </Field>
            {meta.assurance === 'regulatory' && (
              <Field label="Use-case profile" className="md:col-span-3">
                <Select value={meta.profile} onChange={(e) => patchMeta({ profile: e.target.value })}>
                  {KNOWN_PROFILES.map((p) => <option key={p} value={p}>{PROFILES[p].label}</option>)}
                </Select>
                <span className="text-[11px] text-muted-foreground">{PROFILE_NOTE} Requirements in force: {PROFILES[meta.profile as ProtocolProfile].requirements.join('; ')}.</span>
              </Field>
            )}
            <Field label="Issue number (optional)">
              <Input inputMode="numeric" value={meta.issueNumber} placeholder="1 for the first issue" onChange={(e) => patchMeta({ issueNumber: e.target.value })} />
            </Field>
            <Field label="Required vocabulary version (optional)" className="md:col-span-2">
              <Input value={meta.vocabularyVersion} onChange={(e) => patchMeta({ vocabularyVersion: e.target.value })} placeholder="e.g. v5.0 30-AUG-26 — sites on another vocabulary are flagged" />
            </Field>
            <Field label={`Participating sites${meta.assurance === 'regulatory' ? ' (required for regulatory assurance)' : ' (optional)'}`} className="md:col-span-3">
              <Textarea
                value={meta.sites}
                onChange={(e) => patchMeta({ sites: e.target.value })}
                placeholder={'One site per line: site ID, role, CDM source name, source release date (YYYY-MM-DD)\nSite_A, treated, Site A EHR, 2026-09-30\nSite_B'}
              />
              <span className="text-[11px] text-muted-foreground">Signed with the protocol. Each pack is compared with its line (CDM source name and source release date when given), and in a regulatory study every listed site needs a decision or a “not received” entry before the dispositions are locked. Sites enter nothing new.</span>
            </Field>
            <PlanFields plan={plan} onChange={setPlan} />
            {meta.assurance === 'regulatory' && (
              <Alert className="md:col-span-3">
                <AlertDescription className="text-xs">
                  Regulatory assurance pre-specifies, before any site runs: the data-quality gate (scoped to the CDM tables these cohorts use), the CDM version, the pre-specified site-exclusion reasons, and that every StudyPack must be signed by an enrolled signer and include the Strategus log and the run record. See docs/regulatory/requirements.md.
                </AlertDescription>
              </Alert>
            )}
            {scriptMin !== undefined && scriptMin < meta.minCellCount && (
              <Alert variant="warning" className="md:col-span-3">
                <AlertDescription>ExecuteAnalyses.R defaults to minCellCount {scriptMin}, below the protocol's {meta.minCellCount}. Sites may export small cells; OHDSI Study Studio will block packaging until they are masked, but consider raising the default.</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-4 lg:col-span-2">
        <Card className="lg:sticky lg:top-24">
          <CardHeader>
            <CardTitle><Stamp className="size-5" /> 4. Issue protocol</CardTitle>
            <CardDescription>
              {rScript
                ? 'Pins the R script below the chosen line (sites still edit their connection settings above it), or as a whole file, and renv.lock when present.'
                : <>Pins analysisSpecifications.json and renv.lock (whole-file SHA-256). The execution script is pinned below “{PROTECTED_MARKER}” when that marker is present (sites still fill in their INPUTS block), otherwise as a whole file.</>}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {rScript && repo?.executeText && (
              <Field label="Pin the script below this line">
                <Select value={marker ?? ''} onChange={(e) => setMarkerChoice(e.target.value)} aria-label="Marker line">
                  <option value="">Whole file (sites must not edit it)</option>
                  {commentLines(repo.executeText).map((l) => (
                    <option key={l} value={l}>{l.length > 70 ? l.slice(0, 70) + '…' : l}{l === suggested ? ' (suggested)' : ''}</option>
                  ))}
                </Select>
                <span className="text-xs text-muted-foreground">
                  {marker ? 'Everything below this line must be identical at every site; the lines above it (database, schema, connection) may differ.' : 'No boundary line chosen: any edit, including connection settings, is a protocol deviation.'}
                </span>
              </Field>
            )}
            {!rScript && repo?.executeText && (
              <div className="text-xs text-muted-foreground">
                Execution script: {hasMarker ? <>protected section below “{PROTECTED_MARKER}” will be pinned.</> : <>no “{PROTECTED_MARKER}” marker — the whole file will be pinned, so sites must not edit it (configure via environment variables or config.yml instead).</>}
              </div>
            )}
            {blockers.length > 0 && (
              <Alert variant="warning">
                <AlertDescription>
                  <ul className="list-disc pl-4 text-xs">{blockers.map((e) => <li key={e}>{e}</li>)}</ul>
                </AlertDescription>
              </Alert>
            )}
            <SigningKeys roles={['coordinator']} description={`Signs study_config.json so sites can verify who issued the protocol and that it was not altered. ${meta.assurance === 'regulatory' ? 'Required for regulatory studies.' : 'Optional.'}`} />
            <Button disabled={blockers.length > 0 || !repo || busy} onClick={issue}>
              {busy ? <Loader2 className="animate-spin" /> : <Stamp />} Issue protocol
            </Button>
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            {issued && (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="success" onClick={async () => download(`${id}_protocol.zip`, await protocolZip(issued))}><Download /> Protocol ZIP for sites</Button>
                  <Button size="sm" variant="outline" onClick={() => download('study_config.json', issued.configBytes, 'application/json')}><Download /> study_config.json</Button>
                </div>
                {issued.signature ? (
                  <div className="text-xs text-success">Signed by {coordinator?.signer.name ?? 'the coordinator'} — the ZIP carries study_config.jws.json.</div>
                ) : (
                  <div className="text-xs text-muted-foreground">Not signed.</div>
                )}
                <div className="text-xs text-muted-foreground">Issued {new Date(issued.config.issuedAt).toLocaleString()}{issued.config.issueNumber !== undefined ? ` (issue ${issued.config.issueNumber})` : ''} · this config is also used as the Multi-Site Aggregator reference</div>
                <Table>
                  <TableBody>
                    {Object.keys(issued.files).map((p) => (
                      <TableRow key={p} className="text-xs" data-state={preview === p ? 'selected' : undefined}>
                        <TableCell>{p.startsWith('docs/') ? <span className="font-mono">{p}</span> : <button className="font-mono hover:underline" onClick={() => setPreview(p)}>{p}</button>}</TableCell>
                        <TableCell>
                          <Hash value={pinnedFileHashes(issued.config)[p] ?? issued.config.protectedSections[p]?.sha256} />
                          {issued.config.protectedSections[p] && <div className="text-[10px] text-muted-foreground">protected section</div>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex items-center gap-2 text-xs font-medium"><FileCode2 className="size-4" /> {preview}<Badge variant="outline" className="ml-auto">preview</Badge></div>
                <pre className="max-h-[420px] overflow-auto rounded-md bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-100">
                  {dec.decode(issued.files[preview]).slice(0, 20000)}
                </pre>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
