const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const {
  performCompanyResearchWithTavily,
  buildJoinedSkillPhrase,
  getCompanyAliases,
  extractUrlCompanyConflict,
  textMatchesAnyAlias,
  countDistinctCompaniesInTitle,
} = require('./tavilyService');

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_TIMEOUT_MS = 150000;
const URL_CHECK_TIMEOUT_MS = 3500;

const VALID_PRIORITIES = new Set([
  'High-Priority',
  'Foundational',
  'Revision',
  'Company-Focused',
  'Advanced',
]);

const VALID_RESOURCE_TYPES = new Set(['video', 'practice', 'reading']);

const KEYBOARD_MASH_RE =
  /(asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|qazw|wsxe|edcr)/i;

const PLACEHOLDER_TOKENS = new Set([
  'asdf', 'asdfgh', 'asdfghjkl', 'qwerty', 'qwert', 'zxcv', 'zxcvbn',
  'xyz', 'xyz123', 'abc', 'abc123', 'test', 'testing', 'sample', 'dummy',
  'random', 'meaningless', 'gibberish', 'blah', 'foo', 'bar', 'baz',
  'lorem', 'ipsum', 'none', 'null', 'undefined', 'hello', 'hi', 'hey',
  'na', 'n/a', 'idk', 'whatever', 'something', 'anything', 'nothing',
]);

const ALLOWED_SINGLE_OR_SHORT_SKILLS = new Set([
  'c', 'c++', 'c#', 'r', 'go', 'js', 'ts', 'py', 'ai', 'ml', 'dl', 'rl',
  'cv', 'nlp', 'llm', 'dsa', 'hr', 'qa', 'ui', 'ux', 'ui/ux', 'os', 'cn',
  'dbms', 'oop', 'oops', 'sql', 'nosql', 'aws', 'gcp', 'azure', 'ios',
  'php', 'css', 'html', 'xml', 'api', 'rest', 'grpc', 'git', 'ci/cd',
  'sde', 'sre', 'dba', 'seo', 'sem', 'ppc', 'erp', 'crm', 'sap', 'bi',
  'iot', 'ar', 'vr', 'xr', '3d', 'web3', 'cad', 'cam', 'vlsi', 'rtl',
  'vhdl', 'fpga', 'rtos', 'cuda', 'mern', 'mean', 'mevn', 'lamp',
  'jwt', 'sso', 'iam', 'soc', 'grc', 'etl', 'elt', 'dbt', 'airflow',
  'k8s', 'tdd', 'bdd', 'ddd', 'mvc', 'mvvm', 'graphql', 'nextjs', 'nestjs',
]);

const GENERAL_COMPANY_ALIASES = new Set([
  '',
  'general',
  'general preparation',
  'general prep',
  'general roadmap',
  'any',
  'any company',
  'none',
  'no company',
  'not specific',
  'self study',
  'n/a',
  'na',
]);

const ALLOWED_SHORT_COMPANY_ABBREVS = new Set([
  'ibm', 'hp', 'hpe', 'ey', 'pwc', 'kpmg', 'tcs', 'hcl', 'lti', 'sap',
  'adp', 'amd', 'arm', 'aws', 'ge', 'gm', 'lg', '3m', 'zs', 'dxc',
  'wns', 'ubs', 'rbc', 'hsbc', 'ing', 'bny', 'jpm', 'bofa', 'citi',
  'aig', 'axa', 'dell', 'sony', 'uber', 'lyft', 'meta', 'visa', 'zoom',
  'ebay', 'etsy', 'okta', 'nxp', 'ti', 'st', 'jio', 'ola', 'byju',
]);

function sanitizeInputText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function isGibberishWord(rawToken, extraAllowedSet = ALLOWED_SINGLE_OR_SHORT_SKILLS) {
  const clean = rawToken.toLowerCase().replace(/^[^a-z0-9+#&/]+|[^a-z0-9+#&/]+$/g, '');
  if (!clean) return false;
  if (extraAllowedSet.has(clean)) return false;
  if (/^\d+$/.test(clean)) return false;

  // Mixed alphanumeric strings like "abc123", "x9k2" (except versions/domains like web3, 3d, s3, v2)
  if (/[a-z]/.test(clean) && /\d/.test(clean)) {
    if (!/^(web3|l[1-3]|[23]d|s3|ec2|v\d+|c\+\+|k8s|h2o|[45]g|f#|python3|angular\d+|vue\d+|es\d+)$/i.test(clean)) {
      return true;
    }
  }
  if (KEYBOARD_MASH_RE.test(clean)) return true;
  if (/(.)\1{2,}/.test(clean)) return true;
  if (/^(random|dummy|fake|invalid|gibberish|meaningless|placeholder)[a-z0-9]+$/i.test(clean)) {
    return true;
  }
  if (/^(abc|xyz)[a-z]{2,}$/i.test(clean) || /^[a-z]{2,}(xyz|qwe|asd|zxc)$/i.test(clean)) {
    return true;
  }

  const alphaOnly = clean.replace(/[^a-z]/g, '');
  if (alphaOnly.length >= 4 && !/[aeiouy]/.test(alphaOnly)) return true;
  if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(alphaOnly)) return true;
  return false;
}

/**
 * Contextually validates the skill or technical role without restricting
 * legitimate domains, abbreviations, or specialized subjects.
 */
function validateSkillOrRole(rawSkillOrRole) {
  const INVALID_MSG =
    'Please enter a valid skill or technical role to generate your learning roadmap.';

  const text = sanitizeInputText(rawSkillOrRole).replace(/\s+/g, ' ');
  if (!text || text.length > 150) {
    return { valid: false, message: INVALID_MSG };
  }

  const lower = text.toLowerCase();
  if (ALLOWED_SINGLE_OR_SHORT_SKILLS.has(lower)) {
    return { valid: true, sanitized: text };
  }

  if (text.length < 2) {
    return { valid: false, message: INVALID_MSG };
  }

  if (/[?!]/.test(text)) {
    return { valid: false, message: INVALID_MSG };
  }

  // Reject conversational prompts or full unrelated sentences
  if (
    /^(hello|hi|hey|how\s+are|who\s+is|what\s+is|why\s+is|when\s+is|where\s+is|tell\s+me|can\s+you|could\s+you|would\s+you|please\s+help|i\s+am\s+bored|this\s+is\s+a|just\s+testing|random\s+text|meaningless|write\s+a\s+(poem|story|joke))/i.test(
      text
    )
  ) {
    return { valid: false, message: INVALID_MSG };
  }

  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 2 || letterCount / Math.max(nonSpace.length, 1) < 0.55) {
    return { valid: false, message: INVALID_MSG };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 10) {
    return { valid: false, message: INVALID_MSG };
  }

  // Reject bare short words unless recognized tech/role abbreviation
  if (words.length === 1) {
    const cleanSingle = words[0].toLowerCase().replace(/[^a-z0-9+#&/]/g, '');
    if (cleanSingle.length < 3 && !ALLOWED_SINGLE_OR_SHORT_SKILLS.has(cleanSingle)) {
      return { valid: false, message: INVALID_MSG };
    }
    if (cleanSingle.length === 3 && !/[aeiouy]/.test(cleanSingle) && !ALLOWED_SINGLE_OR_SHORT_SKILLS.has(cleanSingle)) {
      return { valid: false, message: INVALID_MSG };
    }
  }

  let gibberishCount = 0;
  let meaningfulCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/^[^a-z0-9+#&/]+|[^a-z0-9+#&/]+$/g, '');
    if (!clean) continue;
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w)) {
      gibberishCount++;
    } else {
      meaningfulCount++;
    }
  }

  if (meaningfulCount === 0) {
    return { valid: false, message: INVALID_MSG };
  }

  if (gibberishCount > 0 && gibberishCount >= Math.ceil(words.length / 2)) {
    return { valid: false, message: INVALID_MSG };
  }

  return { valid: true, sanitized: text };
}

const PROTECTED_AND_PHRASES = [
  { re: /\bdata\s+structures?\s+and\s+algorithms?\b/gi, placeholder: '__COMPOUND_DSA__' },
  { re: /\bdesign\s+and\s+analysis\s+of\s+algorithms?\b/gi, placeholder: '__COMPOUND_DAA__' },
  { re: /\bresearch\s+and\s+development\b/gi, placeholder: '__COMPOUND_RND__' },
  { re: /\bsales\s+and\s+marketing\b/gi, placeholder: '__COMPOUND_SM__' },
  { re: /\bidentity\s+and\s+access(?:\s+management)?\b/gi, placeholder: '__COMPOUND_IAM__' },
  { re: /\bmergers?\s+and\s+acquisitions?\b/gi, placeholder: '__COMPOUND_MA__' },
  { re: /\bprobability\s+and\s+statistics\b/gi, placeholder: '__COMPOUND_PS__' },
  { re: /\bcomputer\s+organization\s+and\s+architecture\b/gi, placeholder: '__COMPOUND_COA__' },
  { re: /\bsignals?\s+and\s+systems?\b/gi, placeholder: '__COMPOUND_SS__' },
  { re: /\bhtml\s+and\s+css\b/gi, placeholder: '__COMPOUND_HTMLCSS__' },
];

/**
 * Parses one or more skills/roles separated by commas, semicolons, newlines, or "and",
 * trims whitespace, removes duplicates, validates each entry independently,
 * skips isolated meaningless tokens if at least one valid skill exists,
 * and rejects only if zero valid skills remain.
 */
function parseAndValidateSkills(rawInput) {
  const INVALID_MSG =
    'Please enter a valid skill or technical role to generate your learning roadmap.';

  const text = sanitizeInputText(rawInput).replace(/\s+/g, ' ');
  if (!text || text.length > 300) {
    return { valid: false, message: INVALID_MSG };
  }

  // Mask well-known atomic compound terms that legitimately include "and"
  let masked = text;
  const restoredValues = new Map();
  PROTECTED_AND_PHRASES.forEach((rule, idx) => {
    masked = masked.replace(rule.re, (match) => {
      const token = `${rule.placeholder}_${idx}__`;
      restoredValues.set(token, match.trim());
      return token;
    });
  });

  // Split on commas, semicolons, newlines, and natural-language "and" separators
  const rawSegments = masked
    .split(/(?:[,;\n]+|\s+(?:and|&)\s+)/i)
    .map((seg) => {
      let restored = seg;
      for (const [token, original] of restoredValues.entries()) {
        restored = restored.replace(token, original);
      }
      return restored.replace(/^[\s,;&]+|[\s,;&]+$/g, '').trim();
    })
    .filter(Boolean);

  if (rawSegments.length === 0) {
    return { valid: false, message: INVALID_MSG };
  }

  const validSkills = [];
  const ignoredInvalidEntries = [];
  const seenLower = new Set();

  for (const segment of rawSegments) {
    const check = validateSkillOrRole(segment);
    if (check.valid) {
      const key = check.sanitized.toLowerCase();
      if (!seenLower.has(key)) {
        seenLower.add(key);
        validSkills.push(check.sanitized);
      }
    } else {
      ignoredInvalidEntries.push(segment);
    }
  }

  if (validSkills.length === 0) {
    return { valid: false, message: INVALID_MSG };
  }

  const notice =
    ignoredInvalidEntries.length > 0
      ? `Ignored unrecognized entries (${ignoredInvalidEntries.join(', ')}) and continued with: ${buildJoinedSkillPhrase(validSkills)}.`
      : null;

  return {
    valid: true,
    validSkills,
    ignoredInvalidEntries,
    sanitizedJoined: buildJoinedSkillPhrase(validSkills),
    notice,
  };
}

/**
 * Parses flexible duration strings (integers & decimals across years, months, weeks, days)
 * and falls back safely to 3 months without rejecting the request.
 */
function parseDurationInput(rawDuration) {
  const FALLBACK_RESULT = {
    usedFallback: true,
    originalInput: sanitizeInputText(rawDuration),
    normalizedLabel: '3 months (Default Fallback)',
    totalMonths: 3,
    expectedMonthBlocks: 3,
    totalWeeks: 13,
    totalDays: 91,
    scheduleGranularity: 'weekly',
    notice:
      'The entered preparation duration could not be interpreted clearly. Generating a balanced 3-month (13-week) roadmap as a fallback.',
  };

  const text = sanitizeInputText(rawDuration).replace(/\s+/g, ' ');
  if (!text) {
    return FALLBACK_RESULT;
  }

  // Reject obvious nonsensical negatives/zero explicitly
  if (/-\s*\d/.test(text)) {
    return FALLBACK_RESULT;
  }

  const compoundPattern =
    /(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|mths?|weeks?|wks?|w|days?|d)\b/gi;

  let totalDaysFloat = 0;
  let matchCount = 0;
  let match;
  const matchedParts = [];

  while ((match = compoundPattern.exec(text)) !== null) {
    const num = parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if (!Number.isFinite(num) || num <= 0) {
      return FALLBACK_RESULT;
    }
    matchCount++;

    if (unit.startsWith('y')) {
      totalDaysFloat += num * 365;
      matchedParts.push(`${match[1]} ${num === 1 ? 'year' : 'years'}`);
    } else if (unit.startsWith('m')) {
      totalDaysFloat += num * 30.4375;
      matchedParts.push(`${match[1]} ${num === 1 ? 'month' : 'months'}`);
    } else if (unit.startsWith('w')) {
      totalDaysFloat += num * 7;
      matchedParts.push(`${match[1]} ${num === 1 ? 'week' : 'weeks'}`);
    } else if (unit.startsWith('d')) {
      totalDaysFloat += num;
      matchedParts.push(`${match[1]} ${num === 1 ? 'day' : 'days'}`);
    }
  }

  if (matchCount === 0 || totalDaysFloat <= 0) {
    return FALLBACK_RESULT;
  }

  // Ensure leftover unrecognized words are minor connectors only ("and", "for", "approx", "~")
  const remainder = text
    .replace(compoundPattern, '')
    .replace(/[~,.\-+]/g, ' ')
    .replace(/\b(and|for|about|around|approx|approximately|roughly|nearly|to|of)\b/gi, '')
    .trim();

  if (remainder.length > 0) {
    return FALLBACK_RESULT;
  }

  // Guard against absurdly tiny (< 1 day) or multi-decade durations (> 10 years)
  if (totalDaysFloat < 1 || totalDaysFloat > 3650) {
    return FALLBACK_RESULT;
  }

  const totalDays = Math.max(1, Math.round(totalDaysFloat));
  const totalWeeks = Math.max(1, Math.round(totalDaysFloat / 7));
  const exactMonthsFloat = totalDaysFloat / 30.4375;
  const nearestIntMonths = Math.round(exactMonthsFloat);
  const isNearIntMonth = Math.abs(exactMonthsFloat - nearestIntMonths) < 0.04;
  const totalMonths = isNearIntMonth ? nearestIntMonths : Number(exactMonthsFloat.toFixed(2));
  const expectedMonthBlocks = Math.max(
    1,
    Math.min(12, isNearIntMonth ? nearestIntMonths : Math.ceil(exactMonthsFloat))
  );

  return {
    usedFallback: false,
    originalInput: text,
    normalizedLabel: matchedParts.join(' '),
    totalMonths,
    expectedMonthBlocks,
    totalWeeks,
    totalDays,
    scheduleGranularity: totalWeeks > 26 ? 'grouped_weeks' : 'weekly',
    notice: null,
  };
}

/**
 * Normalizes target company into either a recognized company-specific research mode
 * or General mode (when empty, "General", or meaningless/random text).
 */
function normalizeCompanyInput(rawCompany) {
  const text = sanitizeInputText(rawCompany).replace(/\s+/g, ' ');
  const lower = text.toLowerCase();

  if (GENERAL_COMPANY_ALIASES.has(lower)) {
    return {
      isCompanySpecific: false,
      companyName: 'General',
      usedFallback: false,
      notice: null,
    };
  }

  const fallbackResult = {
    isCompanySpecific: false,
    companyName: 'General',
    usedFallback: true,
    notice:
      'The entered target company could not be recognized as a specific organization. Generating a General learning roadmap instead.',
  };

  if (text.length > 100 || /[?!]/.test(text)) {
    return fallbackResult;
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) {
    return fallbackResult;
  }

  if (
    /^(hello|hi|hey|how\s+are|what\s+is|tell\s+me|random|meaningless|testing|idk|no\s+idea)/i.test(
      text
    )
  ) {
    return fallbackResult;
  }

  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 2 || letterCount / Math.max(nonSpace.length, 1) < 0.5) {
    return fallbackResult;
  }

  if (words.length === 1) {
    const cleanSingle = words[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanSingle.length < 2) {
      return fallbackResult;
    }
    if (
      cleanSingle.length === 2 &&
      !ALLOWED_SHORT_COMPANY_ABBREVS.has(cleanSingle) &&
      !/[aeiouy]/.test(cleanSingle)
    ) {
      return fallbackResult;
    }
    if (
      cleanSingle.length === 3 &&
      !ALLOWED_SHORT_COMPANY_ABBREVS.has(cleanSingle) &&
      !/[aeiouy]/.test(cleanSingle)
    ) {
      return fallbackResult;
    }
  }

  let gibberishCount = 0;
  let meaningfulCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!clean) continue;
    if (
      PLACEHOLDER_TOKENS.has(clean) ||
      isGibberishWord(w, ALLOWED_SHORT_COMPANY_ABBREVS)
    ) {
      gibberishCount++;
    } else {
      meaningfulCount++;
    }
  }

  if (meaningfulCount === 0 || (gibberishCount > 0 && gibberishCount >= Math.ceil(words.length / 2))) {
    return fallbackResult;
  }

  return {
    isCompanySpecific: true,
    companyName: text,
    usedFallback: false,
    notice: null,
  };
}

function getConfiguredGeminiModel() {
  const configured = (process.env.GEMINI_MODEL || '').trim();
  return configured || DEFAULT_GEMINI_MODEL;
}

const ROADMAP_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    skillOrRole: { type: 'STRING' },
    interpretedTarget: { type: 'STRING' },
    interpretedSkills: { type: 'ARRAY', items: { type: 'STRING' } },
    abbreviationExpandedFrom: { type: 'STRING' },
    targetCompany: { type: 'STRING' },
    isCompanySpecific: { type: 'BOOLEAN' },
    durationSummary: {
      type: 'OBJECT',
      properties: {
        requestedLabel: { type: 'STRING' },
        totalMonths: { type: 'NUMBER' },
        totalWeeks: { type: 'INTEGER' },
        totalDays: { type: 'INTEGER' },
        totalAllocatedHours: { type: 'NUMBER' },
        isCrashCourse: { type: 'BOOLEAN' },
        pacingNote: { type: 'STRING' },
      },
      required: ['requestedLabel', 'totalMonths', 'totalWeeks', 'totalDays', 'isCrashCourse', 'pacingNote'],
    },
    overview: {
      type: 'OBJECT',
      properties: {
        overallStrategy: { type: 'STRING' },
        keyFocusAreas: { type: 'ARRAY', items: { type: 'STRING' } },
        skillAllocations: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              skillName: { type: 'STRING' },
              timeShareLabel: { type: 'STRING' },
              focusSummary: { type: 'STRING' },
            },
            required: ['skillName', 'timeShareLabel', 'focusSummary'],
          },
        },
        integratedProjects: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              skillsCombined: { type: 'ARRAY', items: { type: 'STRING' } },
              description: { type: 'STRING' },
              targetWeek: { type: 'STRING' },
            },
            required: ['title', 'skillsCombined', 'description', 'targetWeek'],
          },
        },
      },
      required: ['overallStrategy', 'keyFocusAreas'],
    },
    existingKnowledgeAnalysis: {
      type: 'OBJECT',
      properties: {
        summary: { type: 'STRING' },
        masteredTopics: { type: 'ARRAY', items: { type: 'STRING' } },
        partialTopics: { type: 'ARRAY', items: { type: 'STRING' } },
        unstudiedTopics: { type: 'ARRAY', items: { type: 'STRING' } },
        revisionTopics: { type: 'ARRAY', items: { type: 'STRING' } },
        missingPrerequisites: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'summary',
        'masteredTopics',
        'partialTopics',
        'unstudiedTopics',
        'revisionTopics',
        'missingPrerequisites',
      ],
    },
    months: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          monthNumber: { type: 'INTEGER' },
          monthTitle: { type: 'STRING' },
          monthObjective: { type: 'STRING' },
          weeks: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                weekNumber: { type: 'INTEGER' },
                weekLabel: { type: 'STRING' },
                durationWeeks: { type: 'INTEGER' },
                estimatedDuration: { type: 'STRING' },
                totalStudyHours: { type: 'NUMBER' },
                skillsCovered: { type: 'ARRAY', items: { type: 'STRING' } },
                topics: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      title: { type: 'STRING' },
                      skillFocus: { type: 'STRING' },
                      priority: {
                        type: 'STRING',
                        enum: [
                          'High-Priority',
                          'Foundational',
                          'Revision',
                          'Company-Focused',
                          'Advanced',
                        ],
                      },
                      studyHours: { type: 'NUMBER' },
                      estimatedTime: { type: 'STRING' },
                      priorityRationale: { type: 'STRING' },
                      concepts: { type: 'ARRAY', items: { type: 'STRING' } },
                    },
                    required: ['title', 'priority', 'studyHours', 'estimatedTime', 'concepts'],
                  },
                },
                practiceTargets: { type: 'ARRAY', items: { type: 'STRING' } },
                completionGoals: { type: 'ARRAY', items: { type: 'STRING' } },
                resources: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      title: { type: 'STRING' },
                      type: { type: 'STRING', enum: ['video', 'practice', 'reading'] },
                      platform: { type: 'STRING' },
                      description: { type: 'STRING' },
                      url: { type: 'STRING' },
                    },
                    required: ['title', 'type', 'platform', 'description', 'url'],
                  },
                },
              },
              required: [
                'weekNumber',
                'weekLabel',
                'durationWeeks',
                'estimatedDuration',
                'topics',
                'practiceTargets',
                'completionGoals',
                'resources',
              ],
            },
          },
        },
        required: ['monthNumber', 'monthTitle', 'monthObjective', 'weeks'],
      },
    },
    companyInsights: {
      type: 'OBJECT',
      properties: {
        companyName: { type: 'STRING' },
        researchQuality: { type: 'STRING', enum: ['sufficient', 'limited'] },
        supportedCompanySkills: { type: 'ARRAY', items: { type: 'STRING' } },
        generalFallbackSkills: { type: 'ARRAY', items: { type: 'STRING' } },
        officialGuidanceSummary: { type: 'STRING' },
        deprioritizedOrAvoidedTopics: { type: 'ARRAY', items: { type: 'STRING' } },
        limitationNote: { type: 'STRING' },
        adaptabilityDisclaimer: { type: 'STRING' },
        frequentlyReportedTopics: { type: 'ARRAY', items: { type: 'STRING' } },
        codingAssessmentPatterns: { type: 'ARRAY', items: { type: 'STRING' } },
        relevantDsaAndCoreAreas: { type: 'ARRAY', items: { type: 'STRING' } },
        codingRoundStrategies: { type: 'ARRAY', items: { type: 'STRING' } },
        importantAreasToRevise: { type: 'ARRAY', items: { type: 'STRING' } },
        timeManagementRecommendations: { type: 'ARRAY', items: { type: 'STRING' } },
        interviewSuggestions: { type: 'ARRAY', items: { type: 'STRING' } },
        officialVsCandidateDistinction: { type: 'STRING' },
        sources: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              url: { type: 'STRING' },
              sourceType: { type: 'STRING' },
            },
            required: ['title', 'url', 'sourceType'],
          },
        },
      },
      required: [
        'companyName',
        'researchQuality',
        'limitationNote',
        'adaptabilityDisclaimer',
        'frequentlyReportedTopics',
        'codingAssessmentPatterns',
        'relevantDsaAndCoreAreas',
        'codingRoundStrategies',
        'importantAreasToRevise',
        'timeManagementRecommendations',
        'interviewSuggestions',
        'officialVsCandidateDistinction',
        'sources',
      ],
    },
    finalPreparationStrategy: {
      type: 'OBJECT',
      properties: {
        revisionStrategy: { type: 'ARRAY', items: { type: 'STRING' } },
        mockAssessmentSchedule: { type: 'ARRAY', items: { type: 'STRING' } },
        weakAreaImprovementStrategy: { type: 'ARRAY', items: { type: 'STRING' } },
        finalRecommendations: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'revisionStrategy',
        'mockAssessmentSchedule',
        'weakAreaImprovementStrategy',
        'finalRecommendations',
      ],
    },
  },
  required: [
    'skillOrRole',
    'interpretedTarget',
    'interpretedSkills',
    'abbreviationExpandedFrom',
    'targetCompany',
    'isCompanySpecific',
    'durationSummary',
    'overview',
    'existingKnowledgeAnalysis',
    'months',
    'finalPreparationStrategy',
  ],
};

function formatTavilyResultsForPrompt(label, results) {
  if (!Array.isArray(results) || results.length === 0) {
    return `${label}: (No relevant results retrieved.)`;
  }
  const tierLabels = {
    official_company_guide: 'OFFICIAL COMPANY GUIDANCE',
    technical_interview_guide: 'CREDIBLE TECHNICAL INTERVIEW GUIDE',
    candidate_experience: 'CANDIDATE-REPORTED EXPERIENCE',
  };
  const formatted = results.map((r, i) => {
    const snippet = String(r.content || '').slice(0, 800).replace(/\s+/g, ' ').trim();
    const tierTag = tierLabels[r.sourceTier] || 'COMPANY RESEARCH';
    return `  [${i + 1}] [${tierTag}] Title: ${r.title}\n      URL: ${r.url}\n      Snippet: ${snippet}`;
  });
  return `${label}:\n${formatted.join('\n')}`;
}

function buildRoadmapPrompt({
  skillOrRole,
  skills = [skillOrRole],
  durationInfo,
  companyInfo,
  existingKnowledge,
  tavilyResearch = null,
}) {
  const validSkills = Array.isArray(skills) && skills.length > 0 ? skills : [skillOrRole];
  const isMultiSkill = validSkills.length > 1;
  const totalWeeks = durationInfo.totalWeeks;
  const expectedMonths = durationInfo.expectedMonthBlocks || Math.max(1, Math.round(durationInfo.totalMonths));
  const useGroupedWeeks = durationInfo.scheduleGranularity === 'grouped_weeks';

  const lines = [
    'You are an expert technical career mentor and curriculum architect.',
    'Generate ONE personalized, integrated, strictly time-bound learning roadmap based on ALL inputs below:',
    '',
    `1. Selected Skill(s) or Role(s): ${validSkills.map((s) => `"${s}"`).join(', ')}`,
    '   - Recognize abbreviations, short forms, and aliases accurately (e.g., DSA -> Data Structures and Algorithms, ML -> Machine Learning, DL -> Deep Learning, HR -> Human Resources, AI -> Artificial Intelligence, MERN -> MERN Stack Development).',
    '   - Populate "interpretedSkills" with the full expanded name for EVERY selected skill, "interpretedTarget" with a clear combined title covering all skills, and "abbreviationExpandedFrom" with any expanded abbreviations.',
    '   - ROLE-SCOPE DISCIPLINE (CRITICAL): Adapt strictly to the selected role(s) and expected seniority/experience level. Do NOT inject unrelated topics from other roles (e.g., do not insert heavy frontend UI boilerplate into a Data Engineer roadmap or irrelevant low-level OS trivia into Frontend Developer unless directly relevant).',
    ...(isMultiSkill
      ? [
          '   - COMBINED MULTI-SKILL INTEGRATION RULES (CRITICAL):',
          '     * Do NOT generate separate isolated roadmaps. Build ONE cohesive integrated schedule spanning all selected skills within the total preparation duration.',
          '     * Allocate time intelligently in "overview.skillAllocations" based on each skill’s complexity, dependencies, company emphasis (if any), and the student’s existing knowledge.',
          '     * Schedule complementary skills in parallel weeks/tracks where helpful, sequence prerequisite skills before dependent ones (e.g. Python/math/SQL foundations or ML before Deep Learning), and avoid repeating overlapping concepts.',
          '     * Include concrete integrated capstone/mini projects in "overview.integratedProjects" combining the selected skills together.',
          '     * Tag every week with "skillsCovered" and every topic with "skillFocus" so the student clearly sees balanced weekly targets and assessments across ALL selected skills.',
        ]
      : []),
    '',
    `2. Preparation Duration & Schedule Consistency: "${durationInfo.normalizedLabel}" (${durationInfo.totalDays} days total = ${totalWeeks} weeks, ${durationInfo.totalMonths} months).`,
    `   - STRICT MONTH & WEEK COUNT RULE: Create EXACTLY ${expectedMonths} month block(s) (monthNumber 1..${expectedMonths}). NEVER generate ${expectedMonths + 1} months for a ${durationInfo.totalMonths}-month request (e.g., a 4-month roadmap MUST have Month 1 to Month 4, NEVER Month 5).`,
    `   - The sum of ALL week entries' "durationWeeks" across all months MUST equal EXACTLY ${totalWeeks} weeks. Leave NO unexplained gaps.`,
    useGroupedWeeks
      ? `   - Because ${totalWeeks} weeks spans over 6 months, organize into ${expectedMonths} progressive phase/month blocks, where each "weeks" entry is a concise multi-week milestone (e.g., weekLabel: "Weeks 1-8", durationWeeks: 8, incrementing weekNumber sequentially 1, 2, 3...) and limit resources to 2-3 high-value URLs per block so total durationWeeks sums strictly to ${totalWeeks} weeks cleanly.`
      : `   - Schedule each individual week sequentially across the ${expectedMonths} months (weekNumber: 1..${totalWeeks}, weekLabel: "Week 1".."Week ${totalWeeks}", durationWeeks: 1 each, distributing e.g. 4-5 weeks per month across all ${expectedMonths} months so total durationWeeks = ${totalWeeks} and months = ${expectedMonths}).`,
    '   - INTELLIGENT STUDY-HOUR MATH (CRITICAL):',
    '     * Every topic MUST specify numeric "studyHours" (positive number, e.g. 6, 8, 12) and "estimatedTime" matching it (e.g. "8 hrs"), plus a concise "priorityRationale" explaining why it received those hours (company evidence weight, role weight, prerequisites, or user knowledge).',
    '     * Every week MUST set "totalStudyHours" equal to the EXACT sum of "studyHours" of all topics in that week.',
    '     * Allocate MORE studyHours, practice problems, and spaced revision to topics strongly backed by official guidance and consistent company evidence — NEVER treat every topic with equal hours automatically.',
    totalWeeks <= 4
      ? '   - Short duration: set durationSummary.isCrashCourse = true, prioritize highest-leverage fundamentals and interview essentials, and clearly explain in pacingNote what advanced topics are deferred for later study.'
      : '   - Balance foundational building, core practice, spaced revision periods, timed mock assessments, and final evaluation.',
    '',
    companyInfo.isCompanySpecific && tavilyResearch?.hasCredibleConnection
      ? `3. Target Company: "${companyInfo.companyName}" (Evidence-Backed Tavily Research Mode)`
      : `3. Target Company: "General" (General Preparation Mode)`,
    ...(companyInfo.isCompanySpecific && tavilyResearch?.hasCredibleConnection
      ? [
          `   - Credibly Supported Skills at ${companyInfo.companyName}: ${tavilyResearch.supportedSkills.join(', ') || 'None'}`,
          tavilyResearch.unsupportedSkills.length > 0
            ? `   - Skills WITHOUT specific ${companyInfo.companyName} evidence (cover via strong General industry preparation without claiming company-specific trends): ${tavilyResearch.unsupportedSkills.join(', ')}`
            : `   - All selected skills have retrieved research context for ${companyInfo.companyName}.`,
          '',
          `   Retrieved Tavily Web Research Strictly Filtered for ${companyInfo.companyName} (Official Guides Ranked First):`,
          formatTavilyResultsForPrompt(
            `Search 1 (${tavilyResearch.search1Query || 'Official Prep Guide & Priorities'})`,
            tavilyResearch.search1Results
          ),
          formatTavilyResultsForPrompt(
            `Search 2 (${tavilyResearch.search2Query || 'Assessments & Candidate Experiences'})`,
            tavilyResearch.search2Results
          ),
          '',
          '   - Company-Specific Prioritization, Official Guidance & Accuracy Rules (CRITICAL):',
          '     * OFFICIAL GUIDANCE PRECEDENCE: Prioritize [OFFICIAL COMPANY GUIDANCE] sources over isolated blogs or generic online assumptions. Record official guidance findings in "companyInsights.officialGuidanceSummary".',
          '     * EXPLICITLY DISCOURAGED / DEPRIORITIZED TOPICS: If an official company guide (or overwhelming company-role evidence) explicitly advises candidates NOT to spend time on or deprioritize a topic for THIS company and role (for instance, certain companies advise against spending prep time on Dynamic Programming for standard Software Engineer coding rounds), list it in "companyInsights.deprioritizedOrAvoidedTopics", keep its allocated studyHours minimal/zero (do NOT assign heavy weeks to it), and reallocate those study hours to high-evidence company priorities. Apply this ONLY when supported by THIS company’s retrieved/official guidance — NEVER apply one company’s rule to other companies.',
          '     * ACTUAL HOURS & ROADMAP DISTRIBUTION: Do NOT just attach a "Company-Focused" tag visually or group company prep into 1-2 weeks. Distribute "Company-Focused" topics across AT LEAST 2-3 months / phases of the roadmap with genuinely higher "studyHours" and targeted practice counts.',
          '     * BEHAVIORAL & SYSTEM DESIGN ALIGNMENT: Include behavioral criteria ONLY where grounded in company evidence (e.g., actual company principles/competencies retrieved above; NEVER invent values), and include System Design / Product Architecture / LLD ONLY when relevant to the role and target experience level, noting format varies by team, level, and location.',
          '     * NO FABRICATION: NEVER invent interview questions, fake frequencies, unsupported company trends, or URLs not present in the retrieved Tavily results above. Cite ONLY retrieved company sources inside "companyInsights.sources". Clearly distinguish official company info vs candidate-reported experiences vs general industry advice.',
        ]
      : [
          '   - Skip company-specific research completely. Base the roadmap on balanced industry-standard expectations.',
          '   - Include role-appropriate behavioral & architecture/system-design prep based strictly on the selected role and duration (no company assumptions).',
          '   - Set isCompanySpecific = false, targetCompany = "General", and omit or set companyInsights = null.',
        ]),
    '',
    existingKnowledge
      ? `4. Student Existing Knowledge:\n"""\n${existingKnowledge}\n"""`
      : '4. Student Existing Knowledge: (None provided — assume the student is starting as a beginner from scratch.)',
    ...(existingKnowledge
      ? [
          '   - MANDATORY PERSONALIZATION RULES:',
          '     * Identify: masteredTopics, partialTopics, unstudiedTopics, revisionTopics, and missingPrerequisites.',
          '     * Do NOT waste studyHours re-teaching mastered topics from scratch — assign brief revision/integration only if needed, and direct studyHours toward unstudied, high-priority company topics, weak areas, and missing prerequisites.',
          '     * Be careful: if a student says "basic knowledge" or "know a little", classify as partialTopics/revisionTopics rather than fully mastered.',
        ]
      : [
          '   - Set masteredTopics = [], partialTopics = [], revisionTopics = [], list foundational starting concepts in unstudiedTopics and missingPrerequisites if relevant, and build a clear beginner-friendly progression.',
        ]),
    '',
    'Actionability & Learning Materials Rules:',
    '- Every week MUST contain concrete topics (with priority in ["High-Priority", "Foundational", "Revision", "Company-Focused", "Advanced"]), numeric studyHours, key concepts, measurable practiceTargets (e.g., problem counts, mini-projects, timed exercises), clear completionGoals, and curated resources.',
    '- Weekly Recommended Learning Resources Rules (STRICT ALIGNMENT REQUIRED):',
    '  1. Before choosing resources for a week, read and analyze that exact week’s learning objectives, topics, subtopics/concepts, practice targets, and completion goals.',
    '  2. Recommend ONLY resources (video lectures/playlists, course lessons, official documentation pages, tutorials, and practice problem sets) that directly teach or help practise the SPECIFIC topics and tasks assigned to that week.',
    '  3. Ensure the combined resources for each week cover ALL major topics and learning objectives for that week—do not assume one resource covers multiple unrelated topics.',
    '  4. Prefer specific, direct URLs (exact documentation pages, topic tutorials, specific lecture series/videos, and topic-specific coding problem sets) over generic website homepages whenever a direct resource exists.',
    '  5. Clearly distinguish technical learning resources from company interview guides or interview-experience articles: interview guides may be included only as supplementary items when relevant, and must NEVER replace core technical learning material for that week.',
    '  6. Write a meaningful description for each resource explaining EXACTLY which weekly topic, concept, or task it supports.',
    '  7. Avoid generic, loosely related, repetitive, or off-topic links across weeks.',
    '  8. NEVER invent or guess fake YouTube video IDs, fake playlist IDs, or nonexistent URLs. If a suitable real resource cannot be identified for a topic, omit it rather than fabricating a URL or inserting an unrelated link just to fill the section.',
    '  9. INTERNAL RELEVANCE CHECK: Before finalizing each week’s "resources" array, verify every single resource directly supports that week’s assigned topics and objectives, and remove any link that does not.',
    '',
    'Output strictly valid JSON matching the requested structure (no markdown commentary outside JSON).',
  ];

  return lines.join('\n');
}

function extractJsonText(geminiPayload) {
  const parts = geminiPayload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('Gemini returned an empty response.');
  }
  const rawText = parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  if (!rawText) {
    throw new Error('Gemini response did not contain JSON text.');
  }

  let cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (_) {
    // Grounded responses without responseMimeType can include surrounding prose or fenced blocks
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Gemini response could not be parsed as valid JSON.');
  }
}

function toCleanStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = typeof item === 'string' ? item.trim() : '';
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

function isSyntaxValidHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === 'example.com' ||
      host === 'www.example.com' ||
      host.endsWith('.example') ||
      /placeholder|your-link|fakeurl/i.test(trimmed)
    ) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

async function checkSingleUrl(url, isGroundingSource = false) {
  if (!isSyntaxValidHttpUrl(url)) {
    return { keep: false, verified: false };
  }

  if (isGroundingSource) {
    return { keep: true, verified: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), URL_CHECK_TIMEOUT_MS);

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    // Check YouTube video / watch URLs via official oEmbed endpoint to catch fabricated IDs
    if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'youtu.be') {
      const videoId = parsed.searchParams.get('v');
      const listId = parsed.searchParams.get('list');
      if (parsed.pathname === '/watch' && videoId && !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
        return { keep: false, verified: false };
      }
      if (parsed.pathname === '/watch' && videoId) {
        const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
        const oeRes = await fetch(oembedUrl, { method: 'GET', signal: controller.signal });
        if (oeRes.ok) return { keep: true, verified: true };
        if (oeRes.status === 400 || oeRes.status === 404) return { keep: false, verified: false };
        return { keep: true, verified: false };
      }
      if (listId && listId.length < 10) {
        return { keep: false, verified: false };
      }
    }

    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'GradNet-RoadmapVerifier/1.0' },
    });

    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'GradNet-RoadmapVerifier/1.0' },
      });
    }

    if (res.status === 404 || res.status === 410) {
      return { keep: false, verified: false };
    }
    if (res.ok) {
      return { keep: true, verified: true };
    }
    // Bot-protected or rate-limited (e.g. 403/429): keep valid link but do NOT claim verified
    return { keep: true, verified: false };
  } catch (_) {
    // Network timeout/block during verification: do NOT claim verified
    return { keep: true, verified: false };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyResourceLinksBatch(resources) {
  const uniqueUrls = Array.from(new Set(resources.map((r) => r.url)));
  const statusMap = new Map();

  const CONCURRENCY = 6;
  for (let i = 0; i < uniqueUrls.length; i += CONCURRENCY) {
    const batch = uniqueUrls.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (u) => {
        const isGrounding = u.includes('vertexaisearch.cloud.google.com/grounding-api-redirect/');
        const res = await checkSingleUrl(u, isGrounding);
        return [u, res];
      })
    );
    for (const [u, res] of results) {
      statusMap.set(u, res);
    }
  }
  return statusMap;
}

async function validateAndNormalizeRoadmap(raw, context) {
  const {
    skillOrRole,
    skills = [skillOrRole],
    durationInfo,
    companyInfo,
    existingKnowledge,
    tavilyResearch = null,
    modelUsed,
  } = context;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('AI response was not a valid JSON object.');
  }

  if (!Array.isArray(raw.months) || raw.months.length === 0) {
    throw new Error('AI response did not include any roadmap schedule.');
  }

  const seenWeekNumbers = new Set();
  const normalizedMonths = [];
  let sumAllocatedWeeks = 0;
  const allUrlObjects = [];

  for (let mIdx = 0; mIdx < raw.months.length; mIdx++) {
    const rawMonth = raw.months[mIdx];
    if (!rawMonth || typeof rawMonth !== 'object') continue;

    const monthNumber = Number.isInteger(rawMonth.monthNumber) ? rawMonth.monthNumber : mIdx + 1;
    const monthTitle =
      typeof rawMonth.monthTitle === 'string' && rawMonth.monthTitle.trim()
        ? rawMonth.monthTitle.trim()
        : `Month ${monthNumber}`;
    const monthObjective =
      typeof rawMonth.monthObjective === 'string' && rawMonth.monthObjective.trim()
        ? rawMonth.monthObjective.trim()
        : `Complete scheduled milestones for ${monthTitle}.`;

    if (!Array.isArray(rawMonth.weeks) || rawMonth.weeks.length === 0) continue;

    const normalizedWeeks = [];
    for (let wIdx = 0; wIdx < rawMonth.weeks.length; wIdx++) {
      const rw = rawMonth.weeks[wIdx];
      if (!rw || typeof rw !== 'object') continue;

      const weekNumber =
        Number.isInteger(rw.weekNumber) && rw.weekNumber > 0
          ? rw.weekNumber
          : seenWeekNumbers.size + 1;
      if (seenWeekNumbers.has(weekNumber)) continue;
      seenWeekNumbers.add(weekNumber);

      const durationWeeks =
        Number.isFinite(Number(rw.durationWeeks)) && Number(rw.durationWeeks) >= 1
          ? Math.round(Number(rw.durationWeeks))
          : 1;

      sumAllocatedWeeks += durationWeeks;

      const topics = [];
      if (Array.isArray(rw.topics)) {
        const seenTopics = new Set();
        for (const t of rw.topics) {
          if (!t || typeof t !== 'object') continue;
          const title = typeof t.title === 'string' ? t.title.trim() : '';
          if (!title || seenTopics.has(title.toLowerCase())) continue;
          seenTopics.add(title.toLowerCase());
          const rawHours = Number(t.studyHours);
          const parsedFromStr =
            typeof t.estimatedTime === 'string'
              ? parseFloat((t.estimatedTime.match(/(\d+(?:\.\d+)?)\s*h/i) || [])[1])
              : NaN;
          const studyHours =
            Number.isFinite(rawHours) && rawHours > 0
              ? Number(rawHours.toFixed(1))
              : Number.isFinite(parsedFromStr) && parsedFromStr > 0
                ? Number(parsedFromStr.toFixed(1))
                : 6 * durationWeeks;

          const isCompanyMode = Boolean(companyInfo.isCompanySpecific && tavilyResearch?.hasCredibleConnection);
          let normalizedPriority = VALID_PRIORITIES.has(t.priority) ? t.priority : 'Foundational';
          if (!isCompanyMode && normalizedPriority === 'Company-Focused') {
            normalizedPriority = 'High-Priority';
          }

          topics.push({
            title,
            skillFocus:
              typeof t.skillFocus === 'string' && t.skillFocus.trim() ? t.skillFocus.trim() : '',
            priority: normalizedPriority,
            studyHours,
            estimatedTime:
              typeof t.estimatedTime === 'string' && t.estimatedTime.trim()
                ? t.estimatedTime.trim()
                : `${studyHours} hrs`,
            priorityRationale:
              typeof t.priorityRationale === 'string' && t.priorityRationale.trim()
                ? t.priorityRationale.trim()
                : '',
            concepts: toCleanStringArray(t.concepts),
          });
        }
      }

      if (topics.length === 0) {
        throw new Error(`AI returned week ${weekNumber} without study topics.`);
      }

      const computedWeekHours = Number(
        topics.reduce((sum, tp) => sum + (tp.studyHours || 0), 0).toFixed(1)
      );

      const rawResources = Array.isArray(rw.resources) ? rw.resources : [];
      const resources = [];
      const seenResUrls = new Set();
      for (const res of rawResources) {
        if (!res || typeof res !== 'object') continue;
        const url = typeof res.url === 'string' ? res.url.trim() : '';
        const title = typeof res.title === 'string' ? res.title.trim() : '';
        if (!title || !isSyntaxValidHttpUrl(url) || seenResUrls.has(url)) continue;
        seenResUrls.add(url);
        const entry = {
          title,
          type: VALID_RESOURCE_TYPES.has(res.type) ? res.type : 'reading',
          platform:
            typeof res.platform === 'string' && res.platform.trim()
              ? res.platform.trim()
              : new URL(url).hostname.replace(/^www\./, ''),
          description:
            typeof res.description === 'string' && res.description.trim()
              ? res.description.trim()
              : `Learning resource for ${topics[0].title}`,
          url,
          verified: false,
        };
        resources.push(entry);
        allUrlObjects.push(entry);
      }

      normalizedWeeks.push({
        weekNumber,
        weekLabel:
          typeof rw.weekLabel === 'string' && rw.weekLabel.trim()
            ? rw.weekLabel.trim()
            : durationWeeks > 1
              ? `Block ${weekNumber} (${durationWeeks} weeks)`
              : `Week ${weekNumber}`,
        durationWeeks,
        totalStudyHours: computedWeekHours,
        estimatedDuration:
          typeof rw.estimatedDuration === 'string' && rw.estimatedDuration.trim()
            ? rw.estimatedDuration.trim()
            : `${durationWeeks} ${durationWeeks === 1 ? 'week' : 'weeks'} (${computedWeekHours} hrs)`,
        skillsCovered: toCleanStringArray(rw.skillsCovered),
        topics,
        practiceTargets: toCleanStringArray(rw.practiceTargets),
        completionGoals: toCleanStringArray(rw.completionGoals),
        resources,
      });
    }

    if (normalizedWeeks.length > 0) {
      normalizedMonths.push({
        monthNumber,
        monthTitle,
        monthObjective,
        weeks: normalizedWeeks,
      });
    }
  }

  if (normalizedMonths.length === 0) {
    throw new Error('AI response did not contain any valid scheduled weeks.');
  }

  // Ensure a 4-month roadmap NEVER displays Month 5 due to boundary-week splitting
  const maxMonths = durationInfo.expectedMonthBlocks || Math.max(1, Math.round(durationInfo.totalMonths));
  if (durationInfo.scheduleGranularity === 'weekly' && normalizedMonths.length > maxMonths) {
    const keepMonth = normalizedMonths[maxMonths - 1];
    for (let extraIdx = maxMonths; extraIdx < normalizedMonths.length; extraIdx++) {
      keepMonth.weeks.push(...normalizedMonths[extraIdx].weeks);
    }
    normalizedMonths.splice(maxMonths);
  }
  normalizedMonths.forEach((m, idx) => {
    m.monthNumber = idx + 1;
  });

  // Strictly enforce duration ceiling (reject gross over-allocation beyond requested weeks)
  if (sumAllocatedWeeks > Math.max(durationInfo.totalWeeks + 1, Math.ceil(durationInfo.totalWeeks * 1.1))) {
    throw new Error(
      `AI generated a ${sumAllocatedWeeks}-week schedule instead of the requested ${durationInfo.totalWeeks} weeks.`
    );
  }

  const totalAllocatedHours = Number(
    normalizedMonths
      .reduce(
        (mSum, m) => mSum + m.weeks.reduce((wSum, w) => wSum + (w.totalStudyHours || 0), 0),
        0
      )
      .toFixed(1)
  );

  // Collect company source links strictly from Tavily search results + validated company references
  let companyInsights = null;
  if (companyInfo.isCompanySpecific && tavilyResearch?.hasCredibleConnection) {
    const ci = raw.companyInsights && typeof raw.companyInsights === 'object' ? raw.companyInsights : {};
    const combinedSources = [];
    const seenSourceUrls = new Set();

    // Preserve verified Tavily retrieved results first (keeping sourceTier intact!)
    for (const ts of tavilyResearch.sources || []) {
      if (ts?.url && !seenSourceUrls.has(ts.url)) {
        seenSourceUrls.add(ts.url);
        combinedSources.push({
          title: ts.title || ts.url,
          url: ts.url,
          sourceTier: ts.sourceTier || 'technical_interview_guide',
          sourceType: ts.sourceType || 'tavily_search',
          verified: true,
        });
      }
    }

    // Filter any Gemini-echoed source URLs strictly through company-relevance checks
    // so an unrelated company URL (e.g. Citadel under Meta) or generic spam never leaks in.
    const companyAliases = getCompanyAliases(companyInfo.companyName);
    if (Array.isArray(ci.sources)) {
      for (const s of ci.sources) {
        if (!s || typeof s !== 'object') continue;
        const url = typeof s.url === 'string' ? s.url.trim() : '';
        const title = typeof s.title === 'string' ? s.title.trim() : '';
        if (!title || !isSyntaxValidHttpUrl(url) || seenSourceUrls.has(url)) continue;
        if (extractUrlCompanyConflict(url, companyAliases)) continue;
        const inTitleOrUrl =
          textMatchesAnyAlias(title, companyAliases) || textMatchesAnyAlias(url, companyAliases);
        if (!inTitleOrUrl || countDistinctCompaniesInTitle(title, companyAliases) >= 2) continue;
        seenSourceUrls.add(url);
        const srcEntry = {
          title,
          url,
          sourceTier: 'technical_interview_guide',
          sourceType:
            typeof s.sourceType === 'string' && s.sourceType.trim()
              ? s.sourceType.trim()
              : 'company_research',
          verified: false,
        };
        combinedSources.push(srcEntry);
        allUrlObjects.push(srcEntry);
      }
    }

    const supportedCompanySkills =
      tavilyResearch.supportedSkills.length > 0
        ? tavilyResearch.supportedSkills
        : toCleanStringArray(ci.supportedCompanySkills);
    const generalFallbackSkills =
      tavilyResearch.unsupportedSkills.length > 0
        ? tavilyResearch.unsupportedSkills
        : toCleanStringArray(ci.generalFallbackSkills);

    const researchQuality =
      ci.researchQuality === 'limited' || combinedSources.length < 2 ? 'limited' : 'sufficient';

    companyInsights = {
      companyName: companyInfo.companyName,
      researchQuality,
      supportedCompanySkills,
      generalFallbackSkills,
      officialGuidanceSummary:
        typeof ci.officialGuidanceSummary === 'string' ? ci.officialGuidanceSummary.trim() : '',
      deprioritizedOrAvoidedTopics: toCleanStringArray(ci.deprioritizedOrAvoidedTopics),
      limitationNote:
        generalFallbackSkills.length > 0
          ? `Company-specific Tavily evidence focused on: ${supportedCompanySkills.join(', ')}. Remaining skills (${generalFallbackSkills.join(', ')}) are planned using general industry standards without unsupported company claims.`
          : researchQuality === 'limited'
            ? (typeof ci.limitationNote === 'string' && ci.limitationNote.trim()) ||
              `Available Tavily sources for ${companyInfo.companyName} cover a limited sample; the roadmap pairs those findings with strong industry-standard preparation.`
            : typeof ci.limitationNote === 'string'
              ? ci.limitationNote.trim()
              : '',
      adaptabilityDisclaimer:
        (typeof ci.adaptabilityDisclaimer === 'string' && ci.adaptabilityDisclaimer.trim()) ||
        'Interview patterns and topic emphasis can change depending on the specific role, team, location, experience level, and hiring cycle.',
      frequentlyReportedTopics: toCleanStringArray(ci.frequentlyReportedTopics),
      codingAssessmentPatterns: toCleanStringArray(ci.codingAssessmentPatterns),
      relevantDsaAndCoreAreas: toCleanStringArray(ci.relevantDsaAndCoreAreas),
      codingRoundStrategies: toCleanStringArray(ci.codingRoundStrategies),
      importantAreasToRevise: toCleanStringArray(ci.importantAreasToRevise),
      timeManagementRecommendations: toCleanStringArray(ci.timeManagementRecommendations),
      interviewSuggestions: toCleanStringArray(ci.interviewSuggestions),
      officialVsCandidateDistinction:
        (typeof ci.officialVsCandidateDistinction === 'string' &&
          ci.officialVsCandidateDistinction.trim()) ||
        'Insights distinguish official company recruitment documentation (when available) from candidate-reported interview experiences retrieved via Tavily Search.',
      searchQueriesUsed: [tavilyResearch.search1Query, tavilyResearch.search2Query].filter(Boolean),
      sources: combinedSources,
    };
  }

  // Validate non-Tavily resource URLs in parallel and drop confirmed broken/fabricated links
  if (allUrlObjects.length > 0) {
    const statusMap = await verifyResourceLinksBatch(allUrlObjects);
    for (const month of normalizedMonths) {
      for (const week of month.weeks) {
        week.resources = week.resources
          .filter((r) => statusMap.get(r.url)?.keep !== false)
          .map((r) => ({ ...r, verified: Boolean(statusMap.get(r.url)?.verified) }));
      }
    }
    if (companyInsights) {
      companyInsights.sources = companyInsights.sources
        .filter((s) => s.sourceType.startsWith('tavily_') || statusMap.get(s.url)?.keep !== false)
        .map((s) => ({
          ...s,
          verified: s.sourceType.startsWith('tavily_') || Boolean(statusMap.get(s.url)?.verified),
        }));
    }
  }

  const ek =
    raw.existingKnowledgeAnalysis && typeof raw.existingKnowledgeAnalysis === 'object'
      ? raw.existingKnowledgeAnalysis
      : {};
  const fp =
    raw.finalPreparationStrategy && typeof raw.finalPreparationStrategy === 'object'
      ? raw.finalPreparationStrategy
      : {};
  const ds = raw.durationSummary && typeof raw.durationSummary === 'object' ? raw.durationSummary : {};
  const ov = raw.overview && typeof raw.overview === 'object' ? raw.overview : {};

  const interpretedSkills = toCleanStringArray(raw.interpretedSkills);
  const finalInterpretedSkills = interpretedSkills.length > 0 ? interpretedSkills : skills;

  const skillAllocations = Array.isArray(ov.skillAllocations)
    ? ov.skillAllocations
        .filter((a) => a && typeof a.skillName === 'string' && a.skillName.trim())
        .map((a) => ({
          skillName: a.skillName.trim(),
          timeShareLabel:
            typeof a.timeShareLabel === 'string' ? a.timeShareLabel.trim() : 'Balanced allocation',
          focusSummary: typeof a.focusSummary === 'string' ? a.focusSummary.trim() : '',
        }))
    : [];

  const integratedProjects = Array.isArray(ov.integratedProjects)
    ? ov.integratedProjects
        .filter((p) => p && typeof p.title === 'string' && p.title.trim())
        .map((p) => ({
          title: p.title.trim(),
          skillsCombined: toCleanStringArray(p.skillsCombined),
          description: typeof p.description === 'string' ? p.description.trim() : '',
          targetWeek: typeof p.targetWeek === 'string' ? p.targetWeek.trim() : '',
        }))
    : [];

  return {
    skillOrRole,
    skills,
    interpretedSkills: finalInterpretedSkills,
    interpretedTarget:
      typeof raw.interpretedTarget === 'string' && raw.interpretedTarget.trim()
        ? raw.interpretedTarget.trim()
        : buildJoinedSkillPhrase(finalInterpretedSkills),
    abbreviationExpandedFrom:
      typeof raw.abbreviationExpandedFrom === 'string' ? raw.abbreviationExpandedFrom.trim() : '',
    targetCompany: companyInfo.companyName,
    isCompanySpecific: Boolean(companyInfo.isCompanySpecific && tavilyResearch?.hasCredibleConnection),
    groundingUsed: false,
    researchProvider:
      companyInfo.isCompanySpecific && tavilyResearch?.hasCredibleConnection ? 'tavily' : 'none',
    tavilySearchCount: tavilyResearch?.tavilyCallsMade || 0,
    modelUsed,
    durationSummary: {
      requestedLabel: durationInfo.normalizedLabel,
      totalMonths: durationInfo.totalMonths,
      expectedMonthBlocks: durationInfo.expectedMonthBlocks || normalizedMonths.length,
      totalWeeks: durationInfo.totalWeeks,
      scheduledWeeks: sumAllocatedWeeks,
      totalDays: durationInfo.totalDays,
      totalAllocatedHours,
      isCrashCourse: Boolean(ds.isCrashCourse) || durationInfo.totalWeeks <= 4,
      pacingNote:
        (typeof ds.pacingNote === 'string' && ds.pacingNote.trim()) ||
        `Structured across ${durationInfo.normalizedLabel} (${durationInfo.totalWeeks} weeks / ${durationInfo.totalDays} days, ${totalAllocatedHours} total study hrs).`,
    },
    overview: {
      overallStrategy:
        (typeof ov.overallStrategy === 'string' && ov.overallStrategy.trim()) ||
        `Structured ${durationInfo.normalizedLabel} integrated plan for ${buildJoinedSkillPhrase(finalInterpretedSkills)}${
          companyInfo.isCompanySpecific ? ` tailored to ${companyInfo.companyName}` : ''
        }.`,
      keyFocusAreas: toCleanStringArray(ov.keyFocusAreas),
      skillAllocations,
      integratedProjects,
    },
    existingKnowledgeAnalysis: {
      providedByStudent: Boolean(existingKnowledge),
      summary:
        (typeof ek.summary === 'string' && ek.summary.trim()) ||
        (existingKnowledge
          ? 'Roadmap adapted around your stated background, prioritizing unstudied and partial topics.'
          : 'Starting from foundational concepts with progressive hands-on practice.'),
      masteredTopics: toCleanStringArray(ek.masteredTopics),
      partialTopics: toCleanStringArray(ek.partialTopics),
      unstudiedTopics: toCleanStringArray(ek.unstudiedTopics),
      revisionTopics: toCleanStringArray(ek.revisionTopics),
      missingPrerequisites: toCleanStringArray(ek.missingPrerequisites),
    },
    months: normalizedMonths,
    companyInsights,
    finalPreparationStrategy: {
      revisionStrategy: toCleanStringArray(fp.revisionStrategy),
      mockAssessmentSchedule: toCleanStringArray(fp.mockAssessmentSchedule),
      weakAreaImprovementStrategy: toCleanStringArray(fp.weakAreaImprovementStrategy),
      finalRecommendations: toCleanStringArray(fp.finalRecommendations),
    },
  };
}

function maskApiKey(apiKey) {
  const k = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!k) return 'missing';
  if (k.length <= 10) return `[set, len=${k.length}]`;
  return `${k.slice(0, 6)}...${k.slice(-4)} (len=${k.length})`;
}

function parseRetryDelayMs(retryAfterHeader, retryInfoDelay) {
  if (typeof retryInfoDelay === 'string' && retryInfoDelay.trim()) {
    const secMatch = retryInfoDelay.trim().match(/^(\d+(?:\.\d+)?)s$/i);
    if (secMatch) {
      return Math.round(parseFloat(secMatch[1]) * 1000);
    }
    const msMatch = retryInfoDelay.trim().match(/^(\d+(?:\.\d+)?)ms$/i);
    if (msMatch) {
      return Math.round(parseFloat(msMatch[1]));
    }
  }
  if (typeof retryAfterHeader === 'string' && retryAfterHeader.trim()) {
    const trimmed = retryAfterHeader.trim();
    if (/^\d+$/.test(trimmed)) {
      return parseInt(trimmed, 10) * 1000;
    }
    const ts = Date.parse(trimmed);
    if (Number.isFinite(ts)) {
      return Math.max(0, ts - Date.now());
    }
  }
  return null;
}

function extractGeminiErrorDiagnostics(errJson, responseHeaders) {
  const errObj = errJson?.error && typeof errJson.error === 'object' ? errJson.error : null;
  const details = Array.isArray(errObj?.details) ? errObj.details : [];

  let errorReason = null;
  let errorMetadata = null;
  let retryInfoDelay = null;
  const quotaViolations = [];

  for (const d of details) {
    if (!d || typeof d !== 'object') continue;
    const type = String(d['@type'] || '');
    if (type.includes('ErrorInfo')) {
      errorReason = d.reason || errorReason;
      errorMetadata = d.metadata || errorMetadata;
    } else if (type.includes('RetryInfo') && d.retryDelay) {
      retryInfoDelay = d.retryDelay;
    } else if (type.includes('QuotaFailure') && Array.isArray(d.violations)) {
      for (const v of d.violations) {
        if (!v || typeof v !== 'object') continue;
        quotaViolations.push({
          subject: v.subject || null,
          description: v.description || null,
          quotaMetric: v.quotaMetric || v.quota_metric || null,
          quotaId: v.quotaId || v.quota_id || null,
          quotaLimitValue: v.quotaDimensions?.quota_limit || v.quotaLimitValue || null,
          quotaDimensions: v.quotaDimensions || null,
        });
      }
    }
  }

  const retryAfterHeader = responseHeaders?.get?.('retry-after') || null;
  const serviceTier = responseHeaders?.get?.('x-gemini-service-tier') || null;
  const retryDelayMs = parseRetryDelayMs(retryAfterHeader, retryInfoDelay);

  return {
    errorMessage: errObj?.message || null,
    errorStatus: errObj?.status || null,
    errorReason,
    errorMetadata,
    quotaViolations,
    retryAfterHeader,
    retryDelay: retryInfoDelay,
    retryDelayMs,
    serviceTier,
    errorDetails: details,
    rawErrorBody: errJson || null,
  };
}

function classifyGeminiError({ httpStatus, diagnostics, googleSearchEnabled, model }) {
  const msg = diagnostics.errorMessage || '';
  const statusStr = diagnostics.errorStatus || '';
  const reason = diagnostics.errorReason || '';
  const violations = diagnostics.quotaViolations || [];
  const metricText = violations
    .map((v) => `${v.quotaMetric || ''} ${v.quotaId || ''} ${v.description || ''}`)
    .join(' ');
  const combinedText = `${msg} ${statusStr} ${reason} ${metricText}`.toLowerCase();

  if (httpStatus === 401 || httpStatus === 403) {
    const detail = msg ? ` (${msg})` : '';
    return {
      statusCode: 502,
      errorCategory: 'auth_or_permission_error',
      retryable: false,
      userMessage: `Gemini AI service authentication or permission failed (${httpStatus}${reason ? ` / ${reason}` : ''})${detail}. Please check the server API key, restrictions, and Google Cloud project permissions.`,
    };
  }

  if (httpStatus === 429) {
    const hasZeroLimit = violations.some((v) => String(v.quotaLimitValue) === '0');
    const isDailyExhausted =
      /(requestsperday|perday|_per_day\b|\brpd\b|daily quota|per_day)/i.test(combinedText);
    const hasTransientRateSignal =
      diagnostics.retryDelayMs !== null ||
      /(requestsperminute|tokensperminute|perminute|per_minute|\brpm\b|\btpm\b|rate limit|too many requests|concurrent)/i.test(
        combinedText
      );
    const isSearchGroundingRelated =
      googleSearchEnabled &&
      (/(grounding|search_request|google_search)/i.test(combinedText) ||
        (/plan and billing details/i.test(msg) && !hasTransientRateSignal && !isDailyExhausted));

    if (isSearchGroundingRelated) {
      const metricNote = violations[0]?.quotaMetric ? ` [Metric: ${violations[0].quotaMetric}]` : '';
      return {
        statusCode: 429,
        errorCategory: 'grounding_quota_restricted',
        retryable: false,
        userMessage: `Google Search grounding failed for model "${model}" with HTTP 429 (${statusStr || 'RESOURCE_EXHAUSTED'})${metricNote}: ${msg || 'Current plan/tier lacks Search Grounding quota.'} Model text generation limits on your dashboard do not include Google Search grounding quota—enable Cloud Billing / Search Grounding quota in Google AI Studio for company-specific research, or enter "General" as the Target Company for a non-grounded general roadmap.`,
      };
    }

    if (isDailyExhausted) {
      const metricNote = violations[0]?.quotaMetric ? ` (${violations[0].quotaMetric})` : '';
      return {
        statusCode: 429,
        errorCategory: 'daily_quota_exhausted',
        retryable: false,
        userMessage: `Daily Gemini API quota for "${model}" has been exhausted${metricNote} (429 ${statusStr || 'RESOURCE_EXHAUSTED'}): ${msg || 'Daily limit reached.'} Please try again after the daily quota resets or upgrade your plan.`,
      };
    }

    if (hasZeroLimit || (/plan and billing details/i.test(msg) && !hasTransientRateSignal)) {
      const metricNote = violations[0]?.quotaMetric ? ` [Metric: ${violations[0].quotaMetric}]` : '';
      return {
        statusCode: 429,
        errorCategory: 'plan_or_billing_quota_restricted',
        retryable: false,
        userMessage: `Gemini API quota or billing restriction encountered for "${model}"${metricNote} (429 ${statusStr || 'RESOURCE_EXHAUSTED'}): ${msg || 'Check your Google AI Studio plan and billing details.'}`,
      };
    }

    // Transient rate limit (RPM/TPM burst or Retry-After / RetryInfo provided)
    const waitHint =
      diagnostics.retryDelayMs !== null
        ? ` Suggested retry delay: ${Math.ceil(diagnostics.retryDelayMs / 1000)}s.`
        : '';
    const metricNote = violations[0]?.quotaMetric ? ` [${violations[0].quotaMetric}]` : '';
    return {
      statusCode: 429,
      errorCategory: 'transient_rate_limit',
      retryable: true,
      userMessage: `Temporary Gemini API rate limit reached for "${model}"${metricNote} (429 ${statusStr || 'RESOURCE_EXHAUSTED'}): ${msg || 'Too many requests in a short window.'}${waitHint} Please wait a moment and click Retry.`,
    };
  }

  if (httpStatus === 500 || httpStatus === 503) {
    return {
      statusCode: 502,
      errorCategory: 'transient_upstream_error',
      retryable: true,
      userMessage: msg
        ? `Gemini AI service is temporarily unavailable (${httpStatus}): ${msg}. Please try again shortly.`
        : `Gemini AI service returned a temporary server error (${httpStatus}). Please try again shortly.`,
    };
  }

  return {
    statusCode: 502,
    errorCategory: 'gemini_api_error',
    retryable: httpStatus >= 500,
    userMessage: msg
      ? `AI roadmap generation failed (${httpStatus}${statusStr ? ` ${statusStr}` : ''}): ${msg}`
      : `AI roadmap generation failed with HTTP status ${httpStatus}.`,
  };
}

async function sendGeminiRequest({ url, apiKey, body }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    return await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (networkErr) {
    if (networkErr && networkErr.name === 'AbortError') {
      const err = new Error('Roadmap generation timed out. Please try again.');
      err.statusCode = 504;
      err.errorCategory = 'timeout';
      err.retryable = true;
      throw err;
    }
    const err = new Error('Unable to reach Gemini AI service. Please try again later.');
    err.statusCode = 502;
    err.errorCategory = 'network_error';
    err.retryable = true;
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function generateRoadmapWithGemini({
  skillOrRole,
  skills,
  durationInfo,
  companyInfo,
  existingKnowledge,
  userId = 'anonymous',
}) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('AI Roadmap Finder service is not configured on the server.');
    err.statusCode = 503;
    err.errorCategory = 'missing_configuration';
    err.retryable = false;
    throw err;
  }

  const validSkills =
    Array.isArray(skills) && skills.length > 0 ? skills : [skillOrRole].filter(Boolean);
  const displaySkills = buildJoinedSkillPhrase(validSkills);

  // Determine whether company-specific research should use Tavily Search (exactly 2 Basic searches)
  // vs General preparation (0 Tavily calls). Never enable Gemini Google Search grounding.
  let effectiveCompanyInfo = companyInfo;
  let tavilyResearch = null;
  const runtimeNotices = [];

  if (companyInfo.isCompanySpecific) {
    tavilyResearch = await performCompanyResearchWithTavily(
      companyInfo.companyName,
      validSkills
    );

    if (!tavilyResearch.hasCredibleConnection) {
      effectiveCompanyInfo = {
        isCompanySpecific: false,
        companyName: 'General',
        usedFallback: true,
        notice: tavilyResearch.notice,
      };
      if (tavilyResearch.notice) {
        runtimeNotices.push(tavilyResearch.notice);
      }
    }
  }

  const model = getConfiguredGeminiModel();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const prompt = buildRoadmapPrompt({
    skillOrRole: displaySkills,
    skills: validSkills,
    durationInfo,
    companyInfo: effectiveCompanyInfo,
    existingKnowledge,
    tavilyResearch,
  });

  // Gemini Google Search grounding is explicitly DISABLED in favor of Tavily Search.
  const googleSearchEnabled = false;
  const keyFingerprint = maskApiKey(apiKey);

  const startedAt = Date.now();
  const requestBody = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: ROADMAP_RESPONSE_SCHEMA,
    },
  };

  // Single Gemini API call per user submission (no automatic retries on failure or rate limit;
  // a new call is only triggered when the user explicitly clicks the button again).
  const response = await sendGeminiRequest({ url, apiKey, body: requestBody });
  const durationMs = Date.now() - startedAt;

  if (!response.ok) {
    let errJson = null;
    try {
      errJson = await response.json();
    } catch (_) {
      errJson = null;
    }
    const diagnostics = extractGeminiErrorDiagnostics(errJson, response.headers);
    const classification = classifyGeminiError({
      httpStatus: response.status,
      diagnostics,
      googleSearchEnabled,
      model,
    });

    console.warn('[RoadmapFinder] Gemini API non-OK response', {
      userId,
      attempt: 1,
      model,
      endpoint: url,
      googleSearchEnabled,
      researchProvider: effectiveCompanyInfo.isCompanySpecific ? 'tavily' : 'none',
      keyFingerprint,
      serviceTier: diagnostics.serviceTier,
      status: response.status,
      statusText: response.statusText,
      durationMs,
      errorCategory: classification.errorCategory,
      retryable: classification.retryable,
      errorStatus: diagnostics.errorStatus,
      errorReason: diagnostics.errorReason,
      errorMessage: diagnostics.errorMessage,
      quotaViolations: diagnostics.quotaViolations,
      retryAfterHeader: diagnostics.retryAfterHeader,
      retryDelay: diagnostics.retryDelay,
      errorMetadata: diagnostics.errorMetadata,
      rawErrorBody: diagnostics.rawErrorBody,
    });

    const err = new Error(classification.userMessage);
    err.statusCode = classification.statusCode;
    err.errorCategory = classification.errorCategory;
    err.retryable = classification.retryable;
    err.diagnostics = diagnostics;
    throw err;
  }

  let payload;
  try {
    payload = await response.json();
  } catch (_) {
    const err = new Error('Failed to parse response from Gemini AI.');
    err.statusCode = 502;
    throw err;
  }

  let parsedJson;
  try {
    parsedJson = extractJsonText(payload);
  } catch (parseErr) {
    const err = new Error(parseErr.message || 'AI returned malformed roadmap JSON.');
    err.statusCode = 502;
    throw err;
  }

  let validated;
  try {
    validated = await validateAndNormalizeRoadmap(parsedJson, {
      skillOrRole: displaySkills,
      skills: validSkills,
      durationInfo,
      companyInfo: effectiveCompanyInfo,
      existingKnowledge,
      tavilyResearch,
      modelUsed: model,
    });
  } catch (valErr) {
    const err = new Error(valErr.message || 'AI returned an incomplete roadmap structure.');
    err.statusCode = 502;
    throw err;
  }

  console.log('[RoadmapFinder] Gemini roadmap generated', {
    userId,
    model,
    skills: validSkills,
    targetCompany: validated.targetCompany,
    totalWeeks: validated.durationSummary.totalWeeks,
    scheduledWeeks: validated.durationSummary.scheduledWeeks,
    googleSearchEnabled: false,
    researchProvider: validated.researchProvider,
    tavilySearchCount: validated.tavilySearchCount,
    durationMs,
  });

  if (runtimeNotices.length > 0) {
    validated.runtimeNotices = runtimeNotices;
  }

  return validated;
}

module.exports = {
  validateSkillOrRole,
  parseAndValidateSkills,
  parseDurationInput,
  normalizeCompanyInput,
  sanitizeInputText,
  getConfiguredGeminiModel,
  buildRoadmapPrompt,
  extractGeminiErrorDiagnostics,
  classifyGeminiError,
  parseRetryDelayMs,
  maskApiKey,
  validateAndNormalizeRoadmap,
  generateRoadmapWithGemini,
  ROADMAP_RESPONSE_SCHEMA,
  DEFAULT_GEMINI_MODEL,
};
