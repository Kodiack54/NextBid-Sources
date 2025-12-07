const express = require('express');
const { supabase } = require('../shared/supabase');
const { OpportunitySummarizer } = require('../shared/summarizer');
const { Logger } = require('../shared/logger');

const router = express.Router();
const logger = new Logger('OpportunitiesAPI');
const summarizer = new OpportunitySummarizer();

/**
 * POST /api/opportunities/:id/summarize
 * Generate AI summary for a single opportunity
 */
router.post('/:id/summarize', async (req, res) => {
  try {
    const { id } = req.params;

    logger.info('Generating summary for opportunity', { id });

    // Fetch the opportunity from database
    const { data: opportunity, error } = await supabase
      .from('discovered_opportunities')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !opportunity) {
      logger.error('Opportunity not found', { id, error: error?.message });
      return res.status(404).json({ error: 'Opportunity not found' });
    }

    // Generate summary
    const result = await summarizer.summarizeOpportunity(opportunity);

    if (result.error) {
      return res.status(500).json({
        error: 'Failed to generate summary',
        details: result.error
      });
    }

    // Save summary to database
    const { error: updateError } = await supabase
      .from('discovered_opportunities')
      .update({
        ai_summary: result.summary,
        ai_summary_generated_at: new Date().toISOString(),
        ai_tokens_used: result.tokens_used,
        ai_cost: result.cost
      })
      .eq('id', id);

    if (updateError) {
      logger.error('Failed to save summary', { id, error: updateError.message });
      return res.status(500).json({
        error: 'Failed to save summary',
        details: updateError.message
      });
    }

    logger.info('Summary generated and saved', {
      id,
      tokensUsed: result.tokens_used,
      cost: `$${result.cost.toFixed(4)}`
    });

    res.json({
      success: true,
      summary: result.summary,
      tokens_used: result.tokens_used,
      cost: result.cost,
      elapsed_ms: result.elapsed_ms
    });

  } catch (error) {
    logger.error('Summary generation failed', {
      error: error.message,
      stack: error.stack
    });
    res.status(500).json({
      error: 'Internal server error',
      details: error.message
    });
  }
});

/**
 * POST /api/opportunities/batch-summarize
 * Generate AI summaries for multiple opportunities
 * Body: { opportunityIds: string[], delayMs?: number }
 */
router.post('/batch-summarize', async (req, res) => {
  try {
    const { opportunityIds, delayMs = 1000 } = req.body;

    if (!opportunityIds || !Array.isArray(opportunityIds) || opportunityIds.length === 0) {
      return res.status(400).json({
        error: 'opportunityIds array is required'
      });
    }

    logger.info('Starting batch summarization', { count: opportunityIds.length });

    // Fetch all opportunities
    const { data: opportunities, error } = await supabase
      .from('discovered_opportunities')
      .select('*')
      .in('id', opportunityIds);

    if (error) {
      logger.error('Failed to fetch opportunities', { error: error.message });
      return res.status(500).json({
        error: 'Failed to fetch opportunities',
        details: error.message
      });
    }

    if (!opportunities || opportunities.length === 0) {
      return res.status(404).json({ error: 'No opportunities found' });
    }

    // Generate summaries
    const batchResult = await summarizer.summarizeBatch(opportunities, delayMs);

    // Save all summaries to database
    const updatePromises = batchResult.results.map(async (result) => {
      const { error: updateError } = await supabase
        .from('discovered_opportunities')
        .update({
          ai_summary: result.summary,
          ai_summary_generated_at: new Date().toISOString(),
          ai_tokens_used: result.tokens_used,
          ai_cost: result.cost
        })
        .eq('id', result.id);

      if (updateError) {
        logger.error('Failed to save summary', { id: result.id, error: updateError.message });
      }

      return { id: result.id, success: !updateError };
    });

    const saveResults = await Promise.all(updatePromises);
    const successCount = saveResults.filter(r => r.success).length;

    logger.info('Batch summarization complete', {
      total: opportunities.length,
      successful: successCount,
      totalCost: `$${batchResult.totalCost.toFixed(4)}`,
      totalTokens: batchResult.totalTokens
    });

    res.json({
      success: true,
      processed: opportunities.length,
      successful: successCount,
      failed: opportunities.length - successCount,
      totalCost: batchResult.totalCost,
      totalTokens: batchResult.totalTokens
    });

  } catch (error) {
    logger.error('Batch summarization failed', {
      error: error.message,
      stack: error.stack
    });
    res.status(500).json({
      error: 'Internal server error',
      details: error.message
    });
  }
});

/**
 * POST /api/opportunities/summarize-all-pending
 * Generate summaries for all opportunities that don't have one yet
 * Query params: ?limit=100&delayMs=1000
 */
router.post('/summarize-all-pending', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const delayMs = parseInt(req.query.delayMs) || 1000;

    logger.info('Summarizing all pending opportunities', { limit });

    // Fetch opportunities without summaries
    const { data: opportunities, error } = await supabase
      .from('discovered_opportunities')
      .select('*')
      .is('ai_summary', null)
      .limit(limit);

    if (error) {
      logger.error('Failed to fetch opportunities', { error: error.message });
      return res.status(500).json({
        error: 'Failed to fetch opportunities',
        details: error.message
      });
    }

    if (!opportunities || opportunities.length === 0) {
      return res.json({
        success: true,
        message: 'No pending opportunities to summarize'
      });
    }

    logger.info(`Found ${opportunities.length} opportunities to summarize`);

    // Generate summaries
    const batchResult = await summarizer.summarizeBatch(opportunities, delayMs);

    // Save all summaries to database
    const updatePromises = batchResult.results.map(async (result) => {
      const { error: updateError } = await supabase
        .from('discovered_opportunities')
        .update({
          ai_summary: result.summary,
          ai_summary_generated_at: new Date().toISOString(),
          ai_tokens_used: result.tokens_used,
          ai_cost: result.cost
        })
        .eq('id', result.id);

      if (updateError) {
        logger.error('Failed to save summary', { id: result.id, error: updateError.message });
      }

      return { id: result.id, success: !updateError };
    });

    const saveResults = await Promise.all(updatePromises);
    const successCount = saveResults.filter(r => r.success).length;

    logger.info('All pending opportunities summarized', {
      total: opportunities.length,
      successful: successCount,
      totalCost: `$${batchResult.totalCost.toFixed(4)}`,
      totalTokens: batchResult.totalTokens
    });

    res.json({
      success: true,
      processed: opportunities.length,
      successful: successCount,
      failed: opportunities.length - successCount,
      totalCost: batchResult.totalCost,
      totalTokens: batchResult.totalTokens
    });

  } catch (error) {
    logger.error('Summarize all pending failed', {
      error: error.message,
      stack: error.stack
    });
    res.status(500).json({
      error: 'Internal server error',
      details: error.message
    });
  }
});

module.exports = { router };
