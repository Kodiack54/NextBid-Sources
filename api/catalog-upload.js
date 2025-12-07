/**
 * Catalog Document Upload API
 *
 * Handles file uploads for catalog documents:
 * - Labor rate documents
 * - Material catalogs
 * - Competitor contracts
 *
 * Files are stored in Supabase Storage
 * Metadata tracked in respective document tables
 */

const express = require('express');
const multer = require('multer');
const { supabase } = require('../shared/supabase');
const { Logger } = require('../shared/logger');
const { CatalogScrubber } = require('../shared/catalogScrubber');

const router = express.Router();
const logger = new Logger('CatalogUploadAPI');

// Configure multer for file uploads (50MB limit)
const upload = multer({
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB
  },
  fileFilter: (req, file, cb) => {
    // Accept PDFs, Word docs, Excel files
    const allowedMimes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ];

    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only PDF, Word, and Excel files allowed.'));
    }
  }
});

/**
 * POST /api/catalog/upload/labor
 * Upload labor rate document
 */
router.post('/upload/labor', upload.single('file'), async (req, res) => {
  try {
    const { companyId, documentTitle, description, sourceType, locationCounty, locationCity, locationState } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    if (!companyId || !documentTitle) {
      return res.status(400).json({ error: 'Missing required fields: companyId, documentTitle' });
    }

    logger.info('Uploading labor document', { companyId, documentTitle, fileName: file.originalname });

    // Upload file to Supabase Storage
    const timestamp = Date.now();
    const sanitizedFileName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    const storagePath = `labor-rates/${timestamp}_${sanitizedFileName}`;

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('documents')
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        cacheControl: '3600'
      });

    if (uploadError) {
      logger.error('File upload failed', { error: uploadError.message });
      return res.status(500).json({ error: 'File upload failed', details: uploadError.message });
    }

    // Get public URL
    const { data: urlData } = supabase.storage
      .from('documents')
      .getPublicUrl(storagePath);

    const fileUrl = urlData.publicUrl;

    // Create document record
    const { data: docData, error: docError } = await supabase
      .from('labor_rate_documents')
      .insert({
        company_id: companyId,
        file_name: file.originalname,
        file_url: fileUrl,
        file_size: file.size,
        mime_type: file.mimetype,
        document_title: documentTitle,
        description: description || null,
        source_type: sourceType || 'other',
        location_county: locationCounty || null,
        location_city: locationCity || null,
        location_state: locationState || null,
        scrubbing_status: 'pending',
        uploaded_at: new Date().toISOString()
      })
      .select()
      .single();

    if (docError) {
      logger.error('Document record creation failed', { error: docError.message });
      return res.status(500).json({ error: 'Failed to create document record', details: docError.message });
    }

    logger.info('Labor document uploaded successfully', { documentId: docData.id });

    res.status(201).json({
      success: true,
      document: docData,
      message: 'Document uploaded successfully. Use /api/catalog/scrub to extract data.'
    });

  } catch (error) {
    logger.error('Labor document upload error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/catalog/upload/material
 * Upload material catalog document
 */
router.post('/upload/material', upload.single('file'), async (req, res) => {
  try {
    const { companyId, documentTitle, description, vendorName, catalogDate } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    if (!companyId || !documentTitle) {
      return res.status(400).json({ error: 'Missing required fields: companyId, documentTitle' });
    }

    logger.info('Uploading material document', { companyId, documentTitle, fileName: file.originalname });

    // Upload to storage
    const timestamp = Date.now();
    const sanitizedFileName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    const storagePath = `material-catalogs/${timestamp}_${sanitizedFileName}`;

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('documents')
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        cacheControl: '3600'
      });

    if (uploadError) {
      logger.error('File upload failed', { error: uploadError.message });
      return res.status(500).json({ error: 'File upload failed', details: uploadError.message });
    }

    const { data: urlData } = supabase.storage
      .from('documents')
      .getPublicUrl(storagePath);

    const fileUrl = urlData.publicUrl;

    // Create document record
    const { data: docData, error: docError } = await supabase
      .from('material_documents')
      .insert({
        company_id: companyId,
        file_name: file.originalname,
        file_url: fileUrl,
        file_size: file.size,
        mime_type: file.mimetype,
        document_title: documentTitle,
        description: description || null,
        vendor_name: vendorName || null,
        catalog_date: catalogDate || null,
        scrubbing_status: 'pending',
        uploaded_at: new Date().toISOString()
      })
      .select()
      .single();

    if (docError) {
      logger.error('Document record creation failed', { error: docError.message });
      return res.status(500).json({ error: 'Failed to create document record', details: docError.message });
    }

    logger.info('Material document uploaded successfully', { documentId: docData.id });

    res.status(201).json({
      success: true,
      document: docData,
      message: 'Document uploaded successfully. Use /api/catalog/scrub to extract data.'
    });

  } catch (error) {
    logger.error('Material document upload error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/catalog/upload/competitor
 * Upload competitor contract document
 */
router.post('/upload/competitor', upload.single('file'), async (req, res) => {
  try {
    const { companyId, documentTitle, description, competitorName, contractNumber, source } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    if (!companyId || !documentTitle) {
      return res.status(400).json({ error: 'Missing required fields: companyId, documentTitle' });
    }

    logger.info('Uploading competitor document', { companyId, documentTitle, fileName: file.originalname });

    // Upload to storage
    const timestamp = Date.now();
    const sanitizedFileName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    const storagePath = `competitor-contracts/${timestamp}_${sanitizedFileName}`;

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('documents')
      .upload(storagePath, file.buffer, {
        contentType: file.mimetype,
        cacheControl: '3600'
      });

    if (uploadError) {
      logger.error('File upload failed', { error: uploadError.message });
      return res.status(500).json({ error: 'File upload failed', details: uploadError.message });
    }

    const { data: urlData } = supabase.storage
      .from('documents')
      .getPublicUrl(storagePath);

    const fileUrl = urlData.publicUrl;

    // Create document record
    const { data: docData, error: docError } = await supabase
      .from('competitor_documents')
      .insert({
        company_id: companyId,
        file_name: file.originalname,
        file_url: fileUrl,
        file_size: file.size,
        mime_type: file.mimetype,
        document_title: documentTitle,
        description: description || null,
        competitor_name: competitorName || null,
        contract_number: contractNumber || null,
        source: source || 'other',
        scrubbing_status: 'pending',
        uploaded_at: new Date().toISOString()
      })
      .select()
      .single();

    if (docError) {
      logger.error('Document record creation failed', { error: docError.message });
      return res.status(500).json({ error: 'Failed to create document record', details: docError.message });
    }

    logger.info('Competitor document uploaded successfully', { documentId: docData.id });

    res.status(201).json({
      success: true,
      document: docData,
      message: 'Document uploaded successfully. Use /api/catalog/scrub to extract data.'
    });

  } catch (error) {
    logger.error('Competitor document upload error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/catalog/scrub/opportunity
 * Trigger AI scrubbing for a discovered opportunity
 */
router.post('/scrub/opportunity', async (req, res) => {
  try {
    const { opportunityId, companyId } = req.body;

    if (!opportunityId || !companyId) {
      return res.status(400).json({ error: 'Missing required fields: opportunityId, companyId' });
    }

    logger.info('Starting opportunity AI scrubbing', { opportunityId });

    // Initialize scrubber
    const scrubber = new CatalogScrubber();

    // Run scrubbing in background (don't wait)
    scrubber.scrubDiscoveredOpportunity({
      opportunityId,
      companyId
    }).catch(error => {
      logger.error('Background opportunity scrubbing failed', { opportunityId, error: error.message });
    });

    res.status(202).json({
      success: true,
      message: 'Opportunity scrubbing started. Check status in opportunity_scrubbing table.',
      opportunityId
    });

  } catch (error) {
    logger.error('Opportunity scrub trigger error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/catalog/scrub
 * Trigger AI scrubbing for a document
 */
router.post('/scrub', async (req, res) => {
  try {
    const { documentType, documentId, companyId } = req.body;

    if (!documentType || !documentId || !companyId) {
      return res.status(400).json({ error: 'Missing required fields: documentType, documentId, companyId' });
    }

    const validTypes = ['labor', 'material', 'competitor'];
    if (!validTypes.includes(documentType)) {
      return res.status(400).json({ error: `Invalid documentType. Must be one of: ${validTypes.join(', ')}` });
    }

    logger.info('Starting document scrubbing', { documentType, documentId });

    // Get document to scrub
    const tableName = documentType === 'labor' ? 'labor_rate_documents' :
                      documentType === 'material' ? 'material_documents' :
                      'competitor_documents';

    const { data: doc, error: fetchError } = await supabase
      .from(tableName)
      .select('*')
      .eq('id', documentId)
      .eq('company_id', companyId)
      .single();

    if (fetchError || !doc) {
      return res.status(404).json({ error: 'Document not found or access denied' });
    }

    // Initialize scrubber
    const scrubber = new CatalogScrubber();

    // Run scrubbing in background (don't wait)
    scrubber.scrubDocument({
      documentType,
      documentId,
      fileUrl: doc.file_url,
      companyId
    }).catch(error => {
      logger.error('Background scrubbing failed', { documentId, error: error.message });
    });

    res.status(202).json({
      success: true,
      message: 'Scrubbing started. Check status at /api/catalog/status/:documentId',
      documentId
    });

  } catch (error) {
    logger.error('Scrub trigger error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/catalog/status/:documentId
 * Get scrubbing status for a document
 */
router.get('/status/:documentId', async (req, res) => {
  try {
    const { documentId } = req.params;
    const { documentType, companyId } = req.query;

    if (!documentType || !companyId) {
      return res.status(400).json({ error: 'Missing query parameters: documentType, companyId' });
    }

    const tableName = documentType === 'labor' ? 'labor_rate_documents' :
                      documentType === 'material' ? 'material_documents' :
                      'competitor_documents';

    const { data: doc, error } = await supabase
      .from(tableName)
      .select('id, scrubbing_status, confidence_score, scrubbing_error, scrubbing_started_at, scrubbing_completed_at')
      .eq('id', documentId)
      .eq('company_id', companyId)
      .single();

    if (error || !doc) {
      return res.status(404).json({ error: 'Document not found or access denied' });
    }

    res.json({
      documentId: doc.id,
      status: doc.scrubbing_status,
      confidence: doc.confidence_score,
      error: doc.scrubbing_error,
      started_at: doc.scrubbing_started_at,
      completed_at: doc.scrubbing_completed_at
    });

  } catch (error) {
    logger.error('Status check error', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
