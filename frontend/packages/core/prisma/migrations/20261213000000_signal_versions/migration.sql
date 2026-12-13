-- Versions on signals: the git ref of each hit's trace, the refs a "resolve in next
-- version" covers, and the ref of the hit behind an automatic reopen. Each column is
-- nullable or has a constant default, so adding it rewrites no rows.
ALTER TABLE "signal_hits" ADD COLUMN "git_ref" VARCHAR;
ALTER TABLE "signals" ADD COLUMN "resolved_refs" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "signal_status_events" ADD COLUMN "git_ref" VARCHAR;
