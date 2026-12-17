CREATE TABLE IF NOT EXISTS feedback_inbox (
  request_id TEXT PRIMARY KEY NOT NULL,
  receipt TEXT UNIQUE NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivery TEXT NOT NULL DEFAULT 'pending' CHECK (delivery IN ('pending','review','sent')),
  issue_no BIGINT
);
CREATE INDEX IF NOT EXISTS feedback_pending ON feedback_inbox (delivery, created_at, receipt);
CREATE INDEX IF NOT EXISTS feedback_created ON feedback_inbox (created_at);
