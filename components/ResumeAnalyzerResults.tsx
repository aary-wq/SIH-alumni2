"use client";

import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertTriangle,
  Award,
  BookOpen,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCheck,
  FileText,
  FolderGit2,
  Globe,
  Info,
  Layers,
  ListChecks,
  PenLine,
  SearchCheck,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingUp,
  XCircle,
} from "lucide-react";
import type {
  MatchStatus,
  PriorityActionItem,
  ResumeAnalysisResult,
  SentenceAction,
} from "@/lib/resumeAnalyzerTypes";

function ScoreGauge({
  score,
  label,
  subtitle,
}: {
  score: number;
  label: string;
  subtitle: string;
}) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(Math.max(Math.round(score), 0), 100);
  const strokeDashoffset = circumference - (clamped / 100) * circumference;
  const strokeColor =
    clamped >= 75 ? "#10b981" : clamped >= 50 ? "#f59e0b" : "#ef4444";

  return (
    <div className="flex items-center gap-4">
      <div className="relative inline-flex items-center justify-center w-28 h-28 shrink-0">
        <svg className="w-28 h-28 -rotate-90" viewBox="0 0 110 110">
          <circle
            cx="55"
            cy="55"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
            className="text-muted/30"
          />
          <circle
            cx="55"
            cy="55"
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
          />
        </svg>
        <span className="absolute text-xl font-bold">{clamped}%</span>
      </div>
      <div className="space-y-1 min-w-0">
        <p className="font-semibold text-sm">{label}</p>
        <p className="text-xs text-muted-foreground leading-relaxed">{subtitle}</p>
      </div>
    </div>
  );
}

function getMatchStatusBadge(status: MatchStatus): string {
  switch (status) {
    case "Strong Match":
      return "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800";
    case "Partial Match":
      return "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800";
    case "Missing / Weak":
      return "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800";
  }
}

function getRatingBadge(rating: string): string {
  const lower = rating.toLowerCase();
  if (lower === "strong" || lower === "high") {
    return "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300";
  }
  if (lower === "good" || lower === "moderate") {
    return "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300";
  }
  return "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300";
}

function getActionBadge(action: SentenceAction): string {
  switch (action) {
    case "Shorten":
      return "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300";
    case "Expand":
      return "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300";
    case "Rewrite":
      return "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300";
    case "Remove":
      return "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300";
    case "Keep":
      return "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300";
  }
}

function getModeLabel(result: ResumeAnalysisResult): string {
  switch (result.analysisMode) {
    case "job_description":
      return "Job Description Match";
    case "role_company":
      return `Company + Role Research (${result.targetCompany})`;
    case "role_unrelated_company":
      return "General Role Analysis (Company Fallback)";
    case "role_general":
    default:
      return "General Role Analysis";
  }
}

function PriorityListBlock({
  title,
  items,
  toneClass,
}: {
  title: string;
  items: PriorityActionItem[];
  toneClass: string;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <Badge variant="outline" className={`font-semibold ${toneClass}`}>
          {title}
        </Badge>
        <span className="text-xs text-muted-foreground">{items.length} action(s)</span>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground italic p-3 rounded-lg border bg-muted/20">
          No actions flagged in this priority tier.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((item, idx) => (
            <div key={idx} className="p-3 rounded-lg border bg-card space-y-1">
              <p className="font-medium text-sm">{item.title}</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{item.description}</p>
              {item.expectedImpact && (
                <p className="text-xs text-primary font-medium pt-0.5">
                  Expected Impact: {item.expectedImpact}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ResumeAnalyzerResults({
  analysis,
}: {
  analysis: ResumeAnalysisResult;
}) {
  const [skillFilter, setSkillFilter] = useState<"all" | MatchStatus>("all");
  const [actionFilter, setActionFilter] = useState<"all" | SentenceAction>("all");
  const [expandedSentences, setExpandedSentences] = useState<Record<number, boolean>>({});

  const toggleSentence = (index: number) => {
    setExpandedSentences((prev) => ({
      ...prev,
      [index]: prev[index] === undefined ? false : !prev[index],
    }));
  };

  const strongCount = analysis.skillAssessments.filter((s) => s.status === "Strong Match").length;
  const partialCount = analysis.skillAssessments.filter((s) => s.status === "Partial Match").length;
  const missingCount = analysis.skillAssessments.filter((s) => s.status === "Missing / Weak").length;

  const filteredSkills =
    skillFilter === "all"
      ? analysis.skillAssessments
      : analysis.skillAssessments.filter((s) => s.status === skillFilter);

  const filteredSentences =
    actionFilter === "all"
      ? analysis.sentenceImprovements
      : analysis.sentenceImprovements.filter((s) => s.recommendedAction === actionFilter);

  return (
    <div className="space-y-6">
      {/* Notices Banner (company mismatch, Tavily fallback, scanned PDF info) */}
      {(analysis.notices.length > 0 || analysis.isScannedPdf) && (
        <div className="space-y-2">
          {analysis.isScannedPdf && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-sky-200 bg-sky-50/70 dark:bg-sky-950/30 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Scanned or image-based PDF detected ({analysis.pageAnalysis.currentPages} page(s)).
                Analyzed directly via Gemini visual PDF inspection.
              </span>
            </div>
          )}
          {analysis.notices.map((notice, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-200 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          ))}
        </div>
      )}

      {/* Top Executive Score Dashboard */}
      <Card className="border-primary/20">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="default" className="gap-1">
                  <Sparkles className="h-3 w-3" />
                  {getModeLabel(analysis)}
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <FileText className="h-3 w-3" />
                  {analysis.fileName}
                </Badge>
                <Badge variant="secondary">
                  {analysis.candidateProfileSummary.detectedExperienceLevel}
                </Badge>
              </div>
              <CardTitle className="text-lg pt-1">
                Target: {analysis.targetRole}
                {analysis.targetCompany && analysis.companyRelevance.usedCompanyResearch
                  ? ` @ ${analysis.targetCompany}`
                  : ""}
              </CardTitle>
              <CardDescription>{analysis.candidateProfileSummary.summaryNote}</CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* 3 Independent Dimension Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border bg-background">
              <ScoreGauge
                score={analysis.overallMatchScore}
                label="Overall Resume Match"
                subtitle={analysis.overallMatchExplanation}
              />
            </div>

            <div className="p-4 rounded-xl border bg-background">
              <ScoreGauge
                score={analysis.resumeQualityScore}
                label="Resume Quality Score"
                subtitle={`Independent document quality: ${analysis.resumeQualityExplanation}`}
              />
            </div>

            <div className="p-4 rounded-xl border bg-background flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">Length & ATS Readiness</span>
                  <Badge variant="outline" className={getRatingBadge(analysis.atsReadinessLevel)}>
                    ATS: {analysis.atsReadinessLevel}
                  </Badge>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold">{analysis.pageAnalysis.currentPages}</span>
                  <span className="text-xs text-muted-foreground">
                    page(s) uploaded · Recommended:{" "}
                    <strong>{analysis.pageAnalysis.recommendedPages}</strong>
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300">
                  {strongCount} Strong Skills
                </Badge>
                <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300">
                  {partialCount} Partial
                </Badge>
                <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300">
                  {missingCount} Gaps
                </Badge>
              </div>
            </div>
          </div>

          {/* Resume-First Detected Tech Stack */}
          {analysis.candidateProfileSummary.extractedStack.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Detected Stack & Capabilities Found in Your Resume:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {analysis.candidateProfileSummary.extractedStack.map((item, idx) => (
                  <Badge key={idx} variant="secondary" className="text-xs font-normal">
                    {item}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Organized Multi-Tab Results */}
      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 md:grid-cols-3 lg:grid-cols-6 h-auto gap-1">
          <TabsTrigger value="overview">Overview & Plan</TabsTrigger>
          <TabsTrigger value="skills">Skills & Gaps</TabsTrigger>
          <TabsTrigger value="projects">Projects & Exp</TabsTrigger>
          <TabsTrigger value="quality">Format, ATS & Pages</TabsTrigger>
          <TabsTrigger value="sentences">Line-by-Line Edits</TabsTrigger>
          <TabsTrigger value="prep">Interview & Sources</TabsTrigger>
        </TabsList>

        {/* TAB 1: Overview, Compatibility, Strengths/Weaknesses & Priority Plan */}
        <TabsContent value="overview" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                Role & Company Compatibility
              </CardTitle>
              <CardDescription>{analysis.companyRelevance.explanation}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {analysis.roleCompanyCompatibility.summary && (
                <p className="text-sm leading-relaxed">{analysis.roleCompanyCompatibility.summary}</p>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 rounded-lg border bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    Satisfied Requirements
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    {analysis.roleCompanyCompatibility.satisfiedRequirements.map((r, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{r}</span>
                      </li>
                    ))}
                    {analysis.roleCompanyCompatibility.satisfiedRequirements.length === 0 && (
                      <li className="text-muted-foreground">None highlighted.</li>
                    )}
                  </ul>
                </div>

                <div className="p-3.5 rounded-lg border bg-amber-50/40 dark:bg-amber-950/20 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    Partially Satisfied & Missing
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    {analysis.roleCompanyCompatibility.partiallySatisfiedRequirements.map((r, i) => (
                      <li key={`p-${i}`} className="flex items-start gap-2">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>Partial:</strong> {r}
                        </span>
                      </li>
                    ))}
                    {analysis.roleCompanyCompatibility.missingRequirements.map((r, i) => (
                      <li key={`m-${i}`} className="flex items-start gap-2">
                        <XCircle className="h-3.5 w-3.5 text-rose-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>Missing:</strong> {r}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {analysis.roleCompanyCompatibility.supportingProjectsAndExperiences.length > 0 && (
                <div className="p-3 rounded-lg border bg-muted/30 space-y-1.5">
                  <p className="text-xs font-semibold">Supporting Projects & Experiences:</p>
                  <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
                    {analysis.roleCompanyCompatibility.supportingProjectsAndExperiences.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Strengths & Weaknesses */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <Award className="h-4 w-4" />
                  Resume Strengths
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {analysis.resumeStrengths.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span className="text-xs leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2 text-rose-700 dark:text-rose-300">
                  <ShieldAlert className="h-4 w-4" />
                  Key Weaknesses & Risks
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {analysis.resumeWeaknesses.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                      <span className="text-xs leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>

          {/* Priority Improvement Plan */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-primary" />
                Priority Improvement Plan
              </CardTitle>
              <CardDescription>
                Ordered by impact on target suitability, readability, and recruiter clarity
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <PriorityListBlock
                title="High Priority"
                items={analysis.priorityImprovementPlan.highPriority}
                toneClass="bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
              />
              <PriorityListBlock
                title="Medium Priority"
                items={analysis.priorityImprovementPlan.mediumPriority}
                toneClass="bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300"
              />
              <PriorityListBlock
                title="Low Priority"
                items={analysis.priorityImprovementPlan.lowPriority}
                toneClass="bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300"
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: Individual Skill Match, Missing Requirements & ATS Keywords */}
        <TabsContent value="skills" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Target className="h-4 w-4 text-primary" />
                  Skill-Wise Proficiency & Match Breakdown
                </CardTitle>
                <CardDescription>
                  Scores measure how strongly project and work evidence satisfies required proficiency
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(["all", "Strong Match", "Partial Match", "Missing / Weak"] as const).map((f) => (
                  <Button
                    key={f}
                    type="button"
                    size="sm"
                    variant={skillFilter === f ? "default" : "outline"}
                    onClick={() => setSkillFilter(f)}
                    className="text-xs h-7"
                  >
                    {f === "all" ? `All (${analysis.skillAssessments.length})` : f}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredSkills.map((skill, idx) => (
                <div key={idx} className="p-4 rounded-xl border bg-card space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-semibold text-sm">{skill.skillName}</h4>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        <Badge variant="outline" className="text-[11px] capitalize">
                          {skill.requirementType.replace("_", " ")}
                        </Badge>
                        <Badge variant="outline" className={getMatchStatusBadge(skill.status)}>
                          {skill.status}
                        </Badge>
                      </div>
                    </div>
                    <span className="text-lg font-bold text-primary shrink-0">
                      {skill.matchPercentage}%
                    </span>
                  </div>

                  <Progress value={skill.matchPercentage} className="h-2" />

                  <div className="grid grid-cols-2 gap-2 text-xs bg-muted/40 p-2 rounded-md">
                    <div>
                      <span className="text-muted-foreground">Required:</span>{" "}
                      <strong>{skill.requiredProficiency}</strong>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Demonstrated:</span>{" "}
                      <strong>{skill.demonstratedProficiency}</strong>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <p>
                      <strong>Resume Evidence:</strong>{" "}
                      <span className="text-muted-foreground">{skill.evidenceFromResume}</span>
                    </p>
                    {skill.missingOrWeakAreas.length > 0 && (
                      <p>
                        <strong>Missing / Weak Areas:</strong>{" "}
                        <span className="text-muted-foreground">
                          {skill.missingOrWeakAreas.join("; ")}
                        </span>
                      </p>
                    )}
                    <p className="text-primary font-medium">
                      Recommendation: {skill.recommendation}
                    </p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Missing Requirements & ATS Keyword Coverage */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Missing & Partial Requirements</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                {analysis.missingRequirementsAnalysis.completelyMissing.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-rose-700 dark:text-rose-300">Completely Missing</p>
                    {analysis.missingRequirementsAnalysis.completelyMissing.map((item, i) => (
                      <div key={i} className="p-2.5 rounded-lg border bg-rose-50/40 dark:bg-rose-950/20">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{item.requirement}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {item.priorityType}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground mt-1">{item.impact}</p>
                      </div>
                    ))}
                  </div>
                )}

                {analysis.missingRequirementsAnalysis.insufficientlyDemonstrated.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-amber-700 dark:text-amber-300">
                      Mentioned / Insufficiently Demonstrated
                    </p>
                    {analysis.missingRequirementsAnalysis.insufficientlyDemonstrated.map((item, i) => (
                      <div key={i} className="p-2.5 rounded-lg border bg-amber-50/40 dark:bg-amber-950/20">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{item.requirement}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {item.priorityType}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground mt-1">{item.gapNote}</p>
                      </div>
                    ))}
                  </div>
                )}

                {analysis.missingRequirementsAnalysis.adequatelyDemonstrated.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                      Adequately Demonstrated
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {analysis.missingRequirementsAnalysis.adequatelyDemonstrated.map((item, i) => (
                        <Badge
                          key={i}
                          variant="outline"
                          className="bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300"
                        >
                          {item.requirement} ({item.priorityType})
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <SearchCheck className="h-4 w-4 text-primary" />
                  ATS Keyword Coverage
                </CardTitle>
                <CardDescription>{analysis.atsKeywordCoverage.summary}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div>
                  <p className="font-semibold mb-1.5 text-emerald-700 dark:text-emerald-300">
                    Matched with Evidence
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {analysis.atsKeywordCoverage.matchedKeywords.map((kw, i) => (
                      <Badge key={i} variant="secondary">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                </div>
                {analysis.atsKeywordCoverage.presentWithoutStrongEvidence.length > 0 && (
                  <div>
                    <p className="font-semibold mb-1.5 text-amber-700 dark:text-amber-300">
                      Present Without Strong Project/Work Evidence
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {analysis.atsKeywordCoverage.presentWithoutStrongEvidence.map((kw, i) => (
                        <Badge key={i} variant="outline">
                          {kw}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                {analysis.atsKeywordCoverage.missingKeywords.length > 0 && (
                  <div>
                    <p className="font-semibold mb-1.5 text-rose-700 dark:text-rose-300">
                      Missing Target Keywords
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {analysis.atsKeywordCoverage.missingKeywords.map((kw, i) => (
                        <Badge key={i} variant="outline" className="border-rose-200 text-rose-700 dark:text-rose-300">
                          {kw}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                <p className="p-2.5 rounded-lg bg-muted/50 text-muted-foreground border">
                  {analysis.atsKeywordCoverage.guidanceNote}
                </p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 3: Project-Wise & Work Experience Analysis */}
        <TabsContent value="projects" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FolderGit2 className="h-4 w-4 text-primary" />
                Project-by-Project Evaluation
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {analysis.projectAnalysis.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No distinct projects were detected in the uploaded resume.
                </p>
              ) : (
                analysis.projectAnalysis.map((proj, idx) => (
                  <div key={idx} className="p-4 rounded-xl border space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-semibold text-sm">{proj.projectTitle}</h4>
                      <Badge variant="outline" className={getRatingBadge(proj.relevanceToTarget)}>
                        Relevance: {proj.relevanceToTarget}
                      </Badge>
                    </div>
                    {proj.technologiesUsed.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {proj.technologiesUsed.map((tech, tIdx) => (
                          <Badge key={tIdx} variant="secondary" className="text-[11px] font-normal">
                            {tech}
                          </Badge>
                        ))}
                      </div>
                    )}
                    <div className="text-xs space-y-1.5">
                      <p>
                        <strong>Implementation & Contribution:</strong>{" "}
                        <span className="text-muted-foreground">
                          {proj.implementationAndContributionEvaluation}
                        </span>
                      </p>
                      <p>
                        <strong>Problem Solved & Outcomes:</strong>{" "}
                        <span className="text-muted-foreground">{proj.problemSolvedAndOutcomes}</span>
                      </p>
                      <p>
                        <strong>Clarity:</strong>{" "}
                        <span className="text-muted-foreground">{proj.clarityFeedback}</span>
                      </p>
                    </div>
                    {proj.suggestions.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-primary/5 border border-primary/15 text-xs space-y-1">
                        <p className="font-semibold text-primary">Specific Suggestions:</p>
                        <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                          {proj.suggestions.map((s, sIdx) => (
                            <li key={sIdx}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Briefcase className="h-4 w-4 text-primary" />
                Work Experience & Internship Evaluation
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {analysis.experienceAnalysis.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No work experience or internship entries were detected in the uploaded resume.
                </p>
              ) : (
                analysis.experienceAnalysis.map((exp, idx) => (
                  <div key={idx} className="p-4 rounded-xl border space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="font-semibold text-sm">{exp.roleAndOrganization}</h4>
                        <p className="text-xs text-muted-foreground">{exp.durationOrPeriod}</p>
                      </div>
                      <Badge variant="outline" className={getRatingBadge(exp.relevanceToTarget)}>
                        Relevance: {exp.relevanceToTarget}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {exp.contributionAndOutcomes}
                    </p>
                    {exp.suggestions.length > 0 && (
                      <ul className="list-disc pl-4 text-xs space-y-0.5 text-primary">
                        {exp.suggestions.map((s, sIdx) => (
                          <li key={sIdx}>{s}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 4: Document Quality, Formatting, ATS & Page Count */}
        <TabsContent value="quality" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FileCheck className="h-4 w-4 text-primary" />
                Page Count & Length Recommendation
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="secondary">Current: {analysis.pageAnalysis.currentPages} page(s)</Badge>
                <Badge variant="outline">Recommended: {analysis.pageAnalysis.recommendedPages}</Badge>
                <Badge
                  variant="outline"
                  className={
                    analysis.pageAnalysis.isLengthAppropriate
                      ? "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300"
                  }
                >
                  {analysis.pageAnalysis.isLengthAppropriate ? "Length Appropriate" : "Length Adjustment Suggested"}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {analysis.pageAnalysis.assessment}
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                  <p className="font-semibold">Sections to Shorten</p>
                  <ul className="list-disc pl-4 text-muted-foreground space-y-0.5">
                    {analysis.pageAnalysis.sectionsToShorten.length > 0
                      ? analysis.pageAnalysis.sectionsToShorten.map((x, i) => <li key={i}>{x}</li>)
                      : <li>None required</li>}
                  </ul>
                </div>
                <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                  <p className="font-semibold">Remove or Consolidate</p>
                  <ul className="list-disc pl-4 text-muted-foreground space-y-0.5">
                    {analysis.pageAnalysis.contentToRemoveOrConsolidate.length > 0
                      ? analysis.pageAnalysis.contentToRemoveOrConsolidate.map((x, i) => <li key={i}>{x}</li>)
                      : <li>None required</li>}
                  </ul>
                </div>
                <div className="p-3 rounded-lg border bg-muted/20 space-y-1">
                  <p className="font-semibold">Needs More Meaningful Detail</p>
                  <ul className="list-disc pl-4 text-muted-foreground space-y-0.5">
                    {analysis.pageAnalysis.sectionsNeedingMoreDetail.length > 0
                      ? analysis.pageAnalysis.sectionsNeedingMoreDetail.map((x, i) => <li key={i}>{x}</li>)
                      : <li>None flagged</li>}
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">A. Resume Structure</CardTitle>
                  <Badge variant="outline" className={getRatingBadge(analysis.qualityAnalysis.structure.rating)}>
                    {analysis.qualityAnalysis.structure.rating}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs space-y-2 text-muted-foreground">
                <p>{analysis.qualityAnalysis.structure.sectionOrderFeedback}</p>
                <p>{analysis.qualityAnalysis.structure.readabilityNote}</p>
                {analysis.qualityAnalysis.structure.missingSections.length > 0 && (
                  <p>
                    <strong className="text-foreground">Missing Sections:</strong>{" "}
                    {analysis.qualityAnalysis.structure.missingSections.join(", ")}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">B. Formatting & Typography</CardTitle>
                  <Badge
                    variant="outline"
                    className={getRatingBadge(analysis.qualityAnalysis.formattingAndTypography.rating)}
                  >
                    {analysis.qualityAnalysis.formattingAndTypography.rating}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs space-y-1.5 text-muted-foreground">
                <p>
                  <strong className="text-foreground">Fonts & Hierarchy:</strong>{" "}
                  {analysis.qualityAnalysis.formattingAndTypography.fontAndHierarchy}
                </p>
                <p>
                  <strong className="text-foreground">Spacing & Margins:</strong>{" "}
                  {analysis.qualityAnalysis.formattingAndTypography.spacingAndAlignment}
                </p>
                <p>
                  <strong className="text-foreground">Layout & Columns:</strong>{" "}
                  {analysis.qualityAnalysis.formattingAndTypography.layoutAndColumns}
                </p>
                <p>
                  <strong className="text-foreground">Bullets:</strong>{" "}
                  {analysis.qualityAnalysis.formattingAndTypography.bulletConsistency}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">C. ATS Compatibility</CardTitle>
                  <Badge
                    variant="outline"
                    className={getRatingBadge(analysis.qualityAnalysis.atsCompatibility.readiness)}
                  >
                    {analysis.qualityAnalysis.atsCompatibility.readiness}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs space-y-2 text-muted-foreground">
                <p>{analysis.qualityAnalysis.atsCompatibility.standardHeadingsCheck}</p>
                <p>{analysis.qualityAnalysis.atsCompatibility.layoutAndGraphicsNote}</p>
                {analysis.qualityAnalysis.atsCompatibility.parsingRisks.length > 0 && (
                  <ul className="list-disc pl-4">
                    {analysis.qualityAnalysis.atsCompatibility.parsingRisks.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}
                <p className="italic border-t pt-2">
                  {analysis.qualityAnalysis.atsCompatibility.honestDisclaimer}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">D. Grammar & Writing Quality</CardTitle>
                  <Badge
                    variant="outline"
                    className={getRatingBadge(analysis.qualityAnalysis.grammarAndWriting.rating)}
                  >
                    {analysis.qualityAnalysis.grammarAndWriting.rating}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs space-y-1.5 text-muted-foreground">
                <p>
                  <strong className="text-foreground">Tone & Tense:</strong>{" "}
                  {analysis.qualityAnalysis.grammarAndWriting.toneAndTense}
                </p>
                <p>
                  <strong className="text-foreground">Action Verbs:</strong>{" "}
                  {analysis.qualityAnalysis.grammarAndWriting.actionVerbFeedback}
                </p>
                {analysis.qualityAnalysis.grammarAndWriting.specificIssues.length > 0 && (
                  <ul className="list-disc pl-4">
                    {analysis.qualityAnalysis.grammarAndWriting.specificIssues.map((iss, i) => (
                      <li key={i}>{iss}</li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">E. Professional Summary</CardTitle>
                  <Badge
                    variant="outline"
                    className={getRatingBadge(analysis.qualityAnalysis.professionalSummary.rating)}
                  >
                    {analysis.qualityAnalysis.professionalSummary.rating}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {analysis.qualityAnalysis.professionalSummary.feedback}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">F. Education & Certifications</CardTitle>
                  <Badge
                    variant="outline"
                    className={getRatingBadge(analysis.qualityAnalysis.educationAndCertifications.rating)}
                  >
                    {analysis.qualityAnalysis.educationAndCertifications.rating}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="text-xs space-y-2 text-muted-foreground">
                <p>{analysis.qualityAnalysis.educationAndCertifications.feedback}</p>
                {analysis.qualityAnalysis.educationAndCertifications.missingOrRecommendedDetails.length > 0 && (
                  <ul className="list-disc pl-4">
                    {analysis.qualityAnalysis.educationAndCertifications.missingOrRecommendedDetails.map(
                      (d, i) => (
                        <li key={i}>{d}</li>
                      )
                    )}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 5: Sentence-Level & Section-Wise Suggestions */}
        <TabsContent value="sentences" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <PenLine className="h-4 w-4 text-primary" />
                  Sentence-Level Improvement Suggestions
                </CardTitle>
                <CardDescription>
                  Actionable line-by-line suggestions grounded in your actual resume text
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(["all", "Rewrite", "Expand", "Shorten", "Remove", "Keep"] as const).map((act) => (
                  <Button
                    key={act}
                    type="button"
                    size="sm"
                    variant={actionFilter === act ? "default" : "outline"}
                    onClick={() => setActionFilter(act)}
                    className="text-xs h-7"
                  >
                    {act === "all" ? `All (${analysis.sentenceImprovements.length})` : act}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {filteredSentences.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No sentence suggestions match this filter.
                </p>
              ) : (
                filteredSentences.map((item, idx) => {
                  const isOpen = expandedSentences[idx] !== false;
                  return (
                    <div key={idx} className="rounded-xl border p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary" className="text-xs">
                            {item.sectionName}
                          </Badge>
                          <Badge variant="outline" className={getActionBadge(item.recommendedAction)}>
                            Action: {item.recommendedAction}
                          </Badge>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleSentence(idx)}
                          className="h-7 text-xs gap-1"
                        >
                          {isOpen ? (
                            <>
                              Hide Details <ChevronUp className="h-3.5 w-3.5" />
                            </>
                          ) : (
                            <>
                              Show Details <ChevronDown className="h-3.5 w-3.5" />
                            </>
                          )}
                        </Button>
                      </div>

                      <div className="p-2.5 rounded-lg bg-muted/40 border text-xs">
                        <span className="font-semibold">Original: </span>
                        <span className="text-muted-foreground italic">&ldquo;{item.originalText}&rdquo;</span>
                      </div>

                      {isOpen && (
                        <div className="space-y-2 text-xs">
                          <p>
                            <strong>Issue:</strong>{" "}
                            <span className="text-muted-foreground">{item.issueIdentified}</span>
                          </p>
                          <p>
                            <strong>Why Improve:</strong>{" "}
                            <span className="text-muted-foreground">{item.reasonForImprovement}</span>
                          </p>
                          {item.suggestedReplacement && (
                            <div className="p-2.5 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800">
                              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                                Suggested Replacement:{" "}
                              </span>
                              <span>{item.suggestedReplacement}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {analysis.sectionRecommendations.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Layers className="h-4 w-4 text-primary" />
                  Section-Wise Recommendations
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {analysis.sectionRecommendations.map((sec, idx) => (
                  <div key={idx} className="p-3 rounded-lg border bg-muted/20 space-y-1">
                    <p className="font-semibold">{sec.sectionName}</p>
                    <p className="text-muted-foreground leading-relaxed">{sec.recommendation}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* TAB 6: Interview Prep Topics & Verified Research Sources */}
        <TabsContent value="prep" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary" />
                Technical Interview Preparation Topics
              </CardTitle>
              <CardDescription>{analysis.interviewPreparationTopics.disclaimer}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              {analysis.interviewPreparationTopics.officialTopics.length > 0 && (
                <div className="space-y-2">
                  <p className="font-semibold text-sm flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                    <TrendingUp className="h-4 w-4" />
                    Official Company Career & Prep Guidance Topics
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {analysis.interviewPreparationTopics.officialTopics.map((t, i) => (
                      <div key={i} className="p-3 rounded-lg border bg-emerald-50/30 dark:bg-emerald-950/20">
                        <p className="font-semibold">{t.topic}</p>
                        <p className="text-muted-foreground mt-0.5">{t.focusArea}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {analysis.interviewPreparationTopics.candidateReportedTopics.length > 0 && (
                <div className="space-y-2">
                  <p className="font-semibold text-sm text-amber-700 dark:text-amber-300">
                    Publicly Reported Candidate Experiences (Not Guaranteed Questions)
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {analysis.interviewPreparationTopics.candidateReportedTopics.map((t, i) => (
                      <div key={i} className="p-3 rounded-lg border bg-amber-50/30 dark:bg-amber-950/20">
                        <p className="font-semibold">{t.topic}</p>
                        <p className="text-muted-foreground mt-0.5">{t.focusArea}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="font-semibold text-sm">Role / JD Core Technical Areas to Review</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {analysis.interviewPreparationTopics.roleOrJdTechnicalTopics.map((t, i) => (
                    <div key={i} className="p-3 rounded-lg border bg-muted/20">
                      <p className="font-semibold">{t.topic}</p>
                      <p className="text-muted-foreground mt-0.5">{t.focusArea}</p>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Globe className="h-4 w-4 text-primary" />
                Company Research Sources Used (Tavily)
              </CardTitle>
              <CardDescription>
                Verified web sources retrieved in real time during this analysis
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {analysis.researchSources.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No external company web sources were required for this analysis mode (evaluated
                  directly against your selected role or job description).
                </p>
              ) : (
                analysis.researchSources.map((src, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 p-3 rounded-lg border hover:bg-muted/30"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-medium truncate">{src.title}</p>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {src.sourceTier.replace(/_/g, " ")}
                        </Badge>
                        <span className="truncate">{src.url}</span>
                      </div>
                    </div>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline shrink-0"
                    >
                      Open <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
