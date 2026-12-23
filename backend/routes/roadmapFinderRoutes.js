const express = require('express');
const auth = require('../middleware/auth');
const {
  parseAndValidateSkills,
  parseDurationInput,
  normalizeCompanyInput,
  sanitizeInputText,
  generateRoadmapWithGemini,
} = require('../services/roadmapFinderService');

const router = express.Router();

// Sliding-window per-user rate limiter (max 15 roadmap generations / 15 min)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_REQUESTS = 15;
const requestLog = new Map();

function roadmapRateLimit(req, res, next) {
  const key = String(req.user?._id || req.ip || 'anon');
  const now = Date.now();
  const timestamps = (requestLog.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);

  if (timestamps.length >= RATE_MAX_REQUESTS) {
    return res.status(429).json({
      success: false,
      message: 'Too many roadmap generation requests. Please wait a few minutes before trying again.',
    });
  }

  timestamps.push(now);
  requestLog.set(key, timestamps);
  next();
}

router.post('/generate', auth, roadmapRateLimit, async (req, res) => {
  try {
    const { skillOrRole, duration, targetCompany, existingKnowledge } = req.body || {};

    const skillCheck = parseAndValidateSkills(skillOrRole);
    if (!skillCheck.valid) {
      return res.status(400).json({
        success: false,
        message: skillCheck.message,
      });
    }

    const durationInfo = parseDurationInput(duration);
    const companyInfo = normalizeCompanyInput(targetCompany);
    const cleanKnowledge = sanitizeInputText(existingKnowledge).slice(0, 4000);

    const notices = [];
    if (skillCheck.notice) notices.push(skillCheck.notice);
    if (durationInfo.notice) notices.push(durationInfo.notice);
    if (companyInfo.notice) notices.push(companyInfo.notice);

    const roadmap = await generateRoadmapWithGemini({
      skillOrRole: skillCheck.sanitizedJoined,
      skills: skillCheck.validSkills,
      durationInfo,
      companyInfo,
      existingKnowledge: cleanKnowledge,
      userId: String(req.user?._id || 'unknown'),
    });

    if (Array.isArray(roadmap.runtimeNotices) && roadmap.runtimeNotices.length > 0) {
      for (const n of roadmap.runtimeNotices) {
        if (!notices.includes(n)) notices.push(n);
      }
      delete roadmap.runtimeNotices;
    }

    return res.json({
      success: true,
      notices,
      roadmap,
    });
  } catch (err) {
    const status = err?.statusCode || 500;
    const safeMessage =
      status >= 500 && !err?.statusCode
        ? 'An unexpected error occurred while generating your learning roadmap.'
        : err.message || 'Roadmap generation failed.';

    return res.status(status).json({
      success: false,
      message: safeMessage,
      errorCategory: err?.errorCategory || 'server_error',
      retryable: typeof err?.retryable === 'boolean' ? err.retryable : status >= 500,
    });
  }
});

module.exports = router;
