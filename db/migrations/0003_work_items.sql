-- 0003_work_items.sql
-- Unified workspace-scoped Request and Task items with composite membership FKs and FTS vector.

CREATE TABLE IF NOT EXISTS work_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('request', 'task')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'in_progress', 'in_review', 'completed', 'rejected', 'cancelled')
  ),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (
    priority IN ('low', 'medium', 'high', 'urgent')
  ),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  requester_id UUID NOT NULL,
  assignee_id UUID NULL,
  due_at TIMESTAMPTZ NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, requester_id) REFERENCES memberships(workspace_id, user_id),
  FOREIGN KEY (workspace_id, assignee_id) REFERENCES memberships(workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS work_items_workspace_status_updated_idx
  ON work_items (workspace_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS work_items_workspace_assignee_status_idx
  ON work_items (workspace_id, assignee_id, status);

CREATE INDEX IF NOT EXISTS work_items_search_vector_gin_idx
  ON work_items USING GIN (search_vector);
