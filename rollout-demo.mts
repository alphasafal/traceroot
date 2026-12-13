/**
 * Rollout demo for version-aware signals.
 *
 * Plays one realistic day through the real decision code of the branch: the
 * worker's applyAssignment (where a hit attaches to a signal and may reopen it),
 * core's setSignalStatus (the resolve a person makes) and the digest renderer.
 * Only the database is replaced, by an in-memory store that answers the same
 * Prisma calls, so the outcome is exactly what production would decide.
 *
 * The day is run twice: resolving the usual way (time) and "in the next version".
 *
 *   npx tsx rollout-demo.mts /path/to/traceroot [--json out.json]
 *
 * Run it from the repo's frontend/worker folder so its dependencies resolve:
 *   cd /path/to/traceroot/frontend/worker && npx tsx /path/to/rollout-demo.mts ../..
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repo = resolve(process.argv[2] ?? "../..");
const jsonOut = process.argv.includes("--json")
  ? process.argv[process.argv.indexOf("--json") + 1]
  : null;
const load = (rel: string) => import(pathToFileURL(resolve(repo, rel)).href);

const { applyAssignment } = await load("frontend/worker/src/ee/signals/write.ts");
const { buildSignalDigestEmail } = await load("frontend/worker/src/ee/signals/digest-render.ts");
const { setSignalStatus } = await load("frontend/packages/core/src/ee/signals/status.ts");

// ── the in-memory store ────────────────────────────────────────────────────

type Row = Record<string, any>;

function store() {
  const signals = new Map<string, Row>();
  const hits: Row[] = [];
  const events: Row[] = [];
  let seq = 0;
  // Prisma's update operators the code under test uses.
  const apply = (row: Row, data: Row) => {
    for (const [k, v] of Object.entries(data)) {
      row[k] = v && typeof v === "object" && "increment" in v ? row[k] + v.increment : v;
    }
    return row;
  };
  const tx = {
    $executeRaw: async () => 1, // the partition lock: one writer here anyway
    signal: {
      findFirst: async ({ where }: Row) =>
        [...signals.values()].find(
          (s) => s.id === where.id && (!where.projectId || s.projectId === where.projectId),
        ) ?? null,
      findUnique: async ({ where }: Row) => signals.get(where.id) ?? null,
      findUniqueOrThrow: async ({ where }: Row) => {
        const s = signals.get(where.id);
        if (!s) throw new Error("not found");
        return { ...s };
      },
      update: async ({ where, data }: Row) => ({ ...apply(signals.get(where.id)!, data) }),
    },
    signalHit: {
      findUnique: async ({ where }: Row) => hits.find((h) => h.runId === where.runId) ?? null,
      create: async ({ data }: Row) => {
        hits.push({ ...data });
        return { assignedAt: data.assignedAt };
      },
      update: async ({ where, data }: Row) => apply(hits.find((h) => h.runId === where.runId)!, data),
      // setSignalStatus: distinct non-null refs of the signal's hits.
      findMany: async ({ where }: Row) => [
        ...new Set(
          hits.filter((h) => h.signalId === where.signalId && h.gitRef !== null).map((h) => h.gitRef),
        ),
      ].map((gitRef) => ({ gitRef })),
    },
    signalStatusEvent: {
      create: async ({ data }: Row) => {
        events.push({ ...data, createTime: data.createTime ?? clock.now, seq: seq++ });
        return data;
      },
    },
  };
  const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
  return { db, signals, hits, events };
}

// The scenario's clock. The code under test stamps times with `new Date()` (a
// resolve's resolvedAt), so both `new Date()` and `Date.now()` read this clock.
const RealDate = Date;
const clock = { now: new RealDate() };
class ScenarioDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(clock.now.getTime());
    else super(...(args as [number]));
  }
  static now() {
    return clock.now.getTime();
  }
}
globalThis.Date = ScenarioDate as DateConstructor;

// ── the scenario ───────────────────────────────────────────────────────────

const day = (hhmm: string) => new Date(`2026-12-10T${hhmm}:00Z`);
const V142 = "a3f9c21e8b7d6054f1e2d3c4b5a69788f0e1d2c3"; // has the bug
const V143 = "7d01e5b94c3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e"; // the fix
const V144 = "c58b0e4a1f2e3d4c5b6a79880f1e2d3c4b5a6978"; // ships a regression
const short = (ref: string | null) => (ref ? ref.slice(0, 7) : "-");

interface Step {
  at: string;
  /** A trace that hit the detector: when it started and what code it ran. */
  hit?: { start: string; ref: string; pod: string };
  /** A person resolving the signal. */
  resolve?: true;
  note: string;
}

/** Hits from v1.4.2 all morning, the fix rolls out from 10:00, a regression ships at 13:00. */
const STEPS: Step[] = [
  { at: "09:12", hit: { start: "09:12", ref: V142, pod: "api-1" }, note: "bug in v1.4.2" },
  { at: "09:31", hit: { start: "09:31", ref: V142, pod: "api-4" }, note: "bug in v1.4.2" },
  { at: "09:47", hit: { start: "09:46", ref: V142, pod: "api-2" }, note: "bug in v1.4.2" },
  { at: "10:00", resolve: true, note: "fix merged, v1.4.3 starts rolling out; engineer resolves" },
  { at: "10:02", hit: { start: "10:01", ref: V142, pod: "api-5" }, note: "old pod, rollout 1/6" },
  { at: "10:04", hit: { start: "10:04", ref: V142, pod: "api-3" }, note: "old pod, rollout 2/6" },
  { at: "10:07", hit: { start: "10:06", ref: V142, pod: "api-6" }, note: "old pod, rollout 4/6" },
  { at: "10:09", hit: { start: "10:09", ref: V142, pod: "api-6" }, note: "last old pod draining" },
  // 10:10 rollout done; v1.4.3 serves everything and never hits.
  { at: "13:04", hit: { start: "13:03", ref: V144, pod: "api-2" }, note: "v1.4.4 regression" },
  { at: "13:06", hit: { start: "13:06", ref: V144, pod: "api-1" }, note: "v1.4.4 regression" },
];

/** When the resolve is "time", someone notices the false reopen and resolves again. */
const RE_RESOLVE_AT = "10:25";

type Mode = "time" | "next_version";

async function play(mode: Mode) {
  const { db, signals, events } = store();
  signals.set("sig-pay", {
    id: "sig-pay",
    projectId: "checkout",
    detectorId: "tool-failures",
    title: "Payment tool times out and the agent reports success",
    status: "open",
    resolvedAt: null,
    resolvedRefs: [],
    reopenSeq: 0,
    hitCount: 0,
    firstSeenAt: day("09:12"),
    lastSeenAt: day("09:12"),
    mergedIntoId: null,
  });
  const timeline: Row[] = [];
  const resolveNow = async (at: string, who: string) => {
    clock.now = day(at);
    return setSignalStatus(db, {
      projectId: "checkout",
      signalId: "sig-pay",
      actorUserId: who,
      change: {
        status: "resolved",
        reason: "fixed_by_pr",
        note: "Fixed in #412 (v1.4.3)",
        ...(mode === "next_version" ? { mode } : {}),
      },
    });
  };

  let n = 0;
  let reResolved = false;
  // The hit count each reopening's digest would carry: read after the hit's transaction.
  const reopenHitCounts: number[] = [];
  for (const step of STEPS) {
    // In time mode, a person resolves again after the false reopen.
    if (mode === "time" && !reResolved && step.at > RE_RESOLVE_AT && signals.get("sig-pay")!.status === "open" && signals.get("sig-pay")!.reopenSeq > 0) {
      await resolveNow(RE_RESOLVE_AT, "engineer");
      reResolved = true;
      timeline.push({ at: RE_RESOLVE_AT, kind: "manual", note: "on-call checks, finds old pods, resolves again", status: "resolved", resolvedRefs: [] });
    }
    if (step.resolve) {
      const r = await resolveNow(step.at, "engineer");
      const s = signals.get("sig-pay")!;
      timeline.push({ at: step.at, kind: "resolve", note: step.note, status: s.status, resolvedRefs: s.resolvedRefs, ok: r.ok });
      continue;
    }
    const h = step.hit!;
    clock.now = day(step.at);
    const result = await applyAssignment(
      db,
      {
        runId: `run-${++n}`,
        projectId: "checkout",
        detectorId: "tool-failures",
        traceId: `trace-${n}`,
        findingId: `finding-${n}`,
        seenAt: day(step.at),
        traceStartTime: day(h.start),
        gitRef: h.ref,
        summary: "",
        data: {},
        groupKey: null,
      },
      { kind: "attach", signalId: "sig-pay", score: 0.93, criteriaVersion: 1 },
      { rca: false, now: day(step.at).getTime() },
    );
    const s = signals.get("sig-pay")!;
    if (result.outcome === "reopened") reopenHitCounts.push(s.hitCount);
    timeline.push({
      at: step.at,
      kind: "hit",
      ref: short(h.ref),
      pod: h.pod,
      note: step.note,
      outcome: result.outcome,
      status: s.status,
    });
  }

  // What the team would be told about each reopening, by the real digest renderer.
  const reopens = events.filter((e) => e.reason === "new_hit");
  const s = signals.get("sig-pay")!;
  const digests = reopens.map((e, i) => {
    const email = buildSignalDigestEmail({
      projectId: "checkout",
      projectName: "checkout-agent",
      items: [
        {
          signalId: s.id,
          title: s.title,
          detectorId: s.detectorId,
          detectorName: "Tool failures",
          kind: "reopened",
          hitCount: reopenHitCounts[i],
          summary: "",
          ...(e.gitRef ? { reopenedRef: e.gitRef } : {}),
        },
      ],
    });
    return {
      at: e.createTime.toISOString().slice(11, 16),
      line: email.text.split("\n").find((l: string) => l.startsWith("- "))!,
      falseAlarm: e.gitRef === V142,
    };
  });
  return {
    mode,
    timeline,
    reopens: reopens.length,
    falseReopens: reopens.filter((e) => e.gitRef === V142).length,
    manualResolves: timeline.filter((t) => t.kind === "resolve" || t.kind === "manual").length,
    finalStatus: s.status,
    digests,
  };
}

// The guard: a branch name cannot tell an old build from a new one, so it is refused.
async function guard() {
  const { db, signals, hits } = store();
  signals.set("sig-x", { id: "sig-x", projectId: "checkout", detectorId: "d", status: "open", resolvedAt: null, resolvedRefs: [], reopenSeq: 0, mergedIntoId: null });
  hits.push({ runId: "r", signalId: "sig-x", gitRef: "main" });
  const { nextVersionRefusal } = await load("frontend/packages/core/src/ee/signals/status.ts");
  const r = await setSignalStatus(db, {
    projectId: "checkout",
    signalId: "sig-x",
    actorUserId: "engineer",
    change: { status: "resolved", reason: "fixed_by_pr", note: null, mode: "next_version" },
  });
  return { result: r, message: r.ok ? null : nextVersionRefusal(r), statusAfter: signals.get("sig-x")!.status };
}

// ── report ─────────────────────────────────────────────────────────────────

const before = await play("time");
const after = await play("next_version");
const refused = await guard();

const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
for (const run of [before, after]) {
  console.log(`\n=== Resolve mode: ${run.mode === "time" ? "time (today)" : "next_version (new)"} ===`);
  for (const t of run.timeline) {
    const what =
      t.kind === "hit"
        ? `hit  ${t.ref} on ${pad(t.pod, 6)} → ${pad(t.outcome, 9)}`
        : `${pad(t.kind === "manual" ? "resolve again" : "resolve", 32)}`;
    console.log(`${t.at}  ${pad(what, 40)} status=${pad(t.status, 9)} ${t.note}`);
  }
  console.log(`  reopenings: ${run.reopens} (${run.falseReopens} false alarm${run.falseReopens === 1 ? "" : "s"}), resolves by a person: ${run.manualResolves}`);
  for (const d of run.digests) console.log(`  digest ${d.at}: ${d.line}${d.falseAlarm ? "   ← false alarm" : ""}`);
}
console.log(`\n=== Guard ===\n${JSON.stringify(refused.result)}\n${refused.message}\nstatus after: ${refused.statusAfter}`);

if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify({ before, after, guard: refused }, null, 2));
  console.log(`\nwrote ${jsonOut}`);
}
