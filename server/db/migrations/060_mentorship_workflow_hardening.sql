-- 060_mentorship_workflow_hardening.sql
-- Prevent duplicate active mentorship requests between the same members.
-- Historical declined, cancelled, and completed requests remain permitted.

CREATE UNIQUE INDEX IF NOT EXISTS mentorship_requests_one_open_pair_idx
  ON mentorship_requests (requester_user_id, mentor_user_id)
  WHERE status IN ('pending', 'accepted')
    AND mentor_user_id IS NOT NULL;