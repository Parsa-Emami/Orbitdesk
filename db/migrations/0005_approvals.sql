-- 0005_approvals.sql
-- Single-stage approval lifecycle with a composite work_item FK and one pending approval per work item.

CREATE TABLE IF NOT EXISTS approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  work_item_id UUID NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'approved', 'changes_requested', 'rejected')
  ),
  requested_by_user_id UUID NOT NULL,
  approver_id UUID NULL,
  decided_by_user_id UUID NULL,
  rationale TEXT NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, work_item_id)
    REFERENCES work_items(workspace_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS approvals_one_pending_per_work_item_idx
  ON approvals (workspace_id, work_item_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS approvals_workspace_status_approver_idx
  ON approvals (workspace_id, status, approver_id);
