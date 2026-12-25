/**
 * Unified 7-phase pipeline runner — TypeScript primary.
 *
 * Orchestrates the full video production pipeline:
 * Phase 1: Voiceover (ElevenLabs/OpenAI/Fish/EdgeTTS)
 * Phase 2: Avatar (MuseTalk/D-ID) — concurrent
 * Phase 3: B-roll (Kling/Runway/Veo/Wan-Alpha) — concurrent
 * Phase 4: Music (Lyria/Beatoven/NumPy via subprocess) — concurrent
 * Phase 5: Render (Remotion local or Lambda)
 * Phase 6: Assembly (FFmpeg assembler + color grade)
 * Phase 7: Captions (WhisperX + SRT burn-in)
 * Post-render (opt-in via --formats): additional aspect-ratio re-encodes
 *   (9:16, 1:1) of the finished captioned cut via center-crop — generation
 *   itself stays 16:9.
 *
 * Single NeuroLink instance for AI scoring. Resume-safe via JSON state.
 * TypeScript primary — Python only for NumPy/SciPy DSP via execa.
 */
import { NeuroLink, initializeOpenTelemetry } from '@juspay/neurolink';
import fs from 'fs/promises';
import path from 'path';
import { OUTPUT_DIR } from './config.ts';
import { appendToLog, loadState, saveState, stateDirFor } from './state.ts';
import { mapWithConcurrency, resolveDims, resolveVideoTier, resolveReplicateRoute, clampSegLen, targetShotCount, scriptToSrt, resolveNarrationMode, pickCaptionText, completedPhaseCount, isCompletedResult, parseShotList, parseVariants, pruneForRegen, pruneForBrandChange, parseFormats, formatToDims, formatSuffix, brollCoverageOk } from './runner-helpers.ts';
import { runFidelityGateAgent, fidelityPassed, buildStoryboardContext } from '../agents/fidelity-gate.ts';
import { resolveReferenceMode, generateWithReferences, type ReferenceRoute } from '../generators/replicate-reference.ts';
import type { ReplicateRoute } from './runner-helpers.ts';
import type { PipelineState } from '../types/index.ts';

// TypeScript modules (primary)
import * as voiceover from '../voiceover/index.ts';
import * as generators from '../generators/index.ts';
import { generateImage, resolveImageGenParams } from '../generators/image.ts';
import { withDoctor, type DoctorOptions } from '../generators/doctor.ts';
import { runPromptDoctorAgent } from '../agents/prompt-doctor.ts';
import * as stock from '../generators/stock-video.ts';
import * as rendering from '../rendering/index.ts';
import * as avatar from '../avatar/index.ts';
import * as music from '../music/index.ts';
import * as distribution from '../distribution/index.ts';

// Python DSP bridge (subprocess only)
import { synthesizeMusic, synthesizeSfx, mixAudio, analyzeAudio } from '../scripts/python-bridge.ts';

// Neurolink AI agents
import {
  runVideoScorerAgent,
  runScriptScorerAgent,
  runCreativeDirectorAgent,
  runArtDirectorAgent,
  runConsistencyCriticAgent,
  narrateScene,
} from '../agents/index.ts';
import {
  buildShotPrompt,
  buildAnimationPrompt,
  shouldRegenerate,
  applyFixToPrompt,
  normalizeShotPlan,
  pickBestCandidate,
  resolveCandidateCount,
} from './broll-director.ts';
import type { ShotPlan } from '../schemas/shot-plan.ts';

// Observability
import { observe } from '../observability/agent-observer.ts';
import { startReporter, stopReporter } from '../observability/reporter.ts';
import { runSuperObserver } from '../observability/super-observer.ts';

// Scoring
import { CostTracker, runRegressionGate, estimatePreflight, formatPreflight, assertWithinBudget, pendingShotCounts, resolveBudgetUsd, BudgetExceededError, composeProductionVerdict } from '../scoring/index.ts';
import type { PreflightInputs } from '../scoring/index.ts';

const PHASES = [
  { name: 'voiceover', label: '1. Voiceover', fn: phaseVoiceover },
  { name: 'avatar', label: '2. Avatar', fn: phaseAvatar, concurrent: true },
  { name: 'broll', label: '3. B-roll', fn: phaseBroll, concurrent: true },
  { name: 'music', label: '4. Music', fn: phaseMusic, concurrent: true },
  { name: 'render', label: '5. Render', fn: phaseRender },
  { name: 'assembly', label: '6. Assembly', fn: phaseAssembly },
  { name: 'captions', label: '7. Captions', fn: phaseCaptions },
] as const;

// One tracker per process; reset() at the start of each run scopes the summary
// to that run. Maps TTS provider ids → the rate keys in cost-tracker's RATES.
const costTracker = new CostTracker();
const TTS_COST_KEY: Record<string, string> = {
  'openai-tts': 'openai',
  'fish-audio': 'fish_audio',
  elevenlabs: 'elevenlabs',
};

import type { PipelineOptions } from '../types/index.ts';
export type { PipelineOptions } from '../types/index.ts';

export async function runPipeline(opts: PipelineOptions = {}): Promise<PipelineState> {
  // Resolved before anything runs: a bad cap must stop the run, not fail one phase into a fallback.
  opts = { ...opts, budgetUsd: resolveBudgetUsd(opts.budgetUsd, process.env.BUDGET_USD) };
  const neurolink = new NeuroLink();

  // Observability: NeuroLink OTel + Langfuse if env keys present.
  // (Previously this used an unsafe cast and called init() with no args — but
  // initializeOpenTelemetry requires a LangfuseConfig, so it never actually
  // initialized. Pass the config from env via the typed top-level export.)
  if (process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY) {
    try {
      await initializeOpenTelemetry({
        enabled: true,
        publicKey: process.env.LANGFUSE_PUBLIC_KEY,
        secretKey: process.env.LANGFUSE_SECRET_KEY,
        baseUrl: process.env.LANGFUSE_BASE_URL,
        environment: process.env.NODE_ENV ?? 'production',
      });
      console.log('[Observability] OpenTelemetry + Langfuse initialized');
    } catch (e) {
      console.warn('[Observability] Langfuse init skipped:', e instanceof Error ? e.message : e);
    }
  }

  const outDir = opts.outputDir ?? OUTPUT_DIR;
  await fs.mkdir(outDir, { recursive: true });

  // Scope all state (checkpoint, cost log, agent metrics) to this run's output
  // dir. `??=` so an explicit STATE_DIR_OVERRIDE (tests, tooling) still wins.
  // Must happen before the first loadState/costTracker call below.
  process.env.STATE_DIR_OVERRIDE ??= stateDirFor(outDir);

  const state = await loadState<PipelineState>('pipeline-state.json', {
    currentStep: 0,
    totalSteps: PHASES.length,
    results: {},
    errors: [],
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  // Shot re-roll (--regen-shot): drop the flagged shots' cached keyframes and
  // segments and invalidate broll + everything downstream, so the resume
  // machinery regenerates exactly those shots and re-assembles. Upstream paid
  // phases (voiceover, avatar, music) keep their checkpoints — this replaces
  // the undocumented delete-the-cache-file workaround.
  if (opts.regenShots?.length && opts.dryRun) {
    console.log(`[Regen] dry-run: would clear shot(s) ${opts.regenShots.join(', ')} and re-run b-roll, assembly, captions`);
  } else if (opts.regenShots?.length) {
    if (opts.phases && !opts.phases.includes(3)) {
      console.warn('[Regen] WARNING: --regen-shot without phase 3 leaves broll.mp4 stale — the cleared shots only regenerate when the b-roll phase runs (use --phases 3,6,7)');
    }
    for (const n of opts.regenShots) {
      for (const f of [`.broll-dir-seg-${n}.mp4`, `.broll-dir-key-${n}.png`, `.broll-seg-${n}.mp4`]) {
        await fs.rm(path.join(outDir, f), { force: true });
      }
    }
    state.results = pruneForRegen(state.results);
    await saveState('pipeline-state.json', state);
    console.log(`[Regen] Cleared shot(s) ${opts.regenShots.join(', ')} — b-roll, assembly, captions will re-run`);
  }

  // Brand kit changed since assembly last baked it? The overlay (corner logo +
  // end-card) is composited into final.mp4 at assembly, so a new, removed or
  // edited brand kit must invalidate assembly + captions — otherwise the resume
  // checkpoints skip them and the change is silently dropped (observed: a resume
  // with a new BRAND_END_CARD no-op'd, shipping the un-branded cut). b-roll is
  // left intact so re-branding never re-pays for video.
  const brandSig = await rendering.brandKitFingerprint(rendering.resolveBrandKit());
  if (state.brandSig !== undefined && state.brandSig !== brandSig && isCompletedResult(state.results['assembly'])) {
    state.results = pruneForBrandChange(state.results);
    console.log('[Brand] Brand kit changed since last assembly — re-running assembly + captions');
  }
  state.brandSig = brandSig;
  await saveState('pipeline-state.json', state);

  const phasesToRun = opts.phases ?? PHASES.map((_, i) => i + 1);
  // Only truncate the cost log on a *fresh* run. On a resume (state already has
  // completed phases), the prior invocation's cost lines must survive — otherwise
  // getSummary() undercounts spend across the multi-invocation run, since resumed
  // phases are skipped and never re-log their cost. Cost accounting must never
  // break a run, hence the swallow.
  const isResume = completedPhaseCount(state.results, PHASES.map((p) => p.name)) > 0;
  if (!isResume) await costTracker.reset().catch(() => undefined);
  startReporter();

  console.log(`\n${'='.repeat(60)}`);
  console.log(`  Director Pipeline — TypeScript Primary`);
  console.log(`  Phases: ${phasesToRun.join(', ')} | Output: ${outDir}`);
  console.log(`${'='.repeat(60)}\n`);

  try {
    // Phase 1: Voiceover (sequential — everything depends on it)
    if (phasesToRun.includes(1)) {
      await runPhase(PHASES[0], state, neurolink, opts);
    }

    // Phases 2-4: Concurrent (independent of each other)
    const concurrentPhases = [2, 3, 4].filter((p) => phasesToRun.includes(p));
    if (concurrentPhases.length > 0) {
      console.log(`\n--- Phases ${concurrentPhases.join(', ')} (concurrent) ---\n`);
      const tasks = concurrentPhases.map((p) =>
        runPhase(PHASES[p - 1], state, neurolink, opts),
      );
      await Promise.all(tasks);
    }

    // Phases 5-7: Sequential
    for (const p of [5, 6, 7]) {
      if (phasesToRun.includes(p)) {
        await runPhase(PHASES[p - 1], state, neurolink, opts);
      }
    }

    // Multi-aspect outputs (B9): generation stays 16:9 — anything else here is
    // a post-render center-crop re-encode of the finished captioned cut, so it
    // only has work to do once phase 7 has actually produced one. Never runs
    // on a dry-run (there's nothing real to re-encode).
    if (!opts.dryRun) {
      const formats = parseFormats(opts.formats?.join(','));
      const extraFormats = formats.filter((f) => f !== '16:9');
      if (extraFormats.length > 0) {
        const finalCaptioned = path.join(outDir, 'final_captioned.mp4');
        let haveFinal = false;
        try { await fs.access(finalCaptioned); haveFinal = true; } catch { /* not produced this run */ }
        if (haveFinal) {
          console.log('\n--- Multi-format outputs ---\n');
          const resKey = resolveDims(opts.resolution).veo;
          for (const format of extraFormats) {
            const dims = formatToDims(format, resKey);
            const outPath = path.join(outDir, `final_captioned_${formatSuffix(format)}.mp4`);
            await rendering.reencodeAspect(finalCaptioned, outPath, dims);
            console.log(`[Formats] ${format} (${dims.width}×${dims.height}) → ${outPath}`);
          }
        } else {
          console.warn('[Formats] final_captioned.mp4 not found — skipping multi-format outputs');
        }
      }
    }

    // Post-pipeline: scoring and observability. Never score on a dry-run — it
    // would spend on a (possibly stale) video in the output dir.
    if (!opts.skipScoring && !opts.dryRun) {
      const finalVideo = path.join(outDir, 'final_captioned.mp4');
      // 'multi-judge' runs a panel of multimodal judges and takes the median
      // consensus (robust to one noisy critic); 'single' is the default cheap path.
      const scoringMode = (opts.scoringMode ?? process.env.SCORING_MODE ?? 'single').toLowerCase();
      try {
        await fs.access(finalVideo);
        // Give the critic the actual concept (the narration script) so it judges
        // against what the video is, not a hardcoded default product.
        const scoreContext = await readScript(opts.scriptPath).catch(() => undefined);
        if (scoringMode === 'multi-judge') {
          console.log('\n--- Post-pipeline: AI Scoring (multi-judge panel) ---\n');
          const { runMultiJudgeVideoScoring } = await import('../scoring/multi-judge-scorer.ts');
          const consensus = await observe('video-scoring', () => runMultiJudgeVideoScoring(neurolink, finalVideo, { context: scoreContext }));
          if (consensus.result) {
            // Keep a weighted_overall-shaped record so downstream/report code is mode-agnostic.
            state.results['scoring'] = { weighted_overall: consensus.result.consensusOverall, ...consensus.result.dimensions };
            state.results['multi-judge'] = consensus.result;
          }
        } else {
          console.log('\n--- Post-pipeline: AI Scoring ---\n');
          // The dev videoScore is noise-dominated (σ≈1.0 — one unchanged file
          // scored 6.6–9.0). Default to a 3-sample MEAN so the verdict's score is
          // stable (σ drops to ~0.58) and can gate a confident low instead of a
          // lucky draw (see composeProductionVerdict). Costs ~3× the scoring
          // call (~$0.02, ~+40s); set VIDEO_SCORE_SAMPLES=1 for fast iteration.
          const DEFAULT_VIDEO_SCORE_SAMPLES = 3;
          const samplesEnv = Number(process.env.VIDEO_SCORE_SAMPLES);
          const samples = Number.isFinite(samplesEnv) && samplesEnv >= 1
            ? Math.round(samplesEnv)
            : DEFAULT_VIDEO_SCORE_SAMPLES;
          const scored = await observe('video-scoring', async () => {
            const runs = [] as NonNullable<Awaited<ReturnType<typeof runVideoScorerAgent>>>[];
            for (let s = 0; s < samples; s++) {
              const r = await runVideoScorerAgent(neurolink, finalVideo, 'dev', scoreContext);
              if (r) runs.push(r);
            }
            if (runs.length === 0) return null;
            if (runs.length === 1) return runs[0];
            const overalls = runs.map((r) => r.weighted_overall);
            const mean = overalls.reduce((a, b) => a + b, 0) / overalls.length;
            const spread = Math.max(...overalls) - Math.min(...overalls);
            console.log(`[VideoScorer] mean ${mean.toFixed(2)}/10 over ${runs.length} samples (spread ±${(spread / 2).toFixed(2)})`);
            return { ...runs[0], weighted_overall: mean, samples: runs.length, spread };
          });
          if (scored.result) state.results['scoring'] = scored.result; // don't persist null on scorer failure
        }
      } catch {
        // Final video not found — skip scoring
      }

      // Quality gates (issue #40): judge the narration *script* for content
      // safety/quality. We deliberately do NOT round-trip through STT — TTS
      // renders the script verbatim and captions come from the exact script, so
      // fidelity is guaranteed by construction. STT mishears (e.g. "Aether"→"Ather")
      // were the only thing producing failures. Only the narration-appropriate
      // gates run; the Q&A scorers can't fairly judge a verbatim narration.
      try {
        const script = await readScript(opts.scriptPath).catch(() => '');
        if (script) {
          console.log('\n--- Post-pipeline: Quality Gates ---\n');
          const { runQualityGates, NARRATION_GATES } = await import('../scoring/quality-gates.ts');
          const report = await observe('quality-gates', () => runQualityGates(
            { script, response: script },
            { outputPath: path.join(outDir, 'quality-gates.json'), gates: [...NARRATION_GATES] },
          ));
          const r = report.result;
          if (r) {
            const inc = r.overall.inconclusiveGates;
            console.log(`[QualityGates] ${r.passed ? 'PASS' : 'FAIL'} — avg ${r.overall.avgScore.toFixed(2)}, ${r.overall.passedGates} passed${r.overall.failedGates.length ? `, failed: ${r.overall.failedGates.join(', ')}` : ''}${inc.length ? `, inconclusive: ${inc.join(', ')}` : ''}`);
            state.results['quality-gates'] = r;
          } else {
            console.warn('[QualityGates] scorer returned no report (see observer log above).');
          }
        }
      } catch (e) {
        console.warn('[QualityGates] skipped:', e instanceof Error ? e.message : e);
      }

      // Deterministic regression gate — run the model-free VMAF + VBench gate as
      // part of the pipeline, not only via the `npm run gate` CLI. Lenient by
      // construction: a missing reference skips VMAF and absent CLI binaries
      // resolve to PASS, so it only fails on a *measured* regression and never
      // breaks a completed run. A reference baseline (opt/env) enables VMAF.
      try {
        await fs.access(finalVideo);
        console.log('\n--- Post-pipeline: Regression Gate ---\n');
        const reference = opts.regressionReference ?? process.env.REGRESSION_REFERENCE ?? null;
        const gate = await observe('regression-gate', () => runRegressionGate(finalVideo, reference, {
          outputPath: path.join(outDir, 'regression-gate.json'),
        }));
        if (gate.result) state.results['regression-gate'] = gate.result;
      } catch {
        // Final video not found — skip the regression gate.
      }

      // Product-fidelity gate (B4) — the judging rubric that reproduced the
      // owner's veto (identity/brand/CTA scored on the actual pixels), plus the
      // deterministic tail check for the corruption class BOTH the judge and
      // human review missed (#109's wrap-around). Same contract as the other
      // gates: a signal that never ran stays null and doesn't block.
      try {
        await fs.access(finalVideo);
        if ((process.env.FIDELITY_GATE ?? 'on').toLowerCase() !== 'off') {
          console.log('\n--- Post-pipeline: Fidelity Gate ---\n');
          const gateRes = await observe('fidelity-gate', async () => {
            const script = await readScript(opts.scriptPath).catch(() => '');
            const endCard = rendering.resolveBrandKit()?.endCardPath;
            const tail = await rendering.runTailCheck(finalVideo, path.join(outDir, 'broll.mp4'), endCard)
              .catch((e: unknown) => { console.warn('[FidelityGate] tail check skipped:', e instanceof Error ? e.message : e); return null; });
            if (tail) console.log(`[FidelityGate] tail ${tail.passed ? 'PASS' : 'FAIL'} (diff ${tail.score.toFixed(3)} vs ${tail.reference})`);
            // The art director's plan tells the judge which shots deliberately
            // show a contrast device (e.g. the smartwatch the ring replaces) —
            // without it the judge scores designed storytelling as identity
            // drift (B8 hero: identity 1/5 on a run with zero actual drift).
            const storyPlan = await loadState<ShotPlan | null>('shot-plan.json', null);
            const judge = await runFidelityGateAgent(neurolink, finalVideo, {
              ...(script ? { productContext: script } : {}),
              ...(storyPlan?.shots?.length ? { storyboard: buildStoryboardContext(storyPlan) } : {}),
            });
            // Split authority: the judge blocks on identity/brand; the ending
            // blocks via the deterministic tail check, falling back to the
            // judge's cta score only when the tail check couldn't run.
            const judgeOk = judge ? fidelityPassed(judge) : null;
            const ctaOk = tail ? tail.passed : judge ? judge.cta_ending.score >= 3 : null;
            // Coverage: lost segments hide behind freeze-padding — measure the
            // b-roll against the VO directly (B8: 24.0s under a 32.26s VO).
            const coverage = await (async () => {
              try {
                const [b, v] = await Promise.all([
                  rendering.getDuration(path.join(outDir, 'broll.mp4')),
                  rendering.getDuration(path.join(outDir, 'voiceover.mp3')),
                ]);
                const ok = brollCoverageOk(b, v);
                if (ok !== null) console.log(`[FidelityGate] coverage ${ok ? 'PASS' : 'FAIL'} (b-roll ${b.toFixed(1)}s / VO ${v.toFixed(1)}s)`);
                return ok;
              } catch { return null; }
            })();
            const signals = [judgeOk, ctaOk, coverage];
            const passed = signals.every((x) => x === null) ? null : signals.every((x) => x !== false);
            return { judge, judgeOk, tail, ctaOk, coverage, passed };
          });
          if (gateRes.result) state.results['fidelity-gate'] = gateRes.result;
        }
      } catch {
        // Final video not found — skip the fidelity gate.
      }

      // Production verdict — combine the (visual) video score, the (content)
      // quality gates, the (deterministic) regression gate, and the (product)
      // fidelity gate into one ship/no-ship signal.
      const scoring = state.results['scoring'] as { weighted_overall?: number; samples?: number; spread?: number } | undefined;
      const videoScore = scoring?.weighted_overall;
      const gates = state.results['quality-gates'] as { passed?: boolean } | undefined;
      const regression = state.results['regression-gate'] as { passed?: boolean } | undefined;
      const fidelity = state.results['fidelity-gate'] as { passed?: boolean | null } | undefined;
      if (typeof videoScore === 'number' || gates || regression || fidelity) {
        // Ship decision composes the deterministic + content gates; the videoScore
        // is advisory (noise-dominated) and only gates when averaged (≥2 samples).
        const pv = composeProductionVerdict({
          videoScore: videoScore ?? null,
          videoScoreSamples: scoring?.samples,
          videoScoreSpread: scoring?.spread ?? null,
          gatesPassed: gates?.passed ?? null,
          regressionPassed: regression?.passed ?? null,
          fidelityPassed: fidelity?.passed ?? null,
        });
        const parts = [
          `video ${typeof videoScore === 'number' ? `${videoScore.toFixed(2)}/10` : 'n/a'}`,
          gates ? `gates ${pv.gatesPassed ? 'PASS' : 'FAIL'}` : 'gates not run',
          regression ? `regression ${pv.regressionPassed ? 'PASS' : 'FAIL'}` : 'regression not run',
          fidelity ? `fidelity ${pv.fidelityPassed === null ? 'n/a' : pv.fidelityPassed ? 'PASS' : 'FAIL'}` : 'fidelity not run',
        ];
        console.log(`\n[Production Verdict] ${pv.verdict} — ${parts.join(' · ')}`);
        state.results['production-verdict'] = {
          verdict: pv.verdict, videoScore: pv.videoScore, gatesPassed: pv.gatesPassed,
          regressionPassed: pv.regressionPassed, fidelityPassed: pv.fidelityPassed, advisory: pv.advisory,
        };
      }

      console.log('\n--- Post-pipeline: Observability Report ---\n');
      await runSuperObserver();
    }

    // Estimated API spend for this run (Veo/TTS now captured — issue #40).
    try {
      const cost = await costTracker.getSummary();
      state.results['cost'] = cost;
      if (cost.total > 0) {
        const breakdown = Object.entries(cost.byProvider)
          .filter(([, c]) => c > 0)
          .map(([p, c]) => `${p} $${c.toFixed(4)}`)
          .join(', ');
        console.log(`\n[Cost] Estimated API spend this run: $${cost.total.toFixed(4)}${breakdown ? ` (${breakdown})` : ''}`);
      }
    } catch (e) {
      console.warn('[Cost] summary skipped:', e instanceof Error ? e.message : e);
    }
  } finally {
    stopReporter();
    await neurolink.shutdown();
    await saveState('pipeline-state.json', state);
  }

  // Count only real phase results — post-pipeline keys (scoring, quality-gates, cost)
  // aren't phases and would otherwise overcount.
  const phasesDone = completedPhaseCount(state.results, PHASES.map((p) => p.name));
  console.log(`\n${'='.repeat(60)}`);
  console.log(`  Pipeline complete. ${phasesDone}/${PHASES.length} phases.`);
  console.log(`${'='.repeat(60)}\n`);

  return state;
}

async function runPhase(
  phase: (typeof PHASES)[number],
  state: PipelineState,
  neurolink: NeuroLink,
  opts: PipelineOptions,
): Promise<void> {
  if (isCompletedResult(state.results[phase.name])) {
    console.log(`  [${phase.label}] Already complete, skipping.`);
    return;
  }

  console.log(`\n--- ${phase.label} ---\n`);

  try {
    const { result, error } = await observe(phase.name, () => phase.fn(neurolink, opts));
    // observe() swallows to guarantee metrics persistence; the phase's failure
    // contract lives here. Without this rethrow a thrown phase returned
    // result=null, `?? { status: 'complete' }` checkpointed it as complete, and
    // resume skipped the failed phase forever (found live: a b-roll phase that
    // produced zero segments resumed as "Already complete, skipping").
    if (error !== undefined) throw error;
    state.results[phase.name] = result ?? { status: 'complete' };
    // Keep currentStep in step with real completions (runner never advanced it
    // before, so it stayed 0 for the whole run and the dashboard read 0/7). Count
    // completed phases directly — correct even under concurrent phases 2-4.
    state.currentStep = completedPhaseCount(state.results, PHASES.map((p) => p.name));
    state.updatedAt = new Date().toISOString();
    // A dry-run must not leave resumable checkpoints on disk: a later real run
    // in the same output dir would skip every phase as already complete.
    if (!opts.dryRun) await saveState('pipeline-state.json', state);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state.errors.push(`${phase.label}: ${msg}`);
    console.error(`  ${phase.label} FAILED: ${msg}`);
  }
}

// Phase implementations

const VOICEOVER_ALIAS: Record<string, voiceover.VoiceoverProvider> = {
  elevenlabs: 'elevenlabs',
  openai: 'openai-tts',
  'openai-tts': 'openai-tts',
  fish: 'fish-audio',
  'fish-audio': 'fish-audio',
  google: 'google-ai',
  'google-tts': 'google-ai',
  'google-ai': 'google-ai',
  azure: 'azure-tts',
  'azure-tts': 'azure-tts',
  cartesia: 'cartesia',
  edgetts: 'edgetts',
};

async function readScript(scriptPath: string | undefined): Promise<string> {
  if (scriptPath) return (await fs.readFile(scriptPath, 'utf-8')).trim();
  const defaultScript = path.resolve('assets/script.txt');
  try { return (await fs.readFile(defaultScript, 'utf-8')).trim(); } catch { /* no default */ }
  throw new Error('No script provided. Pass --script <path> or create assets/script.txt');
}

async function phaseVoiceover(nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  const outputPath = path.join(outDir, 'voiceover.mp3');
  const mode = resolveNarrationMode(opts.narrationMode ?? process.env.NARRATION_MODE);

  if (mode === 'narrator') {
    // Single round-trip: the model writes the spoken narration from the script
    // (treated as a scene brief) AND synthesizes the voice. Persist the generated
    // text so captions use the actual spoken words, not the brief.
    const brief = await readScript(opts.scriptPath);
    const narration = await narrateScene(nl, brief, outputPath, opts.voice ? { voice: opts.voice } : {});
    await fs.writeFile(path.join(outDir, 'narration.txt'), narration.text, 'utf-8').catch(() => undefined);
    await costTracker.log('google-ai', 'tts', { chars: narration.text.length }).catch(() => undefined);
    console.log(`[Voiceover] narrator mode — generated ${narration.text.length} chars of narration`);
    return { mode: 'narrator', ...narration };
  }

  const requested = opts.provider ?? 'openai';
  const provider = VOICEOVER_ALIAS[requested] ?? 'openai-tts';
  const text = await readScript(opts.scriptPath);
  const result = await voiceover.generate(nl, provider, text, outputPath, opts.voice ? { voice: opts.voice } : {});
  await costTracker.log(TTS_COST_KEY[provider] ?? provider, 'tts', { chars: text.length }).catch(() => undefined);
  return result;
}

const AVATAR_ALIAS: Record<string, avatar.AvatarProvider> = {
  did: 'd-id',
  'd-id': 'd-id',
  heygen: 'heygen',
  replicate: 'replicate',
  musetalk: 'replicate',
};

async function phaseAvatar(nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  const outputPath = path.join(outDir, 'avatar.mp4');
  const provider = AVATAR_ALIAS[opts.avatarProvider ?? 'did'] ?? 'd-id';

  // HeyGen: use the direct REST adapter — NeuroLink's avatar mode registers the
  // handler but its internal download step fails ("fetch failed"). The adapter
  // drives HeyGen TTS from the script, so it needs neither a source image nor the
  // VO file — just an avatar id + voice id + key.
  if (provider === 'heygen') {
    const avatarId = opts.avatarId ?? process.env.HEYGEN_AVATAR_ID;
    const voiceId = process.env.HEYGEN_VOICE_ID;
    const apiKey = process.env.HEYGEN_API_KEY;
    if (!avatarId) return { status: 'skipped', reason: 'HeyGen requires an avatar id (use --avatar-id or HEYGEN_AVATAR_ID)' };
    if (!apiKey || !voiceId) return { status: 'skipped', reason: 'HeyGen requires HEYGEN_API_KEY and HEYGEN_VOICE_ID env' };
    const { width, height } = resolveDims(opts.resolution);
    const text = await readScript(opts.scriptPath);
    const { renderHeyGenAvatar } = await import('../avatar/heygen-direct.ts');
    const rendered = await renderHeyGenAvatar(outputPath, { apiKey, avatarId, voiceId, text, width, height });
    await logMediaCost('heygen', 'avatar-render', outputPath);
    return rendered;
  }

  // D-ID / Replicate: lip-sync a source portrait to the voiceover via NeuroLink.
  if (!opts.avatarSource) return { status: 'skipped', reason: 'No avatar source configured (use --avatar-source)' };
  const voiceoverPath = path.join(outDir, 'voiceover.mp3');
  try { await fs.access(voiceoverPath); } catch {
    return { status: 'skipped', reason: 'Voiceover not found — run phase 1 first' };
  }
  const result = await avatar.generate(nl, provider, opts.avatarSource, { audio: voiceoverPath }, outputPath, opts.avatarId ? { avatarId: opts.avatarId } : {});
  await logMediaCost(provider, 'avatar-render', outputPath);
  return result;
}

/**
 * Record a billable media call in the cost log, params carrying the output's
 * duration. Providers without a page-verified rate estimate to $0 — the entry
 * still exists, so "phase ran, nothing logged" can't recur (avatar and paid
 * music were invisible to every audit until 2026-07-18). Never throws: cost
 * accounting must not fail a phase that already paid for its output.
 */
async function logMediaCost(provider: string, operation: string, mediaPath: string, model?: string): Promise<void> {
  const seconds = await probeDuration(mediaPath).catch(() => 0);
  await costTracker.log(provider, operation, seconds > 0 ? { seconds } : {}, undefined, model).catch(() => undefined);
}

const VIDEO_ALIAS: Record<string, generators.VideoProvider> = {
  vertex: 'vertex',
  veo: 'vertex',
  kling: 'kling',
  runway: 'runway',
  replicate: 'replicate',
  'wan-2.1': 'replicate',
  'hailuo-fast': 'replicate',
  'wan-2.7': 'replicate',
  'kling-replicate': 'replicate',
  'kling-3': 'replicate',
};

// Named draft-tier routes (roadmap W-P4-TIER2, live-verified 2026-07-12).
// imageInputKey is the model's required image field (schemas fetched from the
// live Replicate models API) — it activates once NeuroLink ships
// juspay/neurolink#1150; today NeuroLink ignores the extra key, so only
// wan-2.1 (which takes the default 'image') generates. wan-alpha was removed:
// its slug 404s on Replicate and the upstream default is text-to-video-only.
// Duration constraints are per-model (hailuo: 6|10 s; kling: 5|10 s) and
// per-second prices are mostly unpublished — set VIDEO_MODEL_RATES after a
// console check or spend logs bill at replicate's flat rate (wan-2.1 rates
// are page-verified and built in).
const REPLICATE_MODEL: Record<string, ReplicateRoute> = {
  'wan-2.1': { model: 'wavespeedai/wan-2.1-i2v-480p' },
  'hailuo-fast': { model: 'minimax/hailuo-2.3-fast', imageInputKey: 'first_frame_image', allowedLengths: [6, 10] },
  'wan-2.7': { model: 'wan-video/wan-2.7-i2v', imageInputKey: 'first_frame' },
  'kling-replicate': { model: 'kwaivgi/kling-v2.1', imageInputKey: 'start_image', allowedLengths: [5, 10] },
  // Current-generation Kling (leaderboard-verified 2026-07-18, see
  // docs/plans/2026-07-18-model-leaderboard-snapshot.md): Replicate defaults
  // resolve to mode=pro + generate_audio=false → $0.224/s. Duration is a free
  // integer 3-15s (no enum, so no allowedLengths). kling-v2.6 was evaluated
  // and deliberately skipped: its generate_audio defaults TRUE, and NeuroLink
  // can't unset it, so it bills at the with-audio $0.14/s for Elo ~1006 —
  // dominated by v2.1 on price and by v3 on quality.
  'kling-3': { model: 'kwaivgi/kling-v3-video', imageInputKey: 'start_image' },
};

async function ensureSeedImage(seedImg: string, dims: { width: number; height: number }): Promise<void> {
  try { await fs.access(seedImg); return; } catch { /* generate */ }
  const { execa } = await import('execa');
  await execa('ffmpeg', [
    '-y', '-f', 'lavfi',
    '-i', `gradients=size=${dims.width}x${dims.height}:c0=0x0b1d3a:c1=0xd97a3a:duration=1:rate=1`,
    '-frames:v', '1', seedImg,
  ], { stdio: 'ignore' });
}

async function probeDuration(file: string): Promise<number> {
  const { execa } = await import('execa');
  try {
    const { stdout } = await execa('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', file,
    ]);
    return parseFloat(stdout.trim()) || 0;
  } catch { return 0; }
}


type BrollCtx = {
  outDir: string;
  provider: generators.VideoProvider;
  model?: string;
  /** Replicate models disagree on the image field name — threaded to the generator (neurolink#1150). */
  imageInputKey?: string;
  /** BROLL_REFERENCE_MODE route: product shots condition on the hero still instead of i2v. Hero tier only. */
  refRoute?: ReferenceRoute | null;
  dims: ReturnType<typeof resolveDims>;
  seedImg: string;
  segLen: number;
  concurrency: number;
  /** Target shot count so total b-roll ≈ voiceover length (no trimmed-off ending). */
  targetShots: number;
};

function intEnv(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

/**
 * Indices whose segment file is already on disk. Mirrors the per-shot cache
 * skip in each generation loop so the pre-flight prices only pending shots —
 * a resume or --regen-shot run pays nothing for cached segments.
 */
async function cachedSegIndices(dir: string, prefix: string, count: number): Promise<ReadonlySet<number>> {
  const flags = await Promise.all(Array.from({ length: count }, (_, i) =>
    fs.access(path.join(dir, `${prefix}${i}.mp4`)).then(() => true, () => false)));
  return new Set(flags.flatMap((cached, i) => (cached ? [i] : [])));
}

/**
 * Director mode: an art-director agent designs a cohesive shot list with ONE
 * canonical product identity; each product keyframe is generated as an
 * image-to-image derivation of a single hero still and vetted by a consistency
 * critic (regenerating off-brand frames *before* paying to animate them), then
 * animated with the shot's camera direction. Returns segment paths in order, or
 * [] to let phaseBroll fall back to concept/generic mode.
 */
async function directorScenes(nl: NeuroLink, opts: PipelineOptions, ctx: BrollCtx): Promise<string[]> {
  const script = await readScript(opts.scriptPath).catch(() => '');
  if (!script) { console.log('[B-roll] director mode: no script available — falling back.'); return []; }

  // Shot plan (cached for resume + inspection). normalizeShotPlan runs on BOTH
  // a fresh and a cached plan so a changed cap always re-clamps. The cap tracks
  // the voiceover (targetShots) so the arc — including the closing CTA — fits.
  const maxShots = intEnv('BROLL_MAX_SHOTS', ctx.targetShots, 1);
  let plan = await loadState<ShotPlan | null>('shot-plan.json', null);
  if (!plan) {
    const fresh = await runArtDirectorAgent(nl, script, { shotCount: ctx.targetShots });
    if (!fresh) { console.log('[B-roll] art-director produced no plan — falling back.'); return []; }
    plan = normalizeShotPlan(fresh, maxShots);
    await saveState('shot-plan.json', plan);
  } else {
    plan = normalizeShotPlan(plan, maxShots);
  }
  const shots = plan.shots;
  const productCount = shots.filter((s) => s.shows_product).length;
  console.log(`[B-roll] Director mode: ${shots.length} shots (${productCount} show the product) @ ${ctx.dims.width}×${ctx.dims.height}, concurrency ${ctx.concurrency}`);

  const threshold = intEnv('CONSISTENCY_THRESHOLD', 7, 0);
  const maxRegen = intEnv('BROLL_MAX_REGEN', 2, 0);
  // N candidates per attempt on product shots, critic picks the best (1 = the
  // classic single-candidate loop). Multiplies image spend on product shots,
  // so it's priced into the pre-flight projection below.
  const candidates = resolveCandidateCount(process.env.KEYFRAME_CANDIDATES);

  // Single canonical hero still — every product shot derives from this exact
  // image. Read it before the projection: the read attempt IS the cache probe
  // (no separate exists-check — that's a TOCTOU pattern), and a cached hero
  // from a resume prices as already-paid rather than as pending generation.
  const heroPath = path.join(ctx.outDir, '.hero.png');
  let heroBuf: Buffer | undefined;
  try { heroBuf = await fs.readFile(heroPath); } catch { /* not cached — generate after the gate */ }

  // Pre-flight: the plan fixes every cost driver, so price the phase and
  // enforce the whole-run budget cap while aborting is still free. Cached
  // segments are skipped by the per-shot check below, so only pending shots
  // are priced — otherwise a --regen-shot run could never fit an honest cap.
  const segCached = await cachedSegIndices(ctx.outDir, '.broll-dir-seg-', shots.length);
  const pending = pendingShotCounts(shots.map((s) => s.shows_product), segCached);
  if (segCached.size > 0) console.log(`[Pre-flight] ${segCached.size}/${shots.length} segment(s) cached — pricing ${pending.shots} pending shot(s)`);
  const preflightInputs: PreflightInputs = {
    shots: pending.shots, segLen: ctx.segLen, videoProvider: ctx.provider, videoModel: ctx.model,
    imageProvider: resolveImageGenParams().provider,
    heroNeeded: !heroBuf, productShots: pending.productShots, maxRegen, candidates,
  };
  const est = estimatePreflight(preflightInputs);
  const spent = (await costTracker.getSummary()).total;
  console.log(formatPreflight(est, preflightInputs, spent));
  assertWithinBudget(spent, est, opts.budgetUsd);

  if (!heroBuf) {
    try { await generateImage(plan.hero_prompt, heroPath, { aspectRatio: '16:9' }); heroBuf = await fs.readFile(heroPath); }
    catch (e) { console.log(`  [B-roll] hero image failed: ${e instanceof Error ? e.message.slice(0, 90) : String(e)}`); }
  }

  const results = await mapWithConcurrency(shots, ctx.concurrency, async (shot, i): Promise<string | null> => {
    // Director artifacts are namespaced (.broll-dir-*) so they never collide with
    // concept/generic mode's .broll-seg-* files if the mode changes between runs.
    const segOut = path.join(ctx.outDir, `.broll-dir-seg-${i}.mp4`);
    try { await fs.access(segOut); return segOut; } catch { /* generate */ }

    const keyPath = path.join(ctx.outDir, `.broll-dir-key-${i}.png`);
    let keyframe = keyPath;
    let haveKey = false;
    try { await fs.access(keyPath); haveKey = true; } catch { /* generate */ }

    if (!haveKey) {
      const basePrompt = buildShotPrompt(shot, plan.product_bible);
      let prompt = basePrompt;
      let generated = false;
      // Candidate pools only apply where the critic can pick (product shots
      // with a hero to compare against); everything else stays single-shot.
      const nCand = shot.shows_product && heroBuf ? candidates : 1;
      for (let attempt = 0; attempt <= maxRegen; attempt++) {
        const candPaths = Array.from({ length: nCand }, (_, j) =>
          nCand === 1 ? keyPath : path.join(ctx.outDir, `.broll-dir-key-${i}-a${attempt}c${j}.png`));
        const goodPaths = (await Promise.all(candPaths.map(async (p, slot) => {
          try {
            await generateImage(prompt, p, {
              aspectRatio: '16:9',
              referenceImages: shot.shows_product && heroBuf ? [heroBuf] : undefined,
            });
            return { path: p, slot };
          } catch (e) {
            console.log(`  [B-roll] keyframe ${i} gen failed: ${e instanceof Error ? e.message.slice(0, 80) : String(e)}`);
            return null;
          }
        }))).filter((c): c is { path: string; slot: number } => !!c);
        if (!goodPaths.length) break;
        generated = true;
        // Vet product shots against the canonical still. With a single
        // candidate the critic is skipped on the final attempt (its verdict
        // couldn't change anything); with a pool it still runs — selection is
        // the point even when no retries remain. Non-product shots skip it.
        if (!shot.shows_product || !heroBuf) break;
        if (nCand === 1 && attempt >= maxRegen) break;
        const scored = await Promise.all(goodPaths.map(async (c, j) => ({
          index: j, path: c.path, slot: c.slot,
          verdict: await runConsistencyCriticAgent(nl, heroPath, c.path, plan.product_bible).catch(() => null),
        })));
        const best = pickBestCandidate(scored) ?? scored[0];
        if (nCand > 1 && best.path !== keyPath) await fs.copyFile(best.path, keyPath);
        const regen = shouldRegenerate(best.verdict, threshold);
        // Persist the chosen verdict so Backlot's shot grid can show the
        // critic's call per attempt. Observability only — never let it affect
        // the run. Extra fields are ignored by the tailer.
        await appendToLog('shot-verdicts.jsonl', {
          shot: i, attempt: attempt + 1, score: best.verdict?.score ?? null, regenerate: regen,
          ...(nCand > 1 ? { candidates: nCand, chosen: best.slot } : {}),
          ...(regen && best.verdict?.fix_instruction ? { fix: best.verdict.fix_instruction.slice(0, 160) } : {}),
        }).catch(() => undefined);
        if (!regen || attempt >= maxRegen) break;
        console.log(`  [B-roll] shot ${i} off-brand (${best.verdict?.score}/10) — regenerating (${attempt + 2}/${maxRegen + 1})`);
        prompt = applyFixToPrompt(basePrompt, best.verdict?.fix_instruction ?? '');
      }
      if (!generated) { await ensureSeedImage(ctx.seedImg, ctx.dims); keyframe = ctx.seedImg; }
    }

    // Crop to 16:9 (image models often emit square frames). Per-scene temp name
    // so concurrent crops never collide.
    try {
      const { execa } = await import('execa');
      const keyframe169 = path.join(ctx.outDir, `.broll-dir-key169-${i}.jpg`);
      await execa('ffmpeg', ['-y', '-i', keyframe, '-vf', 'crop=iw:trunc(iw*9/16/2)*2', '-q:v', '2', keyframe169], { stdio: 'ignore' });
      keyframe = keyframe169;
    } catch { /* use original keyframe if crop fails */ }

    // Animate with the shot's deliberate camera move. In reference mode,
    // product shots condition the video model on the canonical hero still
    // (identity in the model, not just the keyframe chain); lifestyle shots
    // and hero-less runs keep the normal i2v path.
    try {
      if (ctx.refRoute && shot.shows_product && heroBuf) {
        await generateWithReferences(ctx.refRoute, buildAnimationPrompt(shot), [heroPath], segOut, { length: ctx.segLen, aspectRatio: '16:9' });
        await logMediaCost('replicate', 'broll-video', segOut, ctx.refRoute.model);
        return segOut;
      }
      await withDoctor((p) => generators.generate(nl, ctx.provider, p, segOut, {
        inputImage: keyframe, length: ctx.segLen, resolution: ctx.dims.veo, aspectRatio: '16:9', audio: false,
        ...(ctx.model ? { model: ctx.model } : {}),
        ...(ctx.imageInputKey ? { imageInputKey: ctx.imageInputKey } : {}),
      }), buildAnimationPrompt(shot), doctorOpts(nl));
      // Bill at the moment of paid work, per clip — the cache-hit return above
      // never reaches here, so a resume/regen re-bills nothing.
      await logMediaCost(ctx.provider, 'broll-video', segOut, ctx.model);
      return segOut;
    } catch (e) {
      console.log(`  [B-roll] segment ${i} failed: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`);
      return null;
    }
  });
  const ok = results.filter((r): r is string => !!r);
  if (ok.length < shots.length) {
    console.warn(`[B-roll] WARNING: ${shots.length - ok.length} of ${shots.length} segments FAILED — the cut will freeze-pad the gap; re-roll with --regen-shot (the fidelity gate flags coverage below 85%)`);
  }
  return ok;
}

// Doctor loop config for paid animate calls: DOCTOR_RETRIES extra attempts
// (default 1, 0 disables). The LLM prompt rewrite only fires on safety-class
// rejections; quota/transient failures retry with backoff, unchanged.
function doctorOpts(nl: NeuroLink): DoctorOptions {
  const n = Number(process.env.DOCTOR_RETRIES ?? 1);
  return {
    retries: Number.isFinite(n) ? Math.max(0, n) : 1,
    rewrite: (p, err) => runPromptDoctorAgent(nl, p, err, 'video'),
    onEvent: (e) => console.log(`  [Doctor] attempt ${e.attempt + 1}: ${e.kind} → ${e.action}`),
  };
}

async function phaseBroll(nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  const outputPath = path.join(outDir, 'broll.mp4');
  const dims = resolveDims(opts.resolution);

  // Resolution-suffixed so a cached 720p seed isn't reused for a 1080p run.
  const seedImg = path.join(outDir, `.broll-seed-${dims.height}.jpg`);
  await fs.mkdir(outDir, { recursive: true });
  await ensureSeedImage(seedImg, dims);

  // Each clip is a fixed 4s. Director/concept modes emit one clip per shot/beat
  // (so total ≈ script length); only the generic fallback uses voDur to size its
  // clip count to the voiceover.
  const voPath = path.join(outDir, 'voiceover.mp3');
  const voDur = await probeDuration(voPath);
  let segLen = 4;
  const concurrency = Math.max(1, Number(process.env.BROLL_CONCURRENCY) || 3);
  // One ~4s shot per (segLen) of voiceover, rounded UP so the b-roll covers the
  // VO (a shortfall freezes the closing shot at assembly); default 8.
  let targetShots = targetShotCount(voDur, segLen);
  const segPaths: string[] = [];

  // Director mode (default): agent shot plan + canonical product + consistency
  // critic. Falls through to concept/generic if it produces nothing.
  const mode = (opts.brollMode ?? process.env.BROLL_MODE ?? 'director').toLowerCase();

  // Cards mode: the $0 typography tier. Chosen explicitly for zero spend, so it
  // throws rather than falling through to any paid generation path.
  if (mode === 'cards') {
    const script = await readScript(opts.scriptPath).catch(() => '');
    if (!script) throw new Error('[B-roll] cards mode requires a script (--script PATH)');
    const out = await rendering.renderCardBroll({
      script, outDir, width: dims.width, height: dims.height,
      durationSec: rendering.resolveCardDuration(voDur),
    });
    await costTracker.log('local', 'cards-broll', {}, 0).catch(() => undefined);
    return out;
  }

  // Stock mode: the $0-API retrieval tier (real Pexels footage, no generation
  // spend). Explicitly chosen, so a missing key or empty results throw rather
  // than falling through to any paid generation path.
  if (mode === 'stock') {
    const apiKey = process.env.PEXELS_API_KEY ?? '';
    if (!apiKey) throw new Error('[B-roll] stock mode requires PEXELS_API_KEY (free at pexels.com/api)');
    const script = await readScript(opts.scriptPath).catch(() => '');
    const queries = stock.scriptToQueries(script, targetShots);
    console.log(`[B-roll] Stock mode: ${queries.length} clips @ ${dims.width}×${dims.height}, concurrency ${concurrency}`);
    const stockResults = await mapWithConcurrency(queries, concurrency, async (query, i): Promise<string | null> => {
      // Mode-specific cache prefix: stock must never serve (or be served by)
      // another mode's cached segments when --broll-mode changes between runs.
      const segOut = path.join(outDir, `.broll-stock-seg-${i}.mp4`);
      try { await fs.access(segOut); return segOut; } catch { /* fetch */ }
      try {
        const clips = await stock.searchStockClips(query, apiKey);
        const file = stock.pickClipFile(clips, dims.width, segLen);
        if (!file) { console.log(`  [B-roll] no stock match for "${query}"`); return null; }
        const raw = path.join(outDir, `.stock-raw-${i}.mp4`);
        await stock.downloadStockClip(file.link, raw);
        // Normalize to the run's exact frame: cover-scale + center-crop, fixed
        // fps, audio stripped (narration and music own the audio buses).
        const { execa } = await import('execa');
        await execa('ffmpeg', [
          '-y', '-i', raw, '-t', String(segLen),
          '-vf', `scale=${dims.width}:${dims.height}:force_original_aspect_ratio=increase,crop=${dims.width}:${dims.height}`,
          '-r', '30', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', segOut,
        ], { stdio: 'ignore' });
        await fs.rm(raw, { force: true });
        return segOut;
      } catch (e) {
        console.log(`  [B-roll] stock clip ${i} failed: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`);
        return null;
      }
    });
    for (const r of stockResults) if (r) segPaths.push(r);
    if (segPaths.length === 0) throw new Error('[B-roll] stock mode produced no clips');
    await costTracker.log('local', 'stock-broll', {}, 0).catch(() => undefined);
    if (segPaths.length === 1) {
      await fs.copyFile(segPaths[0], outputPath);
      console.log(`[B-roll] Single stock segment → ${outputPath}`);
      return outputPath;
    }
    return rendering.concatVideos(segPaths, outputPath, { width: dims.width, height: dims.height, fps: 30 });
  }

  // Spend tier: 'hero' (default) uses the configured generator; 'draft' routes
  // every animate call to the cheap iteration config (BROLL_DRAFT_GENERATOR /
  // BROLL_DRAFT_MODEL). Resolved only past the $0 modes above — a draft-tier
  // misconfiguration must not fail a cards/stock run that never animates —
  // and validated against VIDEO_ALIAS so a typo'd draft generator throws
  // instead of silently routing the cheap tier to premium vertex.
  const tier = (opts.brollTier ?? process.env.BROLL_TIER ?? 'hero').toLowerCase();
  const tierChoice = resolveVideoTier(tier, process.env, opts.videoGenerator ?? 'vertex', Object.keys(VIDEO_ALIAS));
  const gen = tierChoice.gen;
  const provider = VIDEO_ALIAS[gen] ?? 'vertex';
  // BROLL_DRAFT_MODEL accepts either a known alias (resolved through the
  // table, carrying its image key) or a raw owner/name slug. Without the
  // alias hop, 'wan-2.1' etc. leak verbatim to the Replicate API, which
  // 404s every animate call — the documented names must work everywhere
  // they can be typed. BROLL_DRAFT_IMAGE_INPUT_KEY overrides either way.
  const replRoute = resolveReplicateRoute(
    tierChoice.model, gen, REPLICATE_MODEL, process.env.BROLL_DRAFT_IMAGE_INPUT_KEY,
  );
  const model = replRoute?.model;
  const imageInputKey = replRoute?.imageInputKey;
  // Enum-duration models reject the default 4s segments outright — clamp up
  // to the nearest allowed length and re-size the shot count so total b-roll
  // still tracks the voiceover. Without this, every enum-constrained draft
  // route (kling 5|10s, hailuo 6|10s) 422s on its first animate call.
  const clampedLen = clampSegLen(segLen, replRoute?.allowedLengths);
  if (clampedLen !== segLen) {
    segLen = clampedLen;
    if (voDur > 0) targetShots = targetShotCount(voDur, segLen);
    console.log(`[B-roll] ${model}: segment length clamped to ${segLen}s (allowed: ${replRoute?.allowedLengths?.join('|')}s) → ${targetShots} shots`);
  }
  if (tier === 'draft') {
    console.log(`[B-roll] DRAFT tier → ${provider}${model ? ` (${model})` : ''} — iteration output; re-run with --broll-tier hero for the final cut`);
  }

  if (mode === 'director') {
    try {
      // Reference-conditioning is a hero-tier experiment: the draft tier exists
      // to be cheap, and reference models bill at hero-class rates.
      const refRoute = tier === 'hero' ? resolveReferenceMode(process.env) : null;
      if (refRoute) console.log(`[B-roll] reference mode → ${refRoute.model} (product shots condition on the hero still)`);
      const dirSegs = await directorScenes(nl, opts, { outDir, provider, model, imageInputKey, dims, seedImg, segLen, concurrency, targetShots, refRoute });
      for (const s of dirSegs) segPaths.push(s);
    } catch (e) {
      // A budget abort must fail the phase — the fallback modes below also pay
      // to generate, which is exactly what the cap forbids.
      if (e instanceof BudgetExceededError) throw e;
      console.log(`[B-roll] director mode error, falling back: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`);
    }
  }

  const GENERIC_PROMPTS = [
    'Cinematic close-up: animated workflow diagram, neon nodes connecting, dark blue tech aesthetic, slow zoom',
    'Cinematic wide shot: futuristic editing studio, multiple monitors showing video pipeline, smooth dolly',
    'Cinematic macro: glowing particles forming a film strip, depth of field, warm gradient backdrop',
    'Cinematic top-down: stylized timeline tracks scrolling, audio waveform pulsing, animated overlay',
    'Cinematic medium shot: holographic interface with TTS, music, captions, abstract product reveal',
    'Cinematic close-up: rendering progress bars filling, sparks and glow, dramatic lighting',
    'Cinematic wide shot: data streams converging into a single polished video frame, dramatic camera move',
    'Cinematic abstract: rotating geometric shapes, deep gradient, soft bokeh, brand-quality b-roll',
  ];

  // Concept/generic fallback — runs only when director mode produced nothing
  // (mode !== 'director', the art-director failed, or every shot errored).
  if (segPaths.length === 0) {
    // assets/broll-prompts.json may be a plain string[] (legacy) or
    // { hero?, scenes: [{prompt, product}] }. Two-stage: keyframe per beat
    // (product beats anchored to a shared hero image), then animate.
    type Scene = { prompt: string; product?: boolean };
    let heroPrompt: string | null = null;
    let scenes: Scene[] | null = null;
    try {
      const raw = await fs.readFile(path.resolve('assets/broll-prompts.json'), 'utf-8');
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((p) => typeof p === 'string')) {
        scenes = (parsed as string[]).map((p) => ({ prompt: p }));
      } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { scenes?: unknown }).scenes)) {
        const obj = parsed as { hero?: unknown; scenes: Array<{ prompt?: unknown; product?: unknown }> };
        scenes = obj.scenes.filter((s) => typeof s.prompt === 'string').map((s) => ({ prompt: s.prompt as string, product: !!s.product }));
        if (typeof obj.hero === 'string') heroPrompt = obj.hero;
      }
    } catch { /* fall back to generic */ }

    if (mode !== 'generic' && scenes && scenes.length) {
      console.log(`[B-roll] Concept mode: ${scenes.length} keyframe→video beats${heroPrompt ? ' + hero reference' : ''}`);

      // Shared hero image → product beats stay visually consistent. Same
      // pattern as director mode: the read attempt is the cache probe, and
      // generation waits until the budget gate has passed.
      const wantHero = !!heroPrompt && scenes.some((s) => s.product);
      const conceptHeroPath = path.join(outDir, '.hero.png');
      let heroBuf: Buffer | undefined;
      if (wantHero) {
        try { heroBuf = await fs.readFile(conceptHeroPath); } catch { /* not cached — generate after the gate */ }
      }

      const conceptCached = await cachedSegIndices(outDir, '.broll-seg-', scenes.length);
      if (conceptCached.size > 0) console.log(`[Pre-flight] ${conceptCached.size}/${scenes.length} segment(s) cached — pricing ${scenes.length - conceptCached.size} pending shot(s)`);
      const conceptInputs: PreflightInputs = {
        shots: scenes.length - conceptCached.size, segLen, videoProvider: provider, videoModel: model,
        imageProvider: resolveImageGenParams().provider,
        heroNeeded: wantHero && !heroBuf, productShots: 0, maxRegen: 0,
      };
      const conceptEst = estimatePreflight(conceptInputs);
      const conceptSpent = (await costTracker.getSummary()).total;
      console.log(formatPreflight(conceptEst, conceptInputs, conceptSpent));
      assertWithinBudget(conceptSpent, conceptEst, opts.budgetUsd);

      if (heroPrompt && wantHero && !heroBuf) {
        try { await generateImage(heroPrompt, conceptHeroPath, { aspectRatio: '16:9' }); heroBuf = await fs.readFile(conceptHeroPath); }
        catch (e) { console.log(`  [B-roll] hero image failed: ${e instanceof Error ? e.message.slice(0, 90) : String(e)}`); }
      }

      console.log(`[B-roll] ${scenes.length} beats @ ${dims.width}×${dims.height}, concurrency ${concurrency}`);
      const sceneResults = await mapWithConcurrency(scenes, concurrency, async (scene, i): Promise<string | null> => {
        const segOut = path.join(outDir, `.broll-seg-${i}.mp4`);
        try { await fs.access(segOut); return segOut; } catch { /* generate */ }

        const keyPath = path.join(outDir, `.broll-key-${i}.png`);
        let keyframe = keyPath;
        try { await fs.access(keyPath); }
        catch {
          try {
            await generateImage(scene.prompt, keyPath, { aspectRatio: '16:9', referenceImages: scene.product && heroBuf ? [heroBuf] : undefined });
          } catch (e) {
            console.log(`  [B-roll] keyframe ${i} failed, falling back to gradient seed: ${e instanceof Error ? e.message.slice(0, 80) : String(e)}`);
            await ensureSeedImage(seedImg, dims);
            keyframe = seedImg;
          }
        }

        // Crop to 16:9 before animation (image models often emit square frames).
        try {
          const { execa } = await import('execa');
          const keyframe169 = path.join(outDir, `.broll-key169-${i}.jpg`);
          await execa('ffmpeg', ['-y', '-i', keyframe, '-vf', 'crop=iw:trunc(iw*9/16/2)*2', '-q:v', '2', keyframe169], { stdio: 'ignore' });
          keyframe = keyframe169;
        } catch { /* use original keyframe if crop fails */ }

        try {
          await withDoctor((p) => generators.generate(nl, provider, p, segOut, {
            inputImage: keyframe, length: segLen, resolution: dims.veo, aspectRatio: '16:9', audio: false,
            ...(model ? { model } : {}),
            ...(imageInputKey ? { imageInputKey } : {}),
          }), scene.prompt, doctorOpts(nl));
          await logMediaCost(provider, 'broll-video', segOut, model);
          return segOut;
        } catch (e) {
          console.log(`  [B-roll] segment ${i} failed: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`);
          return null;
        }
      });
      for (const r of sceneResults) if (r) segPaths.push(r);
    } else {
      // Legacy generic path: single gradient seed + generic prompts.
      await ensureSeedImage(seedImg, dims);
      const segCount = voDur > 0 ? Math.min(8, Math.max(1, Math.ceil(voDur / segLen))) : 2;
      console.log(`[B-roll] VO ${voDur.toFixed(2)}s → ${segCount}×${segLen}s clips`);

      // No keyframes here (gradient seed) — the projection is video-only.
      const genericCached = await cachedSegIndices(outDir, '.broll-seg-', segCount);
      if (genericCached.size > 0) console.log(`[Pre-flight] ${genericCached.size}/${segCount} segment(s) cached — pricing ${segCount - genericCached.size} pending shot(s)`);
      const genericInputs: PreflightInputs = {
        shots: segCount - genericCached.size, segLen, videoProvider: provider, videoModel: model,
        imageProvider: 'none', heroNeeded: false, productShots: 0, maxRegen: 0,
      };
      const genericEst = estimatePreflight(genericInputs);
      const genericSpent = (await costTracker.getSummary()).total;
      console.log(formatPreflight(genericEst, genericInputs, genericSpent));
      assertWithinBudget(genericSpent, genericEst, opts.budgetUsd);
      for (let i = 0; i < segCount; i++) {
        const segOut = path.join(outDir, `.broll-seg-${i}.mp4`);
        try { await fs.access(segOut); segPaths.push(segOut); continue; } catch { /* generate */ }
        try {
          await withDoctor((p) => generators.generate(nl, provider, p, segOut, {
            inputImage: seedImg, length: segLen, resolution: dims.veo, aspectRatio: '16:9', audio: false,
            ...(model ? { model } : {}),
            ...(imageInputKey ? { imageInputKey } : {}),
          }), GENERIC_PROMPTS[i % GENERIC_PROMPTS.length], doctorOpts(nl));
          await logMediaCost(provider, 'broll-video', segOut, model);
          segPaths.push(segOut);
        } catch (e) {
          console.log(`  [B-roll] segment ${i} failed: ${e instanceof Error ? e.message.slice(0, 100) : String(e)}`);
        }
      }
    }
  }

  if (segPaths.length === 0) throw new Error('[B-roll] no segments produced');
  // Video spend is billed per clip at generation time (logMediaCost in each
  // mode's loop) — billing the phase total here re-billed every CACHED
  // segment on resume/regen runs: the B8 re-roll logged 60s of Veo for 36s
  // ever generated ($9.60 phantom spend) because segPaths includes clips
  // paid for by earlier runs.
  if (segPaths.length === 1) {
    await fs.copyFile(segPaths[0], outputPath);
    console.log(`[B-roll] Single segment → ${outputPath}`);
    return outputPath;
  }
  return rendering.concatVideos(segPaths, outputPath, { width: dims.width, height: dims.height, fps: 30 });
}

const MUSIC_ALIAS: Record<string, music.MusicProvider> = {
  lyria: 'lyria',
  beatoven: 'beatoven',
  elevenlabs: 'elevenlabs-music',
  'elevenlabs-music': 'elevenlabs-music',
  replicate: 'replicate',
};

async function phaseMusic(nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  const gen = opts.musicGenerator ?? 'numpy';
  if (gen === 'numpy') {
    const synth = await synthesizeMusic(path.join(outDir, 'music.wav'));
    await costTracker.log('local', 'music-gen', {}, 0).catch(() => undefined);
    return synth;
  }
  const provider = MUSIC_ALIAS[gen] ?? 'beatoven';
  const outFile = provider === 'beatoven' || provider === 'elevenlabs-music' || provider === 'replicate'
    ? path.join(outDir, 'music.mp3')
    : path.join(outDir, 'music.wav');
  const generated = await music.generate(nl, provider, 'Cinematic background music for a product video', outFile, {
    format: outFile.endsWith('.wav') ? 'wav' : 'mp3',
    mood: 'cinematic',
  });
  await logMediaCost(provider, 'music-gen', outFile);
  return generated;
}

async function phaseRender(_nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  // Remotion is optional — skip cleanly when no remotion/ project exists.
  try { await fs.access('remotion/package.json'); } catch {
    console.log('[Render] No remotion/ project — skipping (b-roll is primary video).');
    return { status: 'skipped', reason: 'No remotion/ project configured' };
  }
  const compositionName = process.env.REMOTION_COMPOSITION ?? 'MainVideo';
  return rendering.renderLocal(compositionName, path.join(outDir, 'render.mp4'));
}

async function phaseAssembly(_nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  const broll = path.join(outDir, 'broll.mp4');
  const voiceover = path.join(outDir, 'voiceover.mp3');
  const musicWav = path.join(outDir, 'music.wav');
  const musicMp3 = path.join(outDir, 'music.mp3');

  let music: string | null = null;
  try { await fs.access(musicWav); music = musicWav; } catch { /* try mp3 */ }
  if (!music) { try { await fs.access(musicMp3); music = musicMp3; } catch { /* none */ } }

  const dims = resolveDims(opts.resolution);
  const finalPath = path.join(outDir, 'final.mp4');
  await rendering.assembleFinal(broll, voiceover, music, finalPath, {
    width: dims.width, height: dims.height, musicGainDb: -18,
  });

  // Brand kit (opt-in via BRAND_LOGO / BRAND_END_CARD): branding is composited
  // deterministically here because the generative path deliberately excludes
  // logos — a finished ad must carry the brand no matter which model made it.
  const kit = rendering.resolveBrandKit();
  if (kit) {
    const branded = path.join(outDir, '.final-branded.mp4');
    await rendering.applyBrandOverlay(finalPath, branded, kit);
    await fs.rename(branded, finalPath);
  }
  return finalPath;
}

async function phaseCaptions(_nl: NeuroLink, opts: PipelineOptions): Promise<unknown> {
  if (opts.dryRun) return { status: 'dry-run' };
  const outDir = opts.outputDir ?? OUTPUT_DIR;
  const srtPath = path.join(outDir, 'captions.srt');
  const voPath = path.join(outDir, 'voiceover.mp3');

  // Prefer the known text (accurate); fall back to STT when unavailable. In
  // narrator mode the spoken words were generated, so prefer narration.txt over
  // the script brief.
  let usedScript = false;
  try {
    const narrationText = await fs.readFile(path.join(outDir, 'narration.txt'), 'utf-8').catch(() => '');
    const script = await readScript(opts.scriptPath).catch(() => '');
    const text = pickCaptionText(narrationText, script);
    const dur = await probeDuration(voPath);
    if (text && dur > 0) {
      await fs.mkdir(outDir, { recursive: true });
      await fs.writeFile(srtPath, scriptToSrt(text, dur));
      console.log(`[Captions] SRT from ${narrationText.trim() ? 'narration' : 'script'} (${srtPath})`);
      usedScript = true;
    }
  } catch { /* fall back to STT */ }

  if (!usedScript) await rendering.generateSrt(voPath, srtPath);

  const captionStyle = (opts.captionStyle ?? process.env.CAPTION_STYLE ?? 'phrase').toLowerCase();
  if (captionStyle !== 'phrase' && captionStyle !== 'karaoke') {
    throw new Error(`[Captions] unknown caption style '${captionStyle}' — use phrase or karaoke`);
  }
  const finalIn = path.join(outDir, 'final.mp4');
  const finalOut = path.join(outDir, 'final_captioned.mp4');
  return captionStyle === 'karaoke'
    ? rendering.burnKaraokeCaptions(finalIn, srtPath, finalOut)
    : rendering.burnCaptions(finalIn, srtPath, finalOut);
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log(`Director Pipeline — TypeScript Primary

Usage: tsx src/pipeline/runner.ts [options]

Options:
  --phases 1,2,3       Run specific phases (default: all)
  --script PATH        Script file for voiceover
  --video PATH         Existing video for scoring
  --output DIR         Output directory
  --provider NAME      TTS: elevenlabs|openai|fish|edgetts
  --voice NAME         TTS voice override (e.g. OpenAI onyx)
  --video-gen NAME     Video: kling|runway|veo|wan-2.1|hailuo-fast|wan-2.7|kling-replicate|kling-3 (kling-3 = Kling 3.0 pro via Replicate, $0.224/s — the quality route; kling-replicate = v2.1, $0.05/s — the cheap draft)
  --music-gen NAME     Music: lyria|beatoven|elevenlabs|numpy
  --resolution RES     Output resolution: 1080p (default) | 720p
  --broll-mode MODE    B-roll: director (default) | concept | generic | stock ($0-API real footage via PEXELS_API_KEY, queries derived from the script) | cards ($0 typography from the script — the card text IS the visual, so consider skipping the caption phase: --phases 1,3,4,6)
  --broll-tier TIER    B-roll spend tier: hero (default — configured generator) | draft (cheap iteration: BROLL_DRAFT_GENERATOR, optional BROLL_DRAFT_MODEL; ~10x cheaper per second on Wan/Kling-class models)
  --caption-style S    Captions: phrase (default) | karaoke (word-level ASS \\k highlight sweep; needs libass, degrades to phrase without it)
  --avatar-source PATH Avatar source image for D-ID/MuseTalk
  --avatar-provider    Avatar: did|heygen|musetalk
  --avatar-id ID       Provider avatar id (required by HeyGen; or HEYGEN_AVATAR_ID)
  --scoring MODE       Scoring: single (default) | multi-judge (consensus panel)
  --reference PATH     Baseline video for the VMAF regression gate (or REGRESSION_REFERENCE env)
  --budget USD         Whole-run spend cap — abort before b-roll generation if the pre-flight projection would exceed it (or BUDGET_USD env); 0 = no cap; anything but a plain amount such as 5 or 5.50 is an error
  --narration MODE     Voiceover: script (default — file + TTS) | narrator (model writes narration + TTS)
  --regen-shot N[,M]   Re-roll specific b-roll shots: clears their cached keyframe+segment, re-runs b-roll/assembly/captions; upstream phases stay cached (pair with --phases 3,6,7 for the fastest loop)
  --variants T1,T2     One pipeline run per b-roll tier into <output>-<tier>; exactly two variants auto-compare through the product-aware judge into <output>-variants-compare.json
  --formats LIST       Extra output aspect ratios, comma-separated: 16:9 (default, no extra work) | 9:16 | 1:1 — post-render center-crop re-encodes of the finished captioned cut; generation itself stays 16:9
  --skip-scoring       Skip post-pipeline AI scoring
  --dry-run            Print plan without executing
  (env) VIDEO_SCORE_SAMPLES=N  average N dev-scorer draws for the verdict (default 3 — the score is noisy; set 1 for fast iteration)
  (env) BROLL_CONCURRENCY=N  parallel b-roll scenes (default 3)
  (env) VIDEO_SUBMIT_INTERVAL_MS=N  space paid video submits N ms apart (rate-limited accounts, e.g. 12000; rate-limit backoff is always on)
  (env) BRAND_LOGO=path.png  composite a logo bug onto the final cut (deterministic — survives any b-roll model)
  (env) BRAND_LOGO_CORNER=top-right|top-left|bottom-right|bottom-left (default top-right) · BRAND_LOGO_WIDTH=0.12 (fraction of frame width)
  (env) BRAND_END_CARD=path.png  full-frame end-card held over the tail · BRAND_END_CARD_SECONDS=2`);
    process.exit(0);
  }

  const opts: PipelineOptions = {};
  let budgetRaw: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--phases') opts.phases = args[++i].split(',').map(Number);
    if (args[i] === '--script') opts.scriptPath = args[++i];
    if (args[i] === '--video') opts.videoPath = args[++i];
    if (args[i] === '--output') opts.outputDir = args[++i];
    if (args[i] === '--provider') opts.provider = args[++i];
    if (args[i] === '--voice') opts.voice = args[++i];
    if (args[i] === '--resolution') opts.resolution = args[++i];
    if (args[i] === '--video-gen') opts.videoGenerator = args[++i];
    if (args[i] === '--broll-mode') opts.brollMode = args[++i];
    if (args[i] === '--broll-tier') opts.brollTier = args[++i];
    if (args[i] === '--caption-style') opts.captionStyle = args[++i];
    if (args[i] === '--music-gen') opts.musicGenerator = args[++i];
    if (args[i] === '--avatar-source') opts.avatarSource = args[++i];
    if (args[i] === '--avatar-provider') opts.avatarProvider = args[++i];
    if (args[i] === '--avatar-id') opts.avatarId = args[++i];
    if (args[i] === '--scoring') opts.scoringMode = args[++i];
    if (args[i] === '--reference') opts.regressionReference = args[++i];
    if (args[i] === '--budget') budgetRaw = args[++i] ?? '';
    // Unsupported spelling: kept so that it errors instead of running uncapped.
    if (args[i]?.startsWith('--budget=')) budgetRaw = args[i];
    if (args[i] === '--narration') opts.narrationMode = args[++i];
    if (args[i] === '--regen-shot') opts.regenShots = parseShotList(args[++i]);
    if (args[i] === '--variants') opts.variants = parseVariants(args[++i]);
    if (args[i] === '--formats') opts.formats = parseFormats(args[++i]);
    if (args[i] === '--skip-scoring') opts.skipScoring = true;
    if (args[i] === '--dry-run') opts.dryRun = true;
  }

  opts.budgetUsd = resolveBudgetUsd(budgetRaw, process.env.BUDGET_USD);

  if (opts.variants) {
    const { variants, ...base } = opts;
    void (async () => {
      const baseOut = base.outputDir ?? OUTPUT_DIR;
      // runPipeline pins STATE_DIR_OVERRIDE to its run's output dir (??=), so
      // it must be reset between variant runs or every variant after the first
      // would silently share the first one's state — the #68 bleed, in-process.
      const initialOverride = process.env.STATE_DIR_OVERRIDE;
      const finals: string[] = [];
      for (const tier of variants) {
        if (initialOverride === undefined) delete process.env.STATE_DIR_OVERRIDE;
        else process.env.STATE_DIR_OVERRIDE = initialOverride;
        const outputDir = `${baseOut}-${tier}`;
        console.log(`\n=== Variant ${finals.length + 1}/${variants.length}: ${tier} → ${outputDir} ===`);
        await runPipeline({ ...base, brollTier: tier, outputDir });
        finals.push(path.join(outputDir, 'final_captioned.mp4'));
      }
      if (variants.length !== 2) return;
      const [a, b] = finals;
      if (a === undefined || b === undefined) return;
      try { await fs.access(a); await fs.access(b); } catch {
        console.warn('[Variants] compare skipped — a variant produced no final_captioned.mp4');
        return;
      }
      console.log(`\n=== Variants compare: ${variants[0]} (A) vs ${variants[1]} (B) ===`);
      const { runVideoComparatorAgent } = await import('../agents/video-comparator.ts');
      const script = await readScript(base.scriptPath).catch(() => '');
      const nl = new NeuroLink();
      try {
        const cmp = await runVideoComparatorAgent(nl, a, b, script ? { productContext: script } : {});
        if (cmp) {
          const cmpPath = `${baseOut}-variants-compare.json`;
          await fs.writeFile(cmpPath, JSON.stringify({ variants, a, b, comparison: cmp }, null, 2));
          console.log(`[Variants] verdict: ${cmp.winner} (confidence ${cmp.confidence}) → ${cmpPath}`);
        }
      } finally {
        await nl.shutdown();
      }
    })().catch(console.error);
  } else {
    runPipeline(opts).catch(console.error);
  }
}
