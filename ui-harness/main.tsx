import { createRoot } from "react-dom/client";
import "../src/app/globals.css";
import "./fonts.css";
import { SignalDetailPanel } from "@/ee/features/signals/components/signal-detail-panel";
import { SignalStatusControl } from "@/ee/features/signals/components/signal-status-control";

// One realistic signal, at two moments of the rollout story in rollout-demo.mts.
const HOUR = 3_600_000;
const now = Date.now();
const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();
const V142 = "a3f9c21e8b7d6054f1e2d3c4b5a69788f0e1d2c3";
const V144 = "c58b0e4a1f2e3d4c5b6a79880f1e2d3c4b5a6978";

const scene = new URLSearchParams(location.search).get("scene") ?? "resolved";
const afterRegression = scene === "regressed";

const hits = [
  ...(afterRegression
    ? [
        { n: 9, h: 0.2, ref: V144, name: "checkout.pay" },
        { n: 8, h: 0.25, ref: V144, name: "checkout.pay" },
      ]
    : []),
  { n: 7, h: 3.1, ref: V142, name: "checkout.pay" },
  { n: 6, h: 3.15, ref: V142, name: "checkout.refund" },
  { n: 5, h: 3.2, ref: V142, name: "checkout.pay" },
  { n: 4, h: 3.25, ref: V142, name: "checkout.pay" },
  { n: 3, h: 3.4, ref: V142, name: "checkout.pay" },
].map((x) => ({
  runId: `run-${x.n}`,
  traceId: `trace-${x.n}`,
  findingId: `finding-${x.n}`,
  seenAt: at(x.h),
  traceStartTime: at(x.h),
  gitRef: x.ref,
  name: x.name,
}));

const hourly = [0, 3, 4, 0, 0, afterRegression ? 2 : 0];
(window as any).__traces = new Map(
  hits.map((h, i) => [
    h.traceId,
    {
      trace_id: h.traceId,
      name: h.name,
      trace_start_time: h.traceStartTime,
      error_count: 1,
      total_cost: 0.0042 + i * 0.0003,
      duration_ms: 8200 + i * 410,
    },
  ]),
);
(window as any).__detail = {
  merged: false,
  grouping: true,
  signal: {
    id: "sig_7Qk2pay",
    detectorId: "det-tools",
    detectorName: "Tool failures",
    source: { kind: "detector" },
    title: "Payment tool times out and the agent reports success",
    status: afterRegression ? "open" : "resolved",
    hitCount: afterRegression ? 9 : 7,
    firstSeenAt: at(5),
    lastSeenAt: afterRegression ? at(0.2) : at(3.1),
    createTime: at(5),
    criteriaCovers:
      "The payment tool call times out, and the agent tells the user the payment went through.",
    criteriaExcludes: "Timeouts the agent reports to the user as failures.",
    criteriaValidated: true,
    reopenSeq: afterRegression ? 1 : 0,
    rca: { currentState: null, canonicalFindingId: null },
    canonicalRca: null,
    rcaHistory: [],
    resolvedRefs: afterRegression ? [] : [V142],
  },
  hits,
  window: { from: at(6), to: at(0), granularity: "hour" },
  hitSeries: hourly.map((n, i) => ({
    bucket: new Date(now - (6 - i) * HOUR).toISOString().slice(0, 13) + ":00",
    hits: n,
    unaffected: 380 + ((i * 37) % 90),
  })),
  statusEvents: [],
  versions: afterRegression
    ? [
        { gitRef: V144, hits: 2, firstSeenAt: at(0.25), lastSeenAt: at(0.2) },
        { gitRef: V142, hits: 7, firstSeenAt: at(5), lastSeenAt: at(3.1) },
      ]
    : [{ gitRef: V142, hits: 7, firstSeenAt: at(5), lastSeenAt: at(3.1) }],
};

function App() {
  if (scene === "dialog" || scene === "dialog-branch") {
    return (
      <div className="p-6">
        <SignalStatusControl
          projectId="checkout"
          signalId="sig_7Qk2pay"
          title="Payment tool times out and the agent reports success"
          status="open"
          versionRefs={scene === "dialog" ? [V142] : [V142, "main"]}
        />
      </div>
    );
  }
  return (
    <div style={{ height: "100vh" }}>
      <SignalDetailPanel
        projectId="checkout"
        signalId="sig_7Qk2pay"
        onClose={() => {}}
        onNavigate={() => {}}
        canNavigateUp
        canNavigateDown
        onOpenTrace={() => {}}
        range={{}}
        rangePicker={<span className="text-[12px] text-muted-foreground">Past 6 hours</span>}
        tracesHref="#traces"
        versionTracesHref={(ref) => `#traces?git_ref=${ref}`}
        fullscreen={false}
        onToggleFullscreen={() => {}}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
