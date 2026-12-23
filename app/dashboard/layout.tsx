"use client";

import { useState } from "react";
import React from "react";
import { Button } from "../../components/ui/button";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "../../components/ui/avatar";
import { Badge } from "../../components/ui/badge";
import { Input } from "../../components/ui/input";
import { useAuth } from "../hooks/useAuth";
import { AuthProvider } from "../hooks/useAuth";
import ProtectedRoute from "../../components/ProtectedRoute";
import {
  Home,
  Users,
  MessageCircle,
  Bell,
  Calendar,
  Briefcase,
  Clock,
  Brain,
  Menu,
  Search,
  Settings,
  FileText,
  Gift,
  Heart,
  Mail,
  GraduationCap,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import AvatarDropdown from "@/components/ui/AvtarDropDown";

const getNavigation = (counts: any, role?: string) => {
  if (role === "admin") {
    return [
      { name: "Feed", href: "/dashboard", icon: Home, badge: 0 },
      {
        name: "Notifications",
        href: "/dashboard/notifications",
        icon: Bell,
        badge: Number(counts.unreadNotifications || 0),
      },
      {
        name: "Admin Campaigns",
        href: "/dashboard/admin-campaigns",
        icon: Gift,
        badge: Number(counts.unreadCampaigns || 0),
      },
    ];
  }

  const items: Array<{ name: string; href: string; icon: any; badge?: number }> = [
    { name: "My Posts", href: "/dashboard/profile/my-posts", icon: FileText },
    {
      name: "Messages",
      href: "/dashboard/messages",
      icon: MessageCircle,
      badge: Number(counts.unreadMessages || 0),
    },
    {
      name: "Jobs",
      href: "/dashboard/jobs",
      icon: Briefcase,
      badge: Number(counts.unreadJobs ?? counts.availableJobs ?? 0),
    },
    {
      name: "My Network",
      href: "/dashboard/network",
      icon: Users,
      badge: Number(counts.unreadConnections || 0),
    },
    {
      name: "Notifications",
      href: "/dashboard/notifications",
      icon: Bell,
      badge: Number(counts.unreadNotifications || 0),
    },
    { name: "StoryTimeline", href: "/dashboard/story-timeline", icon: Clock },
  ];

  // Employer does NOT see AI Hub, Mentorship, or Directory
  if (role !== "employer") {
    items.push({ name: "AI Hub", href: "/dashboard/ai-hub", icon: Brain });
  }

  items.push({
    name: "Events",
    href: "/dashboard/events",
    icon: Calendar,
    badge: Number(counts.unreadEvents ?? counts.upcomingEvents ?? 0),
  });

  if (role !== "employer") {
    items.push({ name: "Mentorship", href: "/dashboard/mentorship", icon: Gift });
  }

  if (role === "alumni") {
    items.push({
      name: "College Fund",
      href: "/dashboard/college-fund",
      icon: Heart,
      badge: Number(counts.unreadCampaigns || 0),
    });
  }

  return items;
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userStats, setUserStats] = useState({
    profileViews: 0,
    connectionCount: 0,
  });
  const [navCounts, setNavCounts] = useState({
    connections: 0,
    unreadMessages: 0,
    unreadNotifications: 0,
    unreadConnections: 0,
    unreadJobs: 0,
    unreadEvents: 0,
    unreadCampaigns: 0,
    upcomingEvents: 0,
    availableJobs: 0,
  });
  const [recentActivity, setRecentActivity] = useState<any[]>([]);
  const pathname = usePathname();
  const { user, loading, logout } = useAuth() as any;

  const fetchUserStats = async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) return;
      
      const res = await fetch(`http://localhost:4000/api/users/stats`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        const stats = await res.json();
        setUserStats(stats);
      }
    } catch (error) {
      // Silently fail if backend is not running
      console.warn("Backend not available:", (error as any)?.message ?? error);
    }
  };

  const fetchNavCounts = async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) return;
      
      const res = await fetch(`http://localhost:4000/api/users/nav-counts`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (res.ok) {
        const counts = await res.json();
        setNavCounts(counts);
      }

      const notifRes = await fetch(`http://localhost:4000/api/users/notificationnetwork`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (notifRes.ok) {
        const notifData = await notifRes.json();
        setRecentActivity(Array.isArray(notifData.notifications) ? notifData.notifications.slice(0, 2) : []);
      }
    } catch (error) {
      // Silently fail if backend is not running
      console.warn("Backend not available:", (error as any)?.message ?? error);
    }
  };

  React.useEffect(() => {
    if (user) {
      fetchUserStats();
      fetchNavCounts();

      const onRefresh = () => {
        fetchNavCounts();
      };
      window.addEventListener("gradnet:nav-counts-refresh", onRefresh);
      window.addEventListener("focus", onRefresh);

      // Refresh counts every 20 seconds
      const interval = setInterval(() => {
        fetchNavCounts();
      }, 20000);

      return () => {
        window.removeEventListener("gradnet:nav-counts-refresh", onRefresh);
        window.removeEventListener("focus", onRefresh);
        clearInterval(interval);
      };
    }
  }, [user, pathname]);

  const navigation = getNavigation(navCounts, user?.role);


  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900">


        {/* Header */}
        <header className="bg-white dark:bg-gray-800 border-b dark:border-gray-700 px-6 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Button
                variant="ghost"
                size="sm"
                className="lg:hidden"
                onClick={() => setSidebarOpen(!sidebarOpen)}
              >
                <Menu className="h-5 w-5" />
              </Button>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-primary rounded-lg flex items-center justify-center">
                  <span className="text-white font-bold text-sm">GN</span>
                </div>
                <span className="font-bold text-lg text-gray-900 dark:text-white">
                  GradNet
                </span>
              </div>
              <div className="relative ml-8">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  placeholder="Search alumni, posts, events..."
                  className="pl-10 w-80 bg-gray-50 dark:bg-gray-700 border-0 text-gray-900 dark:text-white"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Messages"
                className="h-9 w-9 rounded-full text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700/80 [&_svg]:size-[18px]"
              >
                <Mail className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </Button>
              <Link href="/dashboard/notifications">
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative h-9 w-9 rounded-full text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700/80 [&_svg]:size-[18px]"
                  aria-label="Notifications"
                >
                  <Bell className="h-[18px] w-[18px]" strokeWidth={1.9} />
                  {navCounts.unreadNotifications > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] font-semibold rounded-full min-w-[17px] h-[17px] px-1 flex items-center justify-center shadow-sm ring-2 ring-white dark:ring-gray-800">
                      {navCounts.unreadNotifications}
                    </span>
                  )}
                </Button>
              </Link>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Events"
                className="h-9 w-9 rounded-full text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700/80 [&_svg]:size-[18px]"
              >
                <Calendar className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Jobs"
                className="h-9 w-9 rounded-full text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700/80 [&_svg]:size-[18px]"
              >
                <Briefcase className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Campus"
                className="h-9 w-9 rounded-full text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700/80 [&_svg]:size-[18px]"
              >
                <GraduationCap className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Settings"
                className="h-9 w-9 rounded-full text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-700/80 [&_svg]:size-[18px]"
              >
                <Settings className="h-[18px] w-[18px]" strokeWidth={1.9} />
              </Button>
              <span className="h-5 w-px bg-gray-200 dark:bg-gray-700 mx-1 hidden sm:block" aria-hidden="true" />
              <ThemeToggle />
              <AvatarDropdown />
            </div>
          </div>
        </header>

        <div className="flex">
          {/* Sidebar */}
          <div
            className={cn(
              "w-64 bg-white dark:bg-gray-800 border-r dark:border-gray-700 min-h-screen transition-transform duration-300",
              sidebarOpen
                ? "translate-x-0"
                : "-translate-x-full lg:translate-x-0"
            )}
          >
            {/* Profile Section */}
            <div className="p-4 border-b">
              <div className="flex items-center gap-3">
                <Avatar className="h-12 w-12">
                  <AvatarFallback className="bg-primary text-white">
                    {!user?.profileUrl ? (
                      `${(user?.firstName?.[0] || "U").toUpperCase()}${(user?.lastName?.[0] || "").toUpperCase()}`
                    ) : (
                      <img src={user?.profileUrl} alt={user?.firstName || "User"} />
                    )}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <h3 className="font-semibold text-gray-900 dark:text-white">
                    {user?.firstName} {user?.lastName} {user?.role ? `(${user.role})` : ""}
                  </h3>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {(user?.universityName || user?.currentCompany || "").toUpperCase()}
                  </p>
                  {user?.graduationYear && (
                    <p className="text-xs text-gray-400 dark:text-gray-500">
                      Class of {user.graduationYear}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-3 text-sm text-gray-500 dark:text-gray-400">
                <div className="flex justify-between">
                  <span>Profile views:</span>
                  <span>{userStats.profileViews}</span>
                </div>
                <div className="flex justify-between">
                  <span>Connections:</span>
                  <span>{userStats.connectionCount}</span>
                </div>
              </div>
            </div>

            {/* Navigation */}
            <nav className="p-4">
              <ul className="space-y-1">
                {navigation.map((item) => {
                  const Icon = item.icon;
                  const isActive = pathname === item.href;
                  return (
                    <li key={item.name}>
                      <Link
                        href={item.href}
                        className={cn(
                          "flex items-center justify-between px-3 py-2 text-sm rounded-lg transition-colors",
                          isActive
                            ? "bg-primary text-white"
                            : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                        )}
                      >
                        <div className="flex items-center gap-3">
                          <Icon className="h-5 w-5" />
                          {item.name}
                        </div>
                        {typeof item.badge === "number" && item.badge > 0 && (
                          <span
                            className={cn(
                              "rounded-full min-w-[20px] h-5 px-1.5 flex items-center justify-center text-[11px] font-semibold",
                              isActive
                                ? "bg-white text-primary"
                                : "bg-primary text-white"
                            )}
                          >
                            {item.badge}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {/* Recent Activity */}
            <div className="p-4 border-t">
              <h4 className="font-medium text-sm mb-3 text-gray-900 dark:text-white">
                Recent Activity
              </h4>
              {recentActivity.length === 0 ? (
                <p className="text-xs text-gray-400 dark:text-gray-500">
                  No recent activity yet.
                </p>
              ) : (
                <div className="space-y-3 text-xs">
                  {recentActivity.map((act) => (
                    <div key={act.id}>
                      <div className="flex items-start gap-2">
                        <div className={`w-2 h-2 rounded-full mt-1 shrink-0 ${act.isRead ? "bg-gray-400" : "bg-primary"}`}></div>
                        <span className="text-gray-600 dark:text-gray-400 line-clamp-2">
                          {act.message}
                        </span>
                      </div>
                      <div className="text-gray-400 dark:text-gray-500 pl-4 mt-0.5">
                        {act.time}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Settings */}
            <div className="p-4 border-t">
              <Link
                href="/settings"
                className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300 hover:text-primary dark:hover:text-primary"
              >
                <Settings className="h-4 w-4" />
                Settings
              </Link>
            </div>
          </div>

          {/* Main Content */}
          <div className="flex-1 min-w-0">{children}</div>
        </div>

        {/* Mobile Overlay */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-40 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}
      </div>
    </ProtectedRoute>

  );
}
