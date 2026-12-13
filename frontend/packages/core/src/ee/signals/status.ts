import type { Prisma, PrismaClient, Signal } from "@prisma/client";
import { z } from "zod";
import {
  DISMISS_REASONS,
  RESOLVE_MODES,
  RESOLVE_REASONS,
  SIGNAL_NOTE_MAX_LENGTH,
  SYSTEM_ACTOR,
  SYSTEM_REOPEN_REASON,
  type SignalStatus,
} from "./constants.ts";
import { lockSignalPartition } from "./partition-lock.ts";

// A blank note is no note; a note is stored trimmed.
const note = z
  .string()
  .trim()
  .max(SIGNAL_NOTE_MAX_LENGTH)
  .nullish()
  .transform((v) => (v ? v : null));

/**
 * A user's status change. Resolving and dismissing take a reason, and a note
 * when the reason is "other"; reopening takes no reason and an optional note.
 */
export const signalStatusChangeSchema = z
  .discriminatedUnion("status", [
    z.object({
      status: z.literal("resolved"),
      reason: z.enum(RESOLVE_REASONS),
      note,
      mode: z.enum(RESOLVE_MODES).optional(),
    }),
    z.object({ status: z.literal("dismissed"), reason: z.enum(DISMISS_REASONS), note }),
    z.object({ status: z.literal("open"), note }),
  ])
  .refine((c) => !("reason" in c) || c.reason !== "other" || c.note !== null, {
    message: 'a note is required when the reason is "other"',
    path: ["note"],
  });

export type SignalStatusChange = z.output<typeof signalStatusChangeSchema>;

export type SetSignalStatusResult =
  | {
      ok: true;
      changed: boolean;
      status: SignalStatus;
      signal: Pick<
        Signal,
        | "id"
        | "projectId"
        | "detectorId"
        | "title"
        | "status"
        | "resolvedAt"
        | "resolvedRefs"
        | "reopenSeq"
      >;
    }
  | { ok: false; code: "not_found" }
  // "next_version" needs hits that carry a ref, and refs that name one version each.
  | { ok: false; code: "no_versions" }
  | { ok: false; code: "refs_not_versions"; refs: string[] }
  | { ok: false; code: "merged"; mergedIntoId: string }
  | { ok: false; code: "conflict"; status: SignalStatus };

/**
 * Apply a user's status change and record it in signal_status_events in the same
 * transaction, under the partition lock, so it cannot interleave with an
 * automatic reopen.
 *
 * `expectedStatus` is the status the user saw when they opened the dialog. If
 * someone (or a new hit) changed it since, nothing is written and the caller
 * gets `conflict` with the current status. Setting the status the signal already
 * has writes nothing and reports `changed: false`.
 */
export async function setSignalStatus(
  db: Pick<PrismaClient, "$transaction">,
  params: {
    projectId: string;
    signalId: string;
    actorUserId: string;
    change: SignalStatusChange;
    expectedStatus?: SignalStatus;
  },
): Promise<SetSignalStatusResult> {
  const { projectId, signalId, actorUserId, change, expectedStatus } = params;
  return db.$transaction(async (tx) => {
    const found = await tx.signal.findFirst({
      where: { id: signalId, projectId },
      select: { detectorId: true },
    });
    if (!found) return { ok: false, code: "not_found" };
    await lockSignalPartition(tx, projectId, found.detectorId);

    // Re-read under the lock: this is the state the write is decided on.
    const current = await tx.signal.findUniqueOrThrow({
      where: { id: signalId },
      select: {
        id: true,
        projectId: true,
        detectorId: true,
        title: true,
        status: true,
        resolvedAt: true,
        resolvedRefs: true,
        reopenSeq: true,
        mergedIntoId: true,
      },
    });
    const status = current.status as SignalStatus;
    if (current.mergedIntoId)
      return { ok: false, code: "merged", mergedIntoId: current.mergedIntoId };
    if (expectedStatus !== undefined && status !== expectedStatus) {
      return { ok: false, code: "conflict", status };
    }
    if (status === change.status) return { ok: true, changed: false, status, signal: current };

    let resolvedRefs: string[] = [];
    if (change.status === "resolved" && change.mode === "next_version") {
      const hits = await tx.signalHit.findMany({
        where: { signalId, gitRef: { not: null } },
        distinct: ["gitRef"],
        select: { gitRef: true },
      });
      resolvedRefs = hits.map((h) => h.gitRef as string).sort();
      if (resolvedRefs.length === 0) return { ok: false, code: "no_versions" };
      const mutable = resolvedRefs.filter((ref) => !isVersionRef(ref));
      if (mutable.length > 0) return { ok: false, code: "refs_not_versions", refs: mutable };
    }

    const updated = await tx.signal.update({
      where: { id: signalId },
      data: {
        status: change.status,
        resolvedAt: change.status === "resolved" ? new Date() : null,
        resolvedRefs,
      },
    });
    await tx.signalStatusEvent.create({
      data: {
        signalId,
        actorUserId,
        fromStatus: status,
        toStatus: change.status,
        reason: "reason" in change ? change.reason : null,
        note: change.note,
      },
    });
    return { ok: true, changed: true, status: change.status, signal: updated };
  });
}

/**
 * The reopen rule: a hit reopens a resolved signal only if its trace started
 * after the signal was resolved, so traces already in flight at resolve time do
 * not undo the resolve. Dismissed signals never reopen; their hits count silently.
 *
 * A signal resolved "in next version" also ignores hits from the refs that were
 * affected when it was resolved: during a rollout those are the old pods, not a
 * regression. A hit with no ref falls back to the time rule alone, so this mode
 * only ever reopens less than the time rule, never more.
 */
export function hitReopensSignal(
  signal: { status: string; resolvedAt: Date | null; resolvedRefs?: string[] },
  traceStartTime: Date,
  gitRef?: string | null,
): boolean {
  return (
    signal.status === "resolved" &&
    signal.resolvedAt !== null &&
    traceStartTime.getTime() > signal.resolvedAt.getTime() &&
    !(gitRef && signal.resolvedRefs?.includes(gitRef))
  );
}

/**
 * Whether a git ref names one version of the code: a commit SHA (abbreviated or
 * full) or a release tag such as v1.4.2. A branch name like "main" moves with every
 * deploy, so it cannot tell an old version from a new one.
 */
export function isVersionRef(ref: string): boolean {
  return /^[0-9a-f]{7,64}$/i.test(ref) || /^v?\d+(\.\d+){1,3}([-+][0-9A-Za-z.-]+)?$/.test(ref);
}

/** Most refused refs named in a refusal; the rest are counted. */
const REFUSAL_REFS_SHOWN = 5;

/** Why a resolve in the next version was refused, worded for the person or agent asking. */
export function nextVersionRefusal(
  result: { code: "no_versions" } | { code: "refs_not_versions"; refs: string[] },
): string {
  if (result.code === "no_versions") {
    return "No hit of this signal carries a git ref, so it cannot be resolved in the next version; send git_ref with your traces, or resolve it without a mode";
  }
  const shown = result.refs.slice(0, REFUSAL_REFS_SHOWN).join(", ");
  const more = result.refs.length - REFUSAL_REFS_SHOWN;
  return `Only commit SHAs and release tags tell versions apart, and this signal's hits also carry ${shown}${more > 0 ? ` and ${more} more` : ""}; resolve it without a mode`;
}

/**
 * Reopen a resolved signal for a new hit, inside the caller's transaction, which
 * must already hold the partition lock. Bumps reopenSeq (a new opening: RCA and
 * the digest key off it) and records the change with the system actor.
 *
 * @returns the new reopenSeq
 */
export async function reopenSignalForHit(
  tx: Pick<Prisma.TransactionClient, "signal" | "signalStatusEvent">,
  signalId: string,
  gitRef: string | null = null,
): Promise<number> {
  const updated = await tx.signal.update({
    where: { id: signalId },
    data: { status: "open", resolvedAt: null, resolvedRefs: [], reopenSeq: { increment: 1 } },
    select: { reopenSeq: true },
  });
  await tx.signalStatusEvent.create({
    data: {
      signalId,
      actorUserId: SYSTEM_ACTOR,
      fromStatus: "resolved",
      toStatus: "open",
      reason: SYSTEM_REOPEN_REASON,
      note: null,
      gitRef,
    },
  });
  return updated.reopenSeq;
}
