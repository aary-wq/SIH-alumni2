export type RequiredProficiencyLevel = "Beginner" | "Intermediate" | "Expert";
export type StudentProficiencyLevel =
  | "No Experience"
  | "Beginner"
  | "Intermediate"
  | "Expert";

export interface ConceptsByLevel {
  noExperience: string[];
  beginner: string[];
  intermediate: string[];
  expert: string[];
}

export interface CareerCopilotSkill {
  name: string;
  description: string;
  requiredLevel: RequiredProficiencyLevel;
  importance: number;
  importanceReason: string;
  requirementType: "mandatory" | "preferred";
  conceptsByLevel: ConceptsByLevel;
  noExperienceRecommendations: string[];
  beginnerRecommendations: string[];
  intermediateRecommendations: string[];
  expertRecommendations: string[];
}

export interface ResponsibilitiesSummary {
  overview: string;
  mainResponsibilities: string[];
  keyExpectations: string[];
  mandatoryRequirements: string[];
  preferredRequirements: string[];
}

export interface CareerCopilotAnalysis {
  role: string;
  inputType: "role" | "job_description";
  profileType: "typical_role_requirements" | "job_description_based";
  responsibilitiesSummary: ResponsibilitiesSummary;
  skills: CareerCopilotSkill[];
  overallRoleSummary: string;
}

export interface SkillGuidance {
  concepts: string[];
  recommendations: string[];
  isEnrichmentOnly: boolean;
}

export interface MandatorySkillEvaluation {
  skill: CareerCopilotSkill;
  studentLevel: StudentProficiencyLevel;
  requiredValue: number;
  studentValue: number;
  matchPercentage: number;
  gapPercentage: number;
  weightedContribution: number;
  weightedGapContribution: number;
  meetsRequirement: boolean;
  guidance: SkillGuidance;
}

export interface PreferredSkillEvaluation {
  skill: CareerCopilotSkill;
  studentLevel: StudentProficiencyLevel;
  requiredValue: number;
  studentValue: number;
  cappedStudentValue: number;
  bonusPoints: number;
  meetsRequirement: boolean;
  guidance: SkillGuidance;
}

export type ReadinessInterpretation =
  | "Strong Match"
  | "Moderate Match"
  | "Needs Improvement";

export interface JobReadinessReport {
  mandatoryScore: number;
  preferredBonusTotal: number;
  overallScore: number;
  interpretation: ReadinessInterpretation;
  mandatoryEvaluations: MandatorySkillEvaluation[];
  preferredEvaluations: PreferredSkillEvaluation[];
  prioritySkills: MandatorySkillEvaluation[];
  strongestSkills: MandatorySkillEvaluation[];
  conclusion: string;
}

export const REQUIRED_LEVEL_VALUES: Record<RequiredProficiencyLevel, number> = {
  Beginner: 1,
  Intermediate: 2,
  Expert: 3,
};

export const STUDENT_LEVEL_VALUES: Record<StudentProficiencyLevel, number> = {
  "No Experience": 0,
  Beginner: 1,
  Intermediate: 2,
  Expert: 3,
};

export const STUDENT_PROFICIENCY_LEVELS: StudentProficiencyLevel[] = [
  "No Experience",
  "Beginner",
  "Intermediate",
  "Expert",
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function getReadinessInterpretation(score: number): ReadinessInterpretation {
  if (score >= 75) return "Strong Match";
  if (score >= 50) return "Moderate Match";
  return "Needs Improvement";
}

export function getSkillGuidanceForLevel(
  skill: CareerCopilotSkill,
  studentLevel: StudentProficiencyLevel
): SkillGuidance {
  const requiredValue = REQUIRED_LEVEL_VALUES[skill.requiredLevel];
  const studentValue = STUDENT_LEVEL_VALUES[studentLevel];
  const meetsRequirement = studentValue >= requiredValue;

  // When the student already meets or exceeds the required proficiency, do not show
  // deficiency-oriented lower-level advice; surface enrichment/mastery guidance instead.
  if (meetsRequirement) {
    const concepts =
      studentLevel === "Expert"
        ? skill.conceptsByLevel.expert
        : skill.conceptsByLevel.expert.length > 0
        ? skill.conceptsByLevel.expert
        : skill.conceptsByLevel[
            studentLevel === "Intermediate" ? "intermediate" : "beginner"
          ];
    const recommendations =
      studentLevel === "Expert"
        ? skill.expertRecommendations
        : skill.expertRecommendations.length > 0
        ? skill.expertRecommendations
        : studentLevel === "Intermediate"
        ? skill.intermediateRecommendations
        : skill.beginnerRecommendations;

    return {
      concepts,
      recommendations,
      isEnrichmentOnly: true,
    };
  }

  switch (studentLevel) {
    case "No Experience":
      return {
        concepts: skill.conceptsByLevel.noExperience,
        recommendations: skill.noExperienceRecommendations,
        isEnrichmentOnly: false,
      };
    case "Beginner":
      return {
        concepts: skill.conceptsByLevel.beginner,
        recommendations: skill.beginnerRecommendations,
        isEnrichmentOnly: false,
      };
    case "Intermediate":
      return {
        concepts: skill.conceptsByLevel.intermediate,
        recommendations: skill.intermediateRecommendations,
        isEnrichmentOnly: false,
      };
    case "Expert":
      return {
        concepts: skill.conceptsByLevel.expert,
        recommendations: skill.expertRecommendations,
        isEnrichmentOnly: true,
      };
  }
}

/**
 * Mandatory skill match formula:
 * S_i = min(L_i / R_i, 1)^1.2 * 100
 */
export function calculateMandatorySkillEvaluation(
  skill: CareerCopilotSkill,
  studentLevel: StudentProficiencyLevel
): MandatorySkillEvaluation {
  const requiredValue = REQUIRED_LEVEL_VALUES[skill.requiredLevel];
  const studentValue = STUDENT_LEVEL_VALUES[studentLevel];
  const ratio = Math.min(studentValue / requiredValue, 1);
  const matchPercentage =
    studentValue === 0 ? 0 : round2(Math.pow(ratio, 1.2) * 100);
  const gapPercentage = round2(100 - matchPercentage);

  return {
    skill,
    studentLevel,
    requiredValue,
    studentValue,
    matchPercentage,
    gapPercentage,
    weightedContribution: 0, // normalized against total mandatory weight below
    weightedGapContribution: 0,
    meetsRequirement: studentValue >= requiredValue,
    guidance: getSkillGuidanceForLevel(skill, studentLevel),
  };
}

/**
 * Preferred skill bonus formula:
 * L'_i = min(L_i, R_i)
 * B_i = 0.5 * (L'_i / R_i)^2
 * Max bonus per preferred skill = 0.5 percentage points; No Experience => 0.
 * Does NOT use the preferred skill's importance percentage.
 */
export function calculatePreferredSkillEvaluation(
  skill: CareerCopilotSkill,
  studentLevel: StudentProficiencyLevel
): PreferredSkillEvaluation {
  const requiredValue = REQUIRED_LEVEL_VALUES[skill.requiredLevel];
  const studentValue = STUDENT_LEVEL_VALUES[studentLevel];
  const cappedStudentValue = Math.min(studentValue, requiredValue);
  const bonusPoints =
    studentValue === 0
      ? 0
      : round3(0.5 * Math.pow(cappedStudentValue / requiredValue, 2));

  return {
    skill,
    studentLevel,
    requiredValue,
    studentValue,
    cappedStudentValue,
    bonusPoints,
    meetsRequirement: studentValue >= requiredValue,
    guidance: getSkillGuidanceForLevel(skill, studentLevel),
  };
}

export function calculateJobReadinessReport(
  analysis: CareerCopilotAnalysis,
  selections: Record<string, StudentProficiencyLevel>
): JobReadinessReport {
  const mandatorySkills = analysis.skills.filter(
    (s) => s.requirementType === "mandatory"
  );
  const preferredSkills = analysis.skills.filter(
    (s) => s.requirementType === "preferred"
  );

  for (const skill of analysis.skills) {
    if (!selections[skill.name]) {
      throw new Error(`Missing proficiency selection for skill: ${skill.name}`);
    }
  }

  const totalMandatoryWeight = mandatorySkills.reduce(
    (sum, s) => sum + s.importance,
    0
  );

  const mandatoryEvaluations = mandatorySkills.map((skill) => {
    const ev = calculateMandatorySkillEvaluation(skill, selections[skill.name]);
    const normalizedWeight =
      totalMandatoryWeight > 0 ? skill.importance / totalMandatoryWeight : 0;
    return {
      ...ev,
      weightedContribution: round2(ev.matchPercentage * normalizedWeight),
      weightedGapContribution: round2(ev.gapPercentage * normalizedWeight),
    };
  });

  const rawMandatoryScore =
    totalMandatoryWeight > 0
      ? mandatoryEvaluations.reduce(
          (sum, item) => sum + item.matchPercentage * item.skill.importance,
          0
        ) / totalMandatoryWeight
      : 100;
  const mandatoryScore = round2(Math.min(Math.max(rawMandatoryScore, 0), 100));

  const preferredEvaluations = preferredSkills.map((skill) =>
    calculatePreferredSkillEvaluation(skill, selections[skill.name])
  );

  const preferredBonusTotal = round3(
    preferredEvaluations.reduce((sum, item) => sum + item.bonusPoints, 0)
  );

  const overallScore = round2(
    Math.min(100, mandatoryScore + preferredBonusTotal)
  );
  const interpretation = getReadinessInterpretation(overallScore);

  const prioritySkills = mandatoryEvaluations
    .filter((item) => item.gapPercentage > 0)
    .sort((a, b) => {
      if (b.weightedGapContribution !== a.weightedGapContribution) {
        return b.weightedGapContribution - a.weightedGapContribution;
      }
      if (b.gapPercentage !== a.gapPercentage) {
        return b.gapPercentage - a.gapPercentage;
      }
      return b.skill.importance - a.skill.importance;
    });

  const strongestSkills = mandatoryEvaluations
    .filter((item) => item.meetsRequirement)
    .sort((a, b) => b.skill.importance - a.skill.importance);

  const topStrongNames = (
    strongestSkills.length > 0
      ? strongestSkills
      : [...mandatoryEvaluations].sort(
          (a, b) => b.matchPercentage - a.matchPercentage
        )
  )
    .slice(0, 3)
    .map((item) => item.skill.name);

  const topPriorityNames = prioritySkills
    .slice(0, 3)
    .map((item) => item.skill.name);

  const bonusNote =
    preferredBonusTotal > 0
      ? ` Preferred skills added a +${preferredBonusTotal}% advantage bonus on top of your ${mandatoryScore}% mandatory readiness.`
      : "";

  let conclusion = "";
  if (prioritySkills.length === 0) {
    conclusion = `Based on your self-reported proficiency, you meet or exceed the required level across all ${mandatoryEvaluations.length} mandatory competencies for ${analysis.role}, achieving a ${overallScore}% (${interpretation}) readiness estimate.${bonusNote} Your strongest alignment spans ${topStrongNames.join(", ")}. Focus on applying these strengths in real projects and portfolio work to demonstrate your readiness to employers.`;
  } else {
    const strongPart =
      strongestSkills.length > 0
        ? `Your strongest mandatory areas are ${topStrongNames.join(", ")}, where you already meet the expected level.`
        : `Your highest relative mandatory alignment is in ${topStrongNames.join(", ")}, though further depth is still needed across core requirements.`;

    const gapPart = `You currently have ${prioritySkills.length} mandatory skill ${
      prioritySkills.length === 1 ? "gap" : "gaps"
    } for ${analysis.role}, with top improvement priority on ${topPriorityNames.join(
      ", "
    )} due to their combined gap size and role importance.`;

    conclusion = `Your estimated job readiness for ${analysis.role} is ${overallScore}% (${interpretation}).${bonusNote} ${strongPart} ${gapPart} ${analysis.overallRoleSummary}`;
  }

  return {
    mandatoryScore,
    preferredBonusTotal,
    overallScore,
    interpretation,
    mandatoryEvaluations,
    preferredEvaluations,
    prioritySkills,
    strongestSkills,
    conclusion,
  };
}
