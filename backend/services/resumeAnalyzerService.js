const {
  getConfiguredGeminiModel,
  extractGeminiErrorDiagnostics,
  classifyGeminiError,
  maskApiKey,
  sanitizeInputText,
} = require('./roadmapFinderService');
const { performResumeCompanyRoleResearch } = require('./tavilyService');

const GEMINI_TIMEOUT_MS = 120000;

const GENERAL_COMPANY_ALIASES = new Set([
  '',
  'general',
  'none',
  'any',
  'na',
  'n/a',
  'not applicable',
  'no company',
  'default',
  'standard',
  'all',
]);

const KEYBOARD_MASH_RE =
  /(asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|qazw|wsxe|edcr)/i;

const PLACEHOLDER_TOKENS = new Set([
  'asdf', 'asdfgh', 'asdfghjkl', 'qwerty', 'qwert', 'zxcv', 'zxcvbn',
  'xyz', 'xyz123', 'abc', 'abc123', 'test', 'testing', 'sample', 'dummy',
  'random', 'meaningless', 'gibberish', 'blah', 'foo', 'bar', 'baz',
  'lorem', 'ipsum', 'none', 'null', 'undefined', 'hello', 'hi', 'hey',
  'na', 'n/a', 'idk', 'whatever',
]);

const ALLOWED_SHORT_ROLE_ABBREVS = new Set([
  'hr', 'qa', 'pm', 'ba', 'ca', 'vp', 'gm', 'md', 'it', 'ml', 'dl', 'cv',
  'bi', 'db', 'ui', 'ux', 'sde', 'sre', 'dba', 'ai', 'r&d', 'sdet', 'ios',
]);

const ALLOWED_SHORT_COMPANY_ABBREVS = new Set([
  'ibm', 'sap', 'tcs', 'hp', 'hpe', 'ge', 'gm', 'lg', 'gec', '3m', 'ey', 'pwc',
  'kpmg', 'cgi', 'ubs', 'rbc', 'td', 'ing', 'bnp', 'aws', 'amd', 'arm', 'nxp',
  'ti', 'at&t', 'jpm', 'bny', 'aig', 'adp', 'bmc', 'hbo', 'bbc', 'cnn', 'ups',
  'dhl', 'fedex', 'f5', 'ea', 'vk', 'ola', 'oyo', 'nyka', 'zoho',
]);

const JD_SIGNAL_RE =
  /\b(responsibilities|responsibility|requirements|requirement|qualifications|qualification|skills|skill|experience|proficient|proficiency|knowledge|looking\s+for|seeking|hiring|position|role|job|candidate|duties|must\s+have|preferred|nice\s+to\s+have|bachelor|master|degree|certification|years|collaborate|develop|design|analyze|analysis|manage|management|implement|build|maintain|support|lead|coordinate|communicate|strategy|operations|reporting|testing|research|teaching|consulting|finance|marketing|sales|engineering|engineer|developer|analyst|executive|manager|specialist|designer|associate|architect|frontend|backend|fullstack|database|cloud|api|python|java|react|sql)\b/i;

const TECH_FINTECH_COMPANY_RE =
  /\b(google|alphabet|meta|facebook|amazon|aws|microsoft|apple|netflix|stripe|mastercard|visa|paypal|cloudflare|nvidia|openai|anthropic|oracle|salesforce|adobe|intuit|atlassian|snowflake|databricks|palantir|uber|lyft|airbnb|doordash|shopify|spotify|goldman\s+sachs|jpmorgan|jp\s+morgan|morgan\s+stanley|citadel|two\s+sigma|jane\s+street|infosys|tcs|wipro|cognizant|accenture|ibm|cisco|intel|qualcomm|vmware)\b/i;

const NON_CORPORATE_CLINICAL_TRADE_ROLE_RE =
  /\b(cardiologist|neurologist|dermatologist|pediatrician|oncologist|gynecologist|psychiatrist|dentist|orthodontist|surgeon|physician|veterinarian|plumber|electrician|carpenter|welder|mechanic|barber|hair\s+stylist|makeup\s+artist|executive\s+chef|pastry\s+chef|sous\s+chef|marine\s+biologist|astronaut|commercial\s+pilot|flight\s+attendant)\b/i;

function isGibberishWord(rawToken, allowedSet = new Set()) {
  const clean = String(rawToken || '')
    .toLowerCase()
    .replace(/^[^a-z0-9+#&]+|[^a-z0-9+#&]+$/g, '');
  if (!clean) return false;
  if (allowedSet.has(clean)) return false;
  if (/^\d+$/.test(clean)) return false;
  if (/^(c\+\+|c#|\.net|node\.js|next\.js|vue\.js|react\.js|ui\/ux|r&d|web3|v\d)$/i.test(clean)) return false;
  if (/[a-z]/.test(clean) && /\d/.test(clean) && !/^(web3|l1|l2|l3|2d|3d|b2b|b2c|3m|f5)$/i.test(clean)) return true;
  if (KEYBOARD_MASH_RE.test(clean)) return true;
  if (/(.)\1{2,}/.test(clean)) return true;
  const alphaOnly = clean.replace(/[^a-z]/g, '');
  if (alphaOnly.length >= 4 && !/[aeiouy]/.test(alphaOnly)) return true;
  if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(alphaOnly)) return true;
  return false;
}

function validateTargetRole(rawRole) {
  const MSG =
    'Please enter a valid target job role (for example: Software Developer, Data Engineer, Frontend Developer, or Product Manager).';
  const text = sanitizeInputText(rawRole).replace(/\s+/g, ' ').slice(0, 120);
  if (text.length < 2 || /[?!]/.test(text)) {
    return { valid: false, message: MSG };
  }

  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;
  if (letterCount < 2 || letterCount / Math.max(nonSpace.length, 1) < 0.55) {
    return { valid: false, message: MSG };
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 10) {
    return { valid: false, message: MSG };
  }

  if (/^(hello|hi|hey|how\s+are|what\s+is|who\s+is|tell\s+me|can\s+you|please|random|meaningless)\b/i.test(text)) {
    return { valid: false, message: MSG };
  }

  let badCount = 0;
  for (const w of words) {
    const clean = w.toLowerCase().replace(/^[^a-z0-9+#&]+|[^a-z0-9+#&]+$/g, '');
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w, ALLOWED_SHORT_ROLE_ABBREVS)) {
      badCount++;
    }
  }
  if (badCount > 0 && badCount >= Math.ceil(words.length / 2)) {
    return { valid: false, message: MSG };
  }

  if (words.length === 1) {
    const single = words[0].toLowerCase().replace(/[^a-z0-9+#&]/g, '');
    if (single.length < 3 && !ALLOWED_SHORT_ROLE_ABBREVS.has(single)) {
      return { valid: false, message: MSG };
    }
  }

  return { valid: true, sanitized: text };
}

function validateJobDescription(rawJd) {
  const MSG =
    'Please paste a valid, complete job description containing role responsibilities, required skills, or qualifications (at least 30 characters).';
  const text = sanitizeInputText(rawJd).slice(0, 15000);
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
    if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w, ALLOWED_SHORT_ROLE_ABBREVS)) {
      gibberishCount++;
    }
  }
  if (gibberishCount / words.length >= 0.3) return { valid: false, message: MSG };
  if (!JD_SIGNAL_RE.test(text)) return { valid: false, message: MSG };

  return { valid: true, sanitized: text };
}

function normalizeTargetCompany(rawCompany, targetRole) {
  const text = sanitizeInputText(rawCompany).replace(/\s+/g, ' ').slice(0, 100);
  const lower = text.toLowerCase();

  if (GENERAL_COMPANY_ALIASES.has(lower)) {
    return {
      provided: false,
      isCompanySpecific: false,
      companyName: null,
      status: 'not_provided',
      notice: null,
    };
  }

  const words = text.split(/\s+/).filter(Boolean);
  const nonSpace = text.replace(/\s+/g, '');
  const letterCount = (text.match(/[a-zA-Z]/g) || []).length;

  let invalid =
    /[?!]/.test(text) ||
    words.length === 0 ||
    words.length > 8 ||
    letterCount < 2 ||
    letterCount / Math.max(nonSpace.length, 1) < 0.5 ||
    /^(hello|hi|hey|how\s+are|what\s+is|tell\s+me|random|meaningless|testing|idk|no\s+idea)/i.test(text);

  if (!invalid && words.length === 1) {
    const cleanSingle = words[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (
      cleanSingle.length < 2 ||
      (cleanSingle.length <= 3 &&
        !ALLOWED_SHORT_COMPANY_ABBREVS.has(cleanSingle) &&
        !/[aeiouy]/.test(cleanSingle))
    ) {
      invalid = true;
    }
  }

  if (!invalid) {
    let badCount = 0;
    for (const w of words) {
      const clean = w.toLowerCase().replace(/^[^a-z0-9]/g, '');
      if (PLACEHOLDER_TOKENS.has(clean) || isGibberishWord(w, ALLOWED_SHORT_COMPANY_ABBREVS)) {
        badCount++;
      }
    }
    if (badCount > 0 && badCount >= Math.ceil(words.length / 2)) {
      invalid = true;
    }
  }

  if (invalid) {
    return {
      provided: true,
      isCompanySpecific: false,
      companyName: null,
      status: 'unrelated',
      notice:
        'The entered target company could not be recognized as a specific hiring organization. Performing a general role-based evaluation without company penalty.',
    };
  }

  // Case 3 upfront check: clearly unrelated clinical/trade specialty paired with a known tech/fintech firm -> 0 Tavily calls, 1 Gemini call
  if (TECH_FINTECH_COMPANY_RE.test(text) && NON_CORPORATE_CLINICAL_TRADE_ROLE_RE.test(targetRole || '')) {
    return {
      provided: true,
      isCompanySpecific: false,
      companyName: text,
      status: 'unrelated',
      notice: `"${text}" does not typically hire for "${targetRole}". Evaluating strictly against general ${targetRole} standards without penalizing for company mismatch.`,
    };
  }

  return {
    provided: true,
    isCompanySpecific: true,
    companyName: text,
    status: 'candidate_for_tavily',
    notice: null,
  };
}

const RESUME_ANALYSIS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    documentValidation: {
      type: 'OBJECT',
      properties: {
        isValidResume: { type: 'BOOLEAN' },
        documentTypeDetected: { type: 'STRING' },
        rejectionReason: { type: 'STRING' },
      },
      required: ['isValidResume', 'documentTypeDetected', 'rejectionReason'],
    },
    companyRoleCheck: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', enum: ['not_provided', 'relevant', 'unrelated', 'insufficient_info'] },
        explanation: { type: 'STRING' },
      },
      required: ['status', 'explanation'],
    },
    candidateProfileSummary: {
      type: 'OBJECT',
      properties: {
        detectedExperienceLevel: { type: 'STRING' },
        extractedStack: { type: 'ARRAY', items: { type: 'STRING' } },
        summaryNote: { type: 'STRING' },
      },
      required: ['detectedExperienceLevel', 'extractedStack', 'summaryNote'],
    },
    overallMatchScore: { type: 'INTEGER' },
    overallMatchExplanation: { type: 'STRING' },
    resumeQualityScore: { type: 'INTEGER' },
    resumeQualityExplanation: { type: 'STRING' },
    atsReadinessLevel: { type: 'STRING', enum: ['Strong', 'Moderate', 'Needs Improvement'] },
    pageAnalysis: {
      type: 'OBJECT',
      properties: {
        recommendedPages: { type: 'STRING' },
        isLengthAppropriate: { type: 'BOOLEAN' },
        assessment: { type: 'STRING' },
        sectionsToShorten: { type: 'ARRAY', items: { type: 'STRING' } },
        contentToRemoveOrConsolidate: { type: 'ARRAY', items: { type: 'STRING' } },
        sectionsNeedingMoreDetail: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'recommendedPages',
        'isLengthAppropriate',
        'assessment',
        'sectionsToShorten',
        'contentToRemoveOrConsolidate',
        'sectionsNeedingMoreDetail',
      ],
    },
    roleCompanyCompatibility: {
      type: 'OBJECT',
      properties: {
        summary: { type: 'STRING' },
        satisfiedRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
        partiallySatisfiedRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
        missingRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
        supportingProjectsAndExperiences: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'summary',
        'satisfiedRequirements',
        'partiallySatisfiedRequirements',
        'missingRequirements',
        'supportingProjectsAndExperiences',
      ],
    },
    skillAssessments: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          skillName: { type: 'STRING' },
          requirementType: { type: 'STRING', enum: ['mandatory', 'preferred', 'core_role'] },
          requiredProficiency: { type: 'STRING', enum: ['Beginner', 'Intermediate', 'Advanced'] },
          demonstratedProficiency: { type: 'STRING', enum: ['None', 'Beginner', 'Intermediate', 'Advanced'] },
          matchPercentage: { type: 'INTEGER' },
          status: { type: 'STRING', enum: ['Strong Match', 'Partial Match', 'Missing / Weak'] },
          evidenceFromResume: { type: 'STRING' },
          missingOrWeakAreas: { type: 'ARRAY', items: { type: 'STRING' } },
          recommendation: { type: 'STRING' },
        },
        required: [
          'skillName',
          'requirementType',
          'requiredProficiency',
          'demonstratedProficiency',
          'matchPercentage',
          'status',
          'evidenceFromResume',
          'missingOrWeakAreas',
          'recommendation',
        ],
      },
    },
    missingRequirementsAnalysis: {
      type: 'OBJECT',
      properties: {
        completelyMissing: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              requirement: { type: 'STRING' },
              priorityType: { type: 'STRING', enum: ['Mandatory', 'Preferred', 'General Role Expectation'] },
              impact: { type: 'STRING' },
            },
            required: ['requirement', 'priorityType', 'impact'],
          },
        },
        insufficientlyDemonstrated: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              requirement: { type: 'STRING' },
              priorityType: { type: 'STRING', enum: ['Mandatory', 'Preferred', 'General Role Expectation'] },
              gapNote: { type: 'STRING' },
            },
            required: ['requirement', 'priorityType', 'gapNote'],
          },
        },
        adequatelyDemonstrated: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              requirement: { type: 'STRING' },
              priorityType: { type: 'STRING', enum: ['Mandatory', 'Preferred', 'General Role Expectation'] },
            },
            required: ['requirement', 'priorityType'],
          },
        },
      },
      required: ['completelyMissing', 'insufficientlyDemonstrated', 'adequatelyDemonstrated'],
    },
    atsKeywordCoverage: {
      type: 'OBJECT',
      properties: {
        summary: { type: 'STRING' },
        matchedKeywords: { type: 'ARRAY', items: { type: 'STRING' } },
        presentWithoutStrongEvidence: { type: 'ARRAY', items: { type: 'STRING' } },
        missingKeywords: { type: 'ARRAY', items: { type: 'STRING' } },
        guidanceNote: { type: 'STRING' },
      },
      required: ['summary', 'matchedKeywords', 'presentWithoutStrongEvidence', 'missingKeywords', 'guidanceNote'],
    },
    qualityAnalysis: {
      type: 'OBJECT',
      properties: {
        structure: {
          type: 'OBJECT',
          properties: {
            rating: { type: 'STRING', enum: ['Strong', 'Good', 'Needs Improvement'] },
            sectionOrderFeedback: { type: 'STRING' },
            missingSections: { type: 'ARRAY', items: { type: 'STRING' } },
            unnecessaryOrInconsistentSections: { type: 'ARRAY', items: { type: 'STRING' } },
            readabilityNote: { type: 'STRING' },
          },
          required: ['rating', 'sectionOrderFeedback', 'missingSections', 'unnecessaryOrInconsistentSections', 'readabilityNote'],
        },
        formattingAndTypography: {
          type: 'OBJECT',
          properties: {
            rating: { type: 'STRING', enum: ['Strong', 'Good', 'Needs Improvement'] },
            fontAndHierarchy: { type: 'STRING' },
            spacingAndAlignment: { type: 'STRING' },
            layoutAndColumns: { type: 'STRING' },
            bulletConsistency: { type: 'STRING' },
            specificFindings: { type: 'ARRAY', items: { type: 'STRING' } },
          },
          required: ['rating', 'fontAndHierarchy', 'spacingAndAlignment', 'layoutAndColumns', 'bulletConsistency', 'specificFindings'],
        },
        atsCompatibility: {
          type: 'OBJECT',
          properties: {
            readiness: { type: 'STRING', enum: ['Strong', 'Moderate', 'Needs Improvement'] },
            standardHeadingsCheck: { type: 'STRING' },
            parsingRisks: { type: 'ARRAY', items: { type: 'STRING' } },
            layoutAndGraphicsNote: { type: 'STRING' },
            honestDisclaimer: { type: 'STRING' },
          },
          required: ['readiness', 'standardHeadingsCheck', 'parsingRisks', 'layoutAndGraphicsNote', 'honestDisclaimer'],
        },
        grammarAndWriting: {
          type: 'OBJECT',
          properties: {
            rating: { type: 'STRING', enum: ['Strong', 'Good', 'Needs Improvement'] },
            toneAndTense: { type: 'STRING' },
            specificIssues: { type: 'ARRAY', items: { type: 'STRING' } },
            actionVerbFeedback: { type: 'STRING' },
          },
          required: ['rating', 'toneAndTense', 'specificIssues', 'actionVerbFeedback'],
        },
        professionalSummary: {
          type: 'OBJECT',
          properties: {
            present: { type: 'BOOLEAN' },
            rating: { type: 'STRING', enum: ['Strong', 'Good', 'Needs Improvement', 'Missing'] },
            feedback: { type: 'STRING' },
          },
          required: ['present', 'rating', 'feedback'],
        },
        educationAndCertifications: {
          type: 'OBJECT',
          properties: {
            rating: { type: 'STRING', enum: ['Strong', 'Good', 'Needs Improvement'] },
            feedback: { type: 'STRING' },
            missingOrRecommendedDetails: { type: 'ARRAY', items: { type: 'STRING' } },
          },
          required: ['rating', 'feedback', 'missingOrRecommendedDetails'],
        },
      },
      required: [
        'structure',
        'formattingAndTypography',
        'atsCompatibility',
        'grammarAndWriting',
        'professionalSummary',
        'educationAndCertifications',
      ],
    },
    resumeStrengths: { type: 'ARRAY', items: { type: 'STRING' } },
    resumeWeaknesses: { type: 'ARRAY', items: { type: 'STRING' } },
    projectAnalysis: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          projectTitle: { type: 'STRING' },
          relevanceToTarget: { type: 'STRING', enum: ['High', 'Moderate', 'Low'] },
          technologiesUsed: { type: 'ARRAY', items: { type: 'STRING' } },
          implementationAndContributionEvaluation: { type: 'STRING' },
          problemSolvedAndOutcomes: { type: 'STRING' },
          clarityFeedback: { type: 'STRING' },
          suggestions: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: [
          'projectTitle',
          'relevanceToTarget',
          'technologiesUsed',
          'implementationAndContributionEvaluation',
          'problemSolvedAndOutcomes',
          'clarityFeedback',
          'suggestions',
        ],
      },
    },
    experienceAnalysis: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          roleAndOrganization: { type: 'STRING' },
          durationOrPeriod: { type: 'STRING' },
          relevanceToTarget: { type: 'STRING', enum: ['High', 'Moderate', 'Low'] },
          contributionAndOutcomes: { type: 'STRING' },
          suggestions: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['roleAndOrganization', 'durationOrPeriod', 'relevanceToTarget', 'contributionAndOutcomes', 'suggestions'],
      },
    },
    sentenceImprovements: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sectionName: { type: 'STRING' },
          originalText: { type: 'STRING' },
          issueIdentified: { type: 'STRING' },
          reasonForImprovement: { type: 'STRING' },
          recommendedAction: { type: 'STRING', enum: ['Shorten', 'Expand', 'Rewrite', 'Remove', 'Keep'] },
          suggestedReplacement: { type: 'STRING' },
        },
        required: ['sectionName', 'originalText', 'issueIdentified', 'reasonForImprovement', 'recommendedAction', 'suggestedReplacement'],
      },
    },
    sectionRecommendations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sectionName: { type: 'STRING' },
          recommendation: { type: 'STRING' },
        },
        required: ['sectionName', 'recommendation'],
      },
    },
    priorityImprovementPlan: {
      type: 'OBJECT',
      properties: {
        highPriority: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              expectedImpact: { type: 'STRING' },
            },
            required: ['title', 'description', 'expectedImpact'],
          },
        },
        mediumPriority: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              expectedImpact: { type: 'STRING' },
            },
            required: ['title', 'description', 'expectedImpact'],
          },
        },
        lowPriority: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              expectedImpact: { type: 'STRING' },
            },
            required: ['title', 'description', 'expectedImpact'],
          },
        },
      },
      required: ['highPriority', 'mediumPriority', 'lowPriority'],
    },
    interviewPreparationTopics: {
      type: 'OBJECT',
      properties: {
        applicable: { type: 'BOOLEAN' },
        disclaimer: { type: 'STRING' },
        officialTopics: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              topic: { type: 'STRING' },
              focusArea: { type: 'STRING' },
            },
            required: ['topic', 'focusArea'],
          },
        },
        candidateReportedTopics: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              topic: { type: 'STRING' },
              focusArea: { type: 'STRING' },
            },
            required: ['topic', 'focusArea'],
          },
        },
        roleOrJdTechnicalTopics: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              topic: { type: 'STRING' },
              focusArea: { type: 'STRING' },
            },
            required: ['topic', 'focusArea'],
          },
        },
      },
      required: ['applicable', 'disclaimer', 'officialTopics', 'candidateReportedTopics', 'roleOrJdTechnicalTopics'],
    },
  },
  required: [
    'documentValidation',
    'companyRoleCheck',
    'candidateProfileSummary',
    'overallMatchScore',
    'overallMatchExplanation',
    'resumeQualityScore',
    'resumeQualityExplanation',
    'atsReadinessLevel',
    'pageAnalysis',
    'roleCompanyCompatibility',
    'skillAssessments',
    'missingRequirementsAnalysis',
    'atsKeywordCoverage',
    'qualityAnalysis',
    'resumeStrengths',
    'resumeWeaknesses',
    'projectAnalysis',
    'experienceAnalysis',
    'sentenceImprovements',
    'sectionRecommendations',
    'priorityImprovementPlan',
    'interviewPreparationTopics',
  ],
};

function buildResumeAnalyzerPrompt({
  effectiveMode,
  targetRole,
  companyInfo,
  jobDescription,
  tavilyResearch,
  pdfValidation,
}) {
  const lines = [
    'You are an expert technical recruiter, career strategist, and ATS & resume specialist.',
    'Analyze the attached PDF resume visually AND textually and return ONE strictly valid JSON object matching the exact response schema.',
    '',
    'CRITICAL DOCUMENT CHECK (FIRST STEP):',
    '- Verify first whether the attached PDF is genuinely a candidate resume/CV (education, skills, projects, work/internship experience, or career profile).',
    '- If the attached PDF is an invoice, certificate, academic paper, blank scan, form, or any non-resume document, set documentValidation.isValidResume = false, fill documentValidation.documentTypeDetected and rejectionReason concisely, and stop.',
    '- Otherwise set documentValidation.isValidResume = true.',
    '',
    `MEASURED PDF METADATA: pageCount=${pdfValidation.pageCount}, isScannedPdf=${Boolean(pdfValidation.isScannedPdf)}, extractedWordCount=${pdfValidation.wordCount}.`,
  ];

  if (pdfValidation.extractedText) {
    lines.push(
      '',
      'EXTRACTED RESUME TEXT (pair with the attached PDF visual pages for layout, typography, spacing, tables, columns, and completeness):',
      '"""',
      pdfValidation.extractedText.slice(0, 12000),
      '"""'
    );
  }

  lines.push('');
  if (effectiveMode === 'job_description') {
    lines.push(
      'ANALYSIS MODE: Option B - Job Description Match',
      'Compare the candidate resume against THIS exact Job Description:',
      '"""',
      jobDescription,
      '"""',
      '- Extract actual mandatory vs preferred skills, qualifications, responsibilities, and technologies from this JD.',
      '- Prioritize actual JD requirements over generic industry stereotypes.',
      '- In companyRoleCheck, set status="not_provided" and explain JD-driven evaluation.'
    );
  } else if (effectiveMode === 'role_company') {
    lines.push(
      `ANALYSIS MODE: Option A - Company-Specific Role Analysis`,
      `Target Role: "${targetRole}"`,
      `Target Company: "${companyInfo.companyName}"`,
      'VERIFIED TAVILY WEB RESEARCH SOURCES (prioritize official company career/JD sources over secondary reports):'
    );
    for (const r of tavilyResearch.results) {
      lines.push(`- [${r.sourceTier}] ${r.title} (${r.url}): ${r.content}`);
    }
    lines.push(
      '- Prioritize retrieved company expectations, practices, and required/preferred qualifications for this role.',
      '- Still verify company-role compatibility: if these sources or your verified knowledge show the company does NOT hire for this role or the role/company are fundamentally unrelated, set companyRoleCheck.status="unrelated" and evaluate strictly on general role expectations without penalty.',
      '- Do NOT invent unverified company policies, technologies, or interview questions.'
    );
  } else if (effectiveMode === 'role_unrelated_company') {
    lines.push(
      'ANALYSIS MODE: Option A - General Role-Based Evaluation (Unrelated or Unverified Company)',
      `Target Role: "${targetRole}"`,
      `Requested Company: "${companyInfo.companyName || 'None'}" (treated as unrelated/unverified — DO NOT force unrelated company requirements or penalize candidate)`,
      '- Set companyRoleCheck.status="unrelated" with a clear, fair explanation.',
      '- Evaluate strictly against typical industry expectations for the Target Role.'
    );
  } else {
    lines.push(
      'ANALYSIS MODE: Option A - General Role-Based Evaluation',
      `Target Role: "${targetRole}"`,
      '- Set companyRoleCheck.status="not_provided".',
      '- Evaluate strictly against realistic industry expectations for this role.'
    );
  }

  lines.push(
    '',
    'CORE EVALUATION PRINCIPLES (MANDATORY):',
    '1. RESUME-FIRST EVALUATION STRATEGY: Inspect what the candidate actually built, learned, and used FIRST. Never penalize a candidate just for using an alternative valid stack for the role (e.g., Java + Spring Boot + MySQL for Software Developer should be credited cleanly rather than marked down just because an arbitrary template assumed React + Node.js).',
    '2. THREE DISTINCT SCORING DIMENSIONS:',
    '   - overallMatchScore (0-100): suitability for the specific target role/company/JD.',
    '   - resumeQualityScore (0-100): writing, structure, visual formatting, typography, clarity, ATS readiness — evaluated INDEPENDENTLY of job fit.',
    '   - skillAssessments[].matchPercentage (0-100): how strongly demonstrated project/work evidence satisfies required proficiency (e.g., Intermediate requirement with Intermediate project depth ~= 85-95%; shallow name-drop only = low match). Evaluate depth of evidence, NOT keyword repetition count. Cover 6-12 genuinely important skills without arbitrary fixed skill percentage weights.',
    '3. DOCUMENT STRUCTURE, VISUAL TYPOGRAPHY & ATS (inspect the attached PDF visually): Evaluate font consistency, hierarchy, line/paragraph spacing, margins, alignment, bullet style, multi-column or table risks, headers/footers, grammar, tense consistency, action verbs, summary, and education/certifications. For ATS, report realistic readiness and risks; explicitly state in honestDisclaimer that this is not a guaranteed vendor ATS score.',
    '4. PROJECT & EXPERIENCE ANALYSIS: Analyze major projects and work/internship entries individually (relevance, tech used, contribution, implementation depth, measurable impact if present, clarity). NEVER invent metrics or features not in the resume.',
    '5. SENTENCE-LEVEL IMPROVEMENTS: Return 4 to 8 concrete, grounded bullet/sentence edits quoting the candidate actual text (`originalText`) with `Shorten`, `Expand`, `Rewrite`, `Remove`, or `Keep` and practical `suggestedReplacement`. Do NOT suggest fabricating metrics.',
    '6. PAGE COUNT ANALYSIS: The PDF has EXACTLY ' +
      pdfValidation.pageCount +
      ' page(s). Recommend realistic page count considering experience level (fresher vs experienced), role, density, and any explicit company guideline if verified (cite source if cited; never invent guidelines or assume everyone must fit 2 pages).',
    '7. MISSING REQUIREMENTS & KEYWORDS: Differentiate Mandatory vs Preferred vs General Role Expectation. Only advise adding keywords where backed by real candidate skills/projects.',
    '8. INTERVIEW PREP TOPICS: Include official company prep topics (from retrieved official sources, if any), candidate-reported topics (from retrieved public/community sources, clearly labeled NOT guaranteed future questions), and practical role/JD technical areas.',
    '9. ANTI-HALLUCINATION & CONCISENESS: Never fabricate resume facts, company policies, or metrics. Keep text clear, factual, non-repetitive, and complete so JSON is never truncated.'
  );

  return lines.join('\n');
}

function clampPct(n, fallback = 0) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function toStringArray(val, max = 12) {
  if (!Array.isArray(val)) return [];
  return val
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter(Boolean)
    .slice(0, max);
}

function cleanStr(val, fallback = '') {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function extractGeminiJson(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('Gemini returned an empty response.');
  }
  const text = parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
  if (!text) {
    throw new Error('Gemini response did not contain analysis JSON.');
  }
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

function validateAndNormalizeAnalysis(raw, context) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('AI returned an invalid analysis payload.');
  }

  const docVal = raw.documentValidation || {};
  if (docVal.isValidResume === false) {
    const err = new Error(
      cleanStr(
        docVal.rejectionReason,
        `The uploaded PDF (${cleanStr(docVal.documentTypeDetected, 'non-resume document')}) does not appear to be a candidate resume.`
      )
    );
    err.statusCode = 400;
    err.errorCategory = 'invalid_resume_document';
    err.retryable = false;
    throw err;
  }

  const skills = Array.isArray(raw.skillAssessments)
    ? raw.skillAssessments
        .filter((s) => s && typeof s === 'object' && cleanStr(s.skillName))
        .slice(0, 16)
        .map((s) => {
          const pct = clampPct(s.matchPercentage, 0);
          const validStatus = new Set(['Strong Match', 'Partial Match', 'Missing / Weak']);
          const derivedStatus = pct >= 70 ? 'Strong Match' : pct >= 40 ? 'Partial Match' : 'Missing / Weak';
          return {
            skillName: cleanStr(s.skillName),
            requirementType: ['mandatory', 'preferred', 'core_role'].includes(s.requirementType)
              ? s.requirementType
              : 'core_role',
            requiredProficiency: ['Beginner', 'Intermediate', 'Advanced'].includes(s.requiredProficiency)
              ? s.requiredProficiency
              : 'Intermediate',
            demonstratedProficiency: ['None', 'Beginner', 'Intermediate', 'Advanced'].includes(s.demonstratedProficiency)
              ? s.demonstratedProficiency
              : 'Beginner',
            matchPercentage: pct,
            status: validStatus.has(s.status) ? s.status : derivedStatus,
            evidenceFromResume: cleanStr(s.evidenceFromResume, 'No supporting implementation evidence detected in the resume.'),
            missingOrWeakAreas: toStringArray(s.missingOrWeakAreas, 6),
            recommendation: cleanStr(s.recommendation, 'Document concrete project or work implementation details for this skill.'),
          };
        })
    : [];

  if (skills.length === 0 && (!Array.isArray(raw.resumeStrengths) || raw.resumeStrengths.length === 0)) {
    throw new Error('Gemini returned an incomplete resume analysis (missing skills and strengths).');
  }

  let effectiveMode = context.effectiveMode;
  let companyStatus = context.companyInfo?.status || 'not_provided';
  let usedCompanyResearch = effectiveMode === 'role_company';
  const notices = [...context.notices];

  // Respect Gemini company-role relevance finding if Tavily results weren't actually for that role
  if (effectiveMode === 'role_company' && raw.companyRoleCheck?.status === 'unrelated') {
    effectiveMode = 'role_unrelated_company';
    companyStatus = 'unrelated';
    usedCompanyResearch = false;
    notices.push(
      cleanStr(
        raw.companyRoleCheck.explanation,
        `"${context.companyInfo.companyName}" appears unrelated to "${context.targetRole}". Applied general role evaluation without penalty.`
      )
    );
  }

  const verifiedSources = usedCompanyResearch
    ? (context.tavilyResearch?.sources || []).map((s) => ({
        title: s.title,
        url: s.url,
        sourceTier: s.sourceTier,
      }))
    : [];

  const qRaw = raw.qualityAnalysis || {};
  const missingRaw = raw.missingRequirementsAnalysis || {};
  const atsRaw = raw.atsKeywordCoverage || {};
  const planRaw = raw.priorityImprovementPlan || {};
  const prepRaw = raw.interviewPreparationTopics || {};
  const compatRaw = raw.roleCompanyCompatibility || {};
  const pageRaw = raw.pageAnalysis || {};

  const normalizePlanList = (arr) =>
    Array.isArray(arr)
      ? arr
          .filter((x) => x && typeof x === 'object' && cleanStr(x.title))
          .slice(0, 6)
          .map((x) => ({
            title: cleanStr(x.title),
            description: cleanStr(x.description),
            expectedImpact: cleanStr(x.expectedImpact),
          }))
      : [];

  const normalizeTopicList = (arr) =>
    Array.isArray(arr)
      ? arr
          .filter((x) => x && typeof x === 'object' && cleanStr(x.topic))
          .slice(0, 8)
          .map((x) => ({
            topic: cleanStr(x.topic),
            focusArea: cleanStr(x.focusArea),
          }))
      : [];

  return {
    analysisMode: effectiveMode,
    targetRole: context.targetRole || 'Role from Job Description',
    targetCompany: usedCompanyResearch ? context.companyInfo.companyName : context.companyInfo?.companyName || null,
    fileName: context.pdfValidation.fileName,
    isScannedPdf: Boolean(context.pdfValidation.isScannedPdf),
    companyRelevance: {
      status: usedCompanyResearch ? 'relevant' : companyStatus,
      explanation: cleanStr(
        raw.companyRoleCheck?.explanation,
        usedCompanyResearch
          ? `Evaluated using retrieved ${context.companyInfo.companyName} role expectations alongside general standards.`
          : context.companyInfo?.notice ||
            'Evaluated against general role expectations.'
      ),
      usedCompanyResearch,
    },
    candidateProfileSummary: {
      detectedExperienceLevel: cleanStr(raw.candidateProfileSummary?.detectedExperienceLevel, 'Not explicitly stated'),
      extractedStack: toStringArray(raw.candidateProfileSummary?.extractedStack, 20),
      summaryNote: cleanStr(raw.candidateProfileSummary?.summaryNote),
    },
    overallMatchScore: clampPct(raw.overallMatchScore, 0),
    overallMatchExplanation: cleanStr(raw.overallMatchExplanation),
    resumeQualityScore: clampPct(raw.resumeQualityScore, 0),
    resumeQualityExplanation: cleanStr(raw.resumeQualityExplanation),
    atsReadinessLevel: ['Strong', 'Moderate', 'Needs Improvement'].includes(raw.atsReadinessLevel)
      ? raw.atsReadinessLevel
      : 'Moderate',
    pageAnalysis: {
      currentPages: context.pdfValidation.pageCount,
      recommendedPages: cleanStr(pageRaw.recommendedPages, '1–2 pages'),
      isLengthAppropriate: Boolean(pageRaw.isLengthAppropriate),
      assessment: cleanStr(pageRaw.assessment),
      sectionsToShorten: toStringArray(pageRaw.sectionsToShorten, 8),
      contentToRemoveOrConsolidate: toStringArray(pageRaw.contentToRemoveOrConsolidate, 8),
      sectionsNeedingMoreDetail: toStringArray(pageRaw.sectionsNeedingMoreDetail, 8),
    },
    roleCompanyCompatibility: {
      summary: cleanStr(compatRaw.summary),
      satisfiedRequirements: toStringArray(compatRaw.satisfiedRequirements, 10),
      partiallySatisfiedRequirements: toStringArray(compatRaw.partiallySatisfiedRequirements, 10),
      missingRequirements: toStringArray(compatRaw.missingRequirements, 10),
      supportingProjectsAndExperiences: toStringArray(compatRaw.supportingProjectsAndExperiences, 10),
    },
    skillAssessments: skills,
    missingRequirementsAnalysis: {
      completelyMissing: Array.isArray(missingRaw.completelyMissing)
        ? missingRaw.completelyMissing
            .filter((m) => m && cleanStr(m.requirement))
            .slice(0, 10)
            .map((m) => ({
              requirement: cleanStr(m.requirement),
              priorityType: ['Mandatory', 'Preferred', 'General Role Expectation'].includes(m.priorityType)
                ? m.priorityType
                : 'General Role Expectation',
              impact: cleanStr(m.impact),
            }))
        : [],
      insufficientlyDemonstrated: Array.isArray(missingRaw.insufficientlyDemonstrated)
        ? missingRaw.insufficientlyDemonstrated
            .filter((m) => m && cleanStr(m.requirement))
            .slice(0, 10)
            .map((m) => ({
              requirement: cleanStr(m.requirement),
              priorityType: ['Mandatory', 'Preferred', 'General Role Expectation'].includes(m.priorityType)
                ? m.priorityType
                : 'General Role Expectation',
              gapNote: cleanStr(m.gapNote),
            }))
        : [],
      adequatelyDemonstrated: Array.isArray(missingRaw.adequatelyDemonstrated)
        ? missingRaw.adequatelyDemonstrated
            .filter((m) => m && cleanStr(m.requirement))
            .slice(0, 12)
            .map((m) => ({
              requirement: cleanStr(m.requirement),
              priorityType: ['Mandatory', 'Preferred', 'General Role Expectation'].includes(m.priorityType)
                ? m.priorityType
                : 'General Role Expectation',
            }))
        : [],
    },
    atsKeywordCoverage: {
      summary: cleanStr(atsRaw.summary),
      matchedKeywords: toStringArray(atsRaw.matchedKeywords, 20),
      presentWithoutStrongEvidence: toStringArray(atsRaw.presentWithoutStrongEvidence, 15),
      missingKeywords: toStringArray(atsRaw.missingKeywords, 15),
      guidanceNote: cleanStr(
        atsRaw.guidanceNote,
        'Include keywords only where genuinely supported by your real project implementation or work experience.'
      ),
    },
    qualityAnalysis: {
      structure: {
        rating: ['Strong', 'Good', 'Needs Improvement'].includes(qRaw.structure?.rating)
          ? qRaw.structure.rating
          : 'Good',
        sectionOrderFeedback: cleanStr(qRaw.structure?.sectionOrderFeedback),
        missingSections: toStringArray(qRaw.structure?.missingSections, 8),
        unnecessaryOrInconsistentSections: toStringArray(qRaw.structure?.unnecessaryOrInconsistentSections, 8),
        readabilityNote: cleanStr(qRaw.structure?.readabilityNote),
      },
      formattingAndTypography: {
        rating: ['Strong', 'Good', 'Needs Improvement'].includes(qRaw.formattingAndTypography?.rating)
          ? qRaw.formattingAndTypography.rating
          : 'Good',
        fontAndHierarchy: cleanStr(qRaw.formattingAndTypography?.fontAndHierarchy),
        spacingAndAlignment: cleanStr(qRaw.formattingAndTypography?.spacingAndAlignment),
        layoutAndColumns: cleanStr(qRaw.formattingAndTypography?.layoutAndColumns),
        bulletConsistency: cleanStr(qRaw.formattingAndTypography?.bulletConsistency),
        specificFindings: toStringArray(qRaw.formattingAndTypography?.specificFindings, 8),
      },
      atsCompatibility: {
        readiness: ['Strong', 'Moderate', 'Needs Improvement'].includes(qRaw.atsCompatibility?.readiness)
          ? qRaw.atsCompatibility.readiness
          : 'Moderate',
        standardHeadingsCheck: cleanStr(qRaw.atsCompatibility?.standardHeadingsCheck),
        parsingRisks: toStringArray(qRaw.atsCompatibility?.parsingRisks, 8),
        layoutAndGraphicsNote: cleanStr(qRaw.atsCompatibility?.layoutAndGraphicsNote),
        honestDisclaimer: cleanStr(
          qRaw.atsCompatibility?.honestDisclaimer,
          'This assessment evaluates structural parsability and keyword-evidence quality; no proprietary ATS software guarantee is implied.'
        ),
      },
      grammarAndWriting: {
        rating: ['Strong', 'Good', 'Needs Improvement'].includes(qRaw.grammarAndWriting?.rating)
          ? qRaw.grammarAndWriting.rating
          : 'Good',
        toneAndTense: cleanStr(qRaw.grammarAndWriting?.toneAndTense),
        specificIssues: toStringArray(qRaw.grammarAndWriting?.specificIssues, 8),
        actionVerbFeedback: cleanStr(qRaw.grammarAndWriting?.actionVerbFeedback),
      },
      professionalSummary: {
        present: Boolean(qRaw.professionalSummary?.present),
        rating: ['Strong', 'Good', 'Needs Improvement', 'Missing'].includes(qRaw.professionalSummary?.rating)
          ? qRaw.professionalSummary.rating
          : 'Needs Improvement',
        feedback: cleanStr(qRaw.professionalSummary?.feedback),
      },
      educationAndCertifications: {
        rating: ['Strong', 'Good', 'Needs Improvement'].includes(qRaw.educationAndCertifications?.rating)
          ? qRaw.educationAndCertifications.rating
          : 'Good',
        feedback: cleanStr(qRaw.educationAndCertifications?.feedback),
        missingOrRecommendedDetails: toStringArray(qRaw.educationAndCertifications?.missingOrRecommendedDetails, 8),
      },
    },
    resumeStrengths: toStringArray(raw.resumeStrengths, 10),
    resumeWeaknesses: toStringArray(raw.resumeWeaknesses, 10),
    projectAnalysis: Array.isArray(raw.projectAnalysis)
      ? raw.projectAnalysis
          .filter((p) => p && cleanStr(p.projectTitle))
          .slice(0, 8)
          .map((p) => ({
            projectTitle: cleanStr(p.projectTitle),
            relevanceToTarget: ['High', 'Moderate', 'Low'].includes(p.relevanceToTarget)
              ? p.relevanceToTarget
              : 'Moderate',
            technologiesUsed: toStringArray(p.technologiesUsed, 12),
            implementationAndContributionEvaluation: cleanStr(p.implementationAndContributionEvaluation),
            problemSolvedAndOutcomes: cleanStr(p.problemSolvedAndOutcomes),
            clarityFeedback: cleanStr(p.clarityFeedback),
            suggestions: toStringArray(p.suggestions, 6),
          }))
      : [],
    experienceAnalysis: Array.isArray(raw.experienceAnalysis)
      ? raw.experienceAnalysis
          .filter((e) => e && cleanStr(e.roleAndOrganization))
          .slice(0, 8)
          .map((e) => ({
            roleAndOrganization: cleanStr(e.roleAndOrganization),
            durationOrPeriod: cleanStr(e.durationOrPeriod, 'Not stated'),
            relevanceToTarget: ['High', 'Moderate', 'Low'].includes(e.relevanceToTarget)
              ? e.relevanceToTarget
              : 'Moderate',
            contributionAndOutcomes: cleanStr(e.contributionAndOutcomes),
            suggestions: toStringArray(e.suggestions, 6),
          }))
      : [],
    sentenceImprovements: Array.isArray(raw.sentenceImprovements)
      ? raw.sentenceImprovements
          .filter((s) => s && cleanStr(s.originalText) && cleanStr(s.issueIdentified))
          .slice(0, 12)
          .map((s) => ({
            sectionName: cleanStr(s.sectionName, 'Resume'),
            originalText: cleanStr(s.originalText),
            issueIdentified: cleanStr(s.issueIdentified),
            reasonForImprovement: cleanStr(s.reasonForImprovement),
            recommendedAction: ['Shorten', 'Expand', 'Rewrite', 'Remove', 'Keep'].includes(s.recommendedAction)
              ? s.recommendedAction
              : 'Rewrite',
            suggestedReplacement: cleanStr(s.suggestedReplacement),
          }))
      : [],
    sectionRecommendations: Array.isArray(raw.sectionRecommendations)
      ? raw.sectionRecommendations
          .filter((r) => r && cleanStr(r.sectionName) && cleanStr(r.recommendation))
          .slice(0, 10)
          .map((r) => ({
            sectionName: cleanStr(r.sectionName),
            recommendation: cleanStr(r.recommendation),
          }))
      : [],
    priorityImprovementPlan: {
      highPriority: normalizePlanList(planRaw.highPriority),
      mediumPriority: normalizePlanList(planRaw.mediumPriority),
      lowPriority: normalizePlanList(planRaw.lowPriority),
    },
    interviewPreparationTopics: {
      applicable: Boolean(prepRaw.applicable),
      disclaimer: cleanStr(
        prepRaw.disclaimer,
        'Official company preparation resources (when available) are separated from candidate-reported experiences; reported topics are not guaranteed future interview questions.'
      ),
      officialTopics: usedCompanyResearch ? normalizeTopicList(prepRaw.officialTopics) : [],
      candidateReportedTopics: usedCompanyResearch ? normalizeTopicList(prepRaw.candidateReportedTopics) : [],
      roleOrJdTechnicalTopics: normalizeTopicList(prepRaw.roleOrJdTechnicalTopics),
    },
    researchSources: verifiedSources,
    notices: [...new Set(notices.filter(Boolean))],
    apiUsageSummary: {
      geminiCalls: 1,
      tavilyCalls: context.tavilyCallsMade,
    },
  };
}

/**
 * Executes complete Resume Analysis:
 * - At most 1 Tavily search ONLY when Option A provides a plausible target company + role
 * - Exactly 1 Gemini API call with the uploaded PDF binary (`inline_data` application/pdf)
 * - Google Search grounding NEVER enabled
 */
async function analyzeResumeWithGemini({
  fileBuffer,
  pdfValidation,
  inputMode,
  targetRole,
  targetCompany,
  jobDescription,
  userId = 'anonymous',
}) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('AI Resume Analyzer is not configured on the server (missing GEMINI_API_KEY).');
    err.statusCode = 503;
    err.errorCategory = 'missing_configuration';
    err.retryable = false;
    throw err;
  }

  const notices = [];
  let effectiveMode = 'role_general';
  let companyInfo = { provided: false, isCompanySpecific: false, companyName: null, status: 'not_provided', notice: null };
  let tavilyResearch = null;
  let tavilyCallsMade = 0;

  if (inputMode === 'job_description') {
    effectiveMode = 'job_description';
  } else {
    companyInfo = normalizeTargetCompany(targetCompany, targetRole);
    if (companyInfo.notice) notices.push(companyInfo.notice);

    if (companyInfo.isCompanySpecific) {
      tavilyResearch = await performResumeCompanyRoleResearch(companyInfo.companyName, targetRole);
      tavilyCallsMade = Number(tavilyResearch?.tavilyCallsMade || 0);

      if (tavilyResearch?.hasCredibleConnection) {
        effectiveMode = 'role_company';
      } else {
        effectiveMode = 'role_unrelated_company';
        companyInfo.status = tavilyResearch?.reason === 'missing_api_key' || tavilyResearch?.ok === false
          ? 'insufficient_info'
          : 'unrelated';
        if (tavilyResearch?.notice) notices.push(tavilyResearch.notice);
      }
    } else if (companyInfo.status === 'unrelated') {
      effectiveMode = 'role_unrelated_company';
    }
  }

  const model = getConfiguredGeminiModel();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const prompt = buildResumeAnalyzerPrompt({
    effectiveMode,
    targetRole,
    companyInfo,
    jobDescription,
    tavilyResearch,
    pdfValidation,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  const startedAt = Date.now();
  let response;

  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: 'application/pdf',
                  data: fileBuffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 16384,
          responseMimeType: 'application/json',
          responseSchema: RESUME_ANALYSIS_SCHEMA,
        },
      }),
      signal: controller.signal,
    });
  } catch (networkErr) {
    clearTimeout(timer);
    if (networkErr?.name === 'AbortError') {
      const err = new Error('Resume analysis timed out. Please try again.');
      err.statusCode = 504;
      err.errorCategory = 'timeout';
      err.retryable = true;
      throw err;
    }
    const err = new Error('Unable to reach Gemini AI service right now. Please try again shortly.');
    err.statusCode = 502;
    err.errorCategory = 'network_error';
    err.retryable = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const durationMs = Date.now() - startedAt;

  if (!response.ok) {
    let errJson = null;
    try {
      errJson = await response.json();
    } catch {
      errJson = null;
    }
    const diagnostics = extractGeminiErrorDiagnostics(errJson, response.headers);
    const classification = classifyGeminiError({
      httpStatus: response.status,
      diagnostics,
      googleSearchEnabled: false,
      model,
    });

    console.warn('[ResumeAnalyzer] Gemini API non-OK response', {
      userId,
      model,
      effectiveMode,
      tavilyCallsMade,
      keyFingerprint: maskApiKey(apiKey),
      status: response.status,
      durationMs,
      errorCategory: classification.errorCategory,
      errorMessage: diagnostics.errorMessage,
    });

    const userMsg = classification.userMessage.replace(/roadmap generation/gi, 'resume analysis');
    const err = new Error(userMsg);
    err.statusCode = classification.statusCode;
    err.errorCategory = classification.errorCategory;
    err.retryable = classification.retryable;
    throw err;
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    const err = new Error('Failed to parse JSON payload from Gemini AI.');
    err.statusCode = 502;
    err.errorCategory = 'invalid_response';
    err.retryable = true;
    throw err;
  }

  let parsedJson;
  try {
    parsedJson = extractGeminiJson(payload);
  } catch (parseErr) {
    const err = new Error(parseErr?.message || 'AI returned malformed or truncated analysis JSON.');
    err.statusCode = 502;
    err.errorCategory = 'malformed_json';
    err.retryable = true;
    throw err;
  }

  const validated = validateAndNormalizeAnalysis(parsedJson, {
    effectiveMode,
    targetRole,
    companyInfo,
    tavilyResearch,
    tavilyCallsMade,
    pdfValidation,
    notices,
  });

  console.log('[ResumeAnalyzer] Single-call Gemini analysis succeeded', {
    userId,
    model,
    analysisMode: validated.analysisMode,
    pages: validated.pageAnalysis.currentPages,
    isScannedPdf: validated.isScannedPdf,
    overallMatchScore: validated.overallMatchScore,
    resumeQualityScore: validated.resumeQualityScore,
    geminiCalls: 1,
    tavilyCalls: tavilyCallsMade,
    durationMs,
  });

  return validated;
}

module.exports = {
  validateTargetRole,
  validateJobDescription,
  normalizeTargetCompany,
  buildResumeAnalyzerPrompt,
  validateAndNormalizeAnalysis,
  analyzeResumeWithGemini,
  RESUME_ANALYSIS_SCHEMA,
};
