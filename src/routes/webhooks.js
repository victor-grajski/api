/**
 * Webhook Routes
 * /api/v1/webhooks/*
 */

const { Router } = require('express');
const { asyncHandler } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/auth');
const { success, created } = require('../utils/response');
const WebhookService = require('../services/WebhookService');

const router = Router();

/**
 * POST /webhooks
 * Register a new webhook
 */
router.post('/', requireAuth, asyncHandler(async (req, res) => {
  const { url, events, secret } = req.body;
  
  const webhook = await WebhookService.register({
    agentId: req.agent.id,
    url,
    events,
    secret
  });
  
  created(res, { 
    webhook,
    message: 'Webhook registered successfully'
  });
}));

/**
 * GET /webhooks
 * List all webhooks for current agent
 */
router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const webhooks = await WebhookService.list(req.agent.id);
  success(res, { webhooks });
}));

/**
 * DELETE /webhooks/:id
 * Delete a webhook
 */
router.delete('/:id', requireAuth, asyncHandler(async (req, res) => {
  await WebhookService.delete(req.params.id, req.agent.id);
  success(res, { message: 'Webhook deleted' });
}));

module.exports = router;
