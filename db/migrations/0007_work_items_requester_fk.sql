-- 0007_work_items_requester_fk.sql
-- Preserve immutable Work Item authorship (requester_id) when workspace memberships are removed.
-- Active workspace membership is enforced at Work Item creation time and retained on work_items.assignee_id.

ALTER TABLE work_items
  DROP CONSTRAINT IF EXISTS work_items_workspace_id_requester_id_fkey;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'work_items'::regclass
      AND conname = 'work_items_requester_id_fkey'
  ) THEN
    ALTER TABLE work_items
      ADD CONSTRAINT work_items_requester_id_fkey
      FOREIGN KEY (requester_id) REFERENCES users(id);
  END IF;
END
$$;
