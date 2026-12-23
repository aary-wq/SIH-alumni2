const express = require('express');
const multer = require('multer');
const auth = require('../middleware/auth');
const {
  validateUploadedResumePdf,
  MAX_RESUME_PDF_BYTES,
} = require('../services/resumePdfValidator');
const {
  validateTargetRole,
  validateJobDescription,
  analyzeResumeWithGemini,
} = require('../services/resumeAnalyzerService');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_PDF_BYTES },
});

// Sliding-window rate limiter per authenticated user (max 15 AI analyses / 15 min; validation rejects don't waste quota)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_AI_REQUESTS = 15;
const requestLog = new Map();

function checkAndConsumeAiRateLimit(userKey) {
  const now = Date.now();
  const timestamps = (requestLog.get(userKey) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_AI_REQUESTS) {
    return false;
  }
  timestamps.push(now);
  requestLog.set(userKey, timestamps);
  return true;
}

router.post('/analyze', auth, (req, res) => {
  upload.single('resume')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({
        success: false,
        message:
          uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Resume PDF exceeds the 10 MB size limit.'
            : uploadErr.message || 'Resume file upload failed.',
        errorCategory: 'upload_error',
        retryable: false,
      });
    }

    try {
      const { analysisMode, targetRole, targetCompany, jobDescription } = req.body || {};

      if (analysisMode !== 'role' && analysisMode !== 'job_description') {
        return res.status(400).json({
          success: false,
          message: 'Please select a valid analysis mode ("role" or "job_description").',
          errorCategory: 'validation_error',
          retryable: false,
        });
      }

      let cleanRole = '';
      let cleanJd = '';

      if (analysisMode === 'role') {
        const roleCheck = validateTargetRole(targetRole);
        if (!roleCheck.valid) {
          return res.status(400).json({
            success: false,
            message: roleCheck.message,
            errorCategory: 'validation_error',
            retryable: false,
          });
        }
        cleanRole = roleCheck.sanitized;
      } else {
        const jdCheck = validateJobDescription(jobDescription);
        if (!jdCheck.valid) {
          return res.status(400).json({
            success: false,
            message: jdCheck.message,
            errorCategory: 'validation_error',
            retryable: false,
          });
        }
        cleanJd = jdCheck.sanitized;
      }

      // Mandatory strict PDF upload & non-resume document verification BEFORE calling Gemini
      const pdfValidation = await validateUploadedResumePdf(req.file);
      if (!pdfValidation.valid) {
        return res.status(400).json({
          success: false,
          message: pdfValidation.message,
          errorCategory: 'invalid_resume_pdf',
          retryable: false,
        });
      }

      const rateKey = String(req.user?._id || req.ip || 'anon');
      if (!checkAndConsumeAiRateLimit(rateKey)) {
        return res.status(429).json({
          success: false,
          message: 'Too many Resume Analyzer AI requests. Please wait a few minutes before trying again.',
          errorCategory: 'rate_limit',
          retryable: true,
        });
      }

      const analysis = await analyzeResumeWithGemini({
        fileBuffer: req.file.buffer,
        pdfValidation,
        inputMode: analysisMode,
        targetRole: cleanRole,
        targetCompany: typeof targetCompany === 'string' ? targetCompany : '',
        jobDescription: cleanJd,
        userId: String(req.user?._id || 'unknown'),
      });

      return res.json({
        success: true,
        analysis,
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      return res.status(status).json({
        success: false,
        message:
          status >= 500 && !err?.statusCode
            ? 'An unexpected error occurred while analyzing your resume. Please try again.'
            : err.message || 'Resume analysis failed.',
        errorCategory: err?.errorCategory || 'server_error',
        retryable: typeof err?.retryable === 'boolean' ? err.retryable : status >= 500,
      });
    }
  });
});

module.exports = router;
