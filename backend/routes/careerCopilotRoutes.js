const express = require('express');
const auth = require('../middleware/auth');
const { analyzeCareerWithGemini } = require('../services/careerCopilotService');

const router = express.Router();

// Simple in-memory sliding-window rate limiter per authenticated user (max 15 requests / 15 min)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_REQUESTS = 15;
const requestLog = new Map();

function careerCopilotRateLimit(req, res, next) {
  const key = String(req.user?._id || req.ip || 'anon');
  const now = Date.now();
  const timestamps = (requestLog.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);

  if (timestamps.length >= RATE_MAX_REQUESTS) {
    return res.status(429).json({
      success: false,
      message: 'Too many Career Co-Pilot analysis requests. Please wait a few minutes before trying again.',
    });
  }

  timestamps.push(now);
  requestLog.set(key, timestamps);
  next();
}

function sanitizeInputText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

const KEYBOARD_MASH_RE = /(asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|qazw|wsxe|edcr)/i;
const PLACEHOLDER_TOKENS = new Set([
  'asdf', 'asdfgh', 'asdfghjkl', 'qwerty', 'qwert', 'zxcv', 'zxcvbn',
  'xyz', 'xyz123', 'abc', 'abc123', 'test', 'testing', 'sample', 'dummy',
  'random', 'meaningless', 'gibberish', 'blah', 'foo', 'bar', 'baz',
  'lorem', 'ipsum', 'none', 'null', 'undefined', 'hello', 'hi', 'hey',
  'na', 'n/a', 'idk', 'whatever',
]);
const ALLOWED_ALPHANUM_TOKENS = new Set(['web3', 'l1', 'l2', 'l3', '2d', '3d', 'b2b', 'b2c', 'c2c', '4g', '5g']);
const ALLOWED_SHORT_NON_VOWEL = new Set([
  'hr', 'qa', 'pm', 'ba', 'ca', 'vp', 'gm', 'md', 'rn', 'pt', 'ot', 'pr',
  'it', 'ml', 'dl', 'cv', 'bi', 'db', 'ui', 'ux', 'sde', 'sre', 'dba',
  'ceo', 'cto', 'cfo', 'coo', 'cio', 'cmo', 'ciso', 'svp', 'evp', 'avp',
  'php', 'sql', 'css', 'xml', 'gcp', 'aws', 'ios', 'sap', 'erp', 'crm',
  'seo', 'sem', 'ppc', 'bpo', 'kpo', 'r&d', 'ii', 'iii', 'iv', 'jr', 'sr',
]);

function isGibberishWord(rawToken) {
  const clean = rawToken.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  if (!clean) return false;
  if (ALLOWED_ALPHANUM_TOKENS.has(clean) || ALLOWED_SHORT_NON_VOWEL.has(clean)) {
    return false;
  }
  if (/^\d+$/.test(clean)) return false;
  if (/[a-z]/.test(clean) && /\d/.test(clean)) return true;
  if (KEYBOARD_MASH_RE.test(clean)) return true;
  if (/(.)\1{2,}/.test(clean)) return true;
  const alphaOnly = clean.replace(/[^a-z]/g, '');
  if (alphaOnly.length >= 4 && !/[aeiouy]/.test(alphaOnly)) return true;
  if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(alphaOnly)) return true;
  return false;
}

function validateRoleInput(rawRole) {
  const INVALID_MSG =
    'The role entered does not appear to be a valid professional job role. Please enter a recognized job title.';

  const text = sanitizeInputText(rawRole).replace(/\s+/g, ' ');
  if (text.length < 2 || text.length > 150) {
    return { valid: false, message: INVALID_MSG };
  }

  if (/[?!]/.test(text)) {
    return { valid: false, message: INVALID_MSG };
  }

  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 2 || letterCount / Math.max(nonSpace.length, 1) < 0.6) {
    return { valid: false, message: INVALID_MSG };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) {
    return { valid: false, message: INVALID_MSG };
  }

  if (
    /^(hello|hi|hey|how\s+are|what\s+is|who\s+is|tell\s+me|can\s+you|could\s+you|would\s+you|explain|give\s+me|write\s+me|please|i\s+want|this\s+is|just\s+a|random\s+text|meaningless)\b/i.test(
      text
    )
  ) {
    return { valid: false, message: INVALID_MSG };
  }

  const meaningfulWords = words.filter((w) => {
    const clean = w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    return clean.length > 0 && !PLACEHOLDER_TOKENS.has(clean);
  });

  if (meaningfulWords.length === 0) {
    return { valid: false, message: INVALID_MSG };
  }

  let gibberishCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w)) {
      gibberishCount++;
    }
  }
  if (gibberishCount > 0 && gibberishCount >= Math.ceil(words.length / 2)) {
    return { valid: false, message: INVALID_MSG };
  }

  if (words.length === 1) {
    const cleanSingle = words[0].toLowerCase().replace(/[^a-z0-9&]/g, '');
    if (cleanSingle.length < 4 && !ALLOWED_SHORT_NON_VOWEL.has(cleanSingle)) {
      return { valid: false, message: INVALID_MSG };
    }
  }

  return { valid: true, sanitized: text };
}

const JD_SIGNAL_RE =
  /\b(responsibilities|responsibility|requirements|requirement|qualifications|qualification|skills|skill|experience|proficient|proficiency|knowledge|looking\s+for|seeking|hiring|position|role|job|candidate|duties|must\s+have|preferred|nice\s+to\s+have|bachelor|master|degree|certification|years|collaborate|develop|design|analyze|analysis|manage|management|implement|build|maintain|support|lead|coordinate|communicate|strategy|operations|reporting|testing|research|teaching|consulting|finance|marketing|sales|engineering|engineer|developer|analyst|executive|manager|specialist|designer|associate|architect)\b/i;

function validateJobDescriptionInput(rawJd) {
  const INVALID_MSG =
    'The entered text does not appear to be a valid job description. Please provide a meaningful job description containing role responsibilities or requirements.';

  const text = sanitizeInputText(rawJd);
  if (text.length < 30 || text.length > 15000) {
    return { valid: false, message: INVALID_MSG };
  }

  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 20 || letterCount / Math.max(nonSpace.length, 1) < 0.45) {
    return { valid: false, message: INVALID_MSG };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 6) {
    return { valid: false, message: INVALID_MSG };
  }

  const alphaWords = words
    .map((w) => w.toLowerCase().replace(/[^a-z]/g, ''))
    .filter((w) => w.length >= 2);
  const distinctAlpha = new Set(alphaWords);
  if (distinctAlpha.size < 4) {
    return { valid: false, message: INVALID_MSG };
  }

  let gibberishCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w)) {
      gibberishCount++;
    }
  }
  if (gibberishCount / words.length >= 0.3) {
    return { valid: false, message: INVALID_MSG };
  }

  if (!JD_SIGNAL_RE.test(text)) {
    return { valid: false, message: INVALID_MSG };
  }

  return { valid: true, sanitized: text };
}

router.post('/analyze', auth, careerCopilotRateLimit, async (req, res) => {
  try {
    const { inputType, inputText } = req.body || {};

    if (inputType !== 'role' && inputType !== 'job_description') {
      return res.status(400).json({
        success: false,
        message: 'Invalid inputType. Must be "role" or "job_description".',
      });
    }

    const check =
      inputType === 'role'
        ? validateRoleInput(inputText)
        : validateJobDescriptionInput(inputText);

    if (!check.valid) {
      return res.status(400).json({
        success: false,
        message: check.message,
      });
    }

    const analysis = await analyzeCareerWithGemini({
      inputType,
      inputText: check.sanitized,
      userId: String(req.user?._id || 'unknown'),
    });

    return res.json({
      success: true,
      analysis,
    });
  } catch (err) {
    const status = err?.statusCode || 500;
    const safeMessage =
      status >= 500 && !err?.statusCode
        ? 'An unexpected error occurred while analyzing your career readiness.'
        : err.message || 'Career analysis failed.';

    return res.status(status).json({
      success: false,
      message: safeMessage,
    });
  }
});

module.exports = router;
module.exports.validateRoleInput = validateRoleInput;
module.exports.validateJobDescriptionInput = validateJobDescriptionInput;
