"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Search,
  Plus,
  X,
  Users,
  UserPlus,
  Check,
  Clock,
  MessageCircle,
  GraduationCap,
  Award,
  AlertCircle,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  CheckCircle2,
  XCircle,
} from "lucide-react";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

type ExpertiseLevel = "Beginner" | "Intermediate" | "Expert";
type ConnectionStatus = "none" | "pending_sent" | "pending_received" | "connected";

interface RequestedSkill {
  id: string;
  name: string;
  level: ExpertiseLevel;
}

interface MatchedSkillItem {
  requestedSkill: string;
  canonicalSkill: string;
  matchedProfileSkill: string;
  requestedLevel: ExpertiseLevel;
  proficiency: number;
  expertiseBand: ExpertiseLevel;
  matchType: "direct" | "fuzzy" | "stack";
  viaStack: string | null;
}

interface RelatedSkillItem {
  requestedSkill: string;
  canonicalRequested: string;
  profileSkill: string;
  canonicalProfileSkill: string;
  proficiency: number;
  expertiseBand: ExpertiseLevel;
  relation: string;
  weight: number;
}

interface MentorMatchCard {
  _id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  role: "student" | "alumni";
  roleLabel: "Student" | "Alumni";
  universityName: string;
  graduationYear?: string | null;
  currentPosition?: string | null;
  currentCompany?: string | null;
  profileUrl: string;
  isVerified: boolean;
  connectionStatus: ConnectionStatus;
  incomingRequestId?: string | null;
  matchPercentage: number;
  matchedCount: number;
  maxMatchedProficiency: number;
  avgMatchedProficiency: number;
  highestExpertiseBand: ExpertiseLevel;
  matchedSkills: MatchedSkillItem[];
  relatedSkills: RelatedSkillItem[];
  unmatchedSkills: string[];
}

interface ConnectedUser {
  _id: string;
  firstName: string;
  lastName: string;
  role: string;
  universityName?: string;
  graduationYear?: string;
  major?: string;
  profileUrl?: string;
  skills?: { name: string; level: number }[];
}

interface IncomingConnectionRequest {
  _id: string;
  status: string;
  createdAt?: string;
  from: {
    _id: string;
    firstName: string;
    lastName: string;
    role: string;
    universityName?: string;
    graduationYear?: string;
    major?: string;
    profileUrl?: string;
    skills?: { name: string; level: number }[];
  };
}

const QUICK_SUGGESTIONS = ["React", "SQL", "MongoDB", "DSA", "Python", "Node.js", "AWS"];

function getInitials(firstName?: string, lastName?: string, fullName?: string) {
  const f = (firstName || "").trim()[0] || "";
  const l = (lastName || "").trim()[0] || "";
  if (f || l) return `${f}${l}`.toUpperCase();
  const parts = (fullName || "GM").trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0] || "")
    .join("")
    .toUpperCase();
}

function getAuthHeaders(): Record<string, string> {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function expertiseBadgeTone(band: ExpertiseLevel) {
  if (band === "Expert") {
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800";
  }
  if (band === "Intermediate") {
    return "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800";
  }
  return "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
}

export default function MentorshipPage() {
  const router = useRouter();

  // Dynamic skill input & query state
  const [skillInput, setSkillInput] = useState("");
  const [skillLevelInput, setSkillLevelInput] = useState<ExpertiseLevel>("Intermediate");
  const [selectedSkills, setSelectedSkills] = useState<RequestedSkill[]>([]);
  const [inputValidationError, setInputValidationError] = useState<string | null>(null);

  // Sorting & filtering state
  const [sortBy, setSortBy] = useState<"highest_match" | "highest_expertise">("highest_match");
  const [roleFilter, setRoleFilter] = useState<"all" | "student" | "alumni">("all");
  const [expertiseFilter, setExpertiseFilter] = useState<"all" | ExpertiseLevel>("all");

  // Search results state
  const [hasSearched, setHasSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MentorMatchCard[]>([]);
  const [totalUnfilteredMatches, setTotalUnfilteredMatches] = useState(0);

  // Connection action tracking
  const [connectingIds, setConnectingIds] = useState<Record<string, boolean>>({});
  const [connections, setConnections] = useState<ConnectedUser[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<IncomingConnectionRequest[]>([]);
  const [networkLoading, setNetworkLoading] = useState(true);
  const [respondingRequestId, setRespondingRequestId] = useState<string | null>(null);

  const loadNetworkState = useCallback(async () => {
    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) {
      setNetworkLoading(false);
      return;
    }

    try {
      const [connRes, reqRes] = await Promise.all([
        fetch(`${API_BASE}/api/users/connections`, { headers: getAuthHeaders() }),
        fetch(`${API_BASE}/api/users/connection-requests`, { headers: getAuthHeaders() }),
      ]);

      if (connRes.ok) {
        const connData = await connRes.json();
        setConnections(Array.isArray(connData?.connections) ? connData.connections : []);
      }
      if (reqRes.ok) {
        const reqData = await reqRes.json();
        setIncomingRequests(Array.isArray(reqData) ? reqData : []);
      }
    } catch (err) {
      console.error("Failed to fetch connections/requests:", err);
    } finally {
      setNetworkLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNetworkState();
  }, [loadNetworkState]);

  const executeMatchSearch = useCallback(
    async (
      skillsToSearch: RequestedSkill[],
      nextSort = sortBy,
      nextRole = roleFilter,
      nextExpertise = expertiseFilter
    ) => {
      if (skillsToSearch.length === 0) {
        setInputValidationError("Please add at least one skill or technology before searching.");
        return;
      }

      setSearching(true);
      setSearchError(null);
      setHasSearched(true);

      try {
        const res = await fetch(`${API_BASE}/api/mentorship/match`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
          },
          body: JSON.stringify({
            skills: skillsToSearch.map((s) => ({ name: s.name, level: s.level })),
            sortBy: nextSort,
            roleFilter: nextRole,
            expertiseFilter: nextExpertise,
          }),
        });

        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.message || "Failed to retrieve mentorship matches.");
        }

        setMatches(Array.isArray(data.matches) ? data.matches : []);
        setTotalUnfilteredMatches(Number(data.totalUnfilteredMatches || 0));
      } catch (err: any) {
        setMatches([]);
        setTotalUnfilteredMatches(0);
        setSearchError(err?.message || "Unable to complete mentorship search right now.");
      } finally {
        setSearching(false);
      }
    },
    [sortBy, roleFilter, expertiseFilter]
  );

  // Re-run search automatically when filters/sorting change after an active search
  useEffect(() => {
    if (hasSearched && selectedSkills.length > 0) {
      executeMatchSearch(selectedSkills, sortBy, roleFilter, expertiseFilter);
    }
  }, [sortBy, roleFilter, expertiseFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAddSkill = (rawName?: string, explicitLevel?: ExpertiseLevel) => {
    const cleanName = (rawName ?? skillInput).trim().replace(/\s+/g, " ");
    const chosenLevel = explicitLevel ?? skillLevelInput;
    setInputValidationError(null);

    if (!cleanName) {
      setInputValidationError("Please enter a skill or technology name.");
      return;
    }

    const exists = selectedSkills.some(
      (s) => s.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (exists) {
      setInputValidationError(`"${cleanName}" has already been added.`);
      return;
    }

    const nextSkill: RequestedSkill = {
      id: `${cleanName.toLowerCase()}-${Date.now()}`,
      name: cleanName,
      level: chosenLevel,
    };

    setSelectedSkills((prev) => [...prev, nextSkill]);
    if (rawName === undefined) {
      setSkillInput("");
    }
  };

  const handleUpdateSkillLevel = (id: string, level: ExpertiseLevel) => {
    setSelectedSkills((prev) => prev.map((s) => (s.id === id ? { ...s, level } : s)));
  };

  const handleRemoveSkill = (id: string) => {
    setSelectedSkills((prev) => prev.filter((s) => s.id !== id));
    setInputValidationError(null);
  };

  const handleResetFilters = () => {
    setSortBy("highest_match");
    setRoleFilter("all");
    setExpertiseFilter("all");
  };

  const handleConnect = async (targetUserId: string) => {
    if (connectingIds[targetUserId]) return;
    setConnectingIds((prev) => ({ ...prev, [targetUserId]: true }));

    try {
      const res = await fetch(`${API_BASE}/api/users/connect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ targetUserId }),
      });

      const data = await res.json();
      if (!res.ok) {
        const msg = String(data?.message || "Failed to send connection request.");
        // Reflect true server state if already connected/pending
        if (/already connected/i.test(msg)) {
          setMatches((prev) =>
            prev.map((m) => (m._id === targetUserId ? { ...m, connectionStatus: "connected" } : m))
          );
        } else if (/already sent you/i.test(msg)) {
          setMatches((prev) =>
            prev.map((m) =>
              m._id === targetUserId ? { ...m, connectionStatus: "pending_received" } : m
            )
          );
        } else if (/already sent/i.test(msg)) {
          setMatches((prev) =>
            prev.map((m) => (m._id === targetUserId ? { ...m, connectionStatus: "pending_sent" } : m))
          );
        }
        toast.error(msg);
        return;
      }

      setMatches((prev) =>
        prev.map((m) => (m._id === targetUserId ? { ...m, connectionStatus: "pending_sent" } : m))
      );
      toast.success("Connection request sent! The user will see it in their requests.");
    } catch (err) {
      console.error("Connection request error:", err);
      toast.error("Network error while sending connection request.");
    } finally {
      setConnectingIds((prev) => ({ ...prev, [targetUserId]: false }));
    }
  };

  const handleRespondToRequest = async (
    requestId: string,
    action: "accept" | "decline",
    fromUserId?: string
  ) => {
    setRespondingRequestId(requestId);
    try {
      const res = await fetch(`${API_BASE}/api/users/connection-request/${action}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ requestId }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.message || `Failed to ${action} request.`);
      }

      toast.success(
        action === "accept"
          ? "Connection request accepted! You can now message each other."
          : "Connection request declined."
      );

      await loadNetworkState();

      if (fromUserId) {
        setMatches((prev) =>
          prev.map((m) =>
            m._id === fromUserId
              ? { ...m, connectionStatus: action === "accept" ? "connected" : "none" }
              : m
          )
        );
      }
    } catch (err: any) {
      toast.error(err?.message || "Unable to update connection request.");
    } finally {
      setRespondingRequestId(null);
    }
  };

  const activeFiltersCount =
    (roleFilter !== "all" ? 1 : 0) + (expertiseFilter !== "all" ? 1 : 0);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Mentorship</h1>
          <p className="text-muted-foreground">
            Find students and verified alumni whose verified skills and proficiency match what you want to learn.
          </p>
        </div>
        <Button variant="outline" onClick={() => router.push("/dashboard/messages")} className="gap-2 self-start">
          <MessageCircle className="h-4 w-4" />
          Open Messages
        </Button>
      </div>

      {/* Live Overview Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-primary/10 p-2.5 rounded-lg">
              <Search className="h-4 w-4 text-primary" />
            </div>
            <div>
              <p className="text-2xl font-bold">{selectedSkills.length}</p>
              <p className="text-xs text-muted-foreground">Selected Skills</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-emerald-500/10 p-2.5 rounded-lg">
              <Award className="h-4 w-4 text-emerald-600" />
            </div>
            <div>
              <p className="text-2xl font-bold">{hasSearched ? matches.length : "—"}</p>
              <p className="text-xs text-muted-foreground">Matching Mentors</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-blue-500/10 p-2.5 rounded-lg">
              <Users className="h-4 w-4 text-blue-600" />
            </div>
            <div>
              <p className="text-2xl font-bold">{networkLoading ? "—" : connections.length}</p>
              <p className="text-xs text-muted-foreground">My Connections</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-amber-500/10 p-2.5 rounded-lg">
              <Clock className="h-4 w-4 text-amber-600" />
            </div>
            <div>
              <p className="text-2xl font-bold">{networkLoading ? "—" : incomingRequests.length}</p>
              <p className="text-xs text-muted-foreground">Pending Requests</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="find-mentors" className="space-y-6">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="find-mentors">Find Mentors</TabsTrigger>
          <TabsTrigger value="my-mentorships">
            My Connections ({connections.length})
          </TabsTrigger>
          <TabsTrigger value="mentor-requests" className="gap-1.5">
            <span>Mentor Requests</span>
            {incomingRequests.length > 0 && (
              <Badge variant="default" className="h-5 px-1.5 text-[11px]">
                {incomingRequests.length}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: DYNAMIC SKILL MATCHING & MENTOR PROFILES */}
        <TabsContent value="find-mentors" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Select Skills & Desired Expertise</CardTitle>
              <CardDescription>
                Add one or more skills or technologies and choose the minimum expertise level you need. Profiles with at least a 50% overall match appear below.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Input Row */}
              <div className="flex flex-col md:flex-row gap-3">
                <div className="flex-1">
                  <Label htmlFor="mentorship-skill-input" className="sr-only">
                    Skill or Technology
                  </Label>
                  <Input
                    id="mentorship-skill-input"
                    placeholder="Enter skill or technology"
                    value={skillInput}
                    onChange={(e) => {
                      setSkillInput(e.target.value);
                      if (inputValidationError) setInputValidationError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddSkill();
                      }
                    }}
                  />
                </div>

                <Select
                  value={skillLevelInput}
                  onValueChange={(val: ExpertiseLevel) => setSkillLevelInput(val)}
                >
                  <SelectTrigger className="w-full md:w-44" aria-label="Expertise level">
                    <SelectValue placeholder="Expertise" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Beginner">Beginner</SelectItem>
                    <SelectItem value="Intermediate">Intermediate</SelectItem>
                    <SelectItem value="Expert">Expert</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleAddSkill()}
                  className="gap-1.5"
                >
                  <Plus className="h-4 w-4" />
                  Add Skill
                </Button>
              </div>

              {/* Quick Suggestions */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>Quick add:</span>
                {QUICK_SUGGESTIONS.map((item) => {
                  const alreadyAdded = selectedSkills.some(
                    (s) => s.name.toLowerCase() === item.toLowerCase()
                  );
                  return (
                    <button
                      key={item}
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => handleAddSkill(item)}
                      className={`px-2.5 py-1 rounded-full border transition-colors ${
                        alreadyAdded
                          ? "opacity-45 cursor-not-allowed bg-muted"
                          : "hover:bg-primary/10 hover:border-primary/40"
                      }`}
                    >
                      + {item}
                    </button>
                  );
                })}
              </div>

              {inputValidationError && (
                <div className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{inputValidationError}</span>
                </div>
              )}

              {/* Selected Skills List */}
              {selectedSkills.length > 0 && (
                <div className="space-y-2 pt-2 border-t">
                  <Label className="text-xs uppercase tracking-wider text-muted-foreground">
                    Requested Skills ({selectedSkills.length})
                  </Label>
                  <div className="flex flex-wrap gap-2.5">
                    {selectedSkills.map((skill) => (
                      <div
                        key={skill.id}
                        className="flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-lg border bg-background shadow-sm"
                      >
                        <span className="text-sm font-medium">{skill.name}</span>
                        <Select
                          value={skill.level}
                          onValueChange={(val: ExpertiseLevel) =>
                            handleUpdateSkillLevel(skill.id, val)
                          }
                        >
                          <SelectTrigger className="h-7 w-[118px] text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Beginner">Beginner</SelectItem>
                            <SelectItem value="Intermediate">Intermediate</SelectItem>
                            <SelectItem value="Expert">Expert</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-rose-600"
                          onClick={() => handleRemoveSkill(skill.id)}
                          aria-label={`Remove ${skill.name}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <Button
                  type="button"
                  onClick={() => executeMatchSearch(selectedSkills)}
                  disabled={searching || selectedSkills.length === 0}
                  className="gap-2"
                >
                  {searching ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Searching Mentors...
                    </>
                  ) : (
                    <>
                      <Search className="h-4 w-4" />
                      Find Mentors
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Sorting & Filter Controls */}
          {hasSearched && (
            <Card>
              <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <SlidersHorizontal className="h-4 w-4 text-primary" />
                  <span>
                    Showing {matches.length} matching {matches.length === 1 ? "profile" : "profiles"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Sort:</span>
                    <Select
                      value={sortBy}
                      onValueChange={(val: "highest_match" | "highest_expertise") => setSortBy(val)}
                    >
                      <SelectTrigger className="w-44 h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="highest_match">Highest Match</SelectItem>
                        <SelectItem value="highest_expertise">Highest Expertise</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Role:</span>
                    <Select
                      value={roleFilter}
                      onValueChange={(val: "all" | "student" | "alumni") => setRoleFilter(val)}
                    >
                      <SelectTrigger className="w-36 h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Student & Alumni</SelectItem>
                        <SelectItem value="student">Student</SelectItem>
                        <SelectItem value="alumni">Alumni</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">Expertise:</span>
                    <Select
                      value={expertiseFilter}
                      onValueChange={(val: "all" | ExpertiseLevel) => setExpertiseFilter(val)}
                    >
                      <SelectTrigger className="w-36 h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Levels</SelectItem>
                        <SelectItem value="Beginner">Beginner</SelectItem>
                        <SelectItem value="Intermediate">Intermediate</SelectItem>
                        <SelectItem value="Expert">Expert</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {activeFiltersCount > 0 && (
                    <Button variant="ghost" size="sm" onClick={handleResetFilters} className="text-xs">
                      Reset Filters
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Error Banner */}
          {searchError && (
            <Card className="border-rose-200 bg-rose-50/70 dark:border-rose-900 dark:bg-rose-950/30">
              <CardContent className="p-4 flex items-center justify-between gap-3 text-rose-800 dark:text-rose-200 text-sm">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{searchError}</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => executeMatchSearch(selectedSkills)}
                >
                  Retry
                </Button>
              </CardContent>
            </Card>
          )}

          {/* States & Profile Cards */}
          {searching ? (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" />
              <p className="text-sm text-muted-foreground">
                Evaluating profile skills, aliases, stacks, and proficiency levels...
              </p>
            </div>
          ) : !hasSearched ? (
            <Card>
              <CardContent className="p-10 text-center space-y-2">
                <Sparkles className="h-10 w-10 text-primary/70 mx-auto" />
                <h3 className="text-lg font-semibold">Search for Mentors by Skill & Expertise</h3>
                <p className="text-sm text-muted-foreground max-w-lg mx-auto">
                  Add skills above (for example: React, SQL, MongoDB, DSA, or Python), pick your desired expertise levels, and click <strong>Find Mentors</strong>.
                </p>
              </CardContent>
            </Card>
          ) : matches.length === 0 ? (
            <Card>
              <CardContent className="p-10 text-center space-y-3">
                <Users className="h-10 w-10 text-muted-foreground mx-auto" />
                {totalUnfilteredMatches > 0 ? (
                  <>
                    <h3 className="text-lg font-semibold">No Profiles Match the Active Filters</h3>
                    <p className="text-sm text-muted-foreground max-w-md mx-auto">
                      {totalUnfilteredMatches} {totalUnfilteredMatches === 1 ? "profile meets" : "profiles meet"} the 50% match requirement, but none match your active role or expertise filter.
                    </p>
                    <Button variant="outline" onClick={handleResetFilters}>
                      Clear Role & Expertise Filters
                    </Button>
                  </>
                ) : (
                  <>
                    <h3 className="text-lg font-semibold">No Matching Mentors Found (50% Minimum)</h3>
                    <p className="text-sm text-muted-foreground max-w-md mx-auto">
                      No profiles currently satisfy at least a 50% skill match at your chosen expertise thresholds. Try adjusting skill expertise levels (e.g. Expert to Intermediate) or modifying your skills and searching again.
                    </p>
                  </>
                )}
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {matches.map((person) => {
                const isConnecting = Boolean(connectingIds[person._id]);
                const initials = getInitials(person.firstName, person.lastName, person.fullName);

                return (
                  <Card key={person._id} className="flex flex-col hover:shadow-md transition-shadow">
                    <CardContent className="p-6 flex-1 flex flex-col justify-between space-y-4">
                      <div className="space-y-4">
                        {/* Header: Avatar, Name, Institution, Role, Match % */}
                        <div className="flex items-start gap-3.5">
                          <Avatar className="h-14 w-14 border shrink-0">
                            <AvatarImage src={person.profileUrl || undefined} alt={person.fullName} />
                            <AvatarFallback className="bg-primary/10 text-primary font-semibold">
                              {initials}
                            </AvatarFallback>
                          </Avatar>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => router.push(`/dashboard/profile/${person._id}`)}
                                className="font-semibold text-base text-left hover:underline truncate"
                              >
                                {person.fullName}
                              </button>
                              <Badge className="bg-primary text-primary-foreground shrink-0 font-semibold">
                                Match: {person.matchPercentage}%
                              </Badge>
                            </div>

                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
                              <GraduationCap className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{person.universityName}</span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 mt-2">
                              <Badge variant="secondary" className="text-xs">
                                {person.roleLabel}
                              </Badge>
                              {person.graduationYear && (
                                <span className="text-xs text-muted-foreground">
                                  Class of {person.graduationYear}
                                </span>
                              )}
                            </div>

                            {(person.currentPosition || person.currentCompany) && (
                              <p className="text-xs text-muted-foreground mt-1 truncate">
                                {[person.currentPosition, person.currentCompany]
                                  .filter(Boolean)
                                  .join(" at ")}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Matched Skills & Proficiencies */}
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-muted-foreground">
                            Matched Skills ({person.matchedSkills.length}/{selectedSkills.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {person.matchedSkills.map((ms, idx) => (
                              <Badge
                                key={`${ms.canonicalSkill}-${idx}`}
                                variant="outline"
                                className={`text-xs font-normal ${expertiseBadgeTone(ms.expertiseBand)}`}
                              >
                                <span className="font-medium">{ms.canonicalSkill}</span>
                                <span className="mx-1 opacity-70">·</span>
                                <span>
                                  {ms.expertiseBand} ({ms.proficiency}%)
                                </span>
                                {ms.viaStack && (
                                  <span className="ml-1 opacity-75">via {ms.viaStack}</span>
                                )}
                              </Badge>
                            ))}
                          </div>
                        </div>

                        {/* Related / Broader Skills (Distinct from Confirmed Matches) */}
                        {person.relatedSkills.length > 0 && (
                          <div className="space-y-1 pt-1">
                            <p className="text-[11px] font-medium text-muted-foreground">
                              Related / Broader Skills
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {person.relatedSkills.map((rs, idx) => (
                                <Badge
                                  key={`${rs.canonicalProfileSkill}-${idx}`}
                                  variant="outline"
                                  className="text-[11px] font-normal bg-amber-50/70 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-800"
                                >
                                  {rs.profileSkill} ({rs.proficiency}%) · {rs.relation} for{" "}
                                  {rs.canonicalRequested}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Connection Status / Action */}
                      <div className="pt-3 border-t flex items-center gap-2">
                        {person.connectionStatus === "connected" ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled
                              className="flex-1 text-emerald-700 border-emerald-200 bg-emerald-50/80 dark:text-emerald-300 dark:border-emerald-800 dark:bg-emerald-950/40 opacity-100 gap-1.5"
                            >
                              <Check className="h-4 w-4" />
                              Connected
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => router.push("/dashboard/messages")}
                              className="gap-1.5"
                            >
                              <MessageCircle className="h-4 w-4" />
                              Message
                            </Button>
                          </>
                        ) : person.connectionStatus === "pending_sent" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled
                            className="w-full gap-1.5"
                          >
                            <Clock className="h-4 w-4" />
                            Request Pending
                          </Button>
                        ) : person.connectionStatus === "pending_received" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="default"
                            disabled={
                              !person.incomingRequestId ||
                              respondingRequestId === person.incomingRequestId
                            }
                            onClick={() =>
                              person.incomingRequestId &&
                              handleRespondToRequest(person.incomingRequestId, "accept", person._id)
                            }
                            className="w-full gap-1.5"
                          >
                            {respondingRequestId === person.incomingRequestId ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" />
                            )}
                            Accept Request
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleConnect(person._id)}
                            disabled={isConnecting}
                            className="w-full gap-1.5"
                          >
                            {isConnecting ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                Sending Request...
                              </>
                            ) : (
                              <>
                                <UserPlus className="h-4 w-4" />
                                Connect
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* TAB 2: MY CONNECTIONS (LIVE DB DATA -> LINKS TO EXISTING MESSAGES) */}
        <TabsContent value="my-mentorships" className="space-y-4">
          {networkLoading ? (
            <div className="py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary mx-auto" />
            </div>
          ) : connections.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center space-y-2">
                <Users className="h-10 w-10 text-muted-foreground mx-auto" />
                <h3 className="text-lg font-semibold">No Connections Yet</h3>
                <p className="text-sm text-muted-foreground max-w-md mx-auto">
                  Use the Find Mentors tab to search by skills and send connection requests. Once accepted, your connections appear here and in Messages.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {connections.map((conn) => {
                const name = `${conn.firstName || ""} ${conn.lastName || ""}`.trim() || "GradNet Member";
                return (
                  <Card key={conn._id}>
                    <CardContent className="p-5 flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <Avatar className="h-12 w-12 border shrink-0">
                          <AvatarImage src={conn.profileUrl || undefined} alt={name} />
                          <AvatarFallback className="bg-primary/10 text-primary font-semibold">
                            {getInitials(conn.firstName, conn.lastName, name)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 space-y-1">
                          <button
                            type="button"
                            onClick={() => router.push(`/dashboard/profile/${conn._id}`)}
                            className="font-semibold hover:underline truncate block text-left"
                          >
                            {name}
                          </button>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <Badge variant="secondary" className="text-[11px] capitalize">
                              {conn.role}
                            </Badge>
                            <span>{conn.universityName || "Institution Not Specified"}</span>
                          </div>
                          {Array.isArray(conn.skills) && conn.skills.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {conn.skills.slice(0, 4).map((sk, idx) => (
                                <Badge key={idx} variant="outline" className="text-[11px] font-normal">
                                  {sk.name} ({sk.level}%)
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <Button
                        size="sm"
                        onClick={() => router.push("/dashboard/messages")}
                        className="gap-1.5 shrink-0"
                      >
                        <MessageCircle className="h-4 w-4" />
                        Message
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* TAB 3: INCOMING CONNECTION REQUESTS (EXISTING DASHBOARD REQUEST INTEGRATION) */}
        <TabsContent value="mentor-requests" className="space-y-4">
          {networkLoading ? (
            <div className="py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary mx-auto" />
            </div>
          ) : incomingRequests.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center space-y-2">
                <Users className="h-10 w-10 text-muted-foreground mx-auto" />
                <h3 className="text-lg font-semibold">No Pending Requests</h3>
                <p className="text-sm text-muted-foreground">
                  Incoming mentorship and connection requests from students or alumni will appear here.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4">
              {incomingRequests.map((reqItem) => {
                const sender = reqItem.from;
                if (!sender) return null;
                const senderName =
                  `${sender.firstName || ""} ${sender.lastName || ""}`.trim() || "GradNet Member";
                const busy = respondingRequestId === reqItem._id;

                return (
                  <Card key={reqItem._id}>
                    <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <Avatar className="h-12 w-12 border shrink-0">
                          <AvatarImage src={sender.profileUrl || undefined} alt={senderName} />
                          <AvatarFallback className="bg-primary/10 text-primary font-semibold">
                            {getInitials(sender.firstName, sender.lastName, senderName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="space-y-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => router.push(`/dashboard/profile/${sender._id}`)}
                            className="font-semibold hover:underline truncate block text-left"
                          >
                            {senderName}
                          </button>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <Badge variant="secondary" className="text-[11px] capitalize">
                              {sender.role}
                            </Badge>
                            <span>{sender.universityName || "Institution Not Specified"}</span>
                          </div>
                          {Array.isArray(sender.skills) && sender.skills.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {sender.skills.slice(0, 4).map((sk, idx) => (
                                <Badge key={idx} variant="outline" className="text-[11px] font-normal">
                                  {sk.name} ({sk.level}%)
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            handleRespondToRequest(reqItem._id, "accept", sender._id)
                          }
                          className="gap-1.5"
                        >
                          {busy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          Accept
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            handleRespondToRequest(reqItem._id, "decline", sender._id)
                          }
                          className="gap-1.5 text-rose-600 hover:text-rose-700"
                        >
                          <XCircle className="h-4 w-4" />
                          Decline
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
