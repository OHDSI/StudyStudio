# OHDSI Study Studio

> **Under development.**

A browser-only workspace for running OHDSI network studies. It sits between the study coordinator and participating hospitals. Use it to:

1. **Distribute** a Strategus study with its code and settings pinned by SHA-256.
2. **Check** each site's results for small cells before anything leaves the hospital.
3. **Package** the results into a file whose contents are listed by SHA-256 (a *StudyPack*), optionally signed. A signed pack reveals any later change; an unsigned one only reveals changes made without also rewriting its manifest.
4. **Verify** all the packs centrally, record which sites are adopted and why, and export the results as CDISC Define-XML with Dataset-JSON or SAS V5 transport (XPT) datasets.

A protocol can be issued with **regulatory assurance**, which adds electronic signatures, a pre-specified data-quality gate, CDM / vocabulary traceability, execution logs, a run record and a site-disposition audit trail (see [Regulatory controls](#regulatory-controls)).

There is no server and nothing is sent over the network. `npm run build` produces a single `dist/index.html` that you can copy into a closed hospital network and open from `file://`.

---

## Quick start

A build of `main` is hosted at <https://ohdsi.github.io/StudyStudio/>. It runs entirely in the browser like the local build; the demo files are in [`samples/`](samples/).

```bash
npm install
npm run dev        # open the printed URL
```

Or build the single file and open it directly:

```bash
npm run build      # → dist/index.html
```

## Try it with the demo data (about 5 minutes)

Everything under `samples/` is synthetic. Switch roles with **Site Mode / Admin Mode** in the header.

### 1. Coordinator: issue a protocol
1. **Admin Mode → Protocol Issuer**.
2. Drop `samples/study-repo.zip` (or the files in `samples/study-repo/`).
3. Review the analysis specification summary and fill in the study metadata.
4. Issue the protocol. You get `<studyId>_protocol.zip` and `study_config.json`. Ready-made copies are in `samples/standard/protocol/`.

   The demo uses **Standard** assurance. Choosing **Regulatory** requires a coordinator signing key (**Create a signing key** in the same card).

### 2. Site: build a StudyPack
1. **Site Mode**, then enter a **Site ID** (e.g. `Site_A`).
2. **Step 1:** drop `samples/standard/protocol/ACEI_ANGIO_2026_protocol.zip`. The spec, `ExecuteAnalyses.R` and `renv.lock` are filled in for you.
3. **Step 2:** drop the whole `samples/site-inputs/clean/` folder (or all the files in it) on **Drop multiple files at once**. The files are assigned to slots by file name and `strategus_results_Site_A.zip` goes to the Strategus results. To try **Choose results folder…** instead, use `samples/site-inputs/expanded/strategus_results_Site_A/`.
   `run_record.json` and `executionSettings.json` inside the results folder (or a ZIP of it) are picked up too. `Strategus::zipResults()` keeps only the CSVs, so with its ZIP, drop those two files separately. `strategus-log.txt` goes into the log slot; credentials, hosts and user names in it are redacted by pattern before packing (check the redacted log before sending it).
4. Review **Data quality & provenance evidence** (DQD gate, CDM / vocabulary versions, execution log, run record, time order).
5. **Step 3:** **Download StudyPack**. If anything was masked or redacted, a `*.retention.json` receipt is also available (**Save retention receipt**; saved automatically in regulatory studies): keep it at the site and do not send it.

To see the safety lock, drop `samples/site-inputs/small-cells/` instead of `clean/`: the same files, but the results were exported uncensored and its `executionSettings.json` records `minCellCount: 0`. Then:
- The audit finds small cells and blocks the download.
- A warning says the results were exported with a lower `minCellCount` (0) than the protocol requires (5).
- **One-click auto-masking** fixes the cells (`-5`), and the download unlocks.

### 3. Coordinator: verify and export
1. **Admin Mode → Multi-Site Aggregator**. Optionally enter who you are (required in regulatory studies; every receipt and decision is attributed to that person).
2. Drop the four packs in `samples/standard/packs/`. Optionally drop `samples/standard/protocol/study_config.json` as well; without it, the majority hash is used as the reference.
3. Expected result:

   | Pack | Result | Why |
   |---|---|---|
   | Site_A | ✅ adopt | clean |
   | Site_B | ✅ adopt | clean (its INPUTS block differs, which is allowed) |
   | Site_C | ❌ exclude | a result file was changed after sealing |
   | Site_D | ❌ exclude | code below the protected marker was edited |

4. **Record recommendations for undecided sites** (or adopt / exclude each site with a pre-specified reason), tick the attestation and **Lock** the dispositions. Every step is in the **Disposition audit trail**.
5. **Export Hub**:
   - **Audit report:** live **Preview**, **Markdown source**, Markdown download, or **PDF (print)**.
   - **Submission package:** choose the package type — **aggregated results** (default: the datasets are presented as non-standard data, not SDTM or ADaM; define.xml, the datasets and a readable `data_definition.html` go in `misc/`, and the reviewer's guide says where the package belongs, e.g. FDA eCTD 5.3.5.4, for confirmation with the agency) or **ADaM** (non-standard ADAM OTHER datasets at the package root, only if an agency asks for it; validators then report a missing ADSL) — then the Define-XML version and the dataset format (Dataset-JSON v1.1 / v1.0, or XPT: 8-character SAS names, text up to 200 bytes; the format the PMDA validator reads), the CDISC/NCI ADaM CT version (Define-XML 2.1), the target agency, optionally the FDA **simplified `ts.xpt`** at the package root (Technical Conformance Guide 8.1.2.2 / Appendix G: STUDYID, TSPARMCD = SSTDTC, TSVAL, TSVALNF; TSVALNF = "NA" unless the study started on or before 2016-12-17, when the start date is written; STUDYID must match the study tagging file) and the result tables, then generate the ZIP. The ZIP also holds the protocol the coordinator loaded as the reference (`protocol/study_config.json` and its signature, the analysis specification, `renv.lock` and the execution script) and the signer roster (`roster/`), so every protocol hash in a site manifest resolves to a file in the package; each file is re-hashed against the protocol first, and in a regulatory study a mismatch refuses the export. Load the protocol ZIP (not only `study_config.json`) as the reference to get all of them. The **Define-XML conformance** panel lists any issue found by the built-in checks, rated as the Pinnacle 21 profile of the chosen agency (FDA or PMDA) would rate it, and the validator findings expected by design with an explanation for the reviewer's guide; both are also recorded in the audit report. The agency does not change the package. Which versions an agency accepts is set by its data standards catalog: check it before choosing.
   - **Reviewer's guide (draft):** an Analysis Data Reviewer's Guide structured after the PHUSE ADRG template, filled from the study (standards and versions, sites and dispositions, cohorts and analyses, datasets, conformance issues with explanations, pinned programs and package versions). The parts only the sponsor can write are marked "TO BE COMPLETED". After running your validator on the package, drop its Pinnacle 21 Excel reports under **Validator reports**: sections 6.1 and 6.2 then list each run (engine, configuration, what was validated, CT version, date) and every issue it reported with its severity, explaining the findings expected by design and marking the others for explanation; a report whose datasets do not match the package is flagged. Download it as Markdown, HTML or PDF (print); it is not sealed in the ZIP because it is meant to be completed. It includes the disposition log and each site's manifest, signature and audit report. If the CDISC stylesheet has been placed in `src/lib/cdisc/stylesheets/` before building (see the README there), it is included too, and `define.xml` refers to it.

---

### 4. Regulatory walkthrough (`samples/regulatory/`)
The same study issued with **regulatory** assurance. All demo keys use the passphrase `demo-passphrase-not-secret` (demo only — never reuse these keys).
The protocol, roster and packs are already issued, so the Protocol Issuer is not needed. The two parts below are independent: try either on its own.

1. **Site Mode** (sign a pack as a site):
   1. Enter `Site_A` as the Site ID.
   2. Step 1: drop `regulatory/protocol/ACEI_ANGIO_2026_protocol.zip`; it shows *Issued and signed by Carol Coordinator*.
   3. Step 2: drop the files of `samples/site-inputs/clean/` together, then click **One-click auto-masking**.
   4. **Electronic signature:** drop `regulatory/keys/site_a_operator.key.json` and unlock it. Until then the download says *Regulatory studies must be signed*. Optionally unlock `regulatory/keys/site_a_pi.key.json` too, for the site PI's approval.
   5. **Download StudyPack**.
2. **Admin Mode → Multi-Site Aggregator** (receive four sites as the coordinator), in this order:
   1. Drop `regulatory/protocol/ACEI_ANGIO_2026_protocol.zip` on **Drop study_config.json** as the reference.
   2. Drop `regulatory/roster/signer_roster.json` **and** `signer_roster.jws.json` together on **Drop \*.enrollment.json** (the roster signed by the protocol issuer). The cards in `regulatory/enrollment/` are only needed to build a roster from scratch: drop each card, **Enroll**, then **Sign roster** with the coordinator key.
   3. Enter your name and **Confirm identity**. Packs dropped before this are refused (*identify yourself above first*).
   4. Drop the four packs in `regulatory/packs/`:

   | Pack | Result | Why |
   |---|---|---|
   | Site_A | ✅ adopt | signed by the enrolled operator and the site PI |
   | Site_B | ✅ adopt | signed by the enrolled operator |
   | Site_C | ❌ exclude | signed with a key that is not in the roster |
   | Site_D | ❌ exclude | signed with a key that was revoked before the pack was received (`INTEGRITY`) |

   5. Optionally unlock `regulatory/keys/coordinator.key.json` under **Electronic signature** to sign the disposition log at export.
   6. **Record recommendations for undecided sites**, tick the attestation and **Lock 4 site disposition(s)**.
   7. **Export Hub → Generate submission package**. In a regulatory study the export stays disabled until the dispositions are locked.

A pack you sign yourself in part 1 can be dropped in part 2 as well, but only the demo keys are in the sample roster: a pack signed with a key you created is excluded.

To see the data-quality gate stop a site, drop `samples/site-inputs/dqd-failure/` instead of `clean/` in part 1, step 3 (only its `dqd_results.json` differs): a required field fails on a table the study uses, and the StudyPack cannot be sealed.

These gates are enforced by the library (`sealRefusals`, `buildRegulatoryExport`), not only by disabled buttons, so no code path in this tool produces a pack or submission that breaks them. A ZIP assembled by hand is caught by the coordinator's verification, not by these gates.

### 5. R script study (`samples/r-script/`)
A lightweight network study without Strategus: one `CodeToRun.R` that writes one aggregated CSV (here, the share of `FACT_RELATIONSHIP` rows per domain pair, after the question in [this forum thread](https://forums.ohdsi.org/t/26074)). Nothing in the script has to change for OHDSI Study Studio.
1. **Admin Mode → Protocol Issuer:** drop `r-script/study-repo/CodeToRun.R` (or the repository ZIP). With no analysis specification it is taken as an **R script study**. The script is pinned below the comment line that separates the site settings from the analysis (`# --- script starts here ----` is suggested; pick another line, or the whole file). Only standard assurance is offered.
2. **Site Mode:** drop `r-script/protocol/FACT_REL_2026_protocol.zip`, then the CSV in `r-script/site-inputs/`. Only the script and the results are asked for. The CSV holds percentages only, so the audit says that small cells could not be checked here.
3. **Admin Mode → Multi-Site Aggregator:** drop `r-script/protocol/study_config.json` and the four packs in `r-script/packs/`:

   | Pack | Result | Why |
   |---|---|---|
   | Site_A | ✅ adopt | clean (PostgreSQL) |
   | Site_B | ✅ adopt | clean (SQL Server, other schema: only the settings above the marker differ) |
   | Site_C | ❌ exclude | the query below the marker was changed |
   | Site_D | ❌ exclude | a result was changed after sealing |

4. **Export Hub → Merged results:** one CSV per result table, with the adopted sites' rows stacked under a `site_id` column. The CDISC submission package is for Strategus studies and is not shown.

## How it fits with OHDSI Strategus

OHDSI Study Studio does **not** write or run analysis code. Analyses are designed and executed with OHDSI **Strategus** (HADES). OHDSI Study Studio handles everything around that run:

| Who | Tool | What they do |
|---|---|---|
| Study designer | R | Builds the analysis specification JSON (cohorts, negative controls, CohortMethod / SCCS / … modules) |
| Coordinator | 🌐 Protocol Issuer | Pins the spec, execution script and `renv.lock`, and issues the protocol |
| Site | R | `renv::restore()`, fills in the INPUTS block, runs `Strategus::execute()` (wrapped in `recordStrategusRun()`, which writes `run_record.json`) |
| Site | 🏥 Site Mode | Adds DQD / ETL artifacts and the results. Audits, masks and seals them into `[siteId]_[studyId].studypack.zip` |
| Coordinator | 🌐 Aggregator / Export Hub | Verifies the packs, adopts or excludes sites, exports the audit report and CDISC files |

The [StrategusStudyRepoTemplate](https://github.com/ohdsi-studies/StrategusStudyRepoTemplate) layout is recognised but not required. A repository with no analysis specification is an **R script study**: one script (e.g. `CodeToRun.R`) that writes aggregated CSVs is pinned and its results are audited, sealed, verified and merged the same way, with standard assurance only (there is no run record, data-quality gate or Strategus log to check). A StudyPack is an offline alternative to SFTP upload for sites that cannot reach the internet.

## What gets checked

### Protocol integrity

| File in the pack | How it is compared to the protocol |
|---|---|
| `definitions/analysisSpecifications.json` | SHA-256 of the whole file |
| `code/renv.lock` | SHA-256 of the whole file |
| `code/ExecuteAnalyses.R` | SHA-256 of the code **below** `DO NOT MODIFY BELOW THIS POINT`, so sites can still edit their INPUTS. Without the marker, the whole file is pinned. Any `.R` script that calls `Strategus::execute()` is accepted. In an R script study this path holds the study script, pinned below the comment line the coordinator chose (or whole) |

Every file in a pack is also listed with its SHA-256 in `manifest.json`, so a change after sealing is detected unless the manifest is rewritten too. A signature over `manifest.json` closes that gap.

These checks show which files were sealed into the pack. The [run record](#run-record) ties them to the R run that wrote the results, but it is written on the site's machine: it does not prove that the site ran that code, which still rests on the site's own procedures.

### Small cells in Strategus results
- **Input:** results are read as `<Module>/<table>.csv`, from the folder written by `Strategus::execute()` or the ZIP from `Strategus::zipResults()`.
- **What is checked:** the columns that each module's `resultsDataModelSpecification.csv` flags `min_cell_count = Yes`. Values with 0 < n < minCellCount fail. Tables without that file fall back to column-name heuristics. Direct identifier columns are also flagged.
- **Masking:** censored values follow the HADES convention `-minCellCount`, which keeps the columns numeric for the OHDSI results database and CDISC datasets, and is what define.xml and the reviewer's guide describe. It is the only masking the tool applies; values a site already censored another way (`<5`, `NA`) still pass the audit.
- **Export settings:** if `executionSettings.json` records a lower `minCellCount` than the protocol, the site is warned before packaging.

### Data quality, provenance and logs
Evaluated at the site, sealed into `audit_report.json`, and evaluated again by the coordinator:
- **DQD gate:** OHDSI Data Quality Dashboard results are judged against a policy that is pinned in the protocol (or derived from the analysis specification). Structural conformance failures and errored checks on the CDM tables the cohorts use block; other failures on those tables warn; failures elsewhere are informational.
- **Provenance:** `DatabaseMetaData/database_meta_data.csv` (cdm_source), DQD metadata and `etl/vocabulary_version.json` must agree, and must meet the protocol's CDM / vocabulary requirements. R and HADES package versions are read from `renv.lock`. Every module in the analysis specification must have results.
- **Execution log:** the Strategus / ParallelLogger log is redacted, then checked for errors, warnings, run times and `minCellCount`.
- **Time:** CDM release, DQD run, Strategus run, seal and receipt must be in a possible order.

### Cross-site evidence (for review)
The audit report shows, for the adopted sites, what is otherwise buried in the datasets. It is report-only: nothing here excludes a site, blocks a seal or refuses an export.
- **Site heterogeneity:** CDM, vocabulary and DQD versions, DQD failures on study tables, source release, data cut-off, Strategus and R versions and DBMS per site, with cells that differ from the majority marked; a review note when the vocabulary versions differ and the protocol requires none; the DQD checks that fail at some sites but not at others.
- **Attrition:** CohortMethod `cm_attrition` per analysis and target–comparator–outcome, and CohortGenerator inclusion-rule counts (`cg_cohort_inc_stats`, `cg_cohort_inclusion`), with censored counts shown as `<k`. A site without an attrition table while CohortMethod is in the specification gets a review finding.
- **Concept-set resolution:** per concept set, a fingerprint (SHA-256) of the standard concepts CohortDiagnostics resolved at each site (`cd_resolved_concepts`, else `cd_included_source_concept`) and the number of source codes mapped, with differing sites marked.

A table a site did not produce is skipped. Table and column names follow the HADES results data models.

### Run record
[`r/recordStrategusRun.R`](r/recordStrategusRun.R) is an R function that wraps `Strategus::execute()`. It is pasted below the protected marker of `ExecuteAnalyses.R`, so the protocol pins it like the rest of that section, and sites run the script as before. In a script without the marker it can go anywhere above the call, and the whole script is compared instead; the script path is taken from `source()` or `Rscript`, else `ExecuteAnalyses.R` in the working directory; pass `executionScriptFile` otherwise:

```r
recordStrategusRun(
  Strategus::execute(analysisSpecifications, executionSettings, connectionDetails),
  resultsFolder = resultsFolder,
  analysisSpecificationsFile = file.path(config$projectRootFolder, "inst", config$studySpecificationFileName),
  executionScriptFile = file.path(config$projectRootFolder, "ExecuteAnalyses.R"),
  renvLockFile = file.path(config$projectRootFolder, "renv.lock")
)
```

It hashes the analysis specification, `renv.lock` and the protected part of the script before the run starts. Right after the run, in the same R session, it appends to `<resultsFolder>/run_record.json`: those hashes, start and end time, whether the run completed (only the error class is kept, because error messages can contain hosts or user names), the R and package versions loaded, the database platform (`connectionDetails$dbms` only, read from the `Strategus::execute()` call or passed as `dbms`; no server, user or password), and the SHA-256 and modification time of every file in the results folder. If the record cannot be written, R gives a warning and the run's own error, if any, is still raised; an existing record that cannot be read is moved aside (`run_record.invalid-<time>.json`) and a new one is started. The script is hashed from disk, so run it as a whole (`source()` or `Rscript`). Pass the Strategus results folder as `resultsFolder` so the record travels with the results folder (`Strategus::zipResults()` keeps only CSVs, so send `run_record.json` beside its ZIP); if a parent folder is passed, the paths still line up, but `run_record.json` must then be dropped into its slot separately. It needs `jsonlite` and SHA-256 from R ≥ 4.5, `digest` or `openssl`.

OHDSI Study Studio compares the last run in the record with the files being sealed:
- **Inputs:** the specification, `renv.lock` and protected section (or whole script, without the marker) the run used must be the protocol's.
- **Results:** every packed result CSV and `executionSettings.json` must be one the run wrote, unchanged. A file left in the folder by an earlier run (modified before the last run started, on the results folder's own clock, so a network share with a different clock is fine) must have been recorded with the same content by an earlier completed run, as when only some modules are re-run. Masked files are compared through their originals at the site.
- **Environment:** HADES packages loaded in the run must match `renv.lock`; other packages and the R version are warnings.
- **Status and time:** the last run must have completed — `Strategus::execute()` does not stop when a module fails, so each module's status is recorded (without its error message) and a failed or blocked module fails the run — and must have loaded Strategus (a wrapper around anything else is not a study run), and its times join the time-order check.

In a regulatory study a missing record, or any of the above, blocks the pack; in a standard study they are warnings and the record is optional.

A plain hash of a results file that was later masked would let anyone recover the masked values, so the sealed copy withholds those hashes (`"withheld": "masked-at-site"`). The original record stays at the site under a salted commitment, like other masked files. The coordinator therefore cannot compare masked files with the record itself; it sees the site's comparison in `audit_report.json`.

## Regulatory controls

Designed with reference to ICH M14, ICH E6(R3), the FDA RWD and Part 11 Q&A guidances, the EMA computerised-systems guideline and the MHLW/PMDA database-study notices. These documents state principles (attributable signatures, audit trails, data integrity) and leave the means to the user; no regulator asks for these controls as such. They are this tool's design for meeting those principles in an offline, distributed study, and no regulator has reviewed them. [`docs/regulatory/requirements.md`](docs/regulatory/requirements.md) maps each requirement to its source and its implementation, and lists the known limitations; the validation plan maps the requirements to the tests that exercise them. [`docs/regulatory/validation-plan.md`](docs/regulatory/validation-plan.md) is a template for validating the tool for a study: risk assessment, data flow, traceability, IQ/OQ/PQ and the SOPs it relies on.

| Control | What it does |
|---|---|
| **Assurance level** | `study_config.assurance`: `standard` (everything below is a warning, and DQD results are optional) or `regulatory` (the rules block, DQD results are required, and the data-quality gate, CDM requirements and exclusion reasons are pre-specified in the protocol). Choose `regulatory` when the protocol is issued if the results may be submitted to a regulator: the evidence cannot be added to a standard study afterwards |
| **Electronic signatures** | ECDSA P-256 keys generated in the browser and kept as passphrase-protected key files. Detached JWS (ES256) over `manifest.json` and `study_config.json`, showing name, role, time, time zone and meaning. Verifiable with standard JOSE libraries that support detached payloads |
| **Signer roster** | The coordinator enrolls each site's public key after verifying identity out of band, then signs the roster with the key that issued the protocol. Only enrolled, unrevoked keys in a roster signed that way count; revocation is judged against the coordinator's receipt time |
| **Originals of modified files** | Masked results and redacted logs carry a salted commitment to the original (a plain hash would let anyone brute-force the masked values). The salts stay at the site in a retention receipt |
| **Run record** | `recordStrategusRun()` records what the R run read and wrote; the pack must match it (see [Run record](#run-record)). Required in regulatory studies. It is written on the site's machine, so it detects changes between run and seal and runs that did not use the protocol's inputs, not deliberate fabrication |
| **Time** | Times are taken from the device clock in UTC with the local offset. As EMA (computerised systems guideline §5.5) and FDA (Q&A 2024, Q14) describe, that clock must be synchronised to an external standard and not changeable by users; this is set out in the SOPs (institution-managed workstations), and the tool warns when a loaded file is dated in the device's future (a clock running behind) |
| **Plausibility checks** | The Aggregator compares the sites for traces of copied or edited results: count tables equal to another site's apart from `database_id`, the same database or DQD run at two sites, and counts that cannot occur together (more subjects than entries, more subjects in an analysis than in its cohort). Findings are listed for review and in the audit report; they never exclude a site by themselves. A careful fabrication passes them, so the SOPs cover witnessed runs or re-execution at a sample of sites ([validation-plan.md](docs/regulatory/validation-plan.md) §9.1) |
| **Site list** | The coordinator lists the participating sites when issuing the protocol (site ID, and optionally role, CDM source name and source release date); required for regulatory protocols. Each pack is compared with its line, and a listed site that sends nothing is recorded as *not received* with a reason, so it stays in the record; in a regulatory study the dispositions cannot be locked until every listed site is accounted for. Sites enter nothing new |
| **Amendment chain, plan documents, registration** | All optional, entered at issue and signed with the protocol. An amended issue records the SHA-256 of the issue it replaces; packs sealed under an earlier issue in the chain are reported as such (a warning kept with the decision), not as an unexplained deviation, and the reviewer's guide lists the chain. Plan documents (protocol, statistical analysis plan) travel in the protocol ZIP under `docs/`, are pinned by SHA-256, sealed by sites automatically, compared across sites and exported; the tool never reads their content. A registration (registry, ID, date) is shown *as declared by the coordinator; not verified by the tool* |
| **Use-case profiles** | A regulatory protocol can name a profile: external-control comparison, post-marketing database survey, label expansion, post-approval commitment or long-term follow-up. The last three require an issue number (signed with the protocol, shown with the issue time) and refuse a re-issue without the amendment link. A profile is a preset of this tool's gates, checked when the protocol is issued (for example, an external-control comparison needs site roles including an external comparator, an analysis-plan document and a declared registration). It is not a regulatory designation; see [requirements.md](docs/regulatory/requirements.md#use-case-profiles-regulatory-assurance) |
| **Disposition audit trail** | Every receipt, adoption, exclusion, lock and export is a hash-chained entry with who / when / old → new / why; edits, removals and truncation are detectable as long as the exported head is kept outside the tool. Exclusions need a pre-specified reason code. In regulatory studies the dispositions must be locked, with the coordinator's attestation that comparative results were not viewed (the tool records it but cannot verify it), before the submission package is generated |

Offline the tool cannot verify the site's clock settings (they rest on the SOPs), there are no accounts (unlocked signing keys lock after 15 minutes of inactivity and unlocks and failed attempts are sealed in the audit report, but there is no lockout; each signature needs the key file and the passphrase) and no single place to keep a log; the requirements document says how each gap is mitigated and what belongs in the study's SOPs.

## StudyPack layout
```
<studyId>-pack/
├── manifest.json                 # SHA-256 of every file (+ salted commitments to masked/redacted originals)
├── manifest.jws.json             # signatures over manifest.json (when signed)
├── ro-crate-metadata.json        # RO-Crate 1.1
├── audit_report.json             # site self-audit: small cells / identifiers, protocol checks, DQD gate, provenance, log, run record, time, modifications
├── protocol/study_config.json    # the protocol exactly as received (+ study_config.jws.json)
├── etl/                          # ScanReport_sanitized.xlsx, mapping_specification.json, vocabulary_version.json
├── evidence/dqd_results.json
├── evidence/run_record.json      # run record from recordStrategusRun() (hashes of masked files withheld)
├── definitions/analysisSpecifications.json
├── code/ExecuteAnalyses.R, renv.lock, executionSettings.json
├── logs/execution.log            # redacted Strategus log
└── results/<ModuleName>/*.csv    # Strategus results (+ resultsDataModelSpecification.csv per module)
```

Kept at the site, never sent: `<siteId>_<studyId>.retention.json` (salts and hashes of the originals).

## Zero transmission
- **CSP:** the production build injects a CSP with `connect-src 'none'`, `form-action 'none'` and `frame-src 'none'`, so the browser itself refuses fetch, XHR, WebSocket and beacons.
- **Runtime guard:** `src/lib/security/networkGuard.ts` also disables `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `sendBeacon`.
- **In memory only:** hashing uses the Web Crypto API, ZIPs use JSZip, Excel uses SheetJS and CSV uses PapaParse.

---

## Development
```bash
npm run dev        # dev server (no CSP, so HMR works)
npm test           # vitest
npm run typecheck
npm run build      # single-file dist/index.html
npm run samples    # regenerate samples/ (scripts/make-samples.ts)
Rscript r/tests/test-recordStrategusRun.R   # the R run-record function (needs jsonlite, R >= 4.5)
Rscript r/tests/cross-check.R /tmp/rr && STUDYSTUDIO_R_RECORD=/tmp/rr npx vitest run src/lib/strategus/runRecord.r.test.ts
                                            # a record written by R, checked by the TypeScript code
```

Every push to `main` runs the tests, builds `dist/` and deploys it to GitHub Pages (`.github/workflows/pages.yml`). Pushes and pull requests also run the R tests and the R-to-TypeScript check (`.github/workflows/r-run-record.yml`). `.github/workflows/strategus-eunomia.yml`, started by hand, runs a real Strategus study on Eunomia through `recordStrategusRun()` (a full run and a `skipCompletedTasks` re-run) and checks the record the same way; a second site runs it on a reduced copy of Eunomia with its own INPUTS block. It then seals each site's results as a StudyPack, adopts both and exports them as the Export Hub does: define.xml v2.1 and v2.0 (built-in checks and the CDISC schemas) with Dataset-JSON (every table) and with XPT (the result tables), the audit report and the draft reviewer's guide, which are uploaded with the run for review.

### Demo data reference (`samples/`)

[`samples/README.md`](samples/README.md) lists what goes where. In short:

| Path | Contents |
|---|---|
| `study-repo/`, `study-repo.zip` | Strategus study repository (template layout) for Protocol Issuer |
| `site-inputs/clean/` | Everything Site Mode step 2 takes: DQD results, ETL files, a Strategus log, `executionSettings.json` and the results ZIP (with `run_record.json`). Drop the whole folder |
| `site-inputs/small-cells/` | The same set with uncensored results and `minCellCount: 0` |
| `site-inputs/dqd-failure/` | The same set with a structural DQD failure (blocks a regulatory pack) |
| `site-inputs/expanded/` | The clean and small-cells results as expanded results folders, for **Choose results folder…** |
| `standard/protocol/`, `standard/packs/` | Standard assurance: issued protocol, and four StudyPacks (Site_A and Site_B clean, Site_C tampered, Site_D with edited protected code) |
| `regulatory/protocol/`, `regulatory/roster/`, `regulatory/packs/`, `regulatory/keys/`, `regulatory/enrollment/` | Regulatory assurance: signed protocol, signed signer roster, four signed packs, demo key files (passphrase `demo-passphrase-not-secret`) and their enrollment cards |
| `r-script/` | An R script study: `study-repo/CodeToRun.R`, its protocol, a site's result CSV, and four packs (Site_A and Site_B clean, Site_C with an edited query, Site_D tampered). `npm run samples -- r-script` regenerates only this set |
| `_source/` | Inputs of `npm run samples`: ATLAS cohort definitions, templates, site ETL files |

The sample `renv.lock` and result values are illustrative. They are not a tested HADES release set.

### Code layout
```
r/recordStrategusRun.R           R function that writes run_record.json after Strategus::execute()
src/lib/strategus/               analysis spec, protected section of the execution script, results + RDMS audit, run record, protocol issuance
src/lib/audit/                   small-cell / identifier audit + masking, DQD gate, execution-log audit + redaction
src/lib/integrity/               SHA-256 (Web Crypto), salted commitments
src/lib/security/                zero-network guard, key files + JWS signatures + signer roster
src/lib/provenance/              cdm_source / vocabulary / software provenance, time evidence
src/lib/studypack/               slots, readiness checks, evidence, pack builder (manifest, RO-Crate, audit_report)
src/lib/network/                 pack verification, cross-site hash and plausibility checks, DQD summary, disposition audit trail
src/lib/cdisc/                   Define-XML v2.1/v2.0, Dataset-JSON v1.1/v1.0, SAS V5 transport (XPT), ScanReport / mapping parsers
src/lib/export/                  audit reports (+ Markdown preview parser), regulatory submission ZIP
src/store/useStudyStore.ts       Zustand store
src/features/{site,admin}/       screens
```

## Limitations
- **CDISC validation:** the tests check that the Define-XML output is well-formed XML and that both outputs have the expected structure. define.xml (v2.1 and v2.0) is also checked against the CDISC Define-XML schemas with xmllint in CI (`.github/workflows/define-xsd.yml` runs `src/lib/cdisc/defineXml.xsd.test.ts` against the schemas fetched at a pinned commit; locally the test is skipped unless `STUDYSTUDIO_DEFINE_XSD` points to them), and the Eunomia workflow checks the define.xml it exports the same way. Dataset-JSON output is **not** validated against its JSON Schema, and the repository's tests do **not** run Pinnacle 21. OMOP / Strategus tables are not SDTM/ADaM, so expect conformance-rule warnings.
- **Define-XML v2.0:** non-standard datasets cannot be flagged, so its XSD does not check Origin Type terminology.
- **Large results:** big Strategus outputs (e.g. covariate balance) are parsed on the main thread. Use the Export Hub table selection to keep submissions focused; the tables that copy the analysis specification (cohort definitions, analysis settings) are not selected by default.

## License
Apache License 2.0. See [LICENSE](LICENSE).
