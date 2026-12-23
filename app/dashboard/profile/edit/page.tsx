"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../../hooks/useAuth";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Notification } from "@/components/ui/notification";
import {
  Save,
  Camera,
  FileText,
  Eye,
  Plus,
  Trash2,
  Building,
  MapPin,
  Briefcase,
  Award,
  Phone,
  Mail,
  Globe,
  ArrowLeft,
} from "lucide-react";

interface ExperienceItem {
  id: number;
  title: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  description: string;
  skills: string[];
}

interface EducationItem {
  id: number;
  institution: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  grade: string;
  description: string;
}

interface SkillItem {
  id: number;
  name: string;
  level: number;
}

interface AwardItem {
  id: number;
  title: string;
  organization: string;
  date: string;
  description: string;
}

function mapUserToBasic(u: any) {
  return {
    firstName: u?.firstName || "",
    lastName: u?.lastName || "",
    email: u?.email || "",
    contactNumber: u?.contactNumber || "",
    universityName: u?.universityName || "",
    graduationYear: u?.graduationYear ? String(u.graduationYear) : "",
    newPassword: "",
    profileUrl: null as File | null,
    documentLink: null as File | null,
    about: u?.about || "",
    website: u?.website || "",
    location: u?.location || "",
    currentPosition: u?.currentPosition || "",
    currentCompany: u?.currentCompany || "",
    openToWork: Boolean(u?.openToWork),
  };
}

function mapUserToExperience(u: any): ExperienceItem[] {
  if (!Array.isArray(u?.experience)) return [];
  return u.experience.map((exp: any, idx: number) => ({
    id: exp?.id || idx + 1,
    title: exp?.title || "",
    company: exp?.company || "",
    location: exp?.location || "",
    startDate: exp?.startDate || "",
    endDate: exp?.endDate || "",
    current: Boolean(exp?.current),
    description: exp?.description || "",
    skills: Array.isArray(exp?.skills) ? exp.skills : [],
  }));
}

function mapUserToEducation(u: any): EducationItem[] {
  if (!Array.isArray(u?.education)) return [];
  return u.education.map((edu: any, idx: number) => ({
    id: edu?.id || idx + 1,
    institution: edu?.institution || "",
    degree: edu?.degree || "",
    field: edu?.field || "",
    startDate: edu?.startDate || "",
    endDate: edu?.endDate || "",
    grade: edu?.grade || "",
    description: edu?.description || "",
  }));
}

function mapUserToSkills(u: any): SkillItem[] {
  if (!Array.isArray(u?.skills)) return [];
  return u.skills.map((skill: any, idx: number) => ({
    id: skill?.id || idx + 1,
    name: skill?.name || "",
    level: typeof skill?.level === "number" ? skill.level : 50,
  }));
}

function mapUserToAwards(u: any): AwardItem[] {
  if (!Array.isArray(u?.awards)) return [];
  return u.awards.map((award: any, idx: number) => ({
    id: award?.id || idx + 1,
    title: award?.title || "",
    organization: award?.organization || award?.issuer || "",
    date: award?.date || "",
    description: award?.description || "",
  }));
}

function buildComparableSnapshot(
  basic: ReturnType<typeof mapUserToBasic>,
  experience: ExperienceItem[],
  education: EducationItem[],
  skills: SkillItem[],
  awards: AwardItem[]
) {
  return JSON.stringify({
    basic: {
      firstName: basic.firstName.trim(),
      lastName: basic.lastName.trim(),
      email: basic.email.trim(),
      contactNumber: basic.contactNumber.trim(),
      universityName: basic.universityName.trim(),
      graduationYear: String(basic.graduationYear || "").trim(),
      about: basic.about.trim(),
      website: basic.website.trim(),
      location: basic.location.trim(),
      currentPosition: basic.currentPosition.trim(),
      currentCompany: basic.currentCompany.trim(),
      openToWork: Boolean(basic.openToWork),
    },
    experience: experience.map((e) => ({
      title: e.title.trim(),
      company: e.company.trim(),
      location: e.location.trim(),
      startDate: e.startDate || "",
      endDate: e.current ? "" : e.endDate || "",
      current: Boolean(e.current),
      description: e.description.trim(),
      skills: (e.skills || []).map((s) => s.trim()).filter(Boolean),
    })),
    education: education.map((ed) => ({
      institution: ed.institution.trim(),
      degree: ed.degree.trim(),
      field: ed.field.trim(),
      startDate: String(ed.startDate || "").trim(),
      endDate: String(ed.endDate || "").trim(),
      grade: ed.grade.trim(),
      description: ed.description.trim(),
    })),
    skills: skills.map((s) => ({
      name: s.name.trim(),
      level: Number(s.level ?? 50),
    })),
    awards: awards.map((a) => ({
      title: a.title.trim(),
      organization: a.organization.trim(),
      date: a.date || "",
      description: a.description.trim(),
    })),
  });
}

export default function EditProfilePage() {
  const router = useRouter();
  const authContext = useAuth() as any;
  const user = authContext?.user;
  const loading = authContext?.loading;
  const editProfile = authContext?.editProfile;

  const [activeTab, setActiveTab] = useState("basic");
  const [notification, setNotification] = useState({
    show: false,
    type: "info" as "success" | "error" | "info",
    message: "",
  });
  const [isSaving, setIsSaving] = useState(false);

  const [basicData, setBasicData] = useState(() => mapUserToBasic(user));
  const [experienceData, setExperienceData] = useState<ExperienceItem[]>(() =>
    mapUserToExperience(user)
  );
  const [educationData, setEducationData] = useState<EducationItem[]>(() =>
    mapUserToEducation(user)
  );
  const [skillsData, setSkillsData] = useState<SkillItem[]>(() =>
    mapUserToSkills(user)
  );
  const [awardsData, setAwardsData] = useState<AwardItem[]>(() =>
    mapUserToAwards(user)
  );
  const [previewImage, setPreviewImage] = useState("");
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    buildComparableSnapshot(
      mapUserToBasic(user),
      mapUserToExperience(user),
      mapUserToEducation(user),
      mapUserToSkills(user),
      mapUserToAwards(user)
    )
  );
  const hydratedUserIdRef = useRef<string | null>(null);

  // Read optional ?tab= query parameter on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const tabParam = new URLSearchParams(window.location.search).get("tab");
      if (
        tabParam &&
        ["basic", "experience", "education", "skills", "awards"].includes(tabParam)
      ) {
        setActiveTab(tabParam);
      }
    }
  }, []);

  // Redirect to login only once auth loading finishes and user is absent
  useEffect(() => {
    if (!loading && !user) {
      router.push("/auth/login");
    }
  }, [loading, user, router]);

  // Hydrate form state from user whenever user loads or updates from backend
  useEffect(() => {
    if (!user) return;
    const uid = String(user._id || user.id || user.email || "loaded");
    const nextBasic = mapUserToBasic(user);
    const nextExp = mapUserToExperience(user);
    const nextEdu = mapUserToEducation(user);
    const nextSkills = mapUserToSkills(user);
    const nextAwards = mapUserToAwards(user);
    const nextSnapshot = buildComparableSnapshot(
      nextBasic,
      nextExp,
      nextEdu,
      nextSkills,
      nextAwards
    );

    // Sync whenever user first loads or when the persisted server state changes
    if (hydratedUserIdRef.current !== uid || nextSnapshot !== savedSnapshot) {
      hydratedUserIdRef.current = uid;
      setBasicData(nextBasic);
      setExperienceData(nextExp);
      setEducationData(nextEdu);
      setSkillsData(nextSkills);
      setAwardsData(nextAwards);
      setSavedSnapshot(nextSnapshot);
      setPreviewImage(
        user.profileUrl && user.profileUrl !== ""
          ? user.profileUrl.startsWith("/api/")
            ? `http://localhost:4000${user.profileUrl}`
            : user.profileUrl
          : ""
      );
    }
  }, [user, savedSnapshot]);

  // Compute completeness and whether current valid state differs from saved state
  const validation = useMemo(() => {
    const incompleteExperience = experienceData.some(
      (exp) => !exp.title.trim() || !exp.company.trim()
    );
    const incompleteEducation = educationData.some(
      (edu) => !edu.institution.trim() || !edu.degree.trim()
    );
    const incompleteSkills = skillsData.some((skill) => !skill.name.trim());
    const incompleteAwards = awardsData.some(
      (award) => !award.title.trim() || !award.organization.trim()
    );

    const hasIncompleteItems =
      incompleteExperience ||
      incompleteEducation ||
      incompleteSkills ||
      incompleteAwards;

    const basicValid =
      Boolean(basicData.firstName.trim()) &&
      Boolean(basicData.lastName.trim()) &&
      Boolean(basicData.email.trim()) &&
      Boolean(basicData.contactNumber.trim()) &&
      (!basicData.newPassword || basicData.newPassword.length >= 5);

    const currentSnapshot = buildComparableSnapshot(
      basicData,
      experienceData,
      educationData,
      skillsData,
      awardsData
    );

    const hasChanges =
      currentSnapshot !== savedSnapshot ||
      Boolean(basicData.newPassword) ||
      Boolean(basicData.profileUrl) ||
      Boolean(basicData.documentLink);

    return {
      incompleteExperience,
      incompleteEducation,
      incompleteSkills,
      incompleteAwards,
      hasIncompleteItems,
      basicValid,
      hasChanges,
      canSave: hasChanges && !hasIncompleteItems && basicValid && !isSaving,
    };
  }, [
    basicData,
    experienceData,
    educationData,
    skillsData,
    awardsData,
    savedSnapshot,
    isSaving,
  ]);

  // Warn before leaving if there are unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (validation.hasChanges) {
        e.preventDefault();
        e.returnValue = "";
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [validation.hasChanges]);

  if (loading || !user) {
    return <div className="p-6 text-center text-gray-500">Loading...</div>;
  }

  const showNotification = (type: "success" | "error" | "info", message: string) => {
    setNotification({ show: true, type, message });
  };

  const handleViewDocument = async (documentUrl: string) => {
    try {
      const fullUrl = documentUrl.startsWith("/api/")
        ? `http://localhost:4000${documentUrl}`
        : documentUrl;
      const newWindow = window.open(fullUrl, "_blank");
      if (!newWindow) {
        showNotification("error", "Popup blocked. Please allow popups for this site.");
        return;
      }
      showNotification("success", "Document opened in new tab");
    } catch (error) {
      console.error("Error opening document:", error);
      showNotification("error", "Error opening document. Please contact support if this issue persists.");
    }
  };

  const handleBasicChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value, files } = e.target as any;

    if (files) {
      const file = files[0];
      if (!file) return;
      setBasicData((prev) => ({ ...prev, [name]: file }));
      if (name === "profileUrl") {
        setPreviewImage(URL.createObjectURL(file));
      }
    } else {
      setBasicData((prev) => ({ ...prev, [name]: value }));
    }
  };

  // Experience handlers
  const addExperience = () => {
    const newExp: ExperienceItem = {
      id: Date.now(),
      title: "",
      company: "",
      location: "",
      startDate: "",
      endDate: "",
      current: false,
      description: "",
      skills: [],
    };
    setExperienceData((prev) => [...prev, newExp]);
  };

  const updateExperience = (id: number, field: string, value: any) => {
    setExperienceData((prev) =>
      prev.map((exp) => (exp.id === id ? { ...exp, [field]: value } : exp))
    );
  };

  const removeExperience = (id: number) => {
    setExperienceData((prev) => prev.filter((exp) => exp.id !== id));
  };

  // Education handlers
  const addEducation = () => {
    const newEdu: EducationItem = {
      id: Date.now(),
      institution: "",
      degree: "",
      field: "",
      startDate: "",
      endDate: "",
      grade: "",
      description: "",
    };
    setEducationData((prev) => [...prev, newEdu]);
  };

  const updateEducation = (id: number, field: string, value: any) => {
    setEducationData((prev) =>
      prev.map((edu) => (edu.id === id ? { ...edu, [field]: value } : edu))
    );
  };

  const removeEducation = (id: number) => {
    setEducationData((prev) => prev.filter((edu) => edu.id !== id));
  };

  // Skills handlers
  const addSkill = () => {
    const newSkill: SkillItem = {
      id: Date.now(),
      name: "",
      level: 50,
    };
    setSkillsData((prev) => [...prev, newSkill]);
  };

  const updateSkill = (id: number, field: string, value: any) => {
    setSkillsData((prev) =>
      prev.map((skill) => (skill.id === id ? { ...skill, [field]: value } : skill))
    );
  };

  const removeSkill = (id: number) => {
    setSkillsData((prev) => prev.filter((skill) => skill.id !== id));
  };

  // Awards handlers
  const addAward = () => {
    const newAward: AwardItem = {
      id: Date.now(),
      title: "",
      organization: "",
      date: "",
      description: "",
    };
    setAwardsData((prev) => [...prev, newAward]);
  };

  const updateAward = (id: number, field: string, value: any) => {
    setAwardsData((prev) =>
      prev.map((award) => (award.id === id ? { ...award, [field]: value } : award))
    );
  };

  const removeAward = (id: number) => {
    setAwardsData((prev) => prev.filter((award) => award.id !== id));
  };

  // Main submit handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!basicData.contactNumber.trim()) {
      showNotification("error", "Contact number cannot be empty");
      return;
    }

    if (basicData.newPassword && basicData.newPassword.length < 5) {
      showNotification("error", "Password should be at least 5 characters");
      return;
    }

    if (validation.hasIncompleteItems) {
      showNotification("error", "Please fill required fields on all added items or remove empty ones.");
      return;
    }

    const fd = new FormData();
    fd.append("firstName", basicData.firstName.trim());
    fd.append("lastName", basicData.lastName.trim());
    fd.append("email", basicData.email.trim());
    fd.append("contactNumber", basicData.contactNumber.trim());
    fd.append("universityName", basicData.universityName.trim());
    fd.append("graduationYear", basicData.graduationYear);
    fd.append("about", basicData.about);
    fd.append("website", basicData.website.trim());
    fd.append("location", basicData.location.trim());
    fd.append("currentPosition", basicData.currentPosition.trim());
    fd.append("currentCompany", basicData.currentCompany.trim());
    fd.append("openToWork", String(Boolean(basicData.openToWork)));

    if (basicData.newPassword) {
      fd.append("newPassword", basicData.newPassword);
    }
    if (basicData.profileUrl) {
      fd.append("profileUrl", basicData.profileUrl);
    }
    if (basicData.documentLink) {
      fd.append("documentLink", basicData.documentLink);
    }

    const cleanExperience = experienceData.map((exp) => ({
      ...exp,
      title: exp.title.trim(),
      company: exp.company.trim(),
      location: exp.location.trim(),
      description: exp.description.trim(),
      endDate: exp.current ? "" : exp.endDate,
      skills: (exp.skills || []).map((s) => s.trim()).filter(Boolean),
    }));

    const cleanEducation = educationData.map((edu) => ({
      ...edu,
      institution: edu.institution.trim(),
      degree: edu.degree.trim(),
      field: edu.field.trim(),
      grade: edu.grade.trim(),
      description: edu.description.trim(),
    }));

    const cleanSkills = skillsData.map((s) => ({
      ...s,
      name: s.name.trim(),
      level: Number(s.level ?? 50),
    }));

    const cleanAwards = awardsData.map((a) => ({
      ...a,
      title: a.title.trim(),
      organization: a.organization.trim(),
      issuer: a.organization.trim(),
      description: a.description.trim(),
    }));

    fd.append("experience", JSON.stringify(cleanExperience));
    fd.append("education", JSON.stringify(cleanEducation));
    fd.append("skills", JSON.stringify(cleanSkills));
    fd.append("awards", JSON.stringify(cleanAwards));

    setIsSaving(true);
    try {
      showNotification("info", "Updating profile...");
      const response = await editProfile(fd);

      if (response?.success) {
        const updatedUser = response.user || user;
        const nextBasic = mapUserToBasic(updatedUser);
        const nextExp = mapUserToExperience(updatedUser);
        const nextEdu = mapUserToEducation(updatedUser);
        const nextSkills = mapUserToSkills(updatedUser);
        const nextAwards = mapUserToAwards(updatedUser);

        setBasicData(nextBasic);
        setExperienceData(nextExp);
        setEducationData(nextEdu);
        setSkillsData(nextSkills);
        setAwardsData(nextAwards);
        setSavedSnapshot(
          buildComparableSnapshot(nextBasic, nextExp, nextEdu, nextSkills, nextAwards)
        );
        showNotification("success", response.message || "Profile updated successfully");
        setTimeout(() => {
          router.push("/dashboard/profile");
        }, 1200);
        return;
      }

      showNotification("error", response?.message || "Failed to update profile");
    } catch (err: any) {
      console.error(err);
      showNotification("error", err?.message || "Error updating profile");
    } finally {
      setIsSaving(false);
    }
  };

  const years = Array.from({ length: 2030 - 1998 + 1 }, (_, i) => 1998 + i);

  return (
    <>
      <Notification
        type={notification.type}
        message={notification.message}
        isVisible={notification.show}
        onClose={() => setNotification({ ...notification, show: false })}
      />

      <div className="max-w-6xl mx-auto p-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push("/dashboard/profile")}
              className="gap-2"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Profile
            </Button>
            <div>
              <h1 className="text-3xl font-bold">Edit Profile</h1>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-gray-600">Update your information and preferences</p>
                {validation.hasChanges && (
                  <span className="px-2 py-0.5 bg-yellow-100 text-yellow-800 text-xs rounded-full">
                    • Unsaved changes
                  </span>
                )}
              </div>
            </div>
          </div>

          <Button onClick={handleSubmit} className="gap-2" disabled={!validation.canSave}>
            <Save className="h-4 w-4" />
            {isSaving
              ? "Saving..."
              : validation.hasIncompleteItems
              ? "Complete Required Fields"
              : validation.hasChanges
              ? "Save All Changes"
              : "No Changes to Save"}
          </Button>
        </div>

        {/* Profile Picture Section */}
        <Card>
          <CardContent className="flex flex-col items-center py-8">
            <Avatar className="h-32 w-32 mb-4">
              {previewImage ? (
                <AvatarImage src={previewImage} alt="Profile" className="object-cover" />
              ) : (
                <AvatarFallback className="text-3xl font-bold">
                  {user?.firstName?.[0]}
                  {user?.lastName?.[0]}
                </AvatarFallback>
              )}
            </Avatar>
            <div className="text-center">
              <Label
                htmlFor="profileUrl"
                className="flex items-center justify-center gap-2 text-sm font-medium cursor-pointer text-primary hover:underline"
              >
                <Camera className="h-4 w-4" />
                Change Profile Picture
              </Label>
              <Input
                id="profileUrl"
                type="file"
                name="profileUrl"
                onChange={handleBasicChange}
                className="hidden"
                accept="image/*"
              />
              <p className="text-xs text-gray-500 mt-2">
                Upload a high-quality photo that clearly shows your face
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Tabbed Content */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 h-auto gap-1">
            <TabsTrigger value="basic">Basic Info</TabsTrigger>
            <TabsTrigger value="experience">Experience</TabsTrigger>
            <TabsTrigger value="education">Education</TabsTrigger>
            <TabsTrigger value="skills">Skills</TabsTrigger>
            <TabsTrigger value="awards">Awards</TabsTrigger>
          </TabsList>

          {/* Basic Information Tab */}
          <TabsContent value="basic" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Personal Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="firstName">First Name</Label>
                    <Input
                      id="firstName"
                      name="firstName"
                      value={basicData.firstName}
                      onChange={handleBasicChange}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName">Last Name</Label>
                    <Input
                      id="lastName"
                      name="lastName"
                      value={basicData.lastName}
                      onChange={handleBasicChange}
                      required
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="about">About</Label>
                  <Textarea
                    id="about"
                    name="about"
                    value={basicData.about}
                    onChange={handleBasicChange}
                    placeholder="Tell us about yourself, your interests, and your professional background..."
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="currentPosition">Current Position</Label>
                    <div className="relative">
                      <Briefcase className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                      <Input
                        id="currentPosition"
                        name="currentPosition"
                        value={basicData.currentPosition}
                        onChange={handleBasicChange}
                        className="pl-10"
                        placeholder="e.g., Senior Software Engineer"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="currentCompany">Current Company</Label>
                    <div className="relative">
                      <Building className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                      <Input
                        id="currentCompany"
                        name="currentCompany"
                        value={basicData.currentCompany}
                        onChange={handleBasicChange}
                        className="pl-10"
                        placeholder="e.g., Google"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="location">Location</Label>
                  <div className="relative">
                    <MapPin className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      id="location"
                      name="location"
                      value={basicData.location}
                      onChange={handleBasicChange}
                      className="pl-10"
                      placeholder="e.g., San Francisco, CA"
                    />
                  </div>
                </div>

                {user?.role === "student" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between p-4 border rounded-lg bg-green-50 dark:bg-green-900/20">
                      <div className="flex items-center space-x-3">
                        <div className="w-8 h-8 bg-green-500 rounded-full flex items-center justify-center">
                          <Briefcase className="h-4 w-4 text-white" />
                        </div>
                        <div>
                          <h3 className="font-medium text-green-900 dark:text-green-100">Open to Work</h3>
                          <p className="text-sm text-green-700 dark:text-green-200">
                            Get notified about job opportunities that match your skills
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={basicData.openToWork}
                          onChange={(e) =>
                            setBasicData((prev) => ({ ...prev, openToWork: e.target.checked }))
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-green-300 dark:peer-focus:ring-green-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-green-600"></div>
                      </label>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Contact Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      id="email"
                      type="email"
                      name="email"
                      value={basicData.email}
                      onChange={handleBasicChange}
                      className="pl-10"
                      required
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="contactNumber">Contact Number</Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      id="contactNumber"
                      type="tel"
                      name="contactNumber"
                      value={basicData.contactNumber}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, "").slice(0, 10);
                        setBasicData((prev) => ({ ...prev, contactNumber: val }));
                      }}
                      className="pl-10"
                      pattern="\d{10}"
                      maxLength={10}
                      required
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="website">Website/Portfolio</Label>
                  <div className="relative">
                    <Globe className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      id="website"
                      name="website"
                      value={basicData.website}
                      onChange={handleBasicChange}
                      className="pl-10"
                      placeholder="e.g., https://yourwebsite.com"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Education & Security</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="universityName">University</Label>
                  <Input
                    id="universityName"
                    name="universityName"
                    value={basicData.universityName}
                    onChange={handleBasicChange}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="graduationYear">Graduation Year</Label>
                  <select
                    id="graduationYear"
                    name="graduationYear"
                    value={basicData.graduationYear}
                    onChange={handleBasicChange}
                    className="w-full border rounded-lg px-3 py-2 bg-background"
                  >
                    <option value="">Select Year</option>
                    {years.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="newPassword">New Password (Optional)</Label>
                  <Input
                    id="newPassword"
                    type="password"
                    name="newPassword"
                    value={basicData.newPassword}
                    onChange={handleBasicChange}
                    placeholder="Leave blank to keep current password"
                  />
                  {basicData.newPassword && basicData.newPassword.length < 5 && (
                    <p className="text-xs text-red-500">Password must be at least 5 characters</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="documentLink">Verification Document</Label>

                  {user?.documentLink && (
                    <div className="mb-3 p-3 border rounded-lg bg-gray-50 dark:bg-gray-900">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <FileText className="h-4 w-4 text-primary" />
                          <span className="text-sm font-medium">Current Document</span>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleViewDocument(user.documentLink)}
                          className="gap-1"
                        >
                          <Eye className="h-3 w-3" />
                          View
                        </Button>
                      </div>
                      <p className="text-xs text-gray-500 mt-1">
                        Upload a new file below to replace this document
                      </p>
                    </div>
                  )}

                  <Input
                    id="documentLink"
                    type="file"
                    name="documentLink"
                    onChange={handleBasicChange}
                    accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                  />
                  <p className="text-xs text-gray-500">
                    Accepted formats: PDF, DOC, DOCX, JPG, JPEG, PNG
                  </p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* Experience Tab */}
          <TabsContent value="experience" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Work Experience</CardTitle>
                <Button onClick={addExperience} variant="outline" size="sm" className="gap-2">
                  <Plus className="h-4 w-4" />
                  Add Experience
                </Button>
              </CardHeader>
              <CardContent className="space-y-6">
                {experienceData.map((exp, index) => {
                  const isIncomplete = !exp.title.trim() || !exp.company.trim();
                  return (
                    <div key={exp.id} className="p-4 border rounded-lg space-y-4">
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-medium">Experience #{index + 1}</h4>
                          {isIncomplete && (
                            <p className="text-xs text-amber-600 mt-0.5">
                              Enter both Job Title and Company to enable saving
                            </p>
                          )}
                        </div>
                        <Button
                          onClick={() => removeExperience(exp.id)}
                          variant="ghost"
                          size="sm"
                          className="text-red-500 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Job Title *</Label>
                          <Input
                            value={exp.title || ""}
                            onChange={(e) => updateExperience(exp.id, "title", e.target.value)}
                            placeholder="e.g., Software Engineer"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Company *</Label>
                          <Input
                            value={exp.company || ""}
                            onChange={(e) => updateExperience(exp.id, "company", e.target.value)}
                            placeholder="e.g., Google"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-2">
                          <Label>Location</Label>
                          <Input
                            value={exp.location || ""}
                            onChange={(e) => updateExperience(exp.id, "location", e.target.value)}
                            placeholder="e.g., San Francisco, CA"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Start Date</Label>
                          <Input
                            type="month"
                            value={exp.startDate || ""}
                            onChange={(e) => updateExperience(exp.id, "startDate", e.target.value)}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>End Date</Label>
                          <Input
                            type="month"
                            value={exp.endDate || ""}
                            onChange={(e) => updateExperience(exp.id, "endDate", e.target.value)}
                            disabled={exp.current}
                            placeholder={exp.current ? "Current Position" : ""}
                          />
                        </div>
                      </div>

                      <div className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          id={`current-${exp.id}`}
                          checked={exp.current}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setExperienceData((prev) =>
                              prev.map((item) =>
                                item.id === exp.id
                                  ? { ...item, current: checked, endDate: checked ? "" : item.endDate }
                                  : item
                              )
                            );
                          }}
                        />
                        <Label htmlFor={`current-${exp.id}`}>I currently work here</Label>
                      </div>

                      <div className="space-y-2">
                        <Label>Description</Label>
                        <Textarea
                          value={exp.description || ""}
                          onChange={(e) => updateExperience(exp.id, "description", e.target.value)}
                          placeholder="Describe your role and achievements..."
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>Skills Used</Label>
                        <Input
                          value={Array.isArray(exp.skills) ? exp.skills.join(", ") : ""}
                          onChange={(e) => {
                            const skillsArray = e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean);
                            updateExperience(exp.id, "skills", skillsArray);
                          }}
                          placeholder="e.g., React, TypeScript, Node.js (comma separated)"
                        />
                      </div>
                    </div>
                  );
                })}

                {experienceData.length === 0 && (
                  <div className="text-center py-8 text-gray-500">
                    <Briefcase className="h-12 w-12 text-gray-400 mx-auto mb-2" />
                    <p>No experience added yet</p>
                    <p className="text-sm">Click &quot;Add Experience&quot; to add your work history</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Education Tab */}
          <TabsContent value="education" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Education</CardTitle>
                <Button onClick={addEducation} variant="outline" size="sm" className="gap-2">
                  <Plus className="h-4 w-4" />
                  Add Education
                </Button>
              </CardHeader>
              <CardContent className="space-y-6">
                {educationData.map((edu, index) => {
                  const isIncomplete = !edu.institution.trim() || !edu.degree.trim();
                  return (
                    <div key={edu.id} className="p-4 border rounded-lg space-y-4">
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-medium">Education #{index + 1}</h4>
                          {isIncomplete && (
                            <p className="text-xs text-amber-600 mt-0.5">
                              Enter both Institution and Degree to enable saving
                            </p>
                          )}
                        </div>
                        <Button
                          onClick={() => removeEducation(edu.id)}
                          variant="ghost"
                          size="sm"
                          className="text-red-500 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Institution *</Label>
                          <Input
                            value={edu.institution || ""}
                            onChange={(e) => updateEducation(edu.id, "institution", e.target.value)}
                            placeholder="e.g., Stanford University"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Degree *</Label>
                          <Input
                            value={edu.degree || ""}
                            onChange={(e) => updateEducation(edu.id, "degree", e.target.value)}
                            placeholder="e.g., Bachelor of Science"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-2">
                          <Label>Field of Study</Label>
                          <Input
                            value={edu.field || ""}
                            onChange={(e) => updateEducation(edu.id, "field", e.target.value)}
                            placeholder="e.g., Computer Science"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Start Year</Label>
                          <Input
                            type="number"
                            value={edu.startDate || ""}
                            onChange={(e) => updateEducation(edu.id, "startDate", e.target.value)}
                            placeholder="2018"
                            min="1990"
                            max="2030"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>End Year</Label>
                          <Input
                            type="number"
                            value={edu.endDate || ""}
                            onChange={(e) => updateEducation(edu.id, "endDate", e.target.value)}
                            placeholder="2022"
                            min="1990"
                            max="2030"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label>Grade/CGPA</Label>
                        <Input
                          value={edu.grade || ""}
                          onChange={(e) => updateEducation(edu.id, "grade", e.target.value)}
                          placeholder="e.g., 8.5 CGPA or 85%"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>Description</Label>
                        <Textarea
                          value={edu.description || ""}
                          onChange={(e) => updateEducation(edu.id, "description", e.target.value)}
                          placeholder="Relevant coursework, projects, achievements..."
                        />
                      </div>
                    </div>
                  );
                })}

                {educationData.length === 0 && (
                  <div className="text-center py-8 text-gray-500">
                    <Building className="h-12 w-12 text-gray-400 mx-auto mb-2" />
                    <p>No education added yet</p>
                    <p className="text-sm">Click &quot;Add Education&quot; to add your degrees</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Skills Tab */}
          <TabsContent value="skills" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Skills & Expertise</CardTitle>
                <Button onClick={addSkill} variant="outline" size="sm" className="gap-2">
                  <Plus className="h-4 w-4" />
                  Add Skill
                </Button>
              </CardHeader>
              <CardContent className="space-y-6">
                {skillsData.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {skillsData.map((skill) => {
                      const isIncomplete = !skill.name.trim();
                      return (
                        <div key={skill.id} className="p-4 border rounded-lg space-y-3">
                          <div className="flex justify-between items-start">
                            <div className="flex-1 space-y-3">
                              <div className="space-y-2">
                                <Label>Skill Name *</Label>
                                <Input
                                  value={skill.name || ""}
                                  onChange={(e) => updateSkill(skill.id, "name", e.target.value)}
                                  placeholder="e.g., React"
                                />
                                {isIncomplete && (
                                  <p className="text-xs text-amber-600">
                                    Enter a skill name to enable saving
                                  </p>
                                )}
                              </div>
                              <div className="space-y-2">
                                <Label>Proficiency Level: {skill.level}%</Label>
                                <input
                                  type="range"
                                  min="0"
                                  max="100"
                                  value={skill.level ?? 50}
                                  onChange={(e) =>
                                    updateSkill(skill.id, "level", parseInt(e.target.value, 10))
                                  }
                                  className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer"
                                />
                                <div className="flex justify-between text-xs text-gray-500">
                                  <span>Beginner</span>
                                  <span>Intermediate</span>
                                  <span>Expert</span>
                                </div>
                              </div>
                            </div>
                            <Button
                              onClick={() => removeSkill(skill.id)}
                              variant="ghost"
                              size="sm"
                              className="text-red-500 hover:text-red-700 ml-2"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500">
                    <p>No skills added yet</p>
                    <p className="text-sm">Click &quot;Add Skill&quot; to add your technical or soft skills</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Awards Tab */}
          <TabsContent value="awards" className="space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Awards & Achievements</CardTitle>
                <Button onClick={addAward} variant="outline" size="sm" className="gap-2">
                  <Plus className="h-4 w-4" />
                  Add Award
                </Button>
              </CardHeader>
              <CardContent className="space-y-6">
                {awardsData.map((award, index) => {
                  const isIncomplete = !award.title.trim() || !award.organization.trim();
                  return (
                    <div key={award.id} className="p-4 border rounded-lg space-y-4">
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-medium">Award #{index + 1}</h4>
                          {isIncomplete && (
                            <p className="text-xs text-amber-600 mt-0.5">
                              Enter both Award Title and Organization to enable saving
                            </p>
                          )}
                        </div>
                        <Button
                          onClick={() => removeAward(award.id)}
                          variant="ghost"
                          size="sm"
                          className="text-red-500 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label>Award Title *</Label>
                          <Input
                            value={award.title}
                            onChange={(e) => updateAward(award.id, "title", e.target.value)}
                            placeholder="e.g., Employee of the Year"
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Organization *</Label>
                          <Input
                            value={award.organization}
                            onChange={(e) => updateAward(award.id, "organization", e.target.value)}
                            placeholder="e.g., Google"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label>Date Received</Label>
                        <Input
                          type="month"
                          value={award.date}
                          onChange={(e) => updateAward(award.id, "date", e.target.value)}
                        />
                      </div>

                      <div className="space-y-2">
                        <Label>Description</Label>
                        <Textarea
                          value={award.description}
                          onChange={(e) => updateAward(award.id, "description", e.target.value)}
                          placeholder="Describe the award and why you received it..."
                        />
                      </div>
                    </div>
                  );
                })}

                {awardsData.length === 0 && (
                  <div className="text-center py-8 text-gray-500">
                    <Award className="h-12 w-12 text-gray-400 mx-auto mb-2" />
                    <p>No awards added yet</p>
                    <p className="text-sm">Click &quot;Add Award&quot; to showcase your achievements</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Fixed Save Button */}
        <div className="sticky bottom-0 bg-white dark:bg-gray-900 border-t p-4 flex justify-end gap-4">
          <Button variant="outline" onClick={() => router.push("/dashboard/profile")}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} className="gap-2" disabled={!validation.canSave}>
            <Save className="h-4 w-4" />
            {isSaving
              ? "Saving..."
              : validation.hasIncompleteItems
              ? "Complete Required Fields"
              : validation.hasChanges
              ? "Save All Changes"
              : "No Changes to Save"}
          </Button>
        </div>
      </div>
    </>
  );
}
