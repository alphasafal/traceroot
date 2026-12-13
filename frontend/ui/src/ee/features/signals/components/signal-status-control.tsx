"use client";

import { useState } from "react";
import {
  DISMISS_REASONS,
  RESOLVE_REASONS,
  SIGNAL_NOTE_MAX_LENGTH,
  SIGNAL_STATUSES,
  isVersionRef,
  type ResolveMode,
  type SignalStatus,
} from "@traceroot/core/signals";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useSetSignalStatus } from "../hooks";

export const STATUS_LABELS: Record<SignalStatus, string> = {
  open: "Open",
  resolved: "Resolved",
  dismissed: "Dismissed",
};

const REASON_LABELS: Record<string, string> = {
  fixed_elsewhere: "Fixed outside traceroot",
  fixed_by_pr: "PR was merged",
  already_fixed_before: "Already fixed before this signal",
  unclear: "Signal is unclear",
  rca_wrong: "Analysis is incorrect",
  grouped_wrong: "Traces grouped incorrectly",
  expected_behavior: "Expected behavior",
  duplicate: "Duplicate signal",
  already_fixed: "Already fixed",
  low_impact: "Low impact",
  other: "Other",
};

const CLOSE_COPY = {
  resolved: {
    title: "Resolve signal",
    hint: "Save what fixed it. You can reopen it later.",
    notePlaceholder: "Link to the pull request or commit, or describe what fixed it.",
    submit: "Resolve",
    reasons: RESOLVE_REASONS,
  },
  dismissed: {
    title: "Dismiss signal",
    hint: "Save why this signal needs no action. You can reopen it later.",
    notePlaceholder: "What makes this signal incorrect or not worth acting on?",
    submit: "Dismiss & remember",
    reasons: DISMISS_REASONS,
  },
} as const;

/** Most refs named in a sentence; the rest are counted. */
const REFS_SHOWN = 3;

/**
 * "a1b2c3d, b2c3d4e and 4 more", with each ref in code type. `partial` marks a
 * list that may stop short of all the refs, so the rest are not counted.
 */
function RefList({ refs, partial = false }: { refs: string[]; partial?: boolean }) {
  const shown = refs.slice(0, REFS_SHOWN);
  const more = refs.length - shown.length;
  // A partial list that reached the read limit may stop short: its rest cannot be counted.
  const uncounted = partial && refs.length >= VERSIONS_SHOWN;
  return (
    <>
      {shown.map((ref, i) => (
        <span key={ref}>
          {i > 0 && (i === shown.length - 1 && more === 0 ? " and " : ", ")}
          <code className="font-mono text-[12px]">{shortRef(ref)}</code>
        </span>
      ))}
      {uncounted ? " and the other versions it has hit" : more > 0 && ` and ${more} more`}
    </>
  );
}

/** Versions the panel reads per signal (core's signalVersions limit): a full list may be longer. */
const VERSIONS_SHOWN = 20;

/** A commit SHA is shown as its first 7 characters, as git does; a tag as is. */
export function shortRef(ref: string): string {
  return /^[0-9a-f]{40,64}$/i.test(ref) ? ref.slice(0, 7) : ref;
}

/**
 * Why "only a new version reopens it" cannot be chosen, or null when it can.
 * The server decides on all of the signal's refs; this reads the ones the panel shows.
 */
function nextVersionBlocker(versionRefs: string[]): string | null {
  if (versionRefs.length === 0) {
    return "Needs traces that report a git ref (the commit SHA or release tag they ran).";
  }
  const moving = versionRefs.filter((ref) => !isVersionRef(ref));
  if (moving.length > 0) {
    return `${moving.slice(0, REFS_SHOWN).join(", ")} ${moving.length === 1 ? "is a branch name, not a version" : "are branch names, not versions"}: send commit SHAs or release tags.`;
  }
  return null;
}

/**
 * The signal's status as a dropdown. Reopening applies at once; resolving and
 * dismissing ask for a reason (and a note, required for "Other") first.
 * Resolving also asks what reopens it: any new trace with the problem, or only
 * a new version's traces, so a rollout's old pods do not reopen it.
 */
export function SignalStatusControl({
  projectId,
  signalId,
  title,
  status,
  versionRefs = [],
  resolvedRefs = [],
}: {
  projectId: string;
  signalId: string;
  /** The signal's title, repeated in the dialog. */
  title: string;
  status: SignalStatus;
  /** The code versions the signal's hits came from, the most recently hit first. */
  versionRefs?: string[];
  /** The versions whose hits do not reopen it, when it was resolved in the next version. */
  resolvedRefs?: string[];
}) {
  const mutation = useSetSignalStatus(projectId, signalId);
  // The target status, and the status seen when the dialog opened: the save
  // sends the latter, so a change made meanwhile gets the server's conflict.
  const [closing, setClosing] = useState<{
    to: "resolved" | "dismissed";
    from: SignalStatus;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<ResolveMode>("time");
  const blocker = nextVersionBlocker(versionRefs);

  const reset = () => {
    setClosing(null);
    setReason("");
    setNote("");
    setMode("time");
    mutation.reset();
  };

  const onPick = (next: string) => {
    if (next === status) return;
    mutation.reset();
    if (next === "open") {
      mutation.mutate({ change: { status: "open" }, expectedStatus: status });
    } else {
      setClosing({ to: next as "resolved" | "dismissed", from: status });
    }
  };

  const noteRequired = reason === "other";
  const canSubmit = !!reason && (!noteRequired || note.trim().length > 0) && !mutation.isPending;
  const copy = closing ? CLOSE_COPY[closing.to] : null;

  return (
    <>
      <Select value={status} onValueChange={onPick} disabled={mutation.isPending}>
        <SelectTrigger className="h-8 w-[160px] text-[13px]" aria-label="Signal status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SIGNAL_STATUSES.map((s) => (
            <SelectItem key={s} value={s} className="text-[13px]">
              {STATUS_LABELS[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!closing && mutation.error && (
        <span className="ml-2 text-[12px] text-destructive">{mutation.error.message}</span>
      )}
      {status === "resolved" && resolvedRefs.length > 0 && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          Resolved in the next version: hits from <RefList refs={resolvedRefs} /> do not reopen it.
        </p>
      )}

      <Dialog open={!!closing} onOpenChange={(open) => !open && !mutation.isPending && reset()}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{copy?.title}</DialogTitle>
            <DialogDescription className="space-y-1 text-[13px]">
              <span className="block text-foreground">{title}</span>
              <span className="block">{copy?.hint}</span>
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 space-y-4">
            <div className="space-y-1.5">
              <p className="text-[13px] font-medium">
                Reason <span className="font-normal text-muted-foreground">(required)</span>
              </p>
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger aria-label="Reason">
                  <SelectValue placeholder="Select a reason" />
                </SelectTrigger>
                <SelectContent>
                  {copy?.reasons.map((r) => (
                    <SelectItem key={r} value={r} className="text-[13px]">
                      {REASON_LABELS[r] ?? r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {closing?.to === "resolved" && (
              <fieldset className="space-y-1.5">
                <legend className="text-[13px] font-medium">Reopen it when</legend>
                <label className="flex items-start gap-2 text-[13px]">
                  <input
                    type="radio"
                    name="resolve-mode"
                    value="time"
                    checked={mode === "time"}
                    onChange={() => setMode("time")}
                    className="mt-[3px]"
                  />
                  <span>
                    Any new trace has this problem
                    <span className="block text-[12px] text-muted-foreground">
                      Traces that started before now never reopen it.
                    </span>
                  </span>
                </label>
                <label
                  className={cn(
                    "flex items-start gap-2 text-[13px]",
                    blocker && "cursor-not-allowed opacity-60",
                  )}
                >
                  <input
                    type="radio"
                    name="resolve-mode"
                    value="next_version"
                    checked={mode === "next_version"}
                    onChange={() => setMode("next_version")}
                    disabled={!!blocker}
                    className="mt-[3px]"
                  />
                  <span>
                    A new version has this problem
                    <span className="block text-[12px] text-muted-foreground">
                      {blocker ?? (
                        <>
                          Hits from <RefList refs={versionRefs} partial /> are ignored, so servers
                          still running the old code during a rollout do not reopen it.
                        </>
                      )}
                    </span>
                  </span>
                </label>
              </fieldset>
            )}
            <div className="space-y-1.5">
              <p className="text-[13px] font-medium">
                Note{" "}
                <span className="font-normal text-muted-foreground">
                  {noteRequired ? "(required)" : "(optional)"}
                </span>
              </p>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={SIGNAL_NOTE_MAX_LENGTH}
                rows={3}
                placeholder={copy?.notePlaceholder}
                aria-label={closing?.to === "resolved" ? "Resolution note" : "Dismissal note"}
                className="resize-vertical w-full rounded-md border border-input bg-background px-3 py-2 text-[13px] leading-relaxed focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <p className="text-right text-[12px] tabular-nums text-muted-foreground">
                {note.length.toLocaleString()} / {SIGNAL_NOTE_MAX_LENGTH.toLocaleString()}
              </p>
            </div>
            {mutation.error && (
              <p className="text-[12px] text-destructive">{mutation.error.message}</p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={reset}
                disabled={mutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canSubmit}
                onClick={() =>
                  closing &&
                  mutation.mutate(
                    {
                      change: {
                        status: closing.to,
                        reason,
                        note: note.trim() || null,
                        ...(closing.to === "resolved" && mode === "next_version" ? { mode } : {}),
                      },
                      expectedStatus: closing.from,
                    },
                    { onSuccess: reset },
                  )
                }
              >
                {mutation.isPending ? "Saving..." : copy?.submit}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
