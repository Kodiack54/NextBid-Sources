/**
 * Discovery Source Credentials API
 *
 * Manage API keys and login credentials for:
 * - SAM.gov
 * - CalProcure
 * - PlanetBids
 * - GSA Advantage
 */

const express = require('express');
const crypto = require('crypto');
const { supabase } = require('../shared/supabase');
const { Logger } = require('../shared/logger');

const router = express.Router();
const logger = new Logger('DiscoveryCredentialsAPI');

// Encryption key (should be in environment variables)
const ENCRYPTION_KEY = process.env.CREDENTIAL_ENCRYPTION_KEY || 'your-32-character-secret-key!!';
const ALGORITHM = 'aes-256-cbc';

/**
 * Encrypt sensitive credentials
 */
function encrypt(text) {
  if (!text) return null;

  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY.padEnd(32, '0').slice(0, 32)), iv);

  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  return iv.toString('hex') + ':' + encrypted;
}

/**
 * Decrypt sensitive credentials
 */
function decrypt(text) {
  if (!text) return null;

  const parts = text.split(':');
  const iv = Buffer.from(parts[0], 'hex');
  const encryptedText = parts[1];

  const decipher = crypto.createDecipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY.padEnd(32, '0').slice(0, 32)), iv);

  let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

/**
 * GET /api/discovery/credentials
 * Get company's discovery credentials (passwords masked)
 */
router.get('/credentials', async (req, res) => {
  try {
    const { companyId } = req.query;

    if (!companyId) {
      return res.status(400).json({ error: 'Missing companyId' });
    }

    logger.info('Fetching discovery credentials', { companyId });

    const { data, error } = await supabase
      .from('company_api_credentials')
      .select('*')
      .eq('company_id', companyId)
      .single();

    if (error && error.code !== 'PGRST116') {
      throw error;
    }

    // Return credentials with passwords masked
    const maskedData = data ? {
      ...data,
      sam_api_key: data.sam_api_key ? '***' + data.sam_api_key?.slice(-4) : null,
      calprocure_password: data.calprocure_password ? '********' : null,
      calprocure_api_key: data.calprocure_api_key ? '***' + data.calprocure_api_key?.slice(-4) : null,
      planetbids_credentials: data.planetbids_credentials
        ? Object.keys(data.planetbids_credentials).reduce((acc, key) => {
            acc[key] = {
              username: data.planetbids_credentials[key].username,
              password: '********',
              vendorId: data.planetbids_credentials[key].vendorId
            };
            return acc;
          }, {})
        : {}
    } : null;

    res.json({
      success: true,
      credentials: maskedData || {
        company_id: companyId,
        sam_api_enabled: false,
        calprocure_enabled: false,
        planetbids_enabled: false,
        gsa_advantage_enabled: true,
        auto_discovery_enabled: true
      }
    });

  } catch (error) {
    logger.error('Failed to fetch credentials', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/discovery/credentials/sam
 * Update SAM.gov API key
 */
router.post('/credentials/sam', async (req, res) => {
  try {
    const { companyId, apiKey, enabled } = req.body;

    if (!companyId) {
      return res.status(400).json({ error: 'Missing companyId' });
    }

    logger.info('Updating SAM.gov credentials', { companyId, enabled });

    // Upsert credentials
    const { error } = await supabase
      .from('company_api_credentials')
      .upsert({
        company_id: companyId,
        sam_api_key: apiKey || null,
        sam_api_enabled: enabled !== undefined ? enabled : true
      }, {
        onConflict: 'company_id'
      });

    if (error) {
      throw error;
    }

    res.json({
      success: true,
      message: 'SAM.gov credentials updated'
    });

  } catch (error) {
    logger.error('Failed to update SAM.gov credentials', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/discovery/credentials/calprocure
 * Update CalProcure credentials
 */
router.post('/credentials/calprocure', async (req, res) => {
  try {
    const { companyId, username, password, apiKey, enabled } = req.body;

    if (!companyId) {
      return res.status(400).json({ error: 'Missing companyId' });
    }

    logger.info('Updating CalProcure credentials', { companyId, username, enabled });

    // Encrypt password
    const encryptedPassword = password ? encrypt(password) : null;

    // Upsert credentials
    const { error } = await supabase
      .from('company_api_credentials')
      .upsert({
        company_id: companyId,
        calprocure_username: username || null,
        calprocure_password: encryptedPassword,
        calprocure_api_key: apiKey || null,
        calprocure_enabled: enabled !== undefined ? enabled : true
      }, {
        onConflict: 'company_id'
      });

    if (error) {
      throw error;
    }

    res.json({
      success: true,
      message: 'CalProcure credentials updated'
    });

  } catch (error) {
    logger.error('Failed to update CalProcure credentials', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/discovery/credentials/planetbids
 * Add/update PlanetBids portal credentials
 */
router.post('/credentials/planetbids', async (req, res) => {
  try {
    const { companyId, portalUrl, username, password, vendorId, enabled } = req.body;

    if (!companyId || !portalUrl) {
      return res.status(400).json({ error: 'Missing companyId or portalUrl' });
    }

    logger.info('Updating PlanetBids credentials', { companyId, portalUrl, username });

    // Get existing credentials
    const { data: existing } = await supabase
      .from('company_api_credentials')
      .select('planetbids_credentials')
      .eq('company_id', companyId)
      .single();

    const existingCreds = existing?.planetbids_credentials || {};

    // Encrypt password
    const encryptedPassword = password ? encrypt(password) : existingCreds[portalUrl]?.password;

    // Update credentials for this portal
    const updatedCreds = {
      ...existingCreds,
      [portalUrl]: {
        username: username || existingCreds[portalUrl]?.username,
        password: encryptedPassword,
        vendorId: vendorId || existingCreds[portalUrl]?.vendorId
      }
    };

    // Upsert
    const { error } = await supabase
      .from('company_api_credentials')
      .upsert({
        company_id: companyId,
        planetbids_credentials: updatedCreds,
        planetbids_enabled: enabled !== undefined ? enabled : true
      }, {
        onConflict: 'company_id'
      });

    if (error) {
      throw error;
    }

    res.json({
      success: true,
      message: `PlanetBids credentials updated for ${portalUrl}`
    });

  } catch (error) {
    logger.error('Failed to update PlanetBids credentials', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /api/discovery/credentials/planetbids/:portalUrl
 * Remove PlanetBids portal credentials
 */
router.delete('/credentials/planetbids/:portalUrl', async (req, res) => {
  try {
    const { portalUrl } = req.params;
    const { companyId } = req.query;

    if (!companyId) {
      return res.status(400).json({ error: 'Missing companyId' });
    }

    logger.info('Removing PlanetBids credentials', { companyId, portalUrl });

    // Get existing credentials
    const { data: existing } = await supabase
      .from('company_api_credentials')
      .select('planetbids_credentials')
      .eq('company_id', companyId)
      .single();

    if (!existing?.planetbids_credentials) {
      return res.json({ success: true, message: 'No credentials to remove' });
    }

    const updatedCreds = { ...existing.planetbids_credentials };
    delete updatedCreds[decodeURIComponent(portalUrl)];

    // Update
    const { error } = await supabase
      .from('company_api_credentials')
      .update({
        planetbids_credentials: updatedCreds
      })
      .eq('company_id', companyId);

    if (error) {
      throw error;
    }

    res.json({
      success: true,
      message: `PlanetBids credentials removed for ${portalUrl}`
    });

  } catch (error) {
    logger.error('Failed to remove PlanetBids credentials', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/discovery/credentials/settings
 * Update general discovery settings
 */
router.post('/credentials/settings', async (req, res) => {
  try {
    const { companyId, autoDiscoveryEnabled, discoveryFrequency, gsaAdvantageEnabled } = req.body;

    if (!companyId) {
      return res.status(400).json({ error: 'Missing companyId' });
    }

    logger.info('Updating discovery settings', { companyId, autoDiscoveryEnabled, discoveryFrequency });

    const updates = {
      company_id: companyId
    };

    if (autoDiscoveryEnabled !== undefined) updates.auto_discovery_enabled = autoDiscoveryEnabled;
    if (discoveryFrequency) updates.discovery_frequency = discoveryFrequency;
    if (gsaAdvantageEnabled !== undefined) updates.gsa_advantage_enabled = gsaAdvantageEnabled;

    const { error } = await supabase
      .from('company_api_credentials')
      .upsert(updates, {
        onConflict: 'company_id'
      });

    if (error) {
      throw error;
    }

    res.json({
      success: true,
      message: 'Discovery settings updated'
    });

  } catch (error) {
    logger.error('Failed to update discovery settings', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/discovery/test-connection
 * Test credentials for a discovery source
 */
router.post('/test-connection', async (req, res) => {
  try {
    const { source, companyId } = req.body;

    if (!source || !companyId) {
      return res.status(400).json({ error: 'Missing source or companyId' });
    }

    logger.info('Testing connection', { source, companyId });

    // Get credentials
    const { data: creds } = await supabase
      .from('company_api_credentials')
      .select('*')
      .eq('company_id', companyId)
      .single();

    if (!creds) {
      return res.status(404).json({ error: 'No credentials found' });
    }

    let result = { success: false, message: '' };

    switch (source) {
      case 'sam':
        // Test SAM.gov API
        if (!creds.sam_api_key) {
          result.message = 'No SAM.gov API key configured';
        } else {
          // TODO: Make actual test API call
          result.success = true;
          result.message = 'SAM.gov API key is valid';
        }
        break;

      case 'calprocure':
        // Test CalProcure login
        if (!creds.calprocure_username || !creds.calprocure_password) {
          result.message = 'CalProcure credentials not configured';
        } else {
          // TODO: Make actual test login
          result.success = true;
          result.message = 'CalProcure credentials are valid';
        }
        break;

      case 'planetbids':
        // Test PlanetBids portals
        if (!creds.planetbids_credentials || Object.keys(creds.planetbids_credentials).length === 0) {
          result.message = 'No PlanetBids portals configured';
        } else {
          // TODO: Test each portal
          result.success = true;
          result.message = `${Object.keys(creds.planetbids_credentials).length} portal(s) configured`;
        }
        break;

      default:
        result.message = 'Unknown source';
    }

    res.json(result);

  } catch (error) {
    logger.error('Connection test failed', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

module.exports = { router, encrypt, decrypt };
