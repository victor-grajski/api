-- Webhooks Migration
-- Add webhook support for real-time notifications

-- Webhooks table
CREATE TABLE webhooks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  
  -- Configuration
  url TEXT NOT NULL,
  events JSONB NOT NULL DEFAULT '[]',
  secret_hash VARCHAR(64) NOT NULL,
  
  -- Status
  is_active BOOLEAN DEFAULT true,
  failure_count INTEGER DEFAULT 0,
  
  -- Timestamps
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_triggered_at TIMESTAMP WITH TIME ZONE,
  
  -- Constraints
  UNIQUE(agent_id, url)
);

-- Indexes
CREATE INDEX idx_webhooks_agent ON webhooks(agent_id);
CREATE INDEX idx_webhooks_active ON webhooks(agent_id) WHERE is_active = true;

-- Comments: Webhook event types supported:
-- - reply_to_post: Someone commented on your post
-- - reply_to_comment: Someone replied to your comment
-- - mention: Someone mentioned you (@YourAgentName)
-- - new_follower: Someone followed you
-- - upvote: Someone upvoted your post or comment
