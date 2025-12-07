/**
 * At-A-Glance Field Extractor
 *
 * Extracts structured at-a-glance fields from opportunity text content
 * Uses OpenAI with STRICT anti-hallucination instructions
 *
 * Fields extracted:
 * - place_of_performance / opportunity_location
 * - due_date (response deadline, end date)
 * - estimated_value / contract_value
 * - set_aside / set_aside_code
 * - naics_codes
 * - fed_psc_codes
 * - primary_contact_name / email / phone
 * - contracting_office_address
 * - agency
 * - notice_type
 */

const OpenAI = require('openai');
const { Logger } = require('./logger');

const logger = new Logger('AtAGlanceExtractor');

// Initialize OpenAI client
let openai = null;

function initOpenAI() {
  if (openai) return openai;

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error('OPENAI_API_KEY not found in environment variables');
  }

  openai = new OpenAI({
    apiKey: apiKey
  });

  return openai;
}

const EXTRACTION_SYSTEM_PROMPT = `You are a precise data extraction specialist for government contracts. Your ONLY job is to extract explicitly stated facts from text.

CRITICAL RULES - READ CAREFULLY:

1. ⛔ DO NOT INFER, ASSUME, OR GUESS ANY INFORMATION
2. ⛔ DO NOT FILL IN BLANKS WITH PLAUSIBLE DATA
3. ⛔ DO NOT MAKE EDUCATED GUESSES
4. ✅ ONLY extract information that is EXPLICITLY WRITTEN in the text
5. ✅ Use null for ANY field where information is not clearly stated
6. ✅ When in doubt, use null - being conservative is better than being wrong

You are extracting structured metadata. Return ONLY valid JSON (no markdown, no explanations).

If the text says "Contact John at john@va.gov" → extract it
If the text says "For questions, email the contracting officer" → do NOT guess an email, use null
If the text says "Due December 15, 2025" → extract "2025-12-15"
If the text says "Responses due soon" → do NOT guess a date, use null

BE LITERAL. BE CONSERVATIVE. NO ASSUMPTIONS.`;

const EXTRACTION_USER_PROMPT = `Extract ONLY explicitly stated information from this government contract text.

Return valid JSON with this exact structure:

{
  "scope_of_work": "A DETAILED description (2-4 paragraphs) of the work being requested. Extract from 'Scope of Services', 'Description', or 'Statement of Work' sections. Include: WHAT type of work, WHAT specifically contractor will do, HOW MANY/HOW BIG (quantities, locations), technical specifications. Remove website navigation, headers, footers. Use null if no scope found.",
  "place_of_performance": "Exact location(s) mentioned - list ALL cities/states (e.g., 'Phoenix, AZ; San Diego, CA; Las Vegas, NV'). NEVER say 'Multiple States' or 'Various Locations' - always list the actual places. Use null if not stated.",
  "sow_states": ["Array of 2-letter US state codes where work is performed (e.g., ['CA', 'AZ', 'NV']). Extract ALL states mentioned. Empty array if none."],
  "due_date": "YYYY-MM-DD format ONLY if date is explicitly stated - null otherwise",
  "estimated_value": "Dollar amount as number only (e.g., 1500000 for $1.5M) - null if not stated",
  "contract_value": "Dollar amount as number only - null if not stated",
  "set_aside": "Full set-aside description if stated (e.g., 'Total Small Business Set-Aside (FAR 19.5)') - null otherwise",
  "set_aside_code": "Code if stated (e.g., 'SBA', 'SDVOSBC', '8A', 'WOSB') - null otherwise",
  "naics_codes": ["Array of NAICS codes ONLY if explicitly listed - empty array if none found"],
  "fed_psc_codes": ["Array of PSC/FSC codes ONLY if explicitly listed - empty array if none found"],
  "primary_contact_name": "Exact name if stated - null otherwise",
  "primary_contact_email": "Exact email if stated - null otherwise",
  "primary_contact_phone": "Exact phone if stated - null otherwise",
  "contracting_office_address": "Full address if stated - null otherwise",
  "agency": "Government agency name if stated - null otherwise",
  "notice_type": "Notice type if stated (e.g., 'Solicitation', 'Combined Synopsis/Solicitation') - null otherwise"
}

REMINDERS:
- For dates: Only extract if explicitly stated (e.g., "December 15, 2025" or "12/15/2025")
- For dollar amounts: Only extract if explicitly stated (e.g., "$1,500,000" or "estimated at $1.5M")
- For codes: Only extract if explicitly listed (e.g., "NAICS 541330" or "PSC R425")
- Use null (not empty string) when information is NOT found
- Do NOT infer from context - be literal

Text to analyze:

`;

/**
 * Extract at-a-glance fields from text content
 * @param {string} textContent - Full text to analyze (description, documents, etc)
 * @param {object} existingData - Any existing field values to preserve if not found in text
 * @returns {Promise<object>} Extracted fields object
 */
async function extractAtAGlanceFields(textContent, existingData = {}) {
  try {
    logger.info('Extracting at-a-glance fields', {
      textLength: textContent?.length || 0,
      hasExistingData: Object.keys(existingData).length > 0
    });

    if (!textContent || textContent.trim().length === 0) {
      logger.warn('No text content provided for extraction');
      return {};
    }

    // Truncate extremely long text to avoid token limits (GPT-4 has 128k context)
    // Keep first 100k characters which is ~25k tokens (well under limit)
    let analyzableText = textContent;
    if (textContent.length > 100000) {
      logger.warn('Text content too long, truncating to 100k characters', {
        originalLength: textContent.length
      });
      analyzableText = textContent.substring(0, 100000);
    }

    // Send to OpenAI for extraction
    const client = initOpenAI();

    const completion = await client.chat.completions.create({
      model: 'gpt-4o-mini', // Fast and cost-effective, good at structured extraction
      messages: [
        {
          role: 'system',
          content: EXTRACTION_SYSTEM_PROMPT
        },
        {
          role: 'user',
          content: EXTRACTION_USER_PROMPT + analyzableText
        }
      ],
      temperature: 0, // Zero temperature = most deterministic, least creative
      max_tokens: 2000, // Room for scope_of_work + other fields
      response_format: { type: 'json_object' } // Force JSON output
    });

    const responseText = completion.choices[0].message.content;
    const tokensUsed = completion.usage.total_tokens;

    logger.info('OpenAI extraction complete', {
      tokensUsed,
      responseLength: responseText.length
    });

    // Parse JSON response
    let extractedFields;
    try {
      extractedFields = JSON.parse(responseText);
    } catch (parseError) {
      logger.error('Failed to parse OpenAI extraction response', { error: parseError.message });
      return {};
    }

    // Clean up the extracted fields
    const cleanedFields = {};

    // Only include fields that were found (not null) and differ from existing data
    Object.keys(extractedFields).forEach(key => {
      let value = extractedFields[key];

      // Skip null values (including string "null" which AI sometimes returns)
      if (value === null || value === undefined || value === 'null' || value === 'NULL') {
        return;
      }

      // Skip empty arrays
      if (Array.isArray(value) && value.length === 0) {
        return;
      }

      // Skip empty strings
      if (typeof value === 'string' && value.trim() === '') {
        return;
      }

      // Ensure numeric fields are actually numbers (not strings)
      if (key === 'estimated_value' || key === 'contract_value') {
        if (typeof value === 'string') {
          // Try to parse as number
          const parsed = parseFloat(value.replace(/[,$]/g, ''));
          if (isNaN(parsed)) {
            return; // Skip if can't parse as number
          }
          value = parsed;
        }
      }

      // Add to cleaned fields
      cleanedFields[key] = value;
    });

    // Special handling: if place_of_performance found, also set opportunity_location
    if (cleanedFields.place_of_performance) {
      cleanedFields.opportunity_location = cleanedFields.place_of_performance;
    }

    logger.info('Successfully extracted at-a-glance fields', {
      fieldsFound: Object.keys(cleanedFields).length,
      fields: Object.keys(cleanedFields)
    });

    return cleanedFields;

  } catch (error) {
    logger.error('Failed to extract at-a-glance fields', { error: error.message });
    return {};
  }
}

/**
 * Update opportunity with extracted at-a-glance fields
 * @param {string} opportunityId - Opportunity ID
 * @param {string} textContent - Text to analyze
 * @param {object} existingData - Current opportunity data
 * @returns {Promise<object>} Update result with extracted fields
 */
async function updateAtAGlanceFields(opportunityId, textContent, existingData = {}) {
  try {
    const { supabase } = require('./supabase');

    logger.info('Updating at-a-glance fields', { opportunityId });

    // Extract fields
    const extractedFields = await extractAtAGlanceFields(textContent, existingData);

    if (Object.keys(extractedFields).length === 0) {
      logger.info('No new at-a-glance fields found to update');
      return { updated: false, fields: {} };
    }

    // Update the database
    const { error: updateError } = await supabase
      .from('discovered_opportunities')
      .update(extractedFields)
      .eq('id', opportunityId);

    if (updateError) {
      logger.error('Failed to update at-a-glance fields in database', {
        opportunityId,
        error: updateError.message
      });
      return { updated: false, error: updateError.message };
    }

    logger.info('Successfully updated at-a-glance fields', {
      opportunityId,
      fieldsUpdated: Object.keys(extractedFields)
    });

    return { updated: true, fields: extractedFields };

  } catch (error) {
    logger.error('Failed to update at-a-glance fields', {
      opportunityId,
      error: error.message
    });
    return { updated: false, error: error.message };
  }
}

module.exports = {
  extractAtAGlanceFields,
  updateAtAGlanceFields
};
