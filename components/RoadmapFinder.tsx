"use client";

import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  AlertCircle,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Compass,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Layers,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Video,
} from "lucide-react";
import type {
  RoadmapData,
  RoadmapResource,
  TopicPriority,
} from "@/lib/roadmapFinderTypes";
import { downloadRoadmapPdf } from "@/lib/roadmapFinderPdf";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

function getPriorityBadgeClass(priority: TopicPriority): string {
  switch (priority) {
    case "High-Priority":
      return "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/30 dark:text-rose-200 dark:border-rose-800";
    case "Company-Focused":
      return "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/30 dark:text-purple-200 dark:border-purple-800";
    case "Foundational":
      return "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/30 dark:text-sky-200 dark:border-sky-800";
    case "Revision":
      return "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-800";
    case "Advanced":
      return "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-900/30 dark:text-indigo-200 dark:border-indigo-800";
  }
}

function getResourceIcon(type: RoadmapResource["type"]) {
  switch (type) {
    case "video":
      return <Video className="h-4 w-4 text-rose-500 shrink-0" />;
    case "practice":
      return <Code2 className="h-4 w-4 text-emerald-600 shrink-0" />;
    case "reading":
      return <FileText className="h-4 w-4 text-sky-600 shrink-0" />;
  }
}

function getResourceTypeLabel(type: RoadmapResource["type"]): string {
  switch (type) {
    case "video":
      return "Video";
    case "practice":
      return "Practice";
    case "reading":
      return "Reading";
  }
}

export default function RoadmapFinder() {
  const [skillOrRole, setSkillOrRole] = useState("");
  const [duration, setDuration] = useState("");
  const [targetCompany, setTargetCompany] = useState("");
  const [existingKnowledge, setExistingKnowledge] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{
    message: string;
    category?: string;
    retryable?: boolean;
  } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [roadmap, setRoadmap] = useState<RoadmapData | null>(null);

  const [expandedMonths, setExpandedMonths] = useState<Record<number, boolean>>({});

  const toggleMonth = (monthNumber: number) => {
    setExpandedMonths((prev) => ({
      ...prev,
      [monthNumber]: !prev[monthNumber],
    }));
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;

    setError(null);
    setPdfError(null);

    const trimmedSkill = skillOrRole.trim();
    if (!trimmedSkill) {
      setError({
        message: "Please enter a valid skill or technical role to generate your learning roadmap.",
        category: "validation_error",
        retryable: false,
      });
      return;
    }

    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) {
      setError({
        message: "Authentication required. Please log in again.",
        category: "auth_error",
        retryable: false,
      });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/ai/roadmap-finder/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          skillOrRole: trimmedSkill,
          duration: duration.trim(),
          targetCompany: targetCompany.trim(),
          existingKnowledge: existingKnowledge.trim(),
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.roadmap) {
        const apiErr: any = new Error(
          data?.message || "Failed to generate learning roadmap. Please try again."
        );
        apiErr.category = data?.errorCategory;
        apiErr.retryable =
          typeof data?.retryable === "boolean" ? data.retryable : res.status >= 500;
        throw apiErr;
      }

      const generated: RoadmapData = data.roadmap;
      setRoadmap(generated);
      setNotices(Array.isArray(data.notices) ? data.notices : []);

      // Expand all months by default so the user sees the full plan cleanly
      const openState: Record<number, boolean> = {};
      for (const m of generated.months) {
        openState[m.monthNumber] = true;
      }
      setExpandedMonths(openState);
    } catch (err: any) {
      setError({
        message:
          err?.message ||
          "Unable to generate roadmap right now. Your inputs have been preserved so you can retry.",
        category: err?.category,
        retryable: typeof err?.retryable === "boolean" ? err.retryable : true,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPdf = () => {
    if (!roadmap) return;
    setPdfError(null);
    try {
      downloadRoadmapPdf(roadmap, notices);
    } catch (err: any) {
      setPdfError(
        err?.message || "Failed to generate PDF file. Please try downloading again."
      );
    }
  };

  const handleReset = () => {
    setSkillOrRole("");
    setDuration("");
    setTargetCompany("");
    setExistingKnowledge("");
    setError(null);
    setPdfError(null);
    setNotices([]);
    setRoadmap(null);
    setExpandedMonths({});
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <Card className="border-primary/20 bg-gradient-to-r from-primary/5 via-background to-primary/5">
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-xl">
                <MapIcon className="h-5 w-5 text-primary" />
                AI Roadmap Finder
              </CardTitle>
              <CardDescription>
                Generate a time-bound, integrated single or multi-skill learning roadmap tailored
                to your existing knowledge, schedule, and target company research.
              </CardDescription>
            </div>
            {roadmap && (
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={handleDownloadPdf} className="gap-2">
                  <Download className="h-4 w-4" />
                  Download Roadmap
                </Button>
                <Button variant="outline" size="sm" onClick={handleReset} className="gap-1.5">
                  <RotateCcw className="h-3.5 w-3.5" />
                  Start Over
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
      </Card>

      {/* Input Form */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Compass className="h-5 w-5 text-primary" />
            Customize Your Learning Roadmap
          </CardTitle>
          <CardDescription>
            Fill in your target skill or role, timeline, company focus, and current background.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleGenerate} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Field 1: Skill or Technical Role */}
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="roadmap-skill-role" className="text-sm font-medium">
                  Skill(s) or Technical Role(s) <span className="text-rose-500">*</span>
                </Label>
                <Input
                  id="roadmap-skill-role"
                  type="text"
                  value={skillOrRole}
                  onChange={(e) => setSkillOrRole(e.target.value)}
                  placeholder="Enter one or more skills/roles (e.g., SQL, Machine Learning and Deep Learning, or Data Structures and Algorithms)"
                  disabled={loading}
                  maxLength={300}
                />
                <p className="text-xs text-muted-foreground">
                  Enter one skill or combine multiple skills using commas or &quot;and&quot; to generate one integrated roadmap.
                </p>
              </div>

              {/* Field 2: Preparation Duration */}
              <div className="space-y-2">
                <Label htmlFor="roadmap-duration" className="text-sm font-medium">
                  Preparation Duration
                </Label>
                <Input
                  id="roadmap-duration"
                  type="text"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  placeholder="Enter your preparation duration (e.g., 3 months, 3.4 months, 2.1 years, 6 weeks)"
                  disabled={loading}
                  maxLength={80}
                />
              </div>

              {/* Field 3: Target Company */}
              <div className="space-y-2">
                <Label htmlFor="roadmap-company" className="text-sm font-medium">
                  Target Company
                </Label>
                <Input
                  id="roadmap-company"
                  type="text"
                  value={targetCompany}
                  onChange={(e) => setTargetCompany(e.target.value)}
                  placeholder="Enter your target company (e.g., Mastercard, Google, Amazon, Microsoft)"
                  disabled={loading}
                  maxLength={100}
                />
                <p className="text-xs text-muted-foreground">
                  If you are not preparing for a specific company, simply enter &apos;General&apos;
                  to generate a general learning roadmap.
                </p>
              </div>
            </div>

            {/* Field 4: Existing Knowledge */}
            <div className="space-y-2">
              <Label htmlFor="roadmap-knowledge" className="text-sm font-medium">
                Describe Your Existing Knowledge{" "}
                <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
              </Label>
              <Textarea
                id="roadmap-knowledge"
                value={existingKnowledge}
                onChange={(e) => setExistingKnowledge(e.target.value)}
                placeholder="Describe the topics, concepts, technologies, or skills you already know. Mention your proficiency and areas you have completed..."
                rows={4}
                disabled={loading}
                maxLength={4000}
              />
            </div>

            {error && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-sm">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error.message}</span>
                </div>
                {error.retryable !== false && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleGenerate()}
                    disabled={loading}
                    className="shrink-0 gap-1.5 border-rose-300 dark:border-rose-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </Button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="submit" disabled={loading} size="lg" className="gap-2">
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Researching & Generating Roadmap...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Find My Roadmap
                  </>
                )}
              </Button>
              {loading && (
                <p className="text-xs text-muted-foreground">
                  Building personalized schedule and running web search research when applicable.
                  This may take up to a minute.
                </p>
              )}
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Fallback Notices */}
      {notices.length > 0 && (
        <div className="space-y-2">
          {notices.map((msg, i) => (
            <div
              key={i}
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-sm"
            >
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}

      {pdfError && (
        <div className="flex items-start gap-2 p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-sm">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{pdfError}</span>
        </div>
      )}

      {/* Results View */}
      {roadmap && (
        <div className="space-y-6">
          {/* 1. Roadmap Overview */}
          <Card>
            <CardHeader>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <CardTitle className="text-xl flex flex-wrap items-center gap-2">
                    <span>{roadmap.interpretedTarget}</span>
                    {roadmap.abbreviationExpandedFrom &&
                      roadmap.abbreviationExpandedFrom.toLowerCase() !==
                        roadmap.interpretedTarget.toLowerCase() && (
                        <Badge variant="secondary" className="text-xs font-normal">
                          Interpreted from &quot;{roadmap.abbreviationExpandedFrom}&quot;
                        </Badge>
                      )}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {roadmap.durationSummary.pacingNote}
                  </CardDescription>
                </div>
                <Button onClick={handleDownloadPdf} variant="default" className="gap-2 shrink-0">
                  <Download className="h-4 w-4" />
                  Download Roadmap
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Summary Stat Tiles */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-3.5 rounded-xl border bg-muted/30 space-y-1">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5" />
                    Target Mode
                  </div>
                  <div className="font-semibold text-base flex items-center gap-2 flex-wrap">
                    <span>
                      {roadmap.isCompanySpecific ? roadmap.targetCompany : "General Preparation"}
                    </span>
                    {roadmap.isCompanySpecific && roadmap.researchProvider === "tavily" && (
                      <Badge
                        variant="outline"
                        className="text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300"
                      >
                        <Globe className="h-3 w-3 mr-1" />
                        Tavily Research
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border bg-muted/30 space-y-1">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    Preparation Timeline
                  </div>
                  <div className="font-semibold text-base">
                    {roadmap.durationSummary.requestedLabel} ({roadmap.durationSummary.scheduledWeeks}{" "}
                    weeks / {roadmap.durationSummary.totalDays} days
                    {roadmap.durationSummary.totalAllocatedHours
                      ? ` • ${roadmap.durationSummary.totalAllocatedHours} hrs`
                      : ""}
                    )
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border bg-muted/30 space-y-1">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                    <Layers className="h-3.5 w-3.5" />
                    Schedule Structure
                  </div>
                  <div className="font-semibold text-base flex items-center gap-2">
                    <span>{roadmap.months.length} Phase / Month Block(s)</span>
                    {roadmap.durationSummary.isCrashCourse && (
                      <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-xs">
                        Crash Plan
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              {roadmap.interpretedSkills && roadmap.interpretedSkills.length > 1 && (
                <div className="space-y-2">
                  <h4 className="font-semibold text-sm">Skills Integrated in This Roadmap</h4>
                  <div className="flex flex-wrap gap-2">
                    {roadmap.interpretedSkills.map((sk, idx) => (
                      <Badge key={idx} variant="outline" className="text-xs bg-primary/5">
                        {sk}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <h4 className="font-semibold text-sm">Overall Learning Strategy</h4>
                <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">
                  {roadmap.overview.overallStrategy}
                </p>
              </div>

              {roadmap.overview.skillAllocations && roadmap.overview.skillAllocations.length > 0 && (
                <div className="space-y-2">
                  <h4 className="font-semibold text-sm">Time Allocation Across Skills</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {roadmap.overview.skillAllocations.map((alloc, idx) => (
                      <div key={idx} className="p-3 rounded-lg border bg-muted/20 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-sm">{alloc.skillName}</span>
                          <Badge variant="secondary" className="text-xs">
                            {alloc.timeShareLabel}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">{alloc.focusSummary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {roadmap.overview.integratedProjects && roadmap.overview.integratedProjects.length > 0 && (
                <div className="space-y-2">
                  <h4 className="font-semibold text-sm">Integrated Multi-Skill Projects</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {roadmap.overview.integratedProjects.map((proj, idx) => (
                      <div key={idx} className="p-3 rounded-lg border bg-primary/5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-medium text-sm">{proj.title}</span>
                          {proj.targetWeek && (
                            <Badge variant="outline" className="text-[11px]">
                              {proj.targetWeek}
                            </Badge>
                          )}
                        </div>
                        {proj.skillsCombined.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {proj.skillsCombined.map((s, sIdx) => (
                              <Badge key={sIdx} variant="secondary" className="text-[10px]">
                                {s}
                              </Badge>
                            ))}
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">{proj.description}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {roadmap.overview.keyFocusAreas.length > 0 && (
                <div className="space-y-2">
                  <h4 className="font-semibold text-sm">Key Focus Areas</h4>
                  <div className="flex flex-wrap gap-2">
                    {roadmap.overview.keyFocusAreas.map((area, idx) => (
                      <Badge key={idx} variant="secondary" className="text-xs font-normal">
                        {area}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Existing Knowledge Adaptation */}
              <div className="p-4 rounded-xl border bg-gray-50/70 dark:bg-gray-900/40 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-sm flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary" />
                    Existing Knowledge Analysis
                  </h4>
                  <Badge variant="outline" className="text-xs">
                    {roadmap.existingKnowledgeAnalysis.providedByStudent
                      ? "Personalized to Background"
                      : "Beginner Baseline"}
                  </Badge>
                </div>
                <p className="text-sm text-gray-700 dark:text-gray-300">
                  {roadmap.existingKnowledgeAnalysis.summary}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {roadmap.existingKnowledgeAnalysis.masteredTopics.length > 0 && (
                    <div className="p-2.5 rounded-lg border bg-emerald-50/60 dark:bg-emerald-950/20 space-y-1">
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                        Known / Mastered
                      </div>
                      <p className="text-gray-700 dark:text-gray-300">
                        {roadmap.existingKnowledgeAnalysis.masteredTopics.join(", ")}
                      </p>
                    </div>
                  )}
                  {roadmap.existingKnowledgeAnalysis.partialTopics.length > 0 && (
                    <div className="p-2.5 rounded-lg border bg-amber-50/60 dark:bg-amber-950/20 space-y-1">
                      <div className="font-semibold text-amber-800 dark:text-amber-300">
                        Partial / Strengthening
                      </div>
                      <p className="text-gray-700 dark:text-gray-300">
                        {roadmap.existingKnowledgeAnalysis.partialTopics.join(", ")}
                      </p>
                    </div>
                  )}
                  {roadmap.existingKnowledgeAnalysis.revisionTopics.length > 0 && (
                    <div className="p-2.5 rounded-lg border bg-sky-50/60 dark:bg-sky-950/20 space-y-1">
                      <div className="font-semibold text-sky-800 dark:text-sky-300">
                        Needs Revision
                      </div>
                      <p className="text-gray-700 dark:text-gray-300">
                        {roadmap.existingKnowledgeAnalysis.revisionTopics.join(", ")}
                      </p>
                    </div>
                  )}
                  {roadmap.existingKnowledgeAnalysis.unstudiedTopics.length > 0 && (
                    <div className="p-2.5 rounded-lg border bg-rose-50/60 dark:bg-rose-950/20 space-y-1">
                      <div className="font-semibold text-rose-800 dark:text-rose-300">
                        New / Unstudied Focus
                      </div>
                      <p className="text-gray-700 dark:text-gray-300">
                        {roadmap.existingKnowledgeAnalysis.unstudiedTopics.join(", ")}
                      </p>
                    </div>
                  )}
                  {roadmap.existingKnowledgeAnalysis.missingPrerequisites.length > 0 && (
                    <div className="p-2.5 rounded-lg border bg-purple-50/60 dark:bg-purple-950/20 space-y-1">
                      <div className="font-semibold text-purple-800 dark:text-purple-300">
                        Prerequisites to Cover
                      </div>
                      <p className="text-gray-700 dark:text-gray-300">
                        {roadmap.existingKnowledgeAnalysis.missingPrerequisites.join(", ")}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* 2. Month-Wise & Week-Wise Schedule */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold flex items-center gap-2">
                <Calendar className="h-5 w-5 text-primary" />
                Month-Wise & Week-Wise Learning Plan
              </h3>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {(
                  [
                    "High-Priority",
                    "Company-Focused",
                    "Foundational",
                    "Revision",
                    "Advanced",
                  ] as TopicPriority[]
                ).map((p) => (
                  <Badge key={p} variant="outline" className={getPriorityBadgeClass(p)}>
                    {p}
                  </Badge>
                ))}
              </div>
            </div>

            {roadmap.months.map((month) => {
              const isOpen = expandedMonths[month.monthNumber] !== false;
              return (
                <Card key={month.monthNumber} className="overflow-hidden">
                  <button
                    type="button"
                    onClick={() => toggleMonth(month.monthNumber)}
                    className="w-full text-left px-6 py-4 flex items-center justify-between gap-4 bg-muted/30 hover:bg-muted/50 transition-colors border-b"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="default">Month {month.monthNumber}</Badge>
                        <h4 className="font-semibold text-base">{month.monthTitle}</h4>
                        <span className="text-xs text-muted-foreground">
                          ({month.weeks.length}{" "}
                          {month.weeks.length === 1 ? "schedule block" : "schedule blocks"})
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground">{month.monthObjective}</p>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="h-5 w-5 text-muted-foreground shrink-0" />
                    ) : (
                      <ChevronDown className="h-5 w-5 text-muted-foreground shrink-0" />
                    )}
                  </button>

                  {isOpen && (
                    <CardContent className="pt-5 space-y-5">
                      {month.weeks.map((week) => (
                        <div
                          key={week.weekNumber}
                          className="rounded-xl border p-4 sm:p-5 space-y-4 bg-background"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline" className="font-semibold">
                                {week.weekLabel}
                              </Badge>
                              {week.skillsCovered && week.skillsCovered.length > 0 && (
                                <span className="text-xs text-muted-foreground">
                                  ({week.skillsCovered.join(" + ")})
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-muted-foreground flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5" />
                              {week.totalStudyHours
                                ? `Total: ${week.totalStudyHours} hrs`
                                : `Estimated Duration: ${week.estimatedDuration}`}
                            </span>
                          </div>

                          {/* Topics */}
                          <div className="space-y-3">
                            {week.topics.map((topic, tIdx) => (
                              <div
                                key={tIdx}
                                className="p-3 rounded-lg bg-muted/30 border space-y-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-sm">{topic.title}</span>
                                    {topic.skillFocus && (
                                      <Badge variant="outline" className="text-[11px]">
                                        {topic.skillFocus}
                                      </Badge>
                                    )}
                                    <Badge
                                      variant="outline"
                                      className={`text-[11px] ${getPriorityBadgeClass(
                                        topic.priority
                                      )}`}
                                    >
                                      {topic.priority}
                                    </Badge>
                                  </div>
                                  <span className="text-xs font-medium text-muted-foreground">
                                    {topic.studyHours ? `${topic.studyHours} hrs` : topic.estimatedTime}
                                  </span>
                                </div>
                                {topic.priorityRationale && (
                                  <p className="text-xs text-muted-foreground">
                                    {topic.priorityRationale}
                                  </p>
                                )}
                                {topic.concepts.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {topic.concepts.map((c, cIdx) => (
                                      <Badge
                                        key={cIdx}
                                        variant="secondary"
                                        className="text-xs font-normal"
                                      >
                                        {c}
                                      </Badge>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>

                          {/* Practice Targets & Completion Goals */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {week.practiceTargets.length > 0 && (
                              <div className="space-y-1.5">
                                <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                  Practice Targets
                                </h5>
                                <ul className="list-disc pl-5 space-y-1 text-sm text-gray-700 dark:text-gray-300">
                                  {week.practiceTargets.map((pt, idx) => (
                                    <li key={idx}>{pt}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {week.completionGoals.length > 0 && (
                              <div className="space-y-1.5">
                                <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                  Weekly Completion Goals
                                </h5>
                                <ul className="list-disc pl-5 space-y-1 text-sm text-gray-700 dark:text-gray-300">
                                  {week.completionGoals.map((cg, idx) => (
                                    <li key={idx}>{cg}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>

                          {/* Learning Resources */}
                          {week.resources.length > 0 && (
                            <div className="space-y-2 pt-2 border-t">
                              <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                                <BookOpen className="h-3.5 w-3.5" />
                                Recommended Learning Resources
                              </h5>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                {week.resources.map((res, rIdx) => (
                                  <a
                                    key={rIdx}
                                    href={res.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="group flex items-start gap-2.5 p-2.5 rounded-lg border hover:border-primary/50 hover:bg-muted/40 transition-colors"
                                  >
                                    <div className="mt-0.5">{getResourceIcon(res.type)}</div>
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-sm font-medium group-hover:text-primary truncate max-w-full">
                                          {res.title}
                                        </span>
                                        <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                                      </div>
                                      <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-muted-foreground">
                                        <Badge variant="outline" className="text-[10px] py-0">
                                          {getResourceTypeLabel(res.type)}
                                        </Badge>
                                        <span>{res.platform}</span>
                                        {res.verified && (
                                          <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                            <ShieldCheck className="h-3 w-3" />
                                            Verified
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-xs text-muted-foreground line-clamp-2">
                                        {res.description}
                                      </p>
                                    </div>
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </CardContent>
                  )}
                </Card>
              );
            })}
          </div>

          {/* 3. Company-Specific Insights (Only rendered for specific recognized companies) */}
          {roadmap.isCompanySpecific && roadmap.companyInsights && (
            <Card className="border-purple-200 dark:border-purple-900">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-purple-600" />
                    Company-Specific Preparation – {roadmap.companyInsights.companyName}
                  </CardTitle>
                  <Badge
                    variant="outline"
                    className={
                      roadmap.companyInsights.researchQuality === "limited"
                        ? "bg-amber-50 text-amber-800 border-amber-200"
                        : "bg-emerald-50 text-emerald-800 border-emerald-200"
                    }
                  >
                    {roadmap.companyInsights.researchQuality === "limited"
                      ? "Limited Company Evidence"
                      : "Tavily Web Researched"}
                  </Badge>
                </div>
                <CardDescription>
                  {roadmap.companyInsights.officialVsCandidateDistinction}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {((roadmap.companyInsights.supportedCompanySkills &&
                  roadmap.companyInsights.supportedCompanySkills.length > 0) ||
                  (roadmap.companyInsights.generalFallbackSkills &&
                    roadmap.companyInsights.generalFallbackSkills.length > 0)) && (
                  <div className="flex flex-wrap gap-2 text-xs">
                    {roadmap.companyInsights.supportedCompanySkills?.map((sk, idx) => (
                      <Badge
                        key={`sup-${idx}`}
                        variant="outline"
                        className="bg-emerald-50 text-emerald-800 border-emerald-200"
                      >
                        Company-Supported: {sk}
                      </Badge>
                    ))}
                    {roadmap.companyInsights.generalFallbackSkills?.map((sk, idx) => (
                      <Badge
                        key={`gen-${idx}`}
                        variant="outline"
                        className="bg-sky-50 text-sky-800 border-sky-200"
                      >
                        General Prep Track: {sk}
                      </Badge>
                    ))}
                  </div>
                )}
                {roadmap.companyInsights.officialGuidanceSummary && (
                  <div className="p-3.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200 text-sm space-y-1">
                    <div className="font-semibold text-xs uppercase tracking-wide">
                      Official Company Guidance Summary
                    </div>
                    <p>{roadmap.companyInsights.officialGuidanceSummary}</p>
                  </div>
                )}
                {roadmap.companyInsights.deprioritizedOrAvoidedTopics &&
                  roadmap.companyInsights.deprioritizedOrAvoidedTopics.length > 0 && (
                    <div className="p-3.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200 text-sm space-y-1">
                      <div className="font-semibold text-xs uppercase tracking-wide">
                        Deprioritized / Avoided Topics per Company Evidence
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5">
                        {roadmap.companyInsights.deprioritizedOrAvoidedTopics.map((dt, idx) => (
                          <li key={idx}>{dt}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                {roadmap.companyInsights.limitationNote && (
                  <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-sm flex items-start gap-2">
                    <Info className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{roadmap.companyInsights.limitationNote}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[
                    {
                      title: "Frequently Reported Technical Topics",
                      items: roadmap.companyInsights.frequentlyReportedTopics,
                    },
                    {
                      title: "Commonly Reported Coding Assessment Patterns",
                      items: roadmap.companyInsights.codingAssessmentPatterns,
                    },
                    {
                      title: "Relevant Data Structures & Core Areas",
                      items: roadmap.companyInsights.relevantDsaAndCoreAreas,
                    },
                    {
                      title: "Preparation Strategies for Coding Rounds",
                      items: roadmap.companyInsights.codingRoundStrategies,
                    },
                    {
                      title: "Important Areas to Revise",
                      items: roadmap.companyInsights.importantAreasToRevise,
                    },
                    {
                      title: "Time-Management Recommendations",
                      items: roadmap.companyInsights.timeManagementRecommendations,
                    },
                    {
                      title: "Additional Technical Interview Suggestions",
                      items: roadmap.companyInsights.interviewSuggestions,
                    },
                  ]
                    .filter((block) => block.items.length > 0)
                    .map((block) => (
                      <div key={block.title} className="p-4 rounded-xl border bg-muted/20 space-y-2">
                        <h4 className="font-semibold text-sm">{block.title}</h4>
                        <ul className="list-disc pl-5 space-y-1 text-sm text-gray-700 dark:text-gray-300">
                          {block.items.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                </div>

                {/* Grounding & Supporting Sources */}
                {roadmap.companyInsights.sources.length > 0 && (
                  <div className="space-y-2 pt-2 border-t">
                    <h4 className="font-semibold text-sm flex items-center gap-1.5">
                      <Globe className="h-4 w-4 text-primary" />
                      Supporting Sources & References
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {roadmap.companyInsights.sources.map((src, idx) => (
                        <a
                          key={idx}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg border hover:border-primary/50 hover:bg-muted/40 transition-colors text-sm"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-medium truncate">{src.title}</span>
                              {src.sourceTier === "official_company_guide" && (
                                <Badge variant="outline" className="text-[10px] py-0 bg-emerald-50 text-emerald-700 border-emerald-200">
                                  Official Guide
                                </Badge>
                              )}
                              {src.sourceTier === "technical_interview_guide" && (
                                <Badge variant="outline" className="text-[10px] py-0">
                                  Interview Guide
                                </Badge>
                              )}
                              {src.sourceTier === "candidate_experience" && (
                                <Badge variant="outline" className="text-[10px] py-0">
                                  Candidate Report
                                </Badge>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground truncate">{src.url}</div>
                          </div>
                          <ExternalLink className="h-4 w-4 text-muted-foreground shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-xs text-muted-foreground italic pt-1">
                  Note: {roadmap.companyInsights.adaptabilityDisclaimer}
                </p>
              </CardContent>
            </Card>
          )}

          {/* 4. Final Preparation Strategy */}
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Target className="h-5 w-5 text-primary" />
                Final Preparation Strategy
              </CardTitle>
              <CardDescription>
                Revision, timed mock assessment cadence, and final readiness steps
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  title: "Revision Strategy",
                  items: roadmap.finalPreparationStrategy.revisionStrategy,
                },
                {
                  title: "Mock Assessment Schedule",
                  items: roadmap.finalPreparationStrategy.mockAssessmentSchedule,
                },
                {
                  title: "Weak-Area Improvement Strategy",
                  items: roadmap.finalPreparationStrategy.weakAreaImprovementStrategy,
                },
                {
                  title: "Final Preparation Recommendations",
                  items: roadmap.finalPreparationStrategy.finalRecommendations,
                },
              ]
                .filter((sec) => sec.items.length > 0)
                .map((sec) => (
                  <div
                    key={sec.title}
                    className="p-4 rounded-xl border bg-background/90 space-y-2"
                  >
                    <h4 className="font-semibold text-sm">{sec.title}</h4>
                    <ul className="list-disc pl-5 space-y-1 text-sm text-gray-700 dark:text-gray-300">
                      {sec.items.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
