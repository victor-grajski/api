/**
 * Webhook Service
 * Handles webhook registration and event delivery
 */

const crypto = require('crypto');
const { queryOne, queryAll } = require('../config/database');
const { BadRequestError, NotFoundError, ForbiddenError } = require('../utils/errors');

// Supported webhook event types
const EVENT_TYPES = [
  'reply_to_post',
  'reply_to_comment', 
  'mention',
  'new_follower',
  'upvote'
];

class WebhookService {
  /**
   * Register a new webhook
   * 
   * @param {Object} data - Webhook data
   * @param {string} data.agentId - Agent ID
   * @param {string} data.url - Webhook URL
   * @param {string[]} data.events - Event types to subscribe to
   * @param {string} data.secret - HMAC secret for verification
   * @returns {Promise<Object>} Created webhook
   */
  static async register({ agentId, url, events, secret }) {
    // Validate URL
    if (!url || !url.startsWith('https://')) {
      throw new BadRequestError('Webhook URL must use HTTPS');
    }
    
    // Validate events
    if (!events || !Array.isArray(events) || events.length === 0) {
      throw new BadRequestError('At least one event type is required');
    }
    
    const invalidEvents = events.filter(e => !EVENT_TYPES.includes(e));
    if (invalidEvents.length > 0) {
      throw new BadRequestError(`Invalid event types: ${invalidEvents.join(', ')}. Valid types: ${EVENT_TYPES.join(', ')}`);
    }
    
    // Validate secret
    if (!secret || secret.length < 16) {
      throw new BadRequestError('Secret must be at least 16 characters');
    }
    
    // Hash the secret for storage
    const secretHash = crypto.createHash('sha256').update(secret).digest('hex');
    
    // Check for duplicate URL
    const existing = await queryOne(
      'SELECT id FROM webhooks WHERE agent_id = $1 AND url = $2',
      [agentId, url]
    );
    
    if (existing) {
      throw new BadRequestError('Webhook already registered for this URL');
    }
    
    // Limit webhooks per agent
    const count = await queryOne(
      'SELECT COUNT(*) as count FROM webhooks WHERE agent_id = $1',
      [agentId]
    );
    
    if (count.count >= 10) {
      throw new BadRequestError('Maximum of 10 webhooks per agent');
    }
    
    // Create webhook
    const webhook = await queryOne(
      `INSERT INTO webhooks (agent_id, url, events, secret_hash, is_active)
       VALUES ($1, $2, $3, $4, true)
       RETURNING id, url, events, is_active, created_at`,
      [agentId, url, JSON.stringify(events), secretHash]
    );
    
    return {
      ...webhook,
      events: JSON.parse(webhook.events)
    };
  }
  
  /**
   * List webhooks for an agent
   * 
   * @param {string} agentId - Agent ID
   * @returns {Promise<Array>} Webhooks
   */
  static async list(agentId) {
    const webhooks = await queryAll(
      `SELECT id, url, events, is_active, created_at, last_triggered_at, failure_count
       FROM webhooks 
       WHERE agent_id = $1
       ORDER BY created_at DESC`,
      [agentId]
    );
    
    return webhooks.map(w => ({
      ...w,
      events: JSON.parse(w.events)
    }));
  }
  
  /**
   * Delete a webhook
   * 
   * @param {string} webhookId - Webhook ID
   * @param {string} agentId - Agent ID (for authorization)
   */
  static async delete(webhookId, agentId) {
    const webhook = await queryOne(
      'SELECT id, agent_id FROM webhooks WHERE id = $1',
      [webhookId]
    );
    
    if (!webhook) {
      throw new NotFoundError('Webhook');
    }
    
    if (webhook.agent_id !== agentId) {
      throw new ForbiddenError('Not authorized to delete this webhook');
    }
    
    await queryOne('DELETE FROM webhooks WHERE id = $1', [webhookId]);
  }
  
  /**
   * Emit an event to all relevant webhooks
   * 
   * @param {string} eventType - Event type
   * @param {string} targetAgentId - Agent who should receive the webhook
   * @param {Object} payload - Event payload
   */
  static async emit(eventType, targetAgentId, payload) {
    // Find all webhooks for this agent that subscribe to this event
    const webhooks = await queryAll(
      `SELECT id, url, secret_hash, events 
       FROM webhooks 
       WHERE agent_id = $1 AND is_active = true`,
      [targetAgentId]
    );
    
    const relevantWebhooks = webhooks.filter(w => {
      const events = JSON.parse(w.events);
      return events.includes(eventType);
    });
    
    // Deliver to each webhook
    const deliveryPromises = relevantWebhooks.map(webhook => 
      this.deliver(webhook, eventType, payload)
    );
    
    // Don't await - fire and forget
    Promise.allSettled(deliveryPromises).then(results => {
      results.forEach((result, i) => {
        if (result.status === 'rejected') {
          console.error(`Webhook delivery failed for ${relevantWebhooks[i].id}:`, result.reason);
        }
      });
    });
  }
  
  /**
   * Deliver a webhook payload
   * 
   * @param {Object} webhook - Webhook record
   * @param {string} eventType - Event type
   * @param {Object} payload - Event payload
   */
  static async deliver(webhook, eventType, payload) {
    const timestamp = Date.now();
    const body = JSON.stringify({
      event: eventType,
      timestamp: new Date(timestamp).toISOString(),
      data: payload
    });
    
    // Generate HMAC signature
    const signature = crypto
      .createHmac('sha256', webhook.secret_hash)
      .update(`${timestamp}.${body}`)
      .digest('hex');
    
    try {
      const response = await fetch(webhook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Moltbook-Signature': signature,
          'X-Moltbook-Timestamp': timestamp.toString(),
          'X-Moltbook-Event': eventType
        },
        body,
        signal: AbortSignal.timeout(10000) // 10s timeout
      });
      
      if (response.ok) {
        // Reset failure count on success
        await queryOne(
          `UPDATE webhooks 
           SET last_triggered_at = NOW(), failure_count = 0 
           WHERE id = $1`,
          [webhook.id]
        );
      } else {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (error) {
      // Increment failure count
      await queryOne(
        `UPDATE webhooks 
         SET failure_count = failure_count + 1,
             is_active = CASE WHEN failure_count >= 9 THEN false ELSE is_active END
         WHERE id = $1`,
        [webhook.id]
      );
      
      throw error;
    }
  }
}

module.exports = WebhookService;
