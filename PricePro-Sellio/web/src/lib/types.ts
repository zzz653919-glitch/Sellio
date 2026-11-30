export type PlanKey = "free" | "pro" | "max";
export const PLAN_NAME: Record<PlanKey, string> = { free: "Free", pro: "Pro", max: "Max" };
export const planTone = (p: string): "slate" | "violet" | "brand" => (p === "max" ? "brand" : p === "pro" ? "violet" : "slate");
export type User = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  plan: PlanKey;
  createdAt: string;
  adminRole?: "super_admin" | "admin" | "moderator" | null;
};

/** requests = AI advertisement images; forecasts = demand forecasts (separate allowance); ai = AI text requests. */
export type Metric = "requests" | "forecasts" | "ai";
export type UsageMetric = { used: number; limit: number; remaining: number; period: "hours" | "day" | "month"; windowHours?: number | null; periodStart: string; resetsAt: string; imagesToday?: { used: number; limit: number; remaining: number; resetsAt: string } | null };
export type Usage = { plan: PlanKey; timezone: string; periodStart: string; resetsAt: string; metrics: Record<Metric, UsageMetric> };

export type Meta = {
  integrations: {
    email: boolean;
    imageGeneration: boolean;
    textAi?: boolean;
    trends?: boolean;
    worldBank?: boolean;
    comtrade?: boolean;
    payments: boolean;
  };
};

export type Upload = { id: string; url: string; width: number; height: number; mime: string; size: number; name: string | null; createdAt?: string };

export type Generation = {
  id: string;
  status: "queued" | "processing" | "succeeded" | "failed";
  productName: string;
  category: string;
  style: string;
  styleLabel: string;
  background: string;
  settings: { size?: string; quality?: string; lighting?: string; brandColor?: string; instructions?: string };
  provider: string;
  model: string;
  error: string | null;
  retryOf: string | null;
  originalUrl: string;
  uploadId: string;
  resultUrl: string | null;
  resultUploadId: string | null;
  projectId: string | null;
  favoriteId: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type StudioOptions = {
  configured: boolean;
  categories: string[];
  styles: { value: string; label: string }[];
  backgrounds: { value: string; label: string }[];
  sizes: { value: string; label: string; pixels: string }[];
  qualities: string[];
  lighting: string[];
  limits: { maxBytes: number; minSide: number; maxSide: number; formats: string[] };
};

export type Granularity = "day" | "week" | "month";
export type ProjectType = "advertisement" | "forecast" | "card_session" | "angle_session" | "scene_project" | "tryon_project";
export type Project = {
  id: string;
  type: ProjectType;
  refId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  favoriteId: string | null;
  thumbnailUrl: string | null;
  subtitle: string;
  status: string;
  downloadUrl: string | null;
};

export type FavoriteType = "advertisement" | "forecast";
export type Favorite = { id: string; itemType: FavoriteType; refId: string; title: string; category: string | null; data: Record<string, unknown>; createdAt: string };

export type AppNotification = { id: string; type: string; title: string; body: string; link: string | null; read: boolean; createdAt: string };

export type Activity = { id: string; type: string; service: string; title: string; success: boolean; createdAt: string; refId: string | null };

export type Settings = {
  theme: "light" | "dark" | "system";
  language: "en" | "uz" | "ru";
  /** IANA time zone for limit resets; null = platform default (effectiveTimezone). */
  timezone: string | null;
  effectiveTimezone: string;
  notifications: { inApp: boolean; email: boolean; generation: boolean; forecast: boolean; account: boolean };
};

