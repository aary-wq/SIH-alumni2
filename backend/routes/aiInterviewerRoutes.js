const express = require('express');
const multer = require('multer');
const auth = require('../middleware/auth');
const { parseAndValidateResumeFile, MAX_RESUME_BYTES } = require('../services/resumeParserService');
const {
  validateSubjectInput,
  validateJobDescriptionInput,
  startMcqAssessment,
  submitMcqAssessment,
  startMockInterview,
  processInterviewTurn,
  generateInterviewFinalReport,
} = require('../services/aiInterviewerService');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_BYTES },
});

// Per-user sliding window limiter (max 60 requests / 15 min so multi-turn interviews & 50-MCQ reports flow smoothly)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_REQUESTS = 60;
const requestLog = new Map();

function interviewerRateLimit(req, res, next) {
  const key = String(req.user?._id || req.ip || 'anon');
  const now = Date.now();
  const timestamps = (requestLog.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    return res.status(429).json({
      success: false,
      message: 'Too many AI Interviewer requests. Please wait a few minutes before continuing.',
    });
  }
  timestamps.push(now);
  requestLog.set(key, timestamps);
  next();
}

function validateSubjectOrJd(inputType, inputText) {
  if (inputType !== 'role' && inputType !== 'job_description') {
    return { valid: false, message: 'inputType must be "role" or "job_description".' };
  }
  return inputType === 'role'
    ? validateSubjectInput(inputText)
    : validateJobDescriptionInput(inputText);
}

// Validate Role/Subject or Job Description upfront before mode setup
router.post('/validate-input', auth, (req, res) => {
  const { inputType, inputText } = req.body || {};
  const check = validateSubjectOrJd(inputType, inputText);
  if (!check.valid) {
    return res.status(400).json({ success: false, message: check.message });
  }
  return res.json({ success: true, sanitized: check.sanitized });
});

// Optional Resume Upload (PDF or DOCX)
router.post('/resume/parse', auth, interviewerRateLimit, (req, res) => {
  upload.single('resume')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({
        success: false,
        message:
          uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Resume file exceeds the 5 MB size limit.'
            : uploadErr.message || 'Resume upload failed.',
      });
    }
    try {
      const parsed = await parseAndValidateResumeFile(req.file);
      if (!parsed.valid) {
        return res.status(400).json({ success: false, message: parsed.message });
      }
      return res.json({
        success: true,
        resume: {
          fileName: parsed.fileName,
          extractedText: parsed.extractedText,
          wordCount: parsed.wordCount,
          detectedSignals: parsed.detectedSignals,
        },
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        message: 'Unexpected error while reading uploaded resume.',
      });
    }
  });
});

// Start MCQ Assessment (generates & caches answer key exclusively in backend memory)
router.post('/mcq/start', auth, interviewerRateLimit, async (req, res) => {
  try {
    const { inputType, inputText, difficulty, questionRange } = req.body || {};
    const check = validateSubjectOrJd(inputType, inputText);
    if (!check.valid) {
      return res.status(400).json({ success: false, message: check.message });
    }

    const result = await startMcqAssessment({
      userId: String(req.user?._id || 'unknown'),
      inputType,
      inputText: check.sanitized,
      difficulty,
      questionRange,
    });

    return res.json({ success: true, ...result });
  } catch (err) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: err?.message || 'Failed to generate MCQ assessment.',
    });
  }
});

// Submit MCQ Answers (evaluates attempted questions cleanly, deletes temporary session)
router.post('/mcq/submit', auth, interviewerRateLimit, async (req, res) => {
  try {
    const { sessionId, answers } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({ success: false, message: 'sessionId is required.' });
    }

    const report = await submitMcqAssessment({
      userId: String(req.user?._id || 'unknown'),
      sessionId,
      answers,
    });

    return res.json({ success: true, report });
  } catch (err) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: err?.message || 'Failed to evaluate MCQ assessment.',
    });
  }
});

// Start 1-to-1 Mock Interview
router.post('/interview/start', auth, interviewerRateLimit, async (req, res) => {
  try {
    const { inputType, inputText, difficulty, resumeContext } = req.body || {};
    const check = validateSubjectOrJd(inputType, inputText);
    if (!check.valid) {
      return res.status(400).json({ success: false, message: check.message });
    }

    const data = await startMockInterview({
      userId: String(req.user?._id || 'unknown'),
      inputType,
      inputText: check.sanitized,
      difficulty,
      resumeContext: typeof resumeContext === 'string' && resumeContext.trim() ? resumeContext.trim() : null,
    });

    return res.json({ success: true, ...data });
  } catch (err) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: err?.message || 'Failed to start mock interview.',
    });
  }
});

// Submit Interview Answer -> Single LLM call for evaluation + conversational response + next question
router.post('/interview/turn', auth, interviewerRateLimit, async (req, res) => {
  try {
    const {
      inputType,
      inputText,
      difficulty,
      hasResume,
      resumeContext,
      transcript,
      evaluations,
      currentQuestion,
      currentTurnNumber,
      mainQuestionsAsked,
      plannedMainQuestions,
      answer,
      skipped,
    } = req.body || {};

    const check = validateSubjectOrJd(inputType, inputText);
    if (!check.valid) {
      return res.status(400).json({ success: false, message: check.message });
    }
    if (!currentQuestion || typeof currentQuestion !== 'string') {
      return res.status(400).json({ success: false, message: 'currentQuestion is required.' });
    }

    const result = await processInterviewTurn({
      userId: String(req.user?._id || 'unknown'),
      inputType,
      inputText: check.sanitized,
      difficulty,
      hasResume: Boolean(hasResume && resumeContext),
      resumeContext: hasResume ? resumeContext : null,
      transcript: Array.isArray(transcript) ? transcript : [],
      evaluations: Array.isArray(evaluations) ? evaluations : [],
      currentQuestion,
      currentTurnNumber: Number(currentTurnNumber) || 1,
      mainQuestionsAsked: Number(mainQuestionsAsked) || 1,
      plannedMainQuestions: Number(plannedMainQuestions) || 7,
      answer,
      skipped: Boolean(skipped),
    });

    return res.json({ success: true, ...result });
  } catch (err) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: err?.message || 'Failed to process interview response.',
    });
  }
});

// Generate Final Comprehensive Interview Report
router.post('/interview/report', auth, interviewerRateLimit, async (req, res) => {
  try {
    const {
      inputType,
      inputText,
      subjectLabel,
      difficulty,
      hasResume,
      resumeContext,
      evaluations,
    } = req.body || {};

    const check = validateSubjectOrJd(inputType, inputText);
    if (!check.valid) {
      return res.status(400).json({ success: false, message: check.message });
    }

    const report = await generateInterviewFinalReport({
      userId: String(req.user?._id || 'unknown'),
      inputType,
      inputText: check.sanitized,
      subjectLabel: subjectLabel || (inputType === 'role' ? check.sanitized : 'Mock Interview'),
      difficulty: difficulty || 'Intermediate',
      hasResume: Boolean(hasResume && resumeContext),
      resumeContext: hasResume ? resumeContext : null,
      evaluations,
    });

    return res.json({ success: true, report });
  } catch (err) {
    const status = err?.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: err?.message || 'Failed to generate final interview report.',
    });
  }
});

module.exports = router;
