"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Bell,
  Check,
  X,
  Eye,
  UserPlus,
  MessageCircle,
  Briefcase,
  Calendar,
  Gift,
  Shield,
} from "lucide-react";

const API_BASE = "http://localhost:4000/api/users";

function resolveIconConfig(type) {
  switch (type) {
    case "connection":
      return { Icon: UserPlus, color: "text-blue-500", bg: "bg-blue-100 dark:bg-blue-900/40" };
    case "job":
      return { Icon: Briefcase, color: "text-purple-500", bg: "bg-purple-100 dark:bg-purple-900/40" };
    case "message":
      return { Icon: MessageCircle, color: "text-pink-500", bg: "bg-pink-100 dark:bg-pink-900/40" };
    case "event":
      return { Icon: Calendar, color: "text-orange-500", bg: "bg-orange-100 dark:bg-orange-900/40" };
    case "campaign":
      return { Icon: Gift, color: "text-emerald-600", bg: "bg-emerald-100 dark:bg-emerald-900/40" };
    case "admin":
      return { Icon: Shield, color: "text-indigo-500", bg: "bg-indigo-100 dark:bg-indigo-900/40" };
    case "post":
      return { Icon: Eye, color: "text-green-500", bg: "bg-green-100 dark:bg-green-900/40" };
    default:
      return { Icon: Bell, color: "text-gray-500", bg: "bg-gray-100 dark:bg-gray-800" };
  }
}

function isPendingConnectionRequestNotification(notif) {
  return notif.type === "connection" && notif.rawType !== "connection_accepted";
}

function getActionsForNotification(notif) {
  // Pending connection request notifications show informational status only; Manage Accept/Decline in My Network
  if (isPendingConnectionRequestNotification(notif)) {
    return [];
  }
  if (notif.isRead) {
    return ["View"];
  }
  return ["View", "Mark Read"];
}

export default function NotificationsPage() {
  const router = useRouter();
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [subsectionCounts, setSubsectionCounts] = useState({
    all: 0,
    unread: 0,
    connections: 0,
    jobs: 0,
  });
  const [userRole, setUserRole] = useState("student");
  const [loading, setLoading] = useState(true);

  const notifySidebarCounts = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("gradnet:nav-counts-refresh"));
    }
  };

  const fetchAllNotifications = useCallback(async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) return;

      const res = await fetch(`${API_BASE}/notificationnetwork`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (res.ok) {
        const data = await res.json();
        const items = (data.notifications || []).map((notif) => ({
          ...notif,
          actions: getActionsForNotification(notif),
        }));

        setNotifications(items);
        setUnreadCount(Number(data.unreadCount ?? items.filter((n) => !n.isRead).length));
        if (data.subsectionCounts) {
          setSubsectionCounts(data.subsectionCounts);
        } else {
          setSubsectionCounts({
            all: items.filter((n) => !n.isRead).length,
            unread: items.filter((n) => !n.isRead).length,
            connections: items.filter((n) => !n.isRead && n.type === "connection").length,
            jobs: items.filter((n) => !n.isRead && n.type === "job").length,
          });
        }
      }
    } catch (error) {
      console.error("Failed to fetch notifications:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  const getCurrentUser = useCallback(async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) return;

      const res = await fetch(`${API_BASE}/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        const userData = await res.json();
        setUserRole(userData.role || "student");
      }
    } catch (error) {
      console.error("Failed to fetch user:", error);
    }
  }, []);

  useEffect(() => {
    getCurrentUser();
    fetchAllNotifications();

    const onRefresh = () => fetchAllNotifications();
    window.addEventListener("gradnet:nav-counts-refresh", onRefresh);
    window.addEventListener("focus", onRefresh);

    const interval = setInterval(fetchAllNotifications, 20000);
    return () => {
      window.removeEventListener("gradnet:nav-counts-refresh", onRefresh);
      window.removeEventListener("focus", onRefresh);
      clearInterval(interval);
    };
  }, [getCurrentUser, fetchAllNotifications]);

  const markNotificationRead = async (notificationId) => {
    const token = localStorage.getItem("token");
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/notifications/${notificationId}/read`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        await fetchAllNotifications();
        notifySidebarCounts();
      }
    } catch (error) {
      console.error("Failed to mark notification read:", error);
    }
  };

  const navigateForNotification = (notification) => {
    switch (notification.type) {
      case "connection":
        router.push("/dashboard/network");
        break;
      case "job":
        router.push("/dashboard/jobs");
        break;
      case "message":
        router.push("/dashboard/messages");
        break;
      case "event":
        router.push("/dashboard/events");
        break;
      case "campaign":
        router.push(userRole === "admin" ? "/dashboard/admin-campaigns" : "/dashboard/college-fund");
        break;
      case "admin":
        router.push(userRole === "admin" ? "/dashboard/admin-users" : "/dashboard");
        break;
      default:
        break;
    }
  };

  const handleNotificationAction = async (notificationId, action) => {
    const notification = notifications.find((n) => n.id === notificationId);
    if (!notification) return;

    const token = localStorage.getItem("token");
    if (
      notification.type === "connection" &&
      notification.requestId &&
      (action === "Accept" || action === "Decline")
    ) {
      try {
        const endpoint = action === "Accept" ? "accept" : "decline";
        const res = await fetch(`${API_BASE}/connection-request/${endpoint}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ requestId: notification.requestId }),
        });

        if (res.ok) {
          await fetchAllNotifications();
          notifySidebarCounts();
        }
      } catch (error) {
        console.error("Failed to handle connection request:", error);
      }
      return;
    }

    if (!notification.isRead) {
      await markNotificationRead(notificationId);
    }

    if (action === "View") {
      navigateForNotification(notification);
    }
  };

  const markAllAsRead = async () => {
    try {
      const token = localStorage.getItem("token");
      if (!token) return;

      const res = await fetch(`${API_BASE}/notifications/read-all`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      if (res.ok) {
        await fetchAllNotifications();
        notifySidebarCounts();
      }
    } catch (error) {
      console.error("Failed to mark all notifications read:", error);
    }
  };

  const renderNotificationCard = (notification) => {
    const { Icon, color, bg } = resolveIconConfig(notification.type);
    return (
      <Card
        key={notification.id}
        className={`hover:shadow-sm transition-shadow bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 ${
          !notification.isRead ? "border-l-4 border-l-primary bg-primary/5" : ""
        }`}
      >
        <CardContent className="p-4">
          <div className="flex items-start gap-4">
            <div className="flex items-center gap-3">
              {notification.avatar ? (
                <Avatar className="h-10 w-10">
                  <AvatarFallback className="bg-primary text-white text-sm">
                    {notification.avatar}
                  </AvatarFallback>
                </Avatar>
              ) : (
                <div className={`h-10 w-10 ${bg} rounded-full flex items-center justify-center`}>
                  <Icon className={`h-4 w-4 ${color}`} />
                </div>
              )}
              {!notification.isRead && <div className="w-2 h-2 bg-primary rounded-full" />}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  className={`font-medium text-sm ${
                    !notification.isRead
                      ? "text-gray-900 dark:text-white font-semibold"
                      : "text-gray-700 dark:text-gray-300"
                  }`}
                >
                  {notification.title}
                </h3>
                {!notification.isRead && (
                  <Badge className="bg-primary text-white text-xs px-1.5 py-0">New</Badge>
                )}
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                {notification.message}
              </p>
              {notification.details && (
                <p className="text-xs text-gray-500 dark:text-gray-500 mt-1">
                  {notification.details}
                </p>
              )}
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">{notification.time}</p>
            </div>

            {notification.actions.length > 0 && (
              <div className="flex gap-2 shrink-0">
                {notification.actions.map((action, index) => (
                  <Button
                    key={index}
                    size="sm"
                    variant={index === 0 ? "default" : "outline"}
                    className={
                      index === 0
                        ? "bg-primary hover:bg-primary/90"
                        : "border-gray-200 dark:border-gray-700"
                    }
                    onClick={() => handleNotificationAction(notification.id, action)}
                  >
                    {action === "Accept" && <Check className="h-3 w-3 mr-1" />}
                    {action === "Decline" && <X className="h-3 w-3 mr-1" />}
                    {action}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  const isAdmin = userRole === "admin";
  const unreadNotificationsList = notifications.filter((n) => !n.isRead);
  const connectionNotificationsList = notifications.filter((n) => n.type === "connection");
  const jobNotificationsList = notifications.filter((n) => n.type === "job");

  return (
    <div className="p-6 space-y-6 bg-gray-50 dark:bg-gray-900 min-h-screen">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Notifications</h1>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchAllNotifications}
            className="border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white"
          >
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={unreadCount === 0}
            className="bg-primary text-white border-primary hover:bg-primary/90"
            onClick={markAllAsRead}
          >
            <Check className="h-4 w-4 mr-2" />
            Mark All Read
          </Button>
        </div>
      </div>

      {/* Retain exact existing subsections: All, Unread, Connections, Jobs (Connections & Jobs hidden for Admin) */}
      <Tabs defaultValue="all" className="space-y-4">
        <TabsList
          className={`grid w-full ${
            isAdmin ? "grid-cols-2" : "grid-cols-4"
          } bg-gray-100 dark:bg-gray-800`}
        >
          <TabsTrigger
            value="all"
            className="relative data-[state=active]:bg-white dark:data-[state=active]:bg-gray-700"
          >
            All
            {subsectionCounts.all > 0 && (
              <span className="ml-2 rounded-full bg-red-500 text-white text-[11px] font-semibold min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center">
                {subsectionCounts.all}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger
            value="unread"
            className="relative data-[state=active]:bg-white dark:data-[state=active]:bg-gray-700"
          >
            Unread
            {unreadCount > 0 && (
              <span className="ml-2 rounded-full bg-red-500 text-white text-[11px] font-semibold min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </TabsTrigger>
          {!isAdmin && (
            <TabsTrigger
              value="connections"
              className="relative data-[state=active]:bg-white dark:data-[state=active]:bg-gray-700"
            >
              Connections
              {subsectionCounts.connections > 0 && (
                <span className="ml-2 rounded-full bg-red-500 text-white text-[11px] font-semibold min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center">
                  {subsectionCounts.connections}
                </span>
              )}
            </TabsTrigger>
          )}
          {!isAdmin && (
            <TabsTrigger
              value="jobs"
              className="relative data-[state=active]:bg-white dark:data-[state=active]:bg-gray-700"
            >
              Jobs
              {subsectionCounts.jobs > 0 && (
                <span className="ml-2 rounded-full bg-red-500 text-white text-[11px] font-semibold min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center">
                  {subsectionCounts.jobs}
                </span>
              )}
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="all" className="space-y-4">
          <div className="flex items-center justify-between text-sm text-gray-500 dark:text-gray-400">
            <span>{notifications.length} notifications</span>
            <span>{unreadCount} unread</span>
          </div>

          {loading ? (
            <div className="text-center py-8 text-gray-500 dark:text-gray-400">
              Loading notifications...
            </div>
          ) : notifications.length === 0 ? (
            <div className="text-center py-12 text-gray-500 dark:text-gray-400">
              <Bell className="h-16 w-16 mx-auto mb-4 opacity-30" />
              <h3 className="text-lg font-medium mb-2">No notifications yet</h3>
              <p className="text-sm">
                Real platform updates will appear here as activity happens.
              </p>
            </div>
          ) : (
            <div className="space-y-4">{notifications.map(renderNotificationCard)}</div>
          )}
        </TabsContent>

        <TabsContent value="unread" className="space-y-4">
          {unreadNotificationsList.length === 0 ? (
            <div className="text-center py-8 text-gray-500 dark:text-gray-400">
              <Bell className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>No unread notifications</p>
            </div>
          ) : (
            <div className="space-y-4">{unreadNotificationsList.map(renderNotificationCard)}</div>
          )}
        </TabsContent>

        {!isAdmin && (
          <TabsContent value="connections" className="space-y-4">
            {connectionNotificationsList.length === 0 ? (
              <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                <UserPlus className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>No connection notifications</p>
              </div>
            ) : (
              <div className="space-y-4">
                {connectionNotificationsList.map(renderNotificationCard)}
              </div>
            )}
          </TabsContent>
        )}

        {!isAdmin && (
          <TabsContent value="jobs" className="space-y-4">
            {jobNotificationsList.length === 0 ? (
              <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                <Briefcase className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>No job notifications</p>
              </div>
            ) : (
              <div className="space-y-4">{jobNotificationsList.map(renderNotificationCard)}</div>
            )}
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
