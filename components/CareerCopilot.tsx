"use client";

import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Briefcase,
  FileText,
  Sparkles,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
  RotateCcw,
  Target,
  TrendingUp,
  BookOpen,
  Lightbulb,
  ClipboardList,
  Award,
  PlusCircle,
} from "lucide-react";
import {
  CareerCopilotAnalysis,
  JobReadinessReport,
  RequiredProficiencyLevel,
  STUDENT_PROFICIENCY_LEVELS,
  StudentProficiencyLevel,
  calculateJobReadinessReport,
} from "@/lib/careerCopilotScoring";

type Step = "input" | "assess" | "results";
type InputMode = "role" | "job_description";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

function getLevelBadgeStyle(level: RequiredProficiencyLevel | StudentProficiencyLevel): string {
  switch (level) {
    case "No Experience":
      return "bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-800 dark:text-gray-200 dark:border-gray-700";
    case "Beginner":
      return "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/30 dark:text-sky-200 dark:border-sky-800";
    case "Intermediate":
      return "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-900/30 dark:text-indigo-200 dark:border-indigo-800";
    case "Expert":
      return "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/30 dark:text-purple-200 dark:border-purple-800";
  }
}

function getInterpretationBadge(interpretation: JobReadinessReport["interpretation"]) {
  switch (interpretation) {
    case "Strong Match":
      return "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-200";
    case "Moderate Match":
      return "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200";
    case "Needs Improvement":
      return "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/30 dark:text-rose-200";
  }
}

function CircularGauge({ score }: { score: number }) {
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(Math.max(score, 0), 100);
  const strokeDashoffset = circumference - (clamped / 100) * circumference;
  const strokeColor =
    clamped >= 75 ? "#10b981" : clamped >= 50 ? "#f59e0b" : "#ef4444";

  return (
    <div className="relative inline-flex items-center justify-center w-36 h-36 shrink-0">
      <svg className="w-36 h-36 -rotate-90" viewBox="0 0 140 140">
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="12"
          className="text-gray-200 dark:text-gray-700"
        />
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          style={{ transition: "stroke-dashoffset 400ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-bold text-gray-900 dark:text-white">
          {Math.round(clamped)}%
        </span>
        <span className="text-xs text-gray-500 dark:text-gray-400">Readiness</span>
      </div>
    </div>
  );
}

export default function CareerCopilot() {
  const [step, setStep] = useState<Step>("input");
  const [inputMode, setInputMode] = useState<InputMode>("role");
  const [roleInput, setRoleInput] = useState("");
  const [jdInput, setJdInput] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<CareerCopilotAnalysis | null>(null);
  const [selections, setSelections] = useState<Record<string, StudentProficiencyLevel>>({});
  const [report, setReport] = useState<JobReadinessReport | null>(null);

  const assessedCount = useMemo(() => {
    if (!analysis) return 0;
    return analysis.skills.filter((s) => Boolean(selections[s.name])).length;
  }, [analysis, selections]);

  const unassessedSkills = useMemo(() => {
    if (!analysis) return [];
    return analysis.skills.filter((s) => !selections[s.name]).map((s) => s.name);
  }, [analysis, selections]);

  const handleAnalyzeRoleOrJd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    setError(null);
    setValidationError(null);

    const rawText = inputMode === "role" ? roleInput.trim() : jdInput.trim();
    if (inputMode === "role") {
      if (rawText.length < 2 || rawText.length > 150) {
        setError(
          "The role entered does not appear to be a valid professional job role. Please enter a recognized job title."
        );
        return;
      }
    } else {
      if (rawText.length < 30) {
        setError(
          "The entered text does not appear to be a valid job description. Please provide a meaningful job description containing role responsibilities or requirements."
        );
        return;
      }
      if (rawText.length > 15000) {
        setError("Job description is too long (maximum 15,000 characters).");
        return;
      }
    }

    const token =
      typeof window !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) {
      setError("Authentication required. Please log in again.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/ai/career-copilot/analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          inputType: inputMode,
          inputText: rawText,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data?.success || !data?.analysis) {
        throw new Error(data?.message || "Failed to analyze career requirements.");
      }

      setAnalysis(data.analysis);
      setSelections({});
      setReport(null);
      setStep("assess");
    } catch (err: any) {
      setError(err?.message || "Failed to analyze career requirements.");
    } finally {
      setLoading(false);
    }
  };

  const handleSelectProficiency = (
    skillName: string,
    level: StudentProficiencyLevel
  ) => {
    setValidationError(null);
    const updatedSelections = { ...selections, [skillName]: level };
    setSelections(updatedSelections);

    // Keep results reactive in JS if already computed, without any Gemini API calls
    if (analysis && step === "results") {
      setReport(calculateJobReadinessReport(analysis, updatedSelections));
    }
  };

  const handleCalculateReadiness = () => {
    if (!analysis) return;
    if (unassessedSkills.length > 0) {
      setValidationError(
        `Please select your current proficiency level for all remaining skills: ${unassessedSkills.join(", ")}.`
      );
      return;
    }

    // Pure application-side calculation using the original Gemini response (zero API calls)
    const computed = calculateJobReadinessReport(analysis, selections);
    setReport(computed);
    setStep("results");
  };

  const handleStartNewAnalysis = () => {
    setStep("input");
    setError(null);
    setValidationError(null);
    setAnalysis(null);
    setSelections({});
    setReport(null);
  };

  const profileLabel =
    analysis?.profileType === "job_description_based"
      ? "Job Description-Based Requirements"
      : "Typical Role Requirements";

  const mandatoryAssessments = useMemo(
    () =>
      analysis
        ? analysis.skills.filter((s) => s.requirementType === "mandatory")
        : [],
    [analysis]
  );

  const preferredAssessments = useMemo(
    () =>
      analysis
        ? analysis.skills.filter((s) => s.requirementType === "preferred")
        : [],
    [analysis]
  );

  const allEvaluatedGuidance = useMemo(() => {
    if (!report) return [];
    return [
      ...report.mandatoryEvaluations.map((ev) => ({
        name: ev.skill.name,
        requirementType: "mandatory" as const,
        requiredLevel: ev.skill.requiredLevel,
        studentLevel: ev.studentLevel,
        importance: ev.skill.importance,
        meetsRequirement: ev.meetsRequirement,
        gapPercentage: ev.gapPercentage,
        guidance: ev.guidance,
      })),
      ...report.preferredEvaluations.map((ev) => ({
        name: ev.skill.name,
        requirementType: "preferred" as const,
        requiredLevel: ev.skill.requiredLevel,
        studentLevel: ev.studentLevel,
        importance: ev.skill.importance,
        meetsRequirement: ev.meetsRequirement,
        gapPercentage: 0,
        guidance: ev.guidance,
      })),
    ];
  }, [report]);

  return (
    <div className="space-y-6">
      {/* Intro Header */}
      <Card className="border-primary/20 bg-gradient-to-r from-primary/5 via-transparent to-purple-500/5">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-2xl flex items-center gap-2">
                <Sparkles className="h-6 w-6 text-primary" />
                Career Co-Pilot
              </CardTitle>
              <CardDescription className="mt-1.5 text-sm text-gray-600 dark:text-gray-300">
                Discover how prepared you are for your target career. Enter a job role or
                paste a job description to receive a personalized skill-gap analysis and
                recommendations.
              </CardDescription>
            </div>
            {step !== "input" && (
              <div className="flex flex-wrap gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setValidationError(null);
                    setStep(step === "results" ? "assess" : "input");
                  }}
                  className="gap-1.5"
                >
                  <ArrowLeft className="h-4 w-4" />
                  {step === "results" ? "Adjust My Proficiency Levels" : "Change Input"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleStartNewAnalysis}
                  className="gap-1.5"
                >
                  <RotateCcw className="h-4 w-4" />
                  Start New Analysis
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
      </Card>

      {/* STEP 1: Initial Input Screen */}
      {step === "input" && (
        <form onSubmit={handleAnalyzeRoleOrJd} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => {
                setInputMode("role");
                setError(null);
              }}
              className={`text-left p-5 rounded-xl border-2 transition-all ${
                inputMode === "role"
                  ? "border-primary bg-primary/5 shadow-sm"
                  : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Briefcase className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                      Option A
                    </p>
                    <h3 className="font-semibold text-base">Enter a Job Role</h3>
                  </div>
                </div>
                {inputMode === "role" && (
                  <Badge className="bg-primary text-white">Selected</Badge>
                )}
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Get typical industry-standard skills and expectations for any technical or
                non-technical career role.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setInputMode("job_description");
                setError(null);
              }}
              className={`text-left p-5 rounded-xl border-2 transition-all ${
                inputMode === "job_description"
                  ? "border-primary bg-primary/5 shadow-sm"
                  : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <FileText className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                      Option B
                    </p>
                    <h3 className="font-semibold text-base">Paste a Job Description</h3>
                  </div>
                </div>
                {inputMode === "job_description" && (
                  <Badge className="bg-primary text-white">Selected</Badge>
                )}
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Analyze an actual job posting to extract mandatory vs. preferred skills,
                weights, and plain-language responsibilities.
              </p>
            </button>
          </div>

          <Card>
            <CardContent className="p-6 space-y-4">
              {inputMode === "role" ? (
                <div className="space-y-2">
                  <Label htmlFor="career-role-input" className="text-sm font-medium">
                    Target Job Role
                  </Label>
                  <Input
                    id="career-role-input"
                    type="text"
                    value={roleInput}
                    onChange={(e) => setRoleInput(e.target.value)}
                    placeholder="Enter your target job role, e.g. Management Consultant"
                    maxLength={150}
                    disabled={loading}
                  />
                  <p className="text-xs text-gray-500">
                    Works for any profession — Software Development Engineer, Management
                    Consultant, HR Executive, Financial Analyst, UX Designer, Teacher, etc.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="career-jd-input" className="text-sm font-medium">
                      Complete Job Description
                    </Label>
                    <span className="text-xs text-gray-500">
                      {jdInput.length.toLocaleString()} / 15,000 characters
                    </span>
                  </div>
                  <Textarea
                    id="career-jd-input"
                    value={jdInput}
                    onChange={(e) => setJdInput(e.target.value)}
                    placeholder="Paste the complete job description here..."
                    rows={9}
                    maxLength={15000}
                    disabled={loading}
                    className="resize-y"
                  />
                  <p className="text-xs text-gray-500">
                    Pasted job descriptions are analyzed transiently and are not permanently
                    stored.
                  </p>
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 text-sm">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end">
                <Button type="submit" disabled={loading} className="gap-2">
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Analyzing with AI...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Generate Skill Profile
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      )}

      {/* STEP 2: Dynamic Skill Proficiency Selection Screen */}
      {step === "assess" && analysis && (
        <div className="space-y-6">
          <Card>
            <CardContent className="p-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{profileLabel}</Badge>
                    <Badge variant="outline">
                      {mandatoryAssessments.length} Mandatory
                    </Badge>
                    {preferredAssessments.length > 0 && (
                      <Badge variant="outline">
                        {preferredAssessments.length} Preferred (Bonus)
                      </Badge>
                    )}
                  </div>
                  <h2 className="text-xl font-bold mt-2">
                    Skills Required for This Role: {analysis.role}
                  </h2>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    Select your honest current proficiency for each skill below (including
                    No Experience if you are new to a skill). Required levels are shown for
                    comparison.
                  </p>
                </div>
                <div className="min-w-[200px] space-y-1.5">
                  <div className="flex justify-between text-xs font-medium text-gray-600 dark:text-gray-400">
                    <span>Self-Assessment Progress</span>
                    <span>
                      {assessedCount} / {analysis.skills.length}
                    </span>
                  </div>
                  <Progress
                    value={(assessedCount / analysis.skills.length) * 100}
                    className="h-2"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {analysis.skills.map((skill) => {
              const selected = selections[skill.name];
              const isMissing = Boolean(validationError && !selected);

              return (
                <Card
                  key={skill.name}
                  className={`transition-colors ${
                    isMissing
                      ? "border-amber-400 dark:border-amber-600 bg-amber-50/40 dark:bg-amber-900/10"
                      : selected
                      ? "border-primary/40"
                      : ""
                  }`}
                >
                  <CardContent className="p-5 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-base">{skill.name}</h3>
                          <Badge
                            variant={
                              skill.requirementType === "mandatory"
                                ? "default"
                                : "secondary"
                            }
                            className="text-[11px] capitalize"
                          >
                            {skill.requirementType}
                          </Badge>
                        </div>
                        <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
                          {skill.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`inline-flex items-center px-2.5 py-1 rounded-md border font-medium ${getLevelBadgeStyle(
                          skill.requiredLevel
                        )}`}
                      >
                        Required Level: {skill.requiredLevel}
                      </span>
                      <Badge variant="outline" className="font-medium">
                        Importance: {skill.importance}%
                      </Badge>
                    </div>

                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Weight rationale: {skill.importanceReason}
                      {skill.requirementType === "preferred"
                        ? " (Preferred skills add up to +0.50 bonus points and never penalize readiness.)"
                        : ""}
                    </p>

                    <div className="pt-2 border-t space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-gray-700 dark:text-gray-200">
                          Your Current Level:
                        </span>
                        <span
                          className={
                            selected
                              ? "font-semibold text-primary"
                              : "text-amber-600 dark:text-amber-400 font-medium"
                          }
                        >
                          {selected || "Not assessed yet"}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {STUDENT_PROFICIENCY_LEVELS.map((level) => {
                          const active = selected === level;
                          return (
                            <Button
                              key={level}
                              type="button"
                              size="sm"
                              variant={active ? "default" : "outline"}
                              onClick={() => handleSelectProficiency(skill.name, level)}
                              className="w-full text-xs px-2"
                            >
                              {level}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {validationError && (
            <div className="flex items-start gap-2.5 p-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-sm">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{validationError}</span>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="button"
              size="lg"
              onClick={handleCalculateReadiness}
              className="gap-2"
            >
              <Target className="h-4 w-4" />
              Analyze My Job Readiness
            </Button>
          </div>
        </div>
      )}

      {/* STEP 3: Final Analysis Dashboard */}
      {step === "results" && analysis && report && (
        <div className="space-y-6">
          {/* A. Overall Job Readiness Match Score */}
          <Card>
            <CardContent className="p-6">
              <div className="flex flex-col md:flex-row items-center gap-6">
                <CircularGauge score={report.overallScore} />
                <div className="flex-1 space-y-3 text-center md:text-left">
                  <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
                    <Badge variant="secondary">{profileLabel}</Badge>
                    <Badge
                      variant="outline"
                      className={getInterpretationBadge(report.interpretation)}
                    >
                      {report.interpretation}
                    </Badge>
                  </div>
                  <h2 className="text-2xl font-bold">
                    Overall Job Readiness Match: {report.overallScore}%
                  </h2>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    Role analyzed: <span className="font-semibold">{analysis.role}</span>
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="p-3 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40">
                      <p className="text-xs text-gray-500">Mandatory Readiness</p>
                      <p className="text-lg font-semibold text-gray-900 dark:text-white">
                        {report.mandatoryScore}%
                      </p>
                    </div>
                    <div className="p-3 rounded-lg border bg-emerald-50/70 dark:bg-emerald-900/20">
                      <p className="text-xs text-emerald-700 dark:text-emerald-300">
                        Preferred Skills Bonus
                      </p>
                      <p className="text-lg font-semibold text-emerald-700 dark:text-emerald-300">
                        +{report.preferredBonusTotal}%
                      </p>
                    </div>
                    <div className="p-3 rounded-lg border bg-primary/5">
                      <p className="text-xs text-gray-500">Final Readiness Score</p>
                      <p className="text-lg font-semibold text-primary">
                        {report.overallScore}%
                      </p>
                    </div>
                  </div>

                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Note: This score is an estimate calculated from your self-reported
                    proficiency levels and relative skill weights, not an objective
                    certification of ability.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* F. Job Responsibilities Summary (Option B ONLY) */}
          {analysis.inputType === "job_description" && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <ClipboardList className="h-5 w-5 text-primary" />
                  Job Responsibilities Summary
                </CardTitle>
                <CardDescription>
                  Plain-language breakdown of what the employer expects from this role
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {analysis.responsibilitiesSummary.overview && (
                  <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
                    {analysis.responsibilitiesSummary.overview}
                  </p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {analysis.responsibilitiesSummary.mainResponsibilities.length > 0 && (
                    <div className="p-4 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40 space-y-2">
                      <h4 className="font-semibold text-sm">Main Responsibilities</h4>
                      <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600 dark:text-gray-300">
                        {analysis.responsibilitiesSummary.mainResponsibilities.map(
                          (item, idx) => (
                            <li key={idx}>{item}</li>
                          )
                        )}
                      </ul>
                    </div>
                  )}

                  {analysis.responsibilitiesSummary.keyExpectations.length > 0 && (
                    <div className="p-4 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40 space-y-2">
                      <h4 className="font-semibold text-sm">Key Employer Expectations</h4>
                      <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600 dark:text-gray-300">
                        {analysis.responsibilitiesSummary.keyExpectations.map(
                          (item, idx) => (
                            <li key={idx}>{item}</li>
                          )
                        )}
                      </ul>
                    </div>
                  )}

                  {analysis.responsibilitiesSummary.mandatoryRequirements.length > 0 && (
                    <div className="p-4 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40 space-y-2">
                      <h4 className="font-semibold text-sm">Mandatory Requirements</h4>
                      <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600 dark:text-gray-300">
                        {analysis.responsibilitiesSummary.mandatoryRequirements.map(
                          (item, idx) => (
                            <li key={idx}>{item}</li>
                          )
                        )}
                      </ul>
                    </div>
                  )}

                  {analysis.responsibilitiesSummary.preferredRequirements.length > 0 && (
                    <div className="p-4 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40 space-y-2">
                      <h4 className="font-semibold text-sm">Preferred Requirements</h4>
                      <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600 dark:text-gray-300">
                        {analysis.responsibilitiesSummary.preferredRequirements.map(
                          (item, idx) => (
                            <li key={idx}>{item}</li>
                          )
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* B. Mandatory Skill Analysis */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <TrendingUp className="h-5 w-5 text-primary" />
                Mandatory Skill Analysis
              </CardTitle>
              <CardDescription>
                Core role requirements driving your mandatory readiness score (
                {report.mandatoryScore}%)
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b text-xs uppercase text-gray-500">
                      <th className="py-3 pr-4">Skill</th>
                      <th className="py-3 px-3">Required</th>
                      <th className="py-3 px-3">Your Level</th>
                      <th className="py-3 px-3">Importance</th>
                      <th className="py-3 px-3">Match</th>
                      <th className="py-3 pl-3">Gap</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.mandatoryEvaluations.map((ev) => (
                      <tr key={ev.skill.name}>
                        <td className="py-3 pr-4">
                          <div className="font-medium flex items-center gap-2">
                            {ev.meetsRequirement ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                            ) : (
                              <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
                            )}
                            <span>{ev.skill.name}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <Badge
                            variant="outline"
                            className={getLevelBadgeStyle(ev.skill.requiredLevel)}
                          >
                            {ev.skill.requiredLevel}
                          </Badge>
                        </td>
                        <td className="py-3 px-3">
                          <Badge
                            variant="outline"
                            className={getLevelBadgeStyle(ev.studentLevel)}
                          >
                            {ev.studentLevel}
                          </Badge>
                        </td>
                        <td className="py-3 px-3">{ev.skill.importance}%</td>
                        <td className="py-3 px-3">
                          <span
                            className={
                              ev.meetsRequirement
                                ? "font-semibold text-emerald-600 dark:text-emerald-400"
                                : "font-semibold text-amber-600 dark:text-amber-400"
                            }
                          >
                            {ev.matchPercentage}%
                          </span>
                        </td>
                        <td className="py-3 pl-3">
                          <span
                            className={
                              ev.gapPercentage === 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "font-semibold text-rose-600 dark:text-rose-400"
                            }
                          >
                            {ev.gapPercentage}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* C. Preferred Skills Advantage */}
          {report.preferredEvaluations.length > 0 && (
            <Card className="border-emerald-200/80 dark:border-emerald-900">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <PlusCircle className="h-5 w-5 text-emerald-600" />
                  Preferred Skills Advantage
                </CardTitle>
                <CardDescription>
                  Optional advantage skills — each adds up to +0.50% bonus to your final
                  readiness score and never penalizes your score
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left border-collapse">
                    <thead>
                      <tr className="border-b text-xs uppercase text-gray-500">
                        <th className="py-3 pr-4">Preferred Skill</th>
                        <th className="py-3 px-3">Expected Level</th>
                        <th className="py-3 px-3">Your Level</th>
                        <th className="py-3 px-3">Role Weight</th>
                        <th className="py-3 pl-3">Bonus Earned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {report.preferredEvaluations.map((ev) => (
                        <tr key={ev.skill.name}>
                          <td className="py-3 pr-4 font-medium">{ev.skill.name}</td>
                          <td className="py-3 px-3">
                            <Badge
                              variant="outline"
                              className={getLevelBadgeStyle(ev.skill.requiredLevel)}
                            >
                              {ev.skill.requiredLevel}
                            </Badge>
                          </td>
                          <td className="py-3 px-3">
                            <Badge
                              variant="outline"
                              className={getLevelBadgeStyle(ev.studentLevel)}
                            >
                              {ev.studentLevel}
                            </Badge>
                          </td>
                          <td className="py-3 px-3 text-gray-500">
                            {ev.skill.importance}%
                          </td>
                          <td className="py-3 pl-3">
                            <Badge
                              variant="outline"
                              className={
                                ev.bonusPoints > 0
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300"
                                  : "text-gray-500"
                              }
                            >
                              +{ev.bonusPoints}%
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* D. Mandatory Skill Gaps & Priority Improvement Areas */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Target className="h-5 w-5 text-primary" />
                Mandatory Skill Gaps & Priority Improvement Areas
              </CardTitle>
              <CardDescription>
                Ranked by mandatory skill gap size and importance to {analysis.role}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {report.prioritySkills.length === 0 ? (
                <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100 text-sm flex items-center gap-2">
                  <Award className="h-5 w-5 shrink-0" />
                  <span>
                    No mandatory skill gaps detected — your selected proficiency meets or
                    exceeds requirements across every mandatory skill.
                  </span>
                </div>
              ) : (
                report.prioritySkills.map((ev, idx) => (
                  <div
                    key={ev.skill.name}
                    className="p-4 rounded-xl border space-y-2.5 bg-gray-50/50 dark:bg-gray-900/30"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">Priority #{idx + 1}</Badge>
                        <h4 className="font-semibold text-base">{ev.skill.name}</h4>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Badge variant="secondary">
                          Importance: {ev.skill.importance}%
                        </Badge>
                        <Badge className="bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/30 dark:text-rose-200">
                          Gap: {ev.gapPercentage}% (Weighted impact:{" "}
                          {ev.weightedGapContribution}%)
                        </Badge>
                      </div>
                    </div>
                    <p className="text-sm text-gray-700 dark:text-gray-300">
                      <span className="font-medium">Why it matters:</span>{" "}
                      {ev.skill.description} ({ev.skill.importanceReason})
                    </p>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      <span className="font-medium">What needs to improve:</span> Move
                      from <span className="font-semibold">{ev.studentLevel}</span> to{" "}
                      <span className="font-semibold">{ev.skill.requiredLevel}</span>{" "}
                      (current individual match: {ev.matchPercentage}%).
                    </p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* E. Proficiency-Specific Concepts & Recommendations */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <BookOpen className="h-5 w-5 text-primary" />
                  Recommended Concepts to Learn
                </CardTitle>
                <CardDescription>
                  Selected dynamically for your current proficiency level in each skill
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {allEvaluatedGuidance.map((item) => (
                  <div
                    key={item.name}
                    className="space-y-2 pb-3 border-b last:border-b-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h4 className="font-semibold text-sm">{item.name}</h4>
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {item.requirementType}
                        </Badge>
                      </div>
                      <span className="text-xs text-gray-500">
                        {item.meetsRequirement
                          ? `${item.studentLevel} (Meets ${item.requiredLevel} — Enrichment)`
                          : `${item.studentLevel} → ${item.requiredLevel}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {item.guidance.concepts.map((concept, i) => (
                        <Badge key={i} variant="secondary" className="text-xs font-normal">
                          {concept}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Lightbulb className="h-5 w-5 text-primary" />
                  Skill-Specific Recommendations
                </CardTitle>
                <CardDescription>
                  Tailored to your selected proficiency and {analysis.role} expectations
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {allEvaluatedGuidance.map((item) => (
                  <div
                    key={item.name}
                    className="space-y-1.5 pb-3 border-b last:border-b-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h4 className="font-semibold text-sm">{item.name}</h4>
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {item.requirementType}
                        </Badge>
                      </div>
                      {item.meetsRequirement ? (
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          Requirement Met • Enrichment
                        </span>
                      ) : (
                        <span className="text-xs text-rose-600 dark:text-rose-400">
                          Gap: {item.gapPercentage}% • Current: {item.studentLevel}
                        </span>
                      )}
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-sm text-gray-600 dark:text-gray-300">
                      {item.guidance.recommendations.map((rec, i) => (
                        <li key={i}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* G. Overall Conclusion */}
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <CardTitle className="text-lg">Overall Conclusion</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-gray-700 dark:text-gray-200 leading-relaxed">
                {report.conclusion}
              </p>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
