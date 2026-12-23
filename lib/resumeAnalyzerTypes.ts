export type ResumeAnalysisEffectiveMode =
  | "role_general"
  | "role_company"
  | "role_unrelated_company"
  | "job_description";

export type MatchStatus = "Strong Match" | "Partial Match" | "Missing / Weak";
export type ProficiencyTier = "None" | "Beginner" | "Intermediate" | "Advanced";
export type QualityRating = "Strong" | "Good" | "Needs Improvement";
export type SentenceAction = "Shorten" | "Expand" | "Rewrite" | "Remove" | "Keep";

export interface SkillAssessment {
  skillName: string;
  requirementType: "mandatory" | "preferred" | "core_role";
  requiredProficiency: "Beginner" | "Intermediate" | "Advanced";
  demonstratedProficiency: ProficiencyTier;
  matchPercentage: number;
  status: MatchStatus;
  evidenceFromResume: string;
  missingOrWeakAreas: string[];
  recommendation: string;
}

export interface ProjectAnalysisItem {
  projectTitle: string;
  relevanceToTarget: "High" | "Moderate" | "Low";
  technologiesUsed: string[];
  implementationAndContributionEvaluation: string;
  problemSolvedAndOutcomes: string;
  clarityFeedback: string;
  suggestions: string[];
}

export interface ExperienceAnalysisItem {
  roleAndOrganization: string;
  durationOrPeriod: string;
  relevanceToTarget: "High" | "Moderate" | "Low";
  contributionAndOutcomes: string;
  suggestions: string[];
}

export interface SentenceImprovementItem {
  sectionName: string;
  originalText: string;
  issueIdentified: string;
  reasonForImprovement: string;
  recommendedAction: SentenceAction;
  suggestedReplacement: string;
}

export interface PriorityActionItem {
  title: string;
  description: string;
  expectedImpact: string;
}

export interface InterviewTopicItem {
  topic: string;
  focusArea: string;
}

export interface ResearchSourceItem {
  title: string;
  url: string;
  sourceTier: string;
}

export interface ResumeAnalysisResult {
  analysisMode: ResumeAnalysisEffectiveMode;
  targetRole: string;
  targetCompany: string | null;
  fileName: string;
  isScannedPdf: boolean;
  companyRelevance: {
    status: "not_provided" | "relevant" | "unrelated" | "insufficient_info";
    explanation: string;
    usedCompanyResearch: boolean;
  };
  candidateProfileSummary: {
    detectedExperienceLevel: string;
    extractedStack: string[];
    summaryNote: string;
  };
  overallMatchScore: number;
  overallMatchExplanation: string;
  resumeQualityScore: number;
  resumeQualityExplanation: string;
  atsReadinessLevel: "Strong" | "Moderate" | "Needs Improvement";
  pageAnalysis: {
    currentPages: number;
    recommendedPages: string;
    isLengthAppropriate: boolean;
    assessment: string;
    sectionsToShorten: string[];
    contentToRemoveOrConsolidate: string[];
    sectionsNeedingMoreDetail: string[];
  };
  roleCompanyCompatibility: {
    summary: string;
    satisfiedRequirements: string[];
    partiallySatisfiedRequirements: string[];
    missingRequirements: string[];
    supportingProjectsAndExperiences: string[];
  };
  skillAssessments: SkillAssessment[];
  missingRequirementsAnalysis: {
    completelyMissing: Array<{
      requirement: string;
      priorityType: "Mandatory" | "Preferred" | "General Role Expectation";
      impact: string;
    }>;
    insufficientlyDemonstrated: Array<{
      requirement: string;
      priorityType: "Mandatory" | "Preferred" | "General Role Expectation";
      gapNote: string;
    }>;
    adequatelyDemonstrated: Array<{
      requirement: string;
      priorityType: "Mandatory" | "Preferred" | "General Role Expectation";
    }>;
  };
  atsKeywordCoverage: {
    summary: string;
    matchedKeywords: string[];
    presentWithoutStrongEvidence: string[];
    missingKeywords: string[];
    guidanceNote: string;
  };
  qualityAnalysis: {
    structure: {
      rating: QualityRating;
      sectionOrderFeedback: string;
      missingSections: string[];
      unnecessaryOrInconsistentSections: string[];
      readabilityNote: string;
    };
    formattingAndTypography: {
      rating: QualityRating;
      fontAndHierarchy: string;
      spacingAndAlignment: string;
      layoutAndColumns: string;
      bulletConsistency: string;
      specificFindings: string[];
    };
    atsCompatibility: {
      readiness: "Strong" | "Moderate" | "Needs Improvement";
      standardHeadingsCheck: string;
      parsingRisks: string[];
      layoutAndGraphicsNote: string;
      honestDisclaimer: string;
    };
    grammarAndWriting: {
      rating: QualityRating;
      toneAndTense: string;
      specificIssues: string[];
      actionVerbFeedback: string;
    };
    professionalSummary: {
      present: boolean;
      rating: QualityRating | "Missing";
      feedback: string;
    };
    educationAndCertifications: {
      rating: QualityRating;
      feedback: string;
      missingOrRecommendedDetails: string[];
    };
  };
  resumeStrengths: string[];
  resumeWeaknesses: string[];
  projectAnalysis: ProjectAnalysisItem[];
  experienceAnalysis: ExperienceAnalysisItem[];
  sentenceImprovements: SentenceImprovementItem[];
  sectionRecommendations: Array<{
    sectionName: string;
    recommendation: string;
  }>;
  priorityImprovementPlan: {
    highPriority: PriorityActionItem[];
    mediumPriority: PriorityActionItem[];
    lowPriority: PriorityActionItem[];
  };
  interviewPreparationTopics: {
    applicable: boolean;
    disclaimer: string;
    officialTopics: InterviewTopicItem[];
    candidateReportedTopics: InterviewTopicItem[];
    roleOrJdTechnicalTopics: InterviewTopicItem[];
  };
  researchSources: ResearchSourceItem[];
  notices: string[];
  apiUsageSummary?: {
    geminiCalls: number;
    tavilyCalls: number;
  };
}
