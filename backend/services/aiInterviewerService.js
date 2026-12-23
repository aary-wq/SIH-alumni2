const crypto = require('crypto');
const {
  callInterviewerLLM,
  salvageTruncatedJsonObjectsFromArray,
} = require('./groqService');
const { validateResumeContent } = require('./resumeParserService');

// Temporary in-memory MCQ session storage (no MongoDB per requirements)
const MCQ_SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const mcqSessions = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [sid, session] of mcqSessions.entries()) {
    if (now - session.createdAt > MCQ_SESSION_TTL_MS) {
      mcqSessions.delete(sid);
    }
  }
}, 15 * 60 * 1000).unref();

const MCQ_QUESTION_RANGES = {
  '5-10': [5, 10],
  '11-15': [11, 15],
  '16-20': [16, 20],
  '21-25': [21, 25],
  '26-30': [26, 30],
  '31-35': [31, 35],
  '36-40': [36, 40],
  '41-45': [41, 45],
  '46-50': [46, 50],
};

const VALID_DIFFICULTIES = new Set(['Beginner', 'Intermediate', 'Hard']);

const KEYBOARD_MASH_RE = /(asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|qazw|wsxe|edcr)/i;
const PLACEHOLDER_TOKENS = new Set([
  'asdf', 'asdfgh', 'asdfghjkl', 'qwerty', 'qwert', 'zxcv', 'zxcvbn',
  'xyz', 'xyz123', 'abc', 'abc123', 'test', 'testing', 'sample', 'dummy',
  'random', 'meaningless', 'gibberish', 'blah', 'foo', 'bar', 'baz',
  'lorem', 'ipsum', 'none', 'null', 'undefined', 'hello', 'hi', 'hey',
  'na', 'n/a', 'idk', 'whatever',
]);
const ALLOWED_SHORT_SUBJECTS = new Set([
  'c', 'r', 'go', 'ai', 'ml', 'dl', 'cv', 'bi', 'db', 'ui', 'ux', 'qa',
  'hr', 'pm', 'ba', 'it', 'js', 'ts', 'py', 'c++', 'c#', 'sql', 'dsa',
  'os', 'cn', 'oop', 'oops', 'aws', 'gcp', 'css', 'php', 'sde', 'sre',
  'nlp', 'llm', 'ios', 'sap', 'erp',
]);

function sanitizeText(value, maxLen = 15000) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

function isGibberishWord(rawToken) {
  const clean = rawToken.toLowerCase().replace(/^[^a-z0-9+#]+|[^a-z0-9+#]+$/g, '');
  if (!clean) return false;
  if (ALLOWED_SHORT_SUBJECTS.has(clean)) return false;
  if (/^\d+$/.test(clean)) return false;
  if (/^(c\+\+|c#|\.net|node\.js|next\.js|vue\.js|react\.js|web3|v\d)$/i.test(clean)) return false;
  if (/[a-z]/.test(clean) && /\d/.test(clean) && !/^(web3|es6|html5|css3|python3|2d|3d)$/i.test(clean)) return true;
  if (KEYBOARD_MASH_RE.test(clean)) return true;
  if (/(.)\1{2,}/.test(clean)) return true;
  const alphaOnly = clean.replace(/[^a-z]/g, '');
  if (alphaOnly.length >= 4 && !/[aeiouy]/.test(alphaOnly)) return true;
  if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(alphaOnly)) return true;
  return false;
}

function validateSubjectInput(rawSubject) {
  const MSG =
    'Please enter a valid job role, technology, skill, or academic subject (for example: React, Python, SQL, DSA, Software Engineer, or Logical Reasoning).';
  const text = sanitizeText(rawSubject, 200).replace(/\s+/g, ' ');
  if (text.length < 1 || text.length > 200) return { valid: false, message: MSG };
  if (/[?!]/.test(text)) return { valid: false, message: MSG };

  const cleanLower = text.toLowerCase();
  if (ALLOWED_SHORT_SUBJECTS.has(cleanLower)) {
    return { valid: true, sanitized: text };
  }

  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 2) return { valid: false, message: MSG };

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 12) return { valid: false, message: MSG };

  if (
    /^(hello|hi|hey|how\s+are|what\s+is|who\s+is|tell\s+me|can\s+you|please|i\s+want|just\s+a|random\s+text|meaningless)\b/i.test(
      text
    )
  ) {
    return { valid: false, message: MSG };
  }

  let badCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/^[^a-z0-9+#]+|[^a-z0-9+#]+$/g, '');
    if (!clean) continue;
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w)) badCount++;
  }
  if (badCount > 0 && badCount >= Math.ceil(words.length / 2)) {
    return { valid: false, message: MSG };
  }

  if (words.length === 1) {
    const single = words[0].toLowerCase().replace(/[^a-z0-9+#]/g, '');
    if (single.length < 3 && !ALLOWED_SHORT_SUBJECTS.has(single)) {
      return { valid: false, message: MSG };
    }
  }

  return { valid: true, sanitized: text };
}

const JD_SIGNAL_RE =
  /\b(responsibilities|responsibility|requirements|requirement|qualifications|qualification|skills|skill|experience|proficient|proficiency|knowledge|looking\s+for|seeking|hiring|position|role|job|candidate|duties|must\s+have|preferred|nice\s+to\s+have|bachelor|master|degree|certification|years|collaborate|develop|design|analyze|analysis|manage|management|implement|build|maintain|support|lead|coordinate|communicate|strategy|operations|reporting|testing|research|engineering|engineer|developer|analyst|architect|frontend|backend|fullstack|full-stack|database|cloud|api|python|java|react|node|sql)\b/i;

function validateJobDescriptionInput(rawJd) {
  const MSG =
    'Please enter a valid job description containing relevant roles, skills, or responsibilities (at least 30 characters).';
  const text = sanitizeText(rawJd, 15000);
  if (text.length < 30) return { valid: false, message: MSG };

  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 20 || letterCount / Math.max(nonSpace.length, 1) < 0.45) {
    return { valid: false, message: MSG };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 6) return { valid: false, message: MSG };

  const distinctAlpha = new Set(
    words.map((w) => w.toLowerCase().replace(/[^a-z]/g, '')).filter((w) => w.length >= 2)
  );
  if (distinctAlpha.size < 4) return { valid: false, message: MSG };

  let gibberishCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w)) gibberishCount++;
  }
  if (gibberishCount / words.length >= 0.3) return { valid: false, message: MSG };

  if (!JD_SIGNAL_RE.test(text)) return { valid: false, message: MSG };

  return { valid: true, sanitized: text };
}

function pickRandomCountInRange(rangeKey) {
  const bounds = MCQ_QUESTION_RANGES[rangeKey];
  if (!bounds) return null;
  const [min, max] = bounds;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function normalizeQuestionStem(q) {
  return String(q || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function validateAndNormalizeMcqItem(raw, seenStems) {
  if (!raw || typeof raw !== 'object') return null;
  const question = sanitizeText(raw.question, 1000);
  if (question.length < 10) return null;

  const stem = normalizeQuestionStem(question);
  if (!stem || seenStems.has(stem)) return null;

  const rawOptions = Array.isArray(raw.options) ? raw.options : [];
  if (rawOptions.length !== 4) return null;

  const options = rawOptions.map((o) => sanitizeText(String(o || ''), 400).replace(/^[A-Da-d][\).:\-]\s+/, ''));
  if (options.some((o) => o.length === 0)) return null;
  const uniqueOpts = new Set(options.map((o) => o.toLowerCase()));
  if (uniqueOpts.size !== 4) return null;

  let correctIndex = null;
  if (typeof raw.correctIndex === 'number' && Number.isInteger(raw.correctIndex) && raw.correctIndex >= 0 && raw.correctIndex <= 3) {
    correctIndex = raw.correctIndex;
  } else if (typeof raw.correctAnswer === 'string') {
    const ansClean = raw.correctAnswer.trim();
    const letterMap = { A: 0, B: 1, C: 2, D: 3 };
    if (letterMap[ansClean.toUpperCase()] !== undefined) {
      correctIndex = letterMap[ansClean.toUpperCase()];
    } else {
      const idx = options.findIndex((o) => o.toLowerCase() === ansClean.toLowerCase());
      if (idx !== -1) correctIndex = idx;
    }
  } else if (typeof raw.correctOption === 'string') {
    const letterMap = { A: 0, B: 1, C: 2, D: 3 };
    if (letterMap[raw.correctOption.trim().toUpperCase()] !== undefined) {
      correctIndex = letterMap[raw.correctOption.trim().toUpperCase()];
    }
  }

  if (correctIndex === null || correctIndex < 0 || correctIndex > 3) return null;

  const explanation = sanitizeText(raw.explanation, 500);
  if (explanation.length < 8) return null;

  seenStems.add(stem);
  return {
    question,
    options,
    correctIndex,
    explanation,
  };
}

function extractValidMcqsFromResponse(llmResult, seenStems) {
  let rawItems = [];
  if (llmResult.parsed && Array.isArray(llmResult.parsed.questions)) {
    rawItems = llmResult.parsed.questions;
  } else {
    rawItems = salvageTruncatedJsonObjectsFromArray(llmResult.rawText, 'questions');
  }

  const valid = [];
  for (const item of rawItems) {
    const clean = validateAndNormalizeMcqItem(item, seenStems);
    if (clean) valid.push(clean);
  }
  return {
    valid,
    subjectLabel: llmResult.parsed?.subjectLabel || null,
    inferredDifficulty: llmResult.parsed?.inferredDifficulty || null,
    topicPlan: Array.isArray(llmResult.parsed?.topicPlan) ? llmResult.parsed.topicPlan : null,
  };
}

function buildMcqGenerationPrompt({
  inputType,
  inputText,
  difficulty,
  count,
  existingStems = [],
  existingTopicPlan = [],
}) {
  const isJd = inputType === 'job_description';
  const subjectBlock = isJd
    ? `Target Job Description:
"""
${inputText}
"""
Infer the interview difficulty ("Beginner", "Intermediate", or "Hard") directly from the job description's role expectations, experience requirements, and technical scope (or "Intermediate" if unclear).

JOB DESCRIPTION SKILL DISTRIBUTION PLAN (CRITICAL):
- Carefully analyze the COMPLETE job description to identify all major skills, concepts, tools, and responsibilities.
- Determine each skill's relative weight honestly using:
  1. Stated job responsibilities and core daily work
  2. Required vs nice-to-have skills
  3. Experience level and technical depth expected
  4. Frequency and emphasis in the description
- Allocate proportionally more questions to genuinely higher-importance skills and core responsibilities.
- Distribute questions reasonably evenly when multiple skills hold equal importance.
- Maximize breadth across important JD skills for this ${count}-question set instead of over-concentrating on one skill or assigning arbitrary weights.`
    : `Target Subject / Role / Skill: "${inputText}"
Difficulty Level: "${difficulty}"

ROLE / SKILL TOPIC DISTRIBUTION PLAN (CRITICAL):
- Understand the true breadth of "${inputText}".
- If "${inputText}" is a broad role (e.g., SDE, Software Engineer, Full-Stack Developer, Data Analyst), spread questions across its distinct core pillars (such as DSA, language fundamentals, OOP, DBMS/SQL, OS/networking, APIs/web/backend, or domain equivalents) proportional to practical interview expectations.
- If "${inputText}" is a focused technical skill or subject (e.g., React, Python, SQL, DSA, Mathematics, Logical Reasoning), span multiple distinct core concepts within that subject rather than repeating questions on one narrow subtopic.
- Incorporate realistic placement assessment and common technical interview patterns (conceptual, practical, debugging, and scenario-based) while matching "${difficulty}".`;

  const avoidBlock =
    existingStems.length > 0
      ? `\nDO NOT repeat or closely rephrase any of these already-generated questions (focus on underrepresented concepts/skills relative to what is already covered below):\n${existingStems
          .slice(0, 50)
          .map((s, i) => `${i + 1}. ${s}`)
          .join('\n')}`
      : '';

  const planHintBlock =
    existingTopicPlan && existingTopicPlan.length > 0
      ? `\nTarget skill plan from initial batch (cover remaining missing slots proportionally):\n${JSON.stringify(
          existingTopicPlan.slice(0, 15)
        )}`
      : '';

  return `You are an expert technical & aptitude assessment designer for GradNet.
${subjectBlock}${planHintBlock}

Generate EXACTLY ${count} unique, technically accurate, unambiguous multiple-choice questions (MCQs).
- First construct a concise "topicPlan" mapping out the planned skills/concepts and exact counts summing to ${count} so the questions cover the full breadth proportionally without clustering.
- Then generate the "questions" array matching your distribution plan:
  - "question": clear question text
  - "options": array of EXACTLY 4 distinct answer choices (strings without "A." / "B." prefixes)
  - "correctIndex": integer 0, 1, 2, or 3 indicating the single unambiguously correct option
  - "explanation": concise 1-sentence (under 25 words) explanation of why that option is correct
- Keep explanations concise so all ${count} questions fit cleanly in valid JSON without truncation.${avoidBlock}

Return ONLY valid JSON matching this exact structure:
{
  "subjectLabel": "Concise title of the role/subject",
  "inferredDifficulty": "${isJd ? 'Beginner | Intermediate | Hard' : difficulty}",
  "topicPlan": [
    {
      "skill": "Skill or core concept name",
      "importance": "high | medium",
      "questionCount": 2
    }
  ],
  "questions": [
    {
      "question": "string",
      "options": ["option 0", "option 1", "option 2", "option 3"],
      "correctIndex": 0,
      "explanation": "Concise 1-sentence explanation"
    }
  ]
}`;
}

async function startMcqAssessment({ userId, inputType, inputText, difficulty, questionRange }) {
  const targetCount = pickRandomCountInRange(questionRange);
  if (!targetCount) {
    const e = new Error('Invalid questionRange selected.');
    e.statusCode = 400;
    throw e;
  }

  if (inputType === 'role' && !VALID_DIFFICULTIES.has(difficulty)) {
    const e = new Error('Invalid difficulty. Choose Beginner, Intermediate, or Hard.');
    e.statusCode = 400;
    throw e;
  }

  const seenStems = new Set();
  const collectedQuestions = [];
  const modelsUsed = new Set();

  // Initial request for all targetCount questions
  const initialMaxTokens = Math.min(16384, Math.max(3500, targetCount * 220));
  const initialPrompt = buildMcqGenerationPrompt({
    inputType,
    inputText,
    difficulty,
    count: targetCount,
  });

  const initialRes = await callInterviewerLLM({
    operation: 'mcq_generate_initial',
    userId,
    systemPrompt: 'You output strictly valid JSON with no markdown commentary.',
    userPrompt: initialPrompt,
    temperature: 0.35,
    maxTokens: initialMaxTokens,
    timeoutMs: 75000,
    allowTruncated: true,
  });

  modelsUsed.add(initialRes.modelUsed);
  const firstExtract = extractValidMcqsFromResponse(initialRes, seenStems);
  collectedQuestions.push(...firstExtract.valid);

  let subjectLabel = sanitizeText(firstExtract.subjectLabel, 120) || (inputType === 'role' ? inputText : 'Job Description Assessment');
  const resolvedDifficulty =
    inputType === 'job_description'
      ? VALID_DIFFICULTIES.has(firstExtract.inferredDifficulty)
        ? firstExtract.inferredDifficulty
        : 'Intermediate'
      : difficulty;

  // Supplementary recovery calls ONLY for missing questions (max 2 retries)
  let suppAttempt = 0;
  while (collectedQuestions.length < targetCount && suppAttempt < 2) {
    suppAttempt++;
    const missingCount = targetCount - collectedQuestions.length;
    const suppPrompt = buildMcqGenerationPrompt({
      inputType,
      inputText,
      difficulty: resolvedDifficulty,
      count: missingCount,
      existingStems: collectedQuestions.map((q) => q.question),
      existingTopicPlan: firstExtract.topicPlan || [],
    });

    const suppRes = await callInterviewerLLM({
      operation: `mcq_generate_supplement_${suppAttempt}`,
      userId,
      systemPrompt: 'You output strictly valid JSON with no markdown commentary.',
      userPrompt: suppPrompt,
      temperature: 0.4,
      maxTokens: Math.min(10000, Math.max(2500, missingCount * 240)),
      timeoutMs: 65000,
      allowTruncated: true,
    });
    modelsUsed.add(suppRes.modelUsed);
    const suppExtract = extractValidMcqsFromResponse(suppRes, seenStems);
    for (const q of suppExtract.valid) {
      if (collectedQuestions.length < targetCount) collectedQuestions.push(q);
    }
  }

  if (collectedQuestions.length === 0) {
    const e = new Error('Could not generate valid MCQ questions for the given input. Please try again.');
    e.statusCode = 502;
    throw e;
  }

  const finalQuestions = collectedQuestions.slice(0, targetCount);
  const sessionId = crypto.randomUUID();

  mcqSessions.set(sessionId, {
    userId: String(userId),
    inputType,
    inputText,
    subjectLabel,
    difficulty: resolvedDifficulty,
    totalQuestions: finalQuestions.length,
    questions: finalQuestions, // contains correctIndex & explanation strictly on backend
    createdAt: Date.now(),
  });

  return {
    sessionId,
    inputType,
    subjectLabel,
    difficulty: resolvedDifficulty,
    totalQuestions: finalQuestions.length,
    modelsUsed: [...modelsUsed],
    // Never expose correctIndex or explanation to frontend before completion!
    questions: finalQuestions.map((q, idx) => ({
      index: idx,
      question: q.question,
      options: q.options,
    })),
  };
}

async function submitMcqAssessment({ userId, sessionId, answers }) {
  const session = mcqSessions.get(sessionId);
  if (!session) {
    const e = new Error('Assessment session expired or unavailable after a server restart. Please start a new assessment.');
    e.statusCode = 410;
    throw e;
  }
  if (session.userId !== String(userId)) {
    const e = new Error('Unauthorized access to assessment session.');
    e.statusCode = 403;
    throw e;
  }

  // Normalize submitted answers map/array cleanly: exclude unanswered questions!
  const answerMap = new Map();
  if (Array.isArray(answers)) {
    for (const item of answers) {
      if (
        item &&
        Number.isInteger(item.index) &&
        item.index >= 0 &&
        item.index < session.questions.length &&
        Number.isInteger(item.selectedIndex) &&
        item.selectedIndex >= 0 &&
        item.selectedIndex <= 3
      ) {
        answerMap.set(item.index, item.selectedIndex);
      }
    }
  } else if (answers && typeof answers === 'object') {
    for (const [k, v] of Object.entries(answers)) {
      const idx = Number(k);
      const sel = Number(v);
      if (Number.isInteger(idx) && idx >= 0 && idx < session.questions.length && Number.isInteger(sel) && sel >= 0 && sel <= 3) {
        answerMap.set(idx, sel);
      }
    }
  }

  if (answerMap.size === 0) {
    mcqSessions.delete(sessionId);
    const e = new Error('No answers were submitted. Please select at least one answer to generate a report.');
    e.statusCode = 400;
    throw e;
  }

  // Build deterministic backend evaluation strictly for attempted questions ONLY
  const sortedIndices = [...answerMap.keys()].sort((a, b) => a - b);
  let correctCount = 0;
  const questionReview = [];
  const llmPayloadAttempted = [];

  for (const idx of sortedIndices) {
    const q = session.questions[idx];
    const selectedIndex = answerMap.get(idx);
    const isCorrect = selectedIndex === q.correctIndex;
    if (isCorrect) correctCount++;

    questionReview.push({
      questionNumber: questionReview.length + 1,
      question: q.question,
      options: q.options,
      selectedIndex,
      selectedAnswer: q.options[selectedIndex],
      correctIndex: q.correctIndex,
      correctAnswer: q.options[q.correctIndex],
      explanation: q.explanation,
      isCorrect,
    });

    // Strict prompt constraint: Send Groq ONLY question text, selected answer, and correctness!
    llmPayloadAttempted.push({
      question: q.question,
      selectedAnswer: q.options[selectedIndex],
      isCorrect,
    });
  }

  const totalAttempted = questionReview.length;
  const incorrectCount = totalAttempted - correctCount;
  const percentage = Math.round((correctCount / totalAttempted) * 10000) / 100;

  const jdInstruction =
    session.inputType === 'job_description'
      ? `\nTarget Job Description Context:\n"""\n${session.inputText}\n"""\nTailor your improvement recommendations to the requirements in this job description.`
      : `\nAssessment Subject: "${session.subjectLabel}" (Difficulty: ${session.difficulty})`;

  const reportPrompt = `You are an expert technical assessment evaluator for GradNet.
Analyze the candidate's attempted MCQ responses below.
IMPORTANT RULES:
- Treat this as a complete ${totalAttempted}-question assessment.
- Do NOT mention any originally planned range or early exit.
- Do NOT invent, change, or output a numerical score or percentage (the backend computes scoring separately).
- Independently classify topics/concepts directly from the question texts and responses below.${jdInstruction}

Attempted Questions and Responses:
${JSON.stringify(llmPayloadAttempted, null, 2)}

Return ONLY valid JSON with this exact schema:
{
  "strongAreas": ["specific topic or concept where candidate demonstrated mastery"],
  "weakAreas": ["specific topic or concept needing improvement"],
  "commonMistakes": ["concise recurring mistake pattern observed"],
  "mistakeAnalysis": [
    {
      "question": "Short question snippet or full text for an incorrect answer",
      "issue": "Why the candidate's selected reasoning appears flawed and what concept to review"
    }
  ],
  "recommendations": ["concrete next study/practice recommendation"],
  "overallSummary": "2-3 sentence objective assessment summary"
}`;

  let reportNarrative;
  let reportModelUsed = null;
  try {
    const llmRes = await callInterviewerLLM({
      operation: 'mcq_final_report',
      userId,
      systemPrompt: 'You output strictly valid JSON analytical reports with no markdown.',
      userPrompt: reportPrompt,
      temperature: 0.3,
      maxTokens: 3000,
      timeoutMs: 60000,
    });
    reportModelUsed = llmRes.modelUsed;
    reportNarrative = llmRes.parsed || {};
  } finally {
    // Delete temporary MCQ session once evaluation finishes or fails cleanly
    mcqSessions.delete(sessionId);
  }

  return {
    subjectLabel: session.subjectLabel,
    inputType: session.inputType,
    difficulty: session.difficulty,
    reportModelUsed,
    scoreSummary: {
      totalAttempted,
      correctCount,
      incorrectCount,
      percentage,
    },
    analysis: {
      strongAreas: Array.isArray(reportNarrative.strongAreas) ? reportNarrative.strongAreas : [],
      weakAreas: Array.isArray(reportNarrative.weakAreas) ? reportNarrative.weakAreas : [],
      commonMistakes: Array.isArray(reportNarrative.commonMistakes) ? reportNarrative.commonMistakes : [],
      mistakeAnalysis: Array.isArray(reportNarrative.mistakeAnalysis) ? reportNarrative.mistakeAnalysis : [],
      recommendations: Array.isArray(reportNarrative.recommendations) ? reportNarrative.recommendations : [],
      overallSummary:
        typeof reportNarrative.overallSummary === 'string' && reportNarrative.overallSummary.trim()
          ? reportNarrative.overallSummary.trim()
          : `You answered ${correctCount} out of ${totalAttempted} questions correctly (${percentage}%).`,
    },
    questionReview,
  };
}

// ------------------------------------------------------------------
// One-to-One Mock Interview Engine
// ------------------------------------------------------------------

/**
 * Validates optional resume relevance against the selected Role/Skill or Job Description.
 * Prevents unrelated resumes (or coincidental generic word overlap) and random text from
 * influencing interview questions, difficulty, or final report claims.
 */
async function assessResumeRelevance({ userId, inputType, inputText, resumeContext }) {
  if (!resumeContext || typeof resumeContext !== 'string' || !resumeContext.trim()) {
    return {
      hasResume: false,
      status: 'none',
      relevantSummary: null,
      notice: null,
      modelUsed: null,
    };
  }

  const structural = validateResumeContent(resumeContext);
  if (!structural.valid) {
    return {
      hasResume: false,
      status: 'invalid_ignored',
      relevantSummary: null,
      notice:
        'The uploaded file did not contain valid resume details and was ignored. Continuing the interview normally without resume-based questions.',
      modelUsed: null,
    };
  }

  const targetDesc =
    inputType === 'job_description'
      ? `Job Description:\n"""\n${inputText}\n"""`
      : `Selected Role / Skill / Subject: "${inputText}"`;

  const relevancePrompt = `You are a senior technical recruiter verifying whether an uploaded candidate resume is genuinely relevant to an upcoming interview.

TARGET INTERVIEW FOCUS:
${targetDesc}

EXTRACTED RESUME TEXT:
"""
${structural.extractedText.slice(0, 4500)}
"""

STRICT RELEVANCE VALIDATION RULES:
1. Identify the resume's core domain, technical skills, projects, education, and work experience.
2. Compare them against the TARGET INTERVIEW FOCUS.
3. Return "isRelevant": false if:
   - The resume is from an unrelated field (e.g., culinary/hospitality/medical/sales/mechanical resume for a React/SDE/DSA interview, or software resume for an unrelated non-tech discipline), OR
   - Overlap consists ONLY of generic workplace words or single common terms (such as "management", "team", "communication", "analysis", "problem solving", "project", "leadership").
4. Return "isRelevant": true ONLY if the resume shows genuinely meaningful and important alignment (such as relevant projects, technical stack, core domain skills, coursework/degree, or work experience worth exploring when helpful during this interview); otherwise return "isRelevant": false — never force relevance for minor overlap or generic terms.
5. If "isRelevant": true, extract a concise "relevantHighlights" summary (under 1400 characters) covering ONLY high-value items:
   - Major relevant projects and the candidate's actual contribution
   - Key technologies/frameworks and technical decisions
   - Relevant internships, work experience, responsibilities, or achievements
   (Ignore filler details, hobbies, or trivial coursework.)

Return ONLY valid JSON:
{
  "isRelevant": true,
  "reason": "1-sentence explanation of why the resume is or is not relevant",
  "relevantHighlights": "High-value resume highlights string if isRelevant is true, else null"
}`;

  const relRes = await callInterviewerLLM({
    operation: 'resume_relevance_check',
    userId,
    systemPrompt: 'You output strictly valid JSON evaluating candidate resume relevance accurately.',
    userPrompt: relevancePrompt,
    temperature: 0.1,
    maxTokens: 900,
    timeoutMs: 30000,
  });

  const parsed = relRes.parsed || {};
  const isRelevant = Boolean(parsed.isRelevant);
  if (!isRelevant) {
    return {
      hasResume: false,
      status: 'unrelated_ignored',
      relevantSummary: null,
      notice:
        'Your uploaded resume appears unrelated to the selected subject or job description, so it was ignored. Continuing the interview normally using standard role/JD questions.',
      modelUsed: relRes.modelUsed,
    };
  }

  const highlights = sanitizeText(parsed.relevantHighlights, 2000) || structural.extractedText.slice(0, 3500);
  return {
    hasResume: true,
    status: 'relevant_used',
    relevantSummary: highlights,
    notice: null,
    modelUsed: relRes.modelUsed,
  };
}

function buildResumeInstructionBlock(resumeContext) {
  if (resumeContext && typeof resumeContext === 'string' && resumeContext.trim().length > 0) {
    return `RELEVANT CANDIDATE RESUME HIGHLIGHTS PROVIDED:
"""
${resumeContext.trim()}
"""
INTELLIGENT RESUME GUIDANCE:
- Treat yourself as a real professional interviewer who has reviewed these resume highlights.
- Ask a resume-related question ONLY when the resume highlights contain something genuinely important and relevant to explore in connection with the selected role or job description (such as a major project architectural decision, key technical challenge, or relevant internship/work experience).
- Do NOT force resume questions, fixed percentages, or question quotas merely because a resume was uploaded; stay focused on core role or job-description topics whenever that is more valuable in the remaining time.
- Blend any resume-grounded questions naturally into the live conversation; NEVER split the interview into separate "resume" and "technical" phases.`;
  }

  return `NO RELEVANT RESUME IN USE:
STRICT NON-ASSUMPTION RULES:
- Use Role / Job Description questions and dynamic follow-ups derived solely from the candidate's live answers.
- NEVER ask questions about a resume, uploaded CV, unlisted personal projects, past work history, or educational background unless the candidate explicitly stated them during this interview.
- NEVER imply a resume exists or reserve question slots for resume review.`;
}

async function startMockInterview({ userId, inputType, inputText, difficulty, resumeContext = null }) {
  if (inputType === 'role' && !VALID_DIFFICULTIES.has(difficulty)) {
    const e = new Error('Invalid difficulty. Choose Beginner, Intermediate, or Hard.');
    e.statusCode = 400;
    throw e;
  }

  // Evaluate validity + domain relevance when resumeContext is supplied
  const relevance = await assessResumeRelevance({
    userId,
    inputType,
    inputText,
    resumeContext,
  });

  const hasResume = relevance.hasResume;
  const effectiveResumeContext = relevance.relevantSummary;
  const plannedMainQuestions =
    inputType === 'job_description' ? 7 : difficulty === 'Hard' ? 8 : difficulty === 'Intermediate' ? 7 : 6;

  const subjectSection =
    inputType === 'job_description'
      ? `Job Description:\n"""\n${inputText}\n"""\nInfer the interview difficulty level ("Beginner", "Intermediate", or "Hard") directly from this job description (never let any resume alter this difficulty).`
      : `Target Role / Skill / Subject: "${inputText}"\nDifficulty Level: "${difficulty}"`;

  const prompt = `You are a professional human technical interviewer conducting a realistic, focused 1-on-1 interview for GradNet (~15-25 minutes total interview duration).

${subjectSection}

${buildResumeInstructionBlock(hasResume ? effectiveResumeContext : null)}

NATURAL TOPIC & QUESTION GUIDANCE:
- Select important topics naturally based on the target role/JD and the available interview duration — prioritize high-impact core areas rather than trying to squeeze every possible topic into the session.
- Draw on genuinely commonly asked real technical interview and placement-test questions/patterns relevant to the role, tech stack, or job description (without fabricating company-specific question attributions).

Start the interview naturally:
1. Provide a brief, warm, professional greeting introducing the interview focus (without sounding robotic).
2. Ask Question 1 (an authentic opening question well-suited to "${inputType === 'role' ? inputText : 'this role'}" that invites genuine conceptual/practical discussion).
3. Tag "initialTopic" with a concise 2-5 word topic label for Question 1.

Return ONLY valid JSON:
{
  "subjectLabel": "Short clear role/subject title",
  "inferredDifficulty": "${inputType === 'job_description' ? 'Beginner | Intermediate | Hard' : difficulty}",
  "initialTopic": "Concise 2-5 word concept name",
  "greeting": "1-2 sentences welcoming the candidate naturally",
  "firstQuestion": "Clear spoken-friendly Question 1 text"
}`;

  const res = await callInterviewerLLM({
    operation: 'interview_start',
    userId,
    systemPrompt: 'You are a realistic professional interviewer. Output strictly valid JSON.',
    userPrompt: prompt,
    temperature: 0.45,
    maxTokens: 1500,
    timeoutMs: 45000,
  });

  const data = res.parsed || {};
  const resolvedDifficulty =
    inputType === 'job_description'
      ? VALID_DIFFICULTIES.has(data.inferredDifficulty)
        ? data.inferredDifficulty
        : 'Intermediate'
      : difficulty;

  const greeting =
    sanitizeText(data.greeting, 500) ||
    `Welcome! Today we will conduct a structured ${resolvedDifficulty}-level interview on ${sanitizeText(data.subjectLabel || inputText, 80)}.`;
  const firstQuestion =
    sanitizeText(data.firstQuestion, 800) ||
    `To begin, could you explain a core foundational concept in ${inputType === 'role' ? inputText : 'this target role'} that you use most often and why it matters in practice?`;

  return {
    subjectLabel: sanitizeText(data.subjectLabel, 120) || (inputType === 'role' ? inputText : 'Role Interview'),
    difficulty: resolvedDifficulty,
    hasResume,
    resumeStatus: relevance.status,
    resumeNotice: relevance.notice,
    resumeSummaryForSession: effectiveResumeContext,
    initialTopic: sanitizeText(data.initialTopic, 80) || null,
    plannedMainQuestions,
    greeting,
    firstQuestion,
    modelUsed: relevance.modelUsed && res.modelUsed === relevance.modelUsed ? res.modelUsed : res.modelUsed,
    provider: res.provider,
  };
}

function summarizeInterviewTrajectory(transcript = [], evaluations = []) {
  let consecutiveFollowUps = 0;
  for (let i = transcript.length - 1; i >= 0; i--) {
    if (transcript[i]?.isFollowUp) consecutiveFollowUps++;
    else break;
  }

  const evalByTurn = new Map();
  for (const ev of Array.isArray(evaluations) ? evaluations : []) {
    if (ev && ev.turnNumber !== undefined) evalByTurn.set(Number(ev.turnNumber), ev);
  }

  const ignoredConcepts = [];
  const unexploredReminderItems = [];
  const exploredLines = transcript.map((t, idx) => {
    const turnNo = t.turnNumber || idx + 1;
    const ev = evalByTurn.get(turnNo);
    const topic = t.topicCovered || ev?.topicCovered || null;
    const unknownType = t.unknownType || ev?.unknownType || 'none';
    if (unknownType === 'entire_concept' && topic) {
      ignoredConcepts.push(topic);
    }
    if (topic) unexploredReminderItems.push(topic);

    const statusTag = t.skipped
      ? 'SKIPPED'
      : unknownType === 'entire_concept'
      ? 'UNKNOWN_ENTIRE_CONCEPT'
      : unknownType === 'specific_question'
      ? 'UNKNOWN_SPECIFIC_QUESTION'
      : 'ANSWERED';
    return `Turn ${turnNo} [${t.isFollowUp ? 'Follow-up' : 'Main'}${topic ? ` | Concept: ${topic}` : ''} | ${statusTag}]:
  Interviewer: ${t.question}
  Candidate: ${t.skipped ? '[SKIPPED QUESTION]' : t.answer}`;
  });

  return {
    consecutiveFollowUps,
    priorTranscriptText: exploredLines.join('\n\n'),
    coveredConcepts: [...new Set(unexploredReminderItems)],
    unknownEntireConcepts: [...new Set(ignoredConcepts)],
  };
}

async function processInterviewTurn({
  userId,
  inputType,
  inputText,
  difficulty,
  hasResume,
  resumeContext,
  transcript = [],
  evaluations = [],
  currentQuestion,
  currentTurnNumber = 1,
  mainQuestionsAsked = 1,
  plannedMainQuestions = 7,
  answer = '',
  skipped = false,
}) {
  const cleanAnswer = sanitizeText(answer, 5000);
  if (!skipped && cleanAnswer.length === 0) {
    const e = new Error('Please speak or type an answer before submitting, or choose Skip Question.');
    e.statusCode = 400;
    throw e;
  }

  const MAX_TOTAL_TURNS = Math.max(plannedMainQuestions + 4, 11);
  const remainingTurnsEstimate = Math.max(0, MAX_TOTAL_TURNS - currentTurnNumber);
  const reachedPlannedEnd = currentTurnNumber >= plannedMainQuestions + 1;
  const forceComplete = currentTurnNumber >= MAX_TOTAL_TURNS;

  const trajectory = summarizeInterviewTrajectory(transcript, evaluations);
  const safeHasResume = Boolean(hasResume && resumeContext && validateResumeContent(resumeContext).valid);

  const prompt = `You are a senior human technical interviewer conducting an adaptive, realistic 1-on-1 interview. Perform ALL STEPS below in this single response:

1. EVALUATE THE LATEST ANSWER LIKE A REAL HUMAN INTERVIEWER:
   - Grade conceptual understanding, technical accuracy, completeness, and reasoning relative to WHAT THE QUESTION ACTUALLY ASKED — NEVER text similarity, exact keywords, or textbook recitation!
   - Give HIGH marks (9-10) when the candidate accurately explains the complete working mechanism and reasoning behind the concept asked, EVEN if expressed in simple plain English (everyday wording), different terminology, informal phrasing, or with minor grammar/spelling/speech-to-text mistakes.
   - CRITICAL ANTI-NITPICKING RULE: Do NOT deduct marks (or lower depthOfUnderstanding / problemSolving / score) just because a candidate in plain English did not volunteer unasked textbook trivia (for instance, do not expect "Base64URL encoding", "header.payload.signature dot structure", or "HS256 vs RS256" when asked generally how JWT auth works, if they already explained credential check -> signed token with user/expiry -> client header -> stateless signature/expiry verification cleanly!).
   - HONEST MISSING-DETAIL CHECK: Conversely, if the candidate omitted an *essential pillar* that explains *how/why the mechanism works* (for example, explaining JWT only as "a JSON string sent back on requests" with NO mention of cryptographic signing, secret/key verification, tamper prevention, expiry, or statelessness), deduct marks honestly into the 5-7.5 range depending on what is missing — never award 9-10 to a vague superficial summary.
   - Give LOW marks (0-4) when the explanation is fundamentally wrong, demonstrates genuine misunderstanding, is completely unrelated/irrelevant, or cannot answer.
   - Distinguish minor communication typos, grammar mistakes, or spoken-transcript quirks from true technical errors: candidate answers often come from live voice dictation (missing punctuation, run-on clauses, minor typos, or casual wording). NEVER lower score or sub-scores due to grammar, spelling, missing punctuation, or informal sentence structure when the technical reasoning is clear and sound.

2. HANDLE UNKNOWN / "I DON'T KNOW" ANSWERS CORRECTLY (CRITICAL):
   Classify "evaluation.unknownType" strictly as one of:
   - "entire_concept": Candidate explicitly says they do NOT know the overall concept at all (e.g., "I don't know sliding window at all", "I haven't learned Docker / JWT yet").
     -> Record this clearly in "evaluation.gaps" as an explicit conceptual gap, assign low score (0 to 1.5/10), DO NOT ask any more questions about that concept, MUST set "isFollowUp": false, and move to a DIFFERENT important role concept!
   - "specific_question": Candidate says they do NOT know the answer to this specific problem/question (e.g., "I don't know this particular question", "Not sure how to solve this exact K-subarray problem", or gives only high-level concept awareness while admitting they don't know this specific answer).
     -> Record specifically in "evaluation.gaps" that they could not answer this particular question (do NOT falsely state total ignorance of the whole concept unless they said so), reduce marks accordingly (0-2/10 if zero substance; 2.5-4.5/10 only if solid partial conceptual intuition was genuinely demonstrated), DO NOT ask a reworded or slightly modified version of this unanswered question, MUST set "isFollowUp": false, and pivot to a DIFFERENT relevant concept!
   - "none": Candidate attempted to answer normally (including incorrect or unrelated attempts).

3. CHECK CONTRADICTIONS USING FULL INTERVIEW CONTEXT:
   - Compare the latest response carefully against ALL earlier turns in the transcript and any relevant resume highlights. Flag "contradictionDetected": true with a concise "contradictionNote" if the candidate contradicts an earlier statement, and factor the complete history into your next question decision.

4. NATURAL TOPIC SELECTION WITHIN INTERVIEW DURATION (NO PHASES OR QUOTAS):
   - Topics already touched in this interview: ${trajectory.coveredConcepts.length ? trajectory.coveredConcepts.join(', ') : '(Opening turn — extract from Question 1)'}
   - ${trajectory.unknownEntireConcepts.length ? `Concepts candidate explicitly does NOT know (DO NOT re-test these concepts): ${trajectory.unknownEntireConcepts.join(', ')}` : 'No prior entire-concept skips recorded yet.'}
   - Conversation pace: Turn ${currentTurnNumber} of ~${MAX_TOTAL_TURNS} max turns (~${remainingTurnsEstimate} exchanges remaining).
   - Follow human interviewer pacing:
     * NEVER use fixed topic allocations, percentages, question quotas, predefined phases, or rigid sequences.
     * NEVER try to force every possible topic into a short interview. When remaining time/turns are limited, prioritize the highest-value topics for the role/JD and naturally leave less important topics uncovered.
     * Allow enough room for meaningful follow-up questions when needed rather than rushing away prematurely.

5. INTELLIGENT FOLLOW-UPS AND CLARIFICATION:
   - Use dynamic follow-up questions based on the candidate's actual response, ONLY when genuinely necessary (never mechanically after every answer):
     * If the candidate's answer is vague, ambiguous, or insufficient to verify real understanding (while NOT stating they don't know the whole concept), set "isFollowUp": true and either reframe the underlying question in a clearer way OR use a spoken-friendly practical scenario to clarify whether they truly understand.
     * If a statement contradicts an earlier turn or resume highlight, set "isFollowUp": true to clarify gently using full interview context.
     * Once the candidate has demonstrated sufficient conceptual/practical understanding (clear reasoning with high marks), conclude this topic naturally ("isFollowUp": false) and move to another high-priority unexplored area rather than lingering or demanding unnecessary syntax details after a sound spoken explanation.
     * If the candidate explicitly stated they do NOT know the entire concept ("entire_concept"), record the knowledge gap, set "isFollowUp": false, and move cleanly to a different topic instead of repeatedly testing that concept.

6. WRITE NATURAL ACKNOWLEDGEMENT & NEXT QUESTION:
   - Acknowledge specifically what the candidate said (never generic filler like "Good answer" repeatedly), then ask your follow-up, clarification scenario, or next prioritized topic smoothly.

INTERVIEW CONTEXT:
- Mode: ${inputType === 'job_description' ? 'Job Description' : 'Role / Skill'}
- Target: ${inputText}
- Difficulty: ${difficulty}
- Progress: Turn ${currentTurnNumber} (~${remainingTurnsEstimate} turns remaining in session)
${buildResumeInstructionBlock(safeHasResume ? resumeContext : null)}

PREVIOUS TRANSCRIPT:
${trajectory.priorTranscriptText || '(First question turn)'}

LATEST QUESTION ASKED:
"${currentQuestion}"

CANDIDATE'S LATEST RESPONSE:
${skipped ? '[Candidate chose to SKIP this question]' : `"${cleanAnswer}"`}

DECISION GUIDANCE:
- ${
    forceComplete
      ? 'You MUST set "interviewComplete": true and "nextQuestion": null because the interview duration limit has been reached.'
      : reachedPlannedEnd
      ? 'Remaining session time is nearly finished. Wrap up cleanly by setting "interviewComplete": true unless one brief essential clarification or final high-priority check is genuinely needed.'
      : 'Decide naturally like a real interviewer whether to clarify/probe deeper on the current concept ("isFollowUp": true) or move on to another high-priority relevant topic ("isFollowUp": false) within the remaining time.'
  }

Return ONLY valid JSON matching this schema:
{
  "topicOfLatestQuestion": "Concise 2-5 word concept tested by LATEST QUESTION ASKED",
  "evaluation": {
    "score": 0,
    "technicalCorrectness": 0,
    "depthOfUnderstanding": 0,
    "problemSolving": 0,
    "communicationClarity": 0,
    "unknownType": "none | entire_concept | specific_question",
    "strengths": "Concise 1-sentence strength note or 'None observed' if skipped/incorrect/unknown",
    "gaps": "Concise 1-sentence conceptual or question-specific gap",
    "contradictionDetected": false,
    "contradictionNote": null
  },
  "acknowledgement": "Natural 1-2 sentence conversational response reacting directly to the candidate's answer",
  "interviewComplete": ${forceComplete ? 'true' : 'false'},
  "isFollowUp": false,
  "nextTopic": ${forceComplete ? 'null' : '"Concise 2-5 word concept for nextQuestion"'},
  "nextQuestion": ${forceComplete ? 'null' : '"Spoken-friendly next question or null if interviewComplete is true"'}
}
Note: All numeric score fields are on 0-10 (use 0 across scores if skipped).`;

  const res = await callInterviewerLLM({
    operation: 'interview_turn',
    userId,
    systemPrompt: 'You are a fair, insightful human technical interviewer. Output strictly valid JSON only.',
    userPrompt: prompt,
    temperature: 0.35,
    maxTokens: 2200,
    timeoutMs: 50000,
  });

  const data = res.parsed || {};
  const ev = data.evaluation || {};
  const clamp10 = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return skipped ? 0 : 5;
    return Math.min(10, Math.max(0, Math.round(n * 10) / 10));
  };

  let unknownType = ['none', 'entire_concept', 'specific_question'].includes(ev.unknownType)
    ? ev.unknownType
    : 'none';

  // Lightweight lexical guard if candidate literally submitted a pure "don't know" without LLM tagging it
  if (!skipped && unknownType === 'none' && cleanAnswer.length < 180) {
    if (/\b(don'?t|do\s+not|no\s+idea|never\s+(?:learned|studied|heard)|unfamiliar)\b.*\b(concept|topic|at\s+all|what\s+(?:that|this)\s+is)\b/i.test(cleanAnswer)) {
      unknownType = 'entire_concept';
    } else if (/^(?:i\s+)?(?:don'?t|do\s+not)\s+know(?:\s+(?:the\s+answer\s+to\s+)?this\s+(?:particular|specific)?\s*question)?[.!]*$/i.test(cleanAnswer)) {
      unknownType = 'specific_question';
    }
  }

  let score = skipped ? 0 : clamp10(ev.score);
  let technicalCorrectness = skipped ? 0 : clamp10(ev.technicalCorrectness);
  let depthOfUnderstanding = skipped ? 0 : clamp10(ev.depthOfUnderstanding);
  let problemSolving = skipped ? 0 : clamp10(ev.problemSolving);
  let communicationClarity = skipped ? 0 : clamp10(ev.communicationClarity);

  if (!skipped && unknownType === 'entire_concept') {
    score = Math.min(score, 2);
    technicalCorrectness = Math.min(technicalCorrectness, 2);
    depthOfUnderstanding = Math.min(depthOfUnderstanding, 1.5);
  } else if (!skipped && unknownType === 'specific_question') {
    score = Math.min(score, 4.5);
    technicalCorrectness = Math.min(technicalCorrectness, 4.5);
  }

  const complete = forceComplete ? true : Boolean(data.interviewComplete) && currentTurnNumber >= Math.max(5, plannedMainQuestions - 1);
  const nextQuestion = complete ? null : sanitizeText(data.nextQuestion, 800);
  const effectiveComplete = complete || !nextQuestion;
  // Never ask follow-up when candidate explicitly stated not knowing this concept or specific question
  const isFollowUp =
    effectiveComplete || unknownType !== 'none' ? false : Boolean(data.isFollowUp);

  const topicCovered = sanitizeText(data.topicOfLatestQuestion, 80) || null;
  const nextTopic = effectiveComplete ? null : sanitizeText(data.nextTopic, 80) || null;

  return {
    modelUsed: res.modelUsed,
    provider: res.provider,
    topicCovered,
    nextTopic,
    evaluation: {
      turnNumber: currentTurnNumber,
      topicCovered,
      unknownType: skipped ? 'none' : unknownType,
      question: currentQuestion,
      answer: skipped ? '[Skipped]' : cleanAnswer,
      skipped: Boolean(skipped),
      score,
      technicalCorrectness,
      depthOfUnderstanding,
      problemSolving,
      communicationClarity,
      strengths: sanitizeText(ev.strengths, 300) || (skipped ? 'Question skipped' : 'Attempted response'),
      gaps: sanitizeText(ev.gaps, 300) || (skipped ? 'No response provided' : 'None noted'),
      contradictionDetected: Boolean(ev.contradictionDetected),
      contradictionNote: ev.contradictionDetected ? sanitizeText(ev.contradictionNote, 300) : null,
    },
    acknowledgement:
      sanitizeText(data.acknowledgement, 500) ||
      (skipped
        ? "No problem at all, let's move on to another area."
        : "Thanks for sharing that. Let's continue."),
    interviewComplete: effectiveComplete,
    isFollowUp,
    nextQuestion,
    nextMainQuestionsAsked: effectiveComplete
      ? mainQuestionsAsked
      : isFollowUp
      ? mainQuestionsAsked
      : mainQuestionsAsked + 1,
  };
}

async function generateInterviewFinalReport({
  userId,
  inputType,
  inputText,
  subjectLabel,
  difficulty,
  hasResume,
  resumeContext,
  evaluations = [],
}) {
  if (!Array.isArray(evaluations) || evaluations.length === 0) {
    const e = new Error('No interview responses recorded to generate a final report.');
    e.statusCode = 400;
    throw e;
  }

  // Only include resume observations if a genuinely valid & verified resume session was active
  const verifiedHasResume = Boolean(
    hasResume &&
      typeof resumeContext === 'string' &&
      resumeContext.trim().length >= 80 &&
      (resumeContext.trim().length > 250 || validateResumeContent(resumeContext).valid || /\b(project|experience|intern|skill|education)\b/i.test(resumeContext))
  );

  // Deterministic backend rubric averages from stored per-question evaluations
  const n = evaluations.length;
  const avg = (key) => Math.round((evaluations.reduce((s, e) => s + Number(e[key] || 0), 0) / n) * 10) / 10;
  const rubricMeans = {
    technicalCorrectness: avg('technicalCorrectness'),
    depthOfUnderstanding: avg('depthOfUnderstanding'),
    problemSolving: avg('problemSolving'),
    communicationClarity: avg('communicationClarity'),
  };
  const overallOutOf100 = Math.round((evaluations.reduce((s, e) => s + Number(e.score || 0), 0) / n) * 10);

  const resumeDirective = verifiedHasResume
    ? `A valid AND role-relevant resume WAS uploaded and used during this interview:\n"""\n${sanitizeText(resumeContext, 4000)}\n"""\nInclude an array of "resumeObservations" (2-4 concise observations) referencing the candidate's relevant projects/skills alongside their actual answers.`
    : `NO relevant resume was used in this interview (either none uploaded, or uploaded file was unrelated/invalid and ignored). You MUST return "resumeObservations": null, MUST NOT claim any resume was evaluated, and MUST NOT penalize or mention an unrelated upload.`;

  const prompt = `You are a senior hiring panelist preparing the final evaluation report for a completed GradNet 1-on-1 mock interview.

Subject: ${subjectLabel} (${inputType === 'job_description' ? 'Job Description-Based' : 'Role/Skill-Based'}, Difficulty: ${difficulty})
Target Context: ${inputText}
${resumeDirective}

Question-wise Stored Transcript & Evaluations:
${JSON.stringify(evaluations, null, 2)}

Synthesize a clear, constructive final report matching the stored evaluations accurately:
- Distinguish complete conceptual unknowns ("entire_concept") from single-question gaps ("specific_question") fairly.
- Evaluate the candidate strictly on their actual technical understanding, reasoning, and answers (ignoring minor wording/grammar variations).
Return ONLY valid JSON:
{
  "strongAreas": ["3-5 concrete strong areas demonstrated"],
  "weakAreas": ["3-5 concrete weak areas or knowledge gaps"],
  "contradictionsOrUnclearStatements": ["Any contradictory claims or unclear explanations across turns, or empty array [] if none"],
  "resumeObservations": ${verifiedHasResume ? '["observation 1", "observation 2"]' : 'null'},
  "improvementRecommendations": ["3-5 actionable improvement recommendations"],
  "topicsToStudyNext": ["4-6 specific topics/concepts to study next"],
  "overallFeedback": "3-4 sentence comprehensive panel summary"
}`;

  const res = await callInterviewerLLM({
    operation: 'interview_final_report',
    userId,
    systemPrompt: 'You produce accurate structured JSON hiring evaluation reports.',
    userPrompt: prompt,
    temperature: 0.3,
    maxTokens: 3000,
    timeoutMs: 60000,
  });

  const data = res.parsed || {};
  return {
    subjectLabel,
    inputType,
    difficulty,
    hasResume: verifiedHasResume,
    reportModelUsed: res.modelUsed,
    overallScore: overallOutOf100,
    rubricScores: rubricMeans,
    totalQuestionsAsked: n,
    skippedCount: evaluations.filter((e) => e.skipped).length,
    questionWiseEvaluation: evaluations,
    strongAreas: Array.isArray(data.strongAreas) ? data.strongAreas : [],
    weakAreas: Array.isArray(data.weakAreas) ? data.weakAreas : [],
    contradictionsOrUnclearStatements: Array.isArray(data.contradictionsOrUnclearStatements)
      ? data.contradictionsOrUnclearStatements
      : [],
    // Strictly omit resumeObservations if no relevant resume was used
    resumeObservations: verifiedHasResume && Array.isArray(data.resumeObservations) ? data.resumeObservations : null,
    improvementRecommendations: Array.isArray(data.improvementRecommendations) ? data.improvementRecommendations : [],
    topicsToStudyNext: Array.isArray(data.topicsToStudyNext) ? data.topicsToStudyNext : [],
    overallFeedback:
      sanitizeText(data.overallFeedback, 1500) ||
      `Interview completed across ${n} questions with an overall score of ${overallOutOf100}/100.`,
  };
}

module.exports = {
  MCQ_QUESTION_RANGES,
  VALID_DIFFICULTIES,
  validateSubjectInput,
  validateJobDescriptionInput,
  pickRandomCountInRange,
  assessResumeRelevance,
  startMcqAssessment,
  submitMcqAssessment,
  startMockInterview,
  processInterviewTurn,
  generateInterviewFinalReport,
  _internal: {
    mcqSessions,
    validateAndNormalizeMcqItem,
    buildMcqGenerationPrompt,
    summarizeInterviewTrajectory,
  },
};
