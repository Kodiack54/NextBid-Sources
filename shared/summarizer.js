const OpenAI = require('openai');
const { Logger } = require('./logger');

const logger = new Logger('OpportunitySummarizer');

class OpportunitySummarizer {
  constructor() {
    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      throw new Error('OPENAI_API_KEY not found in environment variables');
    }

    this.openai = new OpenAI({
      apiKey: apiKey
    });
  }

  /**
   * Generate a detailed, focused summary of an opportunity description
   * Removes all update/amendment noise and focuses on the actual work requirements
   */
  async summarizeOpportunity(opportunityData) {
    try {
      const {
        opportunity_title,
        description,
        agency,
        notice_type,
        set_aside,
        naics_codes,
        psc_codes
      } = opportunityData;

      // If description is too short, don't summarize
      if (!description || description.length < 100) {
        return {
          summary: description || 'No description available.',
          tokens_used: 0,
          cost: 0
        };
      }

      const systemPrompt = `You are an expert at analyzing government procurement opportunities. Your job is to create detailed, focused summaries that help businesses quickly understand what work is actually being requested.

Remove ALL of the following noise:
- Update notices and amendments
- Government shutdown notices
- Administrative changes
- Date extensions
- Question and answer sessions
- Historical modification logs
- Bureaucratic boilerplate

Focus on extracting:
- What work/services/products are being requested
- Scope and scale of the project
- Key deliverables and requirements
- Technical specifications
- Location/geographic requirements
- Timeline and performance period
- Special qualifications needed
- Any unique or unusual requirements

Create a detailed summary (3-5 paragraphs) that tells the reader exactly what this opportunity is about. Write in clear, professional language. Be specific and technical where appropriate.`;

      const userPrompt = `Create a detailed summary for this government opportunity:

**Title:** ${opportunity_title}
**Agency:** ${agency || 'Unknown'}
**Type:** ${notice_type || 'Unknown'}
**Set-Aside:** ${set_aside || 'None'}
**NAICS:** ${naics_codes?.join(', ') || 'None'}
**PSC:** ${psc_codes?.join(', ') || 'None'}

**Full Description:**
${description}

---

Generate a detailed summary that focuses ONLY on what work is being requested. Remove all updates, amendments, and administrative noise.`;

      logger.info('Generating AI summary for opportunity', {
        title: opportunity_title?.substring(0, 50),
        descriptionLength: description?.length
      });

      const startTime = Date.now();

      const response = await this.openai.chat.completions.create({
        model: 'gpt-4o-mini', // Fast and cost-effective model
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.3, // Lower temperature for more focused, consistent output
        max_tokens: 1000  // Allow for detailed summaries
      });

      const elapsedMs = Date.now() - startTime;
      const summary = response.choices[0].message.content.trim();
      const tokensUsed = response.usage.total_tokens;

      // Calculate cost (gpt-4o-mini pricing: $0.15 per 1M input tokens, $0.60 per 1M output tokens)
      const inputCost = (response.usage.prompt_tokens / 1000000) * 0.15;
      const outputCost = (response.usage.completion_tokens / 1000000) * 0.60;
      const totalCost = inputCost + outputCost;

      logger.info('AI summary generated successfully', {
        title: opportunity_title?.substring(0, 50),
        tokensUsed,
        cost: `$${totalCost.toFixed(4)}`,
        elapsedMs
      });

      return {
        summary,
        tokens_used: tokensUsed,
        cost: totalCost,
        elapsed_ms: elapsedMs
      };

    } catch (error) {
      logger.error('Failed to generate AI summary', {
        error: error.message,
        stack: error.stack
      });

      // Return original description as fallback
      return {
        summary: opportunityData.description || 'Failed to generate summary.',
        tokens_used: 0,
        cost: 0,
        error: error.message
      };
    }
  }

  /**
   * Batch summarize multiple opportunities
   * Processes them one at a time to avoid rate limits
   */
  async summarizeBatch(opportunities, delayMs = 1000) {
    const results = [];
    let totalCost = 0;
    let totalTokens = 0;

    logger.info(`Starting batch summarization of ${opportunities.length} opportunities`);

    for (let i = 0; i < opportunities.length; i++) {
      const opp = opportunities[i];

      logger.info(`Summarizing ${i + 1}/${opportunities.length}: ${opp.opportunity_title?.substring(0, 50)}`);

      const result = await this.summarizeOpportunity(opp);

      results.push({
        id: opp.id,
        summary: result.summary,
        tokens_used: result.tokens_used,
        cost: result.cost
      });

      totalCost += result.cost;
      totalTokens += result.tokens_used;

      // Add delay between requests to avoid rate limits (except on last item)
      if (i < opportunities.length - 1) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }

    logger.info('Batch summarization complete', {
      count: opportunities.length,
      totalTokens,
      totalCost: `$${totalCost.toFixed(4)}`
    });

    return {
      results,
      totalCost,
      totalTokens
    };
  }
}

module.exports = { OpportunitySummarizer };
