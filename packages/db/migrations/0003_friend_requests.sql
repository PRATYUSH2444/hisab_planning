-- Mutual Friend Invitations & Two-Way Connection Handshake (Migration 0003)
CREATE TABLE friend_requests (
  id TEXT PRIMARY KEY,
  sender_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL,
  recipient_email TEXT,
  recipient_phone TEXT,
  contact_id TEXT REFERENCES user_contacts(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  sealed_token TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  message TEXT,
  last_reminded_at BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  updated_at BIGINT NOT NULL,
  responded_at BIGINT,
  CHECK (updated_at >= created_at),
  CHECK (recipient_user_id IS NULL OR recipient_user_id <> sender_user_id)
);
CREATE INDEX friend_requests_sender_idx ON friend_requests(sender_user_id, status);
CREATE INDEX friend_requests_recipient_idx ON friend_requests(recipient_user_id, status) WHERE recipient_user_id IS NOT NULL;
CREATE INDEX friend_requests_email_idx ON friend_requests(recipient_email, status) WHERE recipient_email IS NOT NULL;
CREATE INDEX friend_requests_contact_idx ON friend_requests(contact_id) WHERE contact_id IS NOT NULL;
