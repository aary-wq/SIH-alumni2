/**
 * Job Skill Matching Service
 *
 * Reuses GradNet's canonical skill registry, stack definitions, and fuzzy normalization
 * from mentorshipService while applying proportional proficiency scoring (capped at 100%),
 * averaging across all required job skills (unmatched = 0%), stack decomposition, and
 * broader job-role technical skill expansion.
 */

const mentorshipService = require('./mentorshipService');

const { resolveSkill: mentorshipResolveSkill, _internal } = mentorshipService;
const { TECH_STACKS, RELATED_SKILL_RULES, damerauLevenshtein } = _internal;

// Job-specific aliases & canonicals extending mentorshipService without modifying mentorship behavior
const JOB_EXTRA_ALIASES = new Map([
  ['python programming', 'Python'],
  ['javascript programming', 'JavaScript'],
  ['java programming', 'Java'],
  ['c++ programming', 'C++'],
  ['react programming', 'React'],
  ['node', 'Node.js'],
  ['node js', 'Node.js'],
  ['nodejs', 'Node.js'],
  ['node.js', 'Node.js'],
  ['express', 'Express.js'],
  ['expressjs', 'Express.js'],
  ['express.js', 'Express.js'],
  ['hadoop', 'Hadoop'],
  ['apache hadoop', 'Hadoop'],
  ['hdfs', 'Hadoop'],
  ['mapreduce', 'Hadoop'],
  ['etl', 'ETL'],
  ['extract transform load', 'ETL'],
  ['etl pipelines', 'ETL'],
  ['etl pipeline', 'ETL'],
  ['data warehousing', 'Data Warehousing'],
  ['data warehouse', 'Data Warehousing'],
  ['dwh', 'Data Warehousing'],
  ['data pipelines', 'Data Pipelines'],
  ['data pipeline', 'Data Pipelines'],
  ['streaming pipelines', 'Data Pipelines'],
  ['ci/cd', 'CI/CD'],
  ['cicd', 'CI/CD'],
  ['ci cd', 'CI/CD'],
  ['continuous integration', 'CI/CD'],
  ['microservices', 'Microservices'],
  ['microservice architecture', 'Microservices'],
  ['power bi', 'Power BI'],
  ['powerbi', 'Power BI'],
  ['tableau', 'Tableau'],
  ['pandas', 'Pandas'],
  ['numpy', 'NumPy'],
  ['scikit-learn', 'Scikit-learn'],
  ['sklearn', 'Scikit-learn'],
  ['flutter', 'Flutter'],
  ['react native', 'React Native'],
  ['kotlin', 'Kotlin'],
  ['android', 'Android'],
  ['android development', 'Android'],
]);

// Established broader technical roles -> genuine core associated technical skills
const ROLE_SKILL_TAXONOMY = [
  {
    roleName: 'Data Engineer',
    aliases: ['data engineer', 'data engineering', 'big data engineer', 'etl developer'],
    skills: ['Python', 'SQL', 'Apache Spark', 'Hadoop', 'ETL', 'Data Warehousing', 'Data Pipelines'],
  },
  {
    roleName: 'Data Scientist',
    aliases: ['data scientist', 'applied data scientist'],
    skills: ['Python', 'SQL', 'Machine Learning', 'Data Science', 'PyTorch', 'TensorFlow'],
  },
  {
    roleName: 'Machine Learning Engineer',
    aliases: ['machine learning engineer', 'ml engineer', 'ai engineer'],
    skills: ['Python', 'Machine Learning', 'Deep Learning', 'PyTorch', 'TensorFlow', 'Docker'],
  },
  {
    roleName: 'Frontend Developer',
    aliases: [
      'frontend developer',
      'front-end developer',
      'front end developer',
      'frontend engineer',
      'front-end engineer',
    ],
    skills: ['HTML', 'CSS', 'JavaScript', 'TypeScript', 'React'],
  },
  {
    roleName: 'Backend Developer',
    aliases: [
      'backend developer',
      'back-end developer',
      'back end developer',
      'backend engineer',
      'back-end engineer',
    ],
    skills: ['Node.js', 'Express.js', 'Python', 'Java', 'SQL', 'MongoDB', 'REST API'],
  },
  {
    roleName: 'Full Stack Developer',
    aliases: [
      'full stack developer',
      'full-stack developer',
      'fullstack developer',
      'full stack engineer',
      'full-stack engineer',
      'full stack',
    ],
    skills: ['HTML', 'CSS', 'JavaScript', 'React', 'Node.js', 'Express.js', 'SQL', 'MongoDB'],
  },
  {
    roleName: 'DevOps Engineer',
    aliases: ['devops engineer', 'devops', 'site reliability engineer', 'sre', 'cloud engineer'],
    skills: ['Linux', 'Docker', 'Kubernetes', 'AWS', 'Git', 'CI/CD'],
  },
  {
    roleName: 'Software Engineer',
    aliases: [
      'software engineer',
      'software developer',
      'software development engineer',
      'sde',
    ],
    skills: ['DSA', 'OOP', 'JavaScript', 'Python', 'Java', 'SQL', 'Git'],
  },
];

const ROLE_ALIAS_TO_ENTRY = new Map();
for (const entry of ROLE_SKILL_TAXONOMY) {
  for (const alias of entry.aliases) {
    ROLE_ALIAS_TO_ENTRY.set(alias, entry);
  }
}

function cleanSkillText(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeJobSkills(skills) {
  if (!Array.isArray(skills)) return [];
  const normalized = [];
  for (const entry of skills) {
    if (!entry) continue;
    const rawName = typeof entry === 'string' ? entry : entry.name;
    const name = cleanSkillText(rawName);
    if (!name) continue;
    const rawLevel = typeof entry === 'object' ? Number(entry.level) : NaN;
    const level = Number.isFinite(rawLevel) ? Math.min(100, Math.max(0, rawLevel)) : 50;
    normalized.push({ name, level });
  }
  return normalized;
}

/**
 * Resolves a skill or role label for job matching, preserving exact stack identities,
 * canonical aliases, and controlled fuzzy matching for job-extra vocabulary.
 */
function resolveJobSkill(rawName) {
  const cleaned = cleanSkillText(rawName);
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase().replace(/[_/]+/g, ' ').replace(/\s+/g, ' ');
  const noParens = cleanSkillText(cleaned.replace(/\s*\([^)]*\)\s*/g, ' '));
  const noParensLower = noParens.toLowerCase().replace(/[_/]+/g, ' ').replace(/\s+/g, ' ');

  // 1. Exact job-extra alias check (e.g. "Python Programming", "Hadoop", "ETL", "Data Warehousing")
  if (JOB_EXTRA_ALIASES.has(lower)) {
    const canonical = JOB_EXTRA_ALIASES.get(lower);
    return { raw: cleaned, canonical, isStack: false, stack: null, matchKind: 'job_alias' };
  }
  if (noParensLower && JOB_EXTRA_ALIASES.has(noParensLower)) {
    const canonical = JOB_EXTRA_ALIASES.get(noParensLower);
    return { raw: cleaned, canonical, isStack: false, stack: null, matchKind: 'job_alias' };
  }

  // 2. Delegate to mentorshipService canonical resolver (stacks, canonical skills, fuzzy typos)
  const resolved = mentorshipResolveSkill(cleaned);
  if (resolved && resolved.matchKind !== 'unmapped') {
    return resolved;
  }

  // Retry stripped parenthetical if original didn't match (e.g. "Data Structures and Algorithms (DSA)")
  if (noParens && noParens !== cleaned) {
    const parenResolved = mentorshipResolveSkill(noParens);
    if (parenResolved && parenResolved.matchKind !== 'unmapped') {
      return parenResolved;
    }
  }

  // 3. Controlled fuzzy match against JOB_EXTRA_ALIASES keys (len >= 5 to avoid short collisions)
  if (lower.length >= 5) {
    let bestCanonical = null;
    let bestSimilarity = 0;
    for (const [aliasKey, canonical] of JOB_EXTRA_ALIASES.entries()) {
      if (aliasKey.length < 5 || Math.abs(aliasKey.length - lower.length) > 2) continue;
      const dist = damerauLevenshtein(lower, aliasKey);
      const maxLen = Math.max(lower.length, aliasKey.length);
      const sim = 1 - dist / maxLen;
      if (sim >= 0.8 && sim > bestSimilarity) {
        bestSimilarity = sim;
        bestCanonical = canonical;
      }
    }
    if (bestCanonical) {
      return { raw: cleaned, canonical: bestCanonical, isStack: false, stack: null, matchKind: 'job_fuzzy' };
    }
  }

  return resolved;
}

/**
 * Matches a broad technical role either directly by canonical role phrase or inside a job title.
 */
function resolveRoleTaxonomy(text, { allowSubstringInTitle = false } = {}) {
  const cleaned = cleanSkillText(text).toLowerCase().replace(/[_/]+/g, ' ').replace(/\s+/g, ' ');
  if (!cleaned) return null;

  if (ROLE_ALIAS_TO_ENTRY.has(cleaned)) {
    return ROLE_ALIAS_TO_ENTRY.get(cleaned);
  }

  if (allowSubstringInTitle) {
    // Prefer longest alias match so "Senior Data Engineer" -> "Data Engineer" cleanly
    let bestMatch = null;
    let bestLen = 0;
    for (const [alias, entry] of ROLE_ALIAS_TO_ENTRY.entries()) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(cleaned) && alias.length > bestLen) {
        bestMatch = entry;
        bestLen = alias.length;
      }
    }
    return bestMatch;
  }

  return null;
}

/**
 * Calculates individual skill match percentage using proportional ratio capped at 100%.
 * Higher user proficiency than required always yields 100%.
 */
function scoreSkillProficiency(userProficiency, requiredProficiency) {
  const userLevel = Number(userProficiency);
  const reqLevel = Number(requiredProficiency);

  if (!Number.isFinite(userLevel) || userLevel < 0) return 0;
  if (!Number.isFinite(reqLevel) || reqLevel <= 0) {
    return userLevel >= 0 ? 100 : 0;
  }
  if (userLevel === 0) return 0;

  return Math.min((userLevel / reqLevel) * 100, 100);
}

/**
 * Indexes user profile skills into:
 * - directByCanonical: explicit user skills (canonicalLower -> max level)
 * - stackImpliedByCanonical: stack component skills expanded strictly from user's own stacks
 */
function buildUserSkillIndex(cleanUserSkills) {
  const directByCanonical = new Map();
  const stackImpliedByCanonical = new Map();

  for (const us of cleanUserSkills) {
    const resolved = resolveJobSkill(us.name);
    if (!resolved) continue;

    if (resolved.isStack && resolved.stack) {
      for (const comp of resolved.stack.components) {
        const compKey = comp.toLowerCase();
        const prev = stackImpliedByCanonical.get(compKey);
        if (prev === undefined || us.level > prev) {
          stackImpliedByCanonical.set(compKey, us.level);
        }
      }
      // Also record the stack canonical name itself
      const stackKey = resolved.canonical.toLowerCase();
      const prevStack = directByCanonical.get(stackKey);
      if (prevStack === undefined || us.level > prevStack) {
        directByCanonical.set(stackKey, us.level);
      }
    } else {
      const key = resolved.canonical.toLowerCase();
      const prev = directByCanonical.get(key);
      if (prev === undefined || us.level > prev) {
        directByCanonical.set(key, us.level);
      }
    }
  }

  return { directByCanonical, stackImpliedByCanonical };
}

/**
 * Resolves the user's effective proficiency & relation weight for one canonical technical skill.
 */
function evaluateSingleCanonicalSkill(canonicalName, requiredLevel, userIndex) {
  const key = canonicalName.toLowerCase();

  // 1. Direct skill match on user profile
  if (userIndex.directByCanonical.has(key)) {
    return scoreSkillProficiency(userIndex.directByCanonical.get(key), requiredLevel);
  }

  // 2. Stack-implied match (e.g. user holds MERN Stack -> implies MongoDB, Express.js, React, Node.js)
  if (userIndex.stackImpliedByCanonical.has(key)) {
    return scoreSkillProficiency(userIndex.stackImpliedByCanonical.get(key), requiredLevel);
  }

  // 3. Conservative related/dialect skill relevance from RELATED_SKILL_RULES
  const relatedRules = RELATED_SKILL_RULES[canonicalName];
  if (Array.isArray(relatedRules) && relatedRules.length > 0) {
    let bestPartial = 0;
    for (const rule of relatedRules) {
      const ruleKey = rule.canonical.toLowerCase();
      const userLevel =
        userIndex.directByCanonical.get(ruleKey) ??
        userIndex.stackImpliedByCanonical.get(ruleKey);
      if (userLevel !== undefined) {
        const score = scoreSkillProficiency(userLevel, requiredLevel) * rule.weight;
        if (score > bestPartial) {
          bestPartial = score;
        }
      }
    }
    return bestPartial;
  }

  return 0;
}

/**
 * Evaluates a single job requirement (individual skill, technology stack, or broad job role)
 * against the user's indexed profile skills.
 */
function evaluateJobRequirement(reqSkill, userIndex) {
  const resolved = resolveJobSkill(reqSkill.name);
  if (!resolved) return 0;

  // A. Technology stack requirement (e.g. MERN Stack, MEAN Stack)
  if (resolved.isStack && resolved.stack) {
    const components = resolved.stack.components;
    let componentTotal = 0;
    for (const comp of components) {
      componentTotal += evaluateSingleCanonicalSkill(comp, reqSkill.level, userIndex);
    }
    return components.length > 0 ? componentTotal / components.length : 0;
  }

  // B. Broad role specified inside requiredSkills (e.g. "Data Engineer")
  const roleEntry = resolveRoleTaxonomy(reqSkill.name, { allowSubstringInTitle: false });
  if (roleEntry) {
    let matchedCoreSkills = 0;
    let roleTechTotal = 0;
    for (const roleSkill of roleEntry.skills) {
      const score = evaluateSingleCanonicalSkill(roleSkill, reqSkill.level, userIndex);
      if (score > 0) matchedCoreSkills++;
      roleTechTotal += score;
    }

    // If candidate demonstrated actual role-associated technologies, score via those skills
    if (matchedCoreSkills > 0) {
      return roleTechTotal / roleEntry.skills.length;
    }

    // Fallback when user explicitly lists the exact requested skill label with no component breakdown
    const directKey = roleEntry.roleName.toLowerCase();
    const rawKey = resolved.canonical.toLowerCase();
    const directLevel =
      userIndex.directByCanonical.get(directKey) ??
      userIndex.directByCanonical.get(rawKey);
    if (directLevel !== undefined) {
      return scoreSkillProficiency(directLevel, reqSkill.level);
    }

    return 0;
  }

  // C. Standard individual skill requirement
  return evaluateSingleCanonicalSkill(resolved.canonical, reqSkill.level, userIndex);
}

/**
 * Calculates overall job skill match percentage (0-100).
 * Averages across ALL required skills (missing skills contribute 0%).
 * When requiredSkills is empty and options.jobTitle names a broad technical role,
 * evaluates the user's actual relevant technical skills for that role (capped below threshold
 * if a candidate only has a matching broad role name without technical skills).
 */
function calculateSkillMatch(jobSkills, userSkills, options = {}) {
  const cleanJobSkills = normalizeJobSkills(jobSkills);
  const cleanUserSkills = normalizeJobSkills(userSkills);
  if (cleanUserSkills.length === 0) return 0;

  const userIndex = buildUserSkillIndex(cleanUserSkills);

  if (cleanJobSkills.length > 0) {
    let totalScore = 0;
    for (const reqSkill of cleanJobSkills) {
      totalScore += evaluateJobRequirement(reqSkill, userIndex);
    }
    return totalScore / cleanJobSkills.length;
  }

  // Broad role fallback when job posting specifies role in title without listing requiredSkills
  if (options && typeof options.jobTitle === 'string' && options.jobTitle.trim()) {
    const titleRole = resolveRoleTaxonomy(options.jobTitle, { allowSubstringInTitle: true });
    if (titleRole) {
      let roleTotal = 0;
      let matchedCore = 0;
      for (const roleSkill of titleRole.skills) {
        const score = evaluateSingleCanonicalSkill(roleSkill, 50, userIndex);
        if (score > 0) matchedCore++;
        roleTotal += score;
      }
      if (matchedCore > 0) {
        return roleTotal / titleRole.skills.length;
      }
      // Having only the matching role label without actual technical skills never grants a full match
      if (userIndex.directByCanonical.has(titleRole.roleName.toLowerCase())) {
        return 25;
      }
    }
  }

  return 0;
}

module.exports = {
  normalizeJobSkills,
  resolveJobSkill,
  resolveRoleTaxonomy,
  scoreSkillProficiency,
  calculateSkillMatch,
  ROLE_SKILL_TAXONOMY,
};
