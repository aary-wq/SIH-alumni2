export type TopicPriority =
  | "High-Priority"
  | "Foundational"
  | "Revision"
  | "Company-Focused"
  | "Advanced";

export type ResourceCategory = "video" | "practice" | "reading";

export interface RoadmapResource {
  title: string;
  type: ResourceCategory;
  platform: string;
  description: string;
  url: string;
  verified?: boolean;
}

export interface RoadmapTopic {
  title: string;
  skillFocus?: string;
  priority: TopicPriority;
  studyHours?: number;
  estimatedTime: string;
  priorityRationale?: string;
  concepts: string[];
}

export interface RoadmapWeek {
  weekNumber: number;
  weekLabel: string;
  durationWeeks: number;
  totalStudyHours?: number;
  estimatedDuration: string;
  skillsCovered?: string[];
  topics: RoadmapTopic[];
  practiceTargets: string[];
  completionGoals: string[];
  resources: RoadmapResource[];
}

export interface RoadmapMonth {
  monthNumber: number;
  monthTitle: string;
  monthObjective: string;
  weeks: RoadmapWeek[];
}

export interface CompanySourceLink {
  title: string;
  url: string;
  sourceTier?: string;
  sourceType: string;
  verified?: boolean;
}

export interface CompanyInsights {
  companyName: string;
  researchQuality: "sufficient" | "limited";
  supportedCompanySkills?: string[];
  generalFallbackSkills?: string[];
  officialGuidanceSummary?: string;
  deprioritizedOrAvoidedTopics?: string[];
  limitationNote: string;
  adaptabilityDisclaimer: string;
  frequentlyReportedTopics: string[];
  codingAssessmentPatterns: string[];
  relevantDsaAndCoreAreas: string[];
  codingRoundStrategies: string[];
  importantAreasToRevise: string[];
  timeManagementRecommendations: string[];
  interviewSuggestions: string[];
  officialVsCandidateDistinction: string;
  searchQueriesUsed?: string[];
  sources: CompanySourceLink[];
}

export interface ExistingKnowledgeAnalysis {
  providedByStudent: boolean;
  summary: string;
  masteredTopics: string[];
  partialTopics: string[];
  unstudiedTopics: string[];
  revisionTopics: string[];
  missingPrerequisites: string[];
}

export interface FinalPreparationStrategy {
  revisionStrategy: string[];
  mockAssessmentSchedule: string[];
  weakAreaImprovementStrategy: string[];
  finalRecommendations: string[];
}

export interface SkillAllocation {
  skillName: string;
  timeShareLabel: string;
  focusSummary: string;
}

export interface IntegratedProject {
  title: string;
  skillsCombined: string[];
  description: string;
  targetWeek: string;
}

export interface RoadmapData {
  skillOrRole: string;
  skills?: string[];
  interpretedSkills?: string[];
  interpretedTarget: string;
  abbreviationExpandedFrom: string;
  targetCompany: string;
  isCompanySpecific: boolean;
  groundingUsed?: boolean;
  researchProvider?: "tavily" | "none";
  tavilySearchCount?: number;
  modelUsed?: string;
  durationSummary: {
    requestedLabel: string;
    totalMonths: number;
    expectedMonthBlocks?: number;
    totalWeeks: number;
    scheduledWeeks: number;
    totalDays: number;
    totalAllocatedHours?: number;
    isCrashCourse: boolean;
    pacingNote: string;
  };
  overview: {
    overallStrategy: string;
    keyFocusAreas: string[];
    skillAllocations?: SkillAllocation[];
    integratedProjects?: IntegratedProject[];
  };
  existingKnowledgeAnalysis: ExistingKnowledgeAnalysis;
  months: RoadmapMonth[];
  companyInsights: CompanyInsights | null;
  finalPreparationStrategy: FinalPreparationStrategy;
}
