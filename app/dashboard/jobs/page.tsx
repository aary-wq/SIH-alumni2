"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  MapPin,
  Clock,
  DollarSign,
  Search,
  Briefcase,
  Plus,
  Building,
  Users,
  X,
  Trash2,
  Edit,
  CheckCircle2,
  Eye,
  Power,
} from "lucide-react";
import { useAuth } from "@/app/hooks/useAuth";

interface JobApplicant {
  user: {
    _id: string;
    firstName: string;
    lastName: string;
    email: string;
    role?: string;
    universityName?: string;
    skills?: Array<{ name: string; level: number }>;
  };
  appliedAt: string;
  status: string;
}

interface Job {
  _id: string;
  title: string;
  description: string;
  company: string;
  location: string;
  jobType: string;
  salaryRange?: {
    min: number;
    max: number;
    currency: string;
  };
  requiredSkills: Array<{
    name: string;
    level: number;
  }>;
  requirements?: string;
  responsibilities?: string;
  qualifications?: string;
  experienceLevel?: string;
  benefits?: string;
  applicationDeadline?: string;
  postedBy: {
    _id: string;
    firstName: string;
    lastName: string;
    role?: string;
    universityName?: string;
    currentCompany?: string;
    profileUrl?: string;
  };
  applicants: JobApplicant[];
  applicantsCount?: number;
  hasApplied?: boolean;
  canApply?: boolean;
  isOwner?: boolean;
  applicationStatus?: string | null;
  createdAt: string;
  isActive: boolean;
}

interface JobFormData {
  title: string;
  description: string;
  company: string;
  location: string;
  jobType: string;
  salaryMin: string;
  salaryMax: string;
  requiredSkills: Array<{ name: string; level: number }>;
  requirements: string;
  responsibilities: string;
  qualifications: string;
  experienceLevel: string;
  benefits: string;
  applicationDeadline: string;
}

const EMPTY_FORM: JobFormData = {
  title: "",
  description: "",
  company: "",
  location: "",
  jobType: "Full-time",
  salaryMin: "",
  salaryMax: "",
  requiredSkills: [],
  requirements: "",
  responsibilities: "",
  qualifications: "",
  experienceLevel: "",
  benefits: "",
  applicationDeadline: "",
};

const APPLICANT_STATUS_LABELS: Record<string, string> = {
  applied: "Applied",
  reviewed: "Shortlisted / Reviewed",
  interviewed: "Interviewing",
  hired: "Selected / Hired",
  rejected: "Rejected",
};

export default function JobsPage() {
  const authContext = useAuth();
  const user = (authContext as any)?.user;
  const currentUserId = user?._id || user?.id;
  const canPostJobs = user?.role === "alumni" || user?.role === "employer";

  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"all" | "mine">("all");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterType, setFilterType] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    show: boolean;
    jobId: string;
    jobTitle: string;
    applicationsCount: number;
  }>({ show: false, jobId: "", jobTitle: "", applicationsCount: 0 });

  const [formData, setFormData] = useState<JobFormData>(EMPTY_FORM);
  const [newSkill, setNewSkill] = useState({ name: "", level: 50 });

  const notifyCountsRefresh = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("gradnet:nav-counts-refresh"));
    }
  };

  const fetchJobs = useCallback(async () => {
    try {
      setLoading(true);
      const token = localStorage.getItem("token");
      if (!token) return;

      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: "10",
      });
      if (searchTerm) params.append("search", searchTerm);
      if (filterType) params.append("jobType", filterType);
      if (viewMode === "mine") params.append("mine", "true");

      const response = await fetch(`http://localhost:4000/api/users/jobs?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (response.ok) {
        const data = await response.json();
        setJobs(data.jobs || []);
        setTotalPages(data.totalPages || 1);
      }
    } catch (error) {
      console.error("Error fetching jobs:", error);
    } finally {
      setLoading(false);
    }
  }, [currentPage, searchTerm, filterType, viewMode]);

  useEffect(() => {
    if (user) {
      fetchJobs();
    }
  }, [user, fetchJobs]);

  const openCreateForm = () => {
    setEditingJobId(null);
    setFormData({
      ...EMPTY_FORM,
      company:
        user?.role === "employer"
          ? user?.currentCompany || user?.universityName || ""
          : "",
    });
    setShowCreateForm(true);
  };

  const openEditForm = (job: Job) => {
    setEditingJobId(job._id);
    setFormData({
      title: job.title || "",
      description: job.description || "",
      company: job.company || "",
      location: job.location || "",
      jobType: job.jobType || "Full-time",
      salaryMin: job.salaryRange?.min ? String(job.salaryRange.min) : "",
      salaryMax: job.salaryRange?.max ? String(job.salaryRange.max) : "",
      requiredSkills: Array.isArray(job.requiredSkills) ? job.requiredSkills : [],
      requirements: job.requirements || "",
      responsibilities: job.responsibilities || "",
      qualifications: job.qualifications || "",
      experienceLevel: job.experienceLevel || "",
      benefits: job.benefits || "",
      applicationDeadline: job.applicationDeadline
        ? new Date(job.applicationDeadline).toISOString().slice(0, 10)
        : "",
    });
    setShowCreateForm(true);
    setSelectedJob(null);
  };

  const handleSaveJob = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const token = localStorage.getItem("token");
      const trimmedPendingSkill = newSkill.name.trim();
      const pendingLevel = Number.isFinite(Number(newSkill.level))
        ? Math.min(100, Math.max(0, Number(newSkill.level)))
        : 50;
      const mergedSkills = trimmedPendingSkill
        ? [
            ...formData.requiredSkills,
            ...(formData.requiredSkills.some(
              (s) => s.name.trim().toLowerCase() === trimmedPendingSkill.toLowerCase()
            )
              ? []
              : [{ name: trimmedPendingSkill, level: pendingLevel }]),
          ]
        : formData.requiredSkills;

      const jobData = {
        ...formData,
        requiredSkills: mergedSkills,
        salaryRange:
          formData.salaryMin && formData.salaryMax
            ? {
                min: parseInt(formData.salaryMin, 10),
                max: parseInt(formData.salaryMax, 10),
                currency: "USD",
              }
            : undefined,
        applicationDeadline: formData.applicationDeadline || undefined,
      };

      const url = editingJobId
        ? `http://localhost:4000/api/users/jobs/${editingJobId}`
        : "http://localhost:4000/api/users/jobs";
      const method = editingJobId ? "PUT" : "POST";

      const response = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(jobData),
      });

      if (response.ok) {
        alert(editingJobId ? "Job updated successfully!" : "Job posted successfully!");
        setShowCreateForm(false);
        setEditingJobId(null);
        setFormData(EMPTY_FORM);
        setNewSkill({ name: "", level: 50 });
        await fetchJobs();
        notifyCountsRefresh();
      } else {
        const error = await response.json().catch(() => null);
        alert(error?.message || "Failed to save job");
      }
    } catch (error) {
      console.error("Error saving job:", error);
      alert("Failed to save job");
    }
  };

  const handleViewDetails = async (job: Job) => {
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`http://localhost:4000/api/users/jobs/${job._id}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (res.ok) {
        const detail = await res.json();
        setSelectedJob(detail);
      } else {
        const err = await res.json().catch(() => null);
        alert(err?.message || "Unable to load job details");
      }
    } catch (error) {
      console.error("Error fetching job details:", error);
      setSelectedJob(job);
    }
  };

  const handleApplyJob = async (jobId: string) => {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(`http://localhost:4000/api/users/jobs/${jobId}/apply`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.ok) {
        alert("Application submitted successfully!");
        await fetchJobs();
        notifyCountsRefresh();
        if (selectedJob && selectedJob._id === jobId) {
          handleViewDetails(selectedJob);
        }
      } else {
        const error = await response.json().catch(() => null);
        alert(error?.message || "Failed to apply");
      }
    } catch (error) {
      console.error("Error applying for job:", error);
      alert("Failed to apply for job");
    }
  };

  const handleToggleJobStatus = async (job: Job) => {
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`http://localhost:4000/api/users/jobs/${job._id}/status`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isActive: !job.isActive }),
      });
      if (res.ok) {
        await fetchJobs();
        if (selectedJob && selectedJob._id === job._id) {
          setSelectedJob((prev) => (prev ? { ...prev, isActive: !job.isActive } : null));
        }
      } else {
        const err = await res.json().catch(() => null);
        alert(err?.message || "Failed to update job status");
      }
    } catch (error) {
      console.error("Error toggling job status:", error);
    }
  };

  const handleUpdateApplicantStatus = async (jobId: string, applicantId: string, status: string) => {
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(
        `http://localhost:4000/api/users/jobs/${jobId}/applicants/${applicantId}/status`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status }),
        }
      );
      if (res.ok) {
        if (selectedJob) {
          handleViewDetails(selectedJob);
        }
        fetchJobs();
      } else {
        const err = await res.json().catch(() => null);
        alert(err?.message || "Failed to update applicant status");
      }
    } catch (error) {
      console.error("Error updating applicant status:", error);
    }
  };

  const handleDeleteJob = async (jobId: string, forceDelete = false) => {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(`http://localhost:4000/api/users/jobs/${jobId}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ forceDelete }),
      });

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (response.ok) {
        alert("Job deleted successfully!");
        setDeleteConfirm({ show: false, jobId: "", jobTitle: "", applicationsCount: 0 });
        if (selectedJob?._id === jobId) setSelectedJob(null);
        await fetchJobs();
        notifyCountsRefresh();
      } else if (data && data.requiresConfirmation) {
        setDeleteConfirm({
          show: true,
          jobId,
          jobTitle: data.jobTitle || "this job",
          applicationsCount: data.applicationsCount || 0,
        });
      } else {
        alert((data && data.message) || "Failed to delete job");
      }
    } catch (error) {
      console.error("Error deleting job:", error);
      alert("Failed to delete job");
    }
  };

  const addSkill = () => {
    if (newSkill.name.trim()) {
      setFormData((prev) => ({
        ...prev,
        requiredSkills: [...prev.requiredSkills, { name: newSkill.name.trim(), level: newSkill.level }],
      }));
      setNewSkill({ name: "", level: 50 });
    }
  };

  const removeSkill = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      requiredSkills: prev.requiredSkills.filter((_, i) => i !== index),
    }));
  };

  const formatSalary = (job: Job) => {
    if (job.salaryRange && (job.salaryRange.min || job.salaryRange.max)) {
      return `$${Number(job.salaryRange.min || 0).toLocaleString()} - $${Number(job.salaryRange.max || 0).toLocaleString()}`;
    }
    return "Salary not specified";
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays <= 0) return "Today";
    if (diffDays === 1) return "1 day ago";
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} week(s) ago`;
    return `${Math.floor(diffDays / 30)} month(s) ago`;
  };

  const canUserApplyToJob = (job: Job) => {
    if (typeof job.canApply === "boolean") return job.canApply;
    const isOwner = String(job.postedBy?._id) === String(currentUserId);
    if (!job.isActive || isOwner || job.hasApplied) return false;
    if (user?.role === "student") return true;
    if (user?.role === "alumni") return job.postedBy?.role === "employer";
    return false;
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Jobs</h1>
          <p className="text-muted-foreground mt-1">
            {user?.role === "employer"
              ? "Post job openings, manage applicants, and explore platform opportunities"
              : user?.role === "alumni"
              ? "Post alumni referrals, explore institutional & employer jobs, and apply to employer roles"
              : "Discover relevant employer and alumni job opportunities"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search jobs..."
              className="pl-10 w-60"
              value={searchTerm}
              onChange={(e) => {
                setCurrentPage(1);
                setSearchTerm(e.target.value);
              }}
            />
          </div>
          <select
            className="px-3 py-2 border rounded-md bg-background text-sm"
            value={filterType}
            onChange={(e) => {
              setCurrentPage(1);
              setFilterType(e.target.value);
            }}
          >
            <option value="">All Types</option>
            <option value="Full-time">Full-time</option>
            <option value="Part-time">Part-time</option>
            <option value="Contract">Contract</option>
            <option value="Internship">Internship</option>
            <option value="Freelance">Freelance</option>
          </select>
          {canPostJobs && (
            <Button onClick={openCreateForm}>
              <Plus className="h-4 w-4 mr-2" />
              Post Job
            </Button>
          )}
        </div>
      </div>

      {/* View Mode Filter for Employers & Alumni */}
      {canPostJobs && (
        <div className="flex items-center gap-2">
          <Button
            variant={viewMode === "all" ? "default" : "outline"}
            size="sm"
            onClick={() => {
              setCurrentPage(1);
              setViewMode("all");
            }}
          >
            All Available Jobs
          </Button>
          <Button
            variant={viewMode === "mine" ? "default" : "outline"}
            size="sm"
            onClick={() => {
              setCurrentPage(1);
              setViewMode("mine");
            }}
          >
            My Posted Jobs
          </Button>
        </div>
      )}

      {/* Create / Edit Job Form (Alumni & Employer) */}
      {showCreateForm && canPostJobs && (
        <Card className="border-primary/20">
          <CardContent className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold">
                {editingJobId ? "Edit Job Posting" : "Post a New Job"}
              </h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowCreateForm(false);
                  setEditingJobId(null);
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <form onSubmit={handleSaveJob} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Job Title*</label>
                  <Input
                    required
                    value={formData.title}
                    onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="e.g. Software Developer"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">Company*</label>
                  <Input
                    required
                    value={formData.company}
                    onChange={(e) => setFormData((prev) => ({ ...prev, company: e.target.value }))}
                    placeholder="e.g. Acme Technologies"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Location*</label>
                  <Input
                    required
                    value={formData.location}
                    onChange={(e) => setFormData((prev) => ({ ...prev, location: e.target.value }))}
                    placeholder="e.g. Pune / Remote"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">Job Type*</label>
                  <select
                    required
                    className="w-full px-3 py-2 border rounded-md bg-background text-sm"
                    value={formData.jobType}
                    onChange={(e) => setFormData((prev) => ({ ...prev, jobType: e.target.value }))}
                  >
                    <option value="Full-time">Full-time</option>
                    <option value="Part-time">Part-time</option>
                    <option value="Contract">Contract</option>
                    <option value="Internship">Internship</option>
                    <option value="Freelance">Freelance</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">Experience</label>
                  <Input
                    value={formData.experienceLevel}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, experienceLevel: e.target.value }))
                    }
                    placeholder="e.g. 0-2 years / Fresher"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">Application Deadline</label>
                  <Input
                    type="date"
                    value={formData.applicationDeadline}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, applicationDeadline: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Salary Range (USD)</label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      placeholder="Min"
                      value={formData.salaryMin}
                      onChange={(e) =>
                        setFormData((prev) => ({ ...prev, salaryMin: e.target.value }))
                      }
                    />
                    <span>-</span>
                    <Input
                      type="number"
                      placeholder="Max"
                      value={formData.salaryMax}
                      onChange={(e) =>
                        setFormData((prev) => ({ ...prev, salaryMax: e.target.value }))
                      }
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Description*</label>
                <Textarea
                  required
                  rows={3}
                  value={formData.description}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, description: e.target.value }))
                  }
                  placeholder="Describe the role overview and company context..."
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Responsibilities</label>
                  <Textarea
                    rows={3}
                    value={formData.responsibilities}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, responsibilities: e.target.value }))
                    }
                    placeholder="Key day-to-day responsibilities..."
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">Qualifications &amp; Requirements</label>
                  <Textarea
                    rows={3}
                    value={formData.qualifications || formData.requirements}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        qualifications: e.target.value,
                        requirements: e.target.value,
                      }))
                    }
                    placeholder="Degrees, certifications, and essential qualifications..."
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Required Skills</label>
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Input
                      placeholder="Skill name (e.g. React, SQL, Java)"
                      value={newSkill.name}
                      onChange={(e) =>
                        setNewSkill((prev) => ({ ...prev, name: e.target.value }))
                      }
                      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addSkill())}
                    />
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      placeholder="Level (0-100)"
                      className="w-32"
                      value={newSkill.level}
                      onChange={(e) =>
                        setNewSkill((prev) => ({ ...prev, level: parseInt(e.target.value, 10) || 0 }))
                      }
                    />
                    <Button type="button" onClick={addSkill} size="sm">
                      Add
                    </Button>
                  </div>

                  {formData.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {formData.requiredSkills.map((skill, index) => (
                        <Badge key={index} variant="secondary" className="flex items-center gap-1">
                          {skill.name} ({skill.level})
                          <X
                            className="h-3 w-3 cursor-pointer"
                            onClick={() => removeSkill(index)}
                          />
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Benefits</label>
                <Textarea
                  rows={2}
                  value={formData.benefits}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, benefits: e.target.value }))
                  }
                  placeholder="Health insurance, remote flexibility, learning stipend..."
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowCreateForm(false);
                    setEditingJobId(null);
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit">{editingJobId ? "Save Changes" : "Publish Job"}</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Jobs List */}
      {loading ? (
        <div className="text-center py-8">Loading jobs...</div>
      ) : jobs.length === 0 ? (
        <div className="text-center py-8">
          <Briefcase className="h-12 w-12 mx-auto mb-4 opacity-50" />
          <p className="text-muted-foreground">No jobs found</p>
        </div>
      ) : (
        <div className="space-y-4">
          {jobs.map((job) => {
            const isOwner = Boolean(job.isOwner || String(job.postedBy?._id) === String(currentUserId));
            const eligibleToApply = canUserApplyToJob(job);
            const applicantsCount =
              typeof job.applicantsCount === "number"
                ? job.applicantsCount
                : job.applicants?.length || 0;
            const posterRole = job.postedBy?.role || "alumni";

            return (
              <Card
                key={job._id}
                className="border border-gray-200 dark:border-gray-700 hover:shadow-md transition-shadow"
              >
                <CardContent className="p-6">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="flex items-start gap-4 flex-1">
                      <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                        <Building className="h-6 w-6 text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-semibold text-lg mb-0.5">{job.title}</h3>
                              <Badge variant="outline" className="text-xs capitalize">
                                {posterRole === "employer" ? "Employer Posting" : "Alumni Referral"}
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground mb-2">{job.company}</p>
                          </div>
                          <Badge variant={job.isActive ? "default" : "secondary"}>
                            {job.isActive ? "Active" : "Closed"}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 mb-3 text-sm text-muted-foreground">
                          <div className="flex items-center gap-1">
                            <MapPin className="h-4 w-4" />
                            <span>{job.location}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <Briefcase className="h-4 w-4" />
                            <span>{job.jobType}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <DollarSign className="h-4 w-4" />
                            <span>{formatSalary(job)}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <Clock className="h-4 w-4" />
                            <span>{formatDate(job.createdAt)}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <Users className="h-4 w-4" />
                            <span>{applicantsCount} applicants</span>
                          </div>
                        </div>

                        <p className="text-sm text-muted-foreground mb-3 line-clamp-2">
                          {job.description}
                        </p>

                        {job.requiredSkills?.length > 0 && (
                          <div className="flex flex-wrap gap-1 mb-3">
                            {job.requiredSkills.slice(0, 5).map((skill, index) => (
                              <Badge key={index} variant="outline" className="text-xs">
                                {skill.name}
                              </Badge>
                            ))}
                            {job.requiredSkills.length > 5 && (
                              <Badge variant="outline" className="text-xs">
                                +{job.requiredSkills.length - 5} more
                              </Badge>
                            )}
                          </div>
                        )}

                        <div className="text-xs text-muted-foreground">
                          Posted by {job.postedBy?.firstName} {job.postedBy?.lastName} (
                          {posterRole === "employer"
                            ? "Employer"
                            : `Alumni · ${job.postedBy?.universityName || ""}`}
                          )
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleViewDetails(job)}
                        className="gap-1.5"
                      >
                        <Eye className="h-4 w-4" />
                        View Details
                      </Button>

                      {isOwner && (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditForm(job)}
                            className="gap-1"
                          >
                            <Edit className="h-4 w-4" />
                            Edit
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleToggleJobStatus(job)}
                            title={job.isActive ? "Close Job" : "Reopen Job"}
                          >
                            <Power className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleDeleteJob(job._id)}
                            className="border-red-300 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </>
                      )}

                      {job.hasApplied ? (
                        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 gap-1">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Applied ({APPLICANT_STATUS_LABELS[job.applicationStatus || "applied"] || job.applicationStatus})
                        </Badge>
                      ) : eligibleToApply ? (
                        <Button
                          size="sm"
                          onClick={() => handleApplyJob(job._id)}
                          className="bg-primary hover:bg-primary/90"
                        >
                          Apply Now
                        </Button>
                      ) : (
                        user?.role === "alumni" &&
                        posterRole === "alumni" &&
                        !isOwner && (
                          <Badge variant="secondary" className="text-xs">
                            Students Only
                          </Badge>
                        )
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}

          {totalPages > 1 && (
            <div className="flex justify-center gap-2 mt-6">
              <Button
                variant="outline"
                onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
              >
                Previous
              </Button>
              <span className="px-4 py-2 text-sm">
                Page {currentPage} of {totalPages}
              </span>
              <Button
                variant="outline"
                onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Job Details & Applicant Management Modal */}
      {selectedJob && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-background border rounded-xl p-6 max-w-2xl w-full max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">{selectedJob.title}</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedJob.company} · {selectedJob.location} · {selectedJob.jobType}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setSelectedJob(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <p className="font-semibold">Description</p>
                <p className="text-muted-foreground whitespace-pre-line">{selectedJob.description}</p>
              </div>
              {selectedJob.responsibilities && (
                <div>
                  <p className="font-semibold">Responsibilities</p>
                  <p className="text-muted-foreground whitespace-pre-line">
                    {selectedJob.responsibilities}
                  </p>
                </div>
              )}
              {(selectedJob.qualifications || selectedJob.requirements) && (
                <div>
                  <p className="font-semibold">Qualifications &amp; Requirements</p>
                  <p className="text-muted-foreground whitespace-pre-line">
                    {selectedJob.qualifications || selectedJob.requirements}
                  </p>
                </div>
              )}
              {selectedJob.experienceLevel && (
                <div>
                  <p className="font-semibold">Experience</p>
                  <p className="text-muted-foreground">{selectedJob.experienceLevel}</p>
                </div>
              )}
              {selectedJob.benefits && (
                <div>
                  <p className="font-semibold">Benefits</p>
                  <p className="text-muted-foreground">{selectedJob.benefits}</p>
                </div>
              )}
            </div>

            {/* Owner Applicant Management */}
            {Boolean(selectedJob.isOwner || String(selectedJob.postedBy?._id) === String(currentUserId)) && (
              <div className="border-t pt-4 space-y-3">
                <h3 className="font-semibold text-sm">
                  Applicants ({selectedJob.applicants?.length || 0})
                </h3>
                {!selectedJob.applicants || selectedJob.applicants.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No applications received yet.</p>
                ) : (
                  <div className="space-y-2">
                    {selectedJob.applicants.map((app, idx) => (
                      <div
                        key={idx}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border text-xs"
                      >
                        <div>
                          <p className="font-semibold text-sm">
                            {app.user?.firstName} {app.user?.lastName} ({app.user?.role || "applicant"})
                          </p>
                          <p className="text-muted-foreground">{app.user?.email}</p>
                        </div>
                        <select
                          className="border rounded px-2 py-1 bg-background text-xs"
                          value={app.status || "applied"}
                          onChange={(e) =>
                            handleUpdateApplicantStatus(
                              selectedJob._id,
                              app.user?._id,
                              e.target.value
                            )
                          }
                        >
                          {Object.entries(APPLICANT_STATUS_LABELS).map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t">
              {canUserApplyToJob(selectedJob) && (
                <Button onClick={() => handleApplyJob(selectedJob._id)}>Apply Now</Button>
              )}
              <Button variant="outline" onClick={() => setSelectedJob(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm.show && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-background border rounded-lg p-6 max-w-md w-full mx-4">
            <h3 className="text-lg font-semibold mb-4">Confirm Job Deletion</h3>
            <p className="text-muted-foreground mb-4">
              Are you sure you want to delete &ldquo;{deleteConfirm.jobTitle}&rdquo;?
              {deleteConfirm.applicationsCount > 0 && (
                <span className="block mt-2 text-orange-600 font-medium">
                  Warning: This job has {deleteConfirm.applicationsCount} applications that will be lost.
                </span>
              )}
            </p>
            <div className="flex gap-3 justify-end">
              <Button
                variant="outline"
                onClick={() =>
                  setDeleteConfirm({ show: false, jobId: "", jobTitle: "", applicationsCount: 0 })
                }
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => handleDeleteJob(deleteConfirm.jobId, true)}
              >
                Delete Job
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
