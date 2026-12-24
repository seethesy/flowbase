import type { z } from "zod";
import {
  notificationInboxSchema,
  notificationPreferencesSchema,
  notificationSchema,
  type notificationPreferencesInputSchema,
} from "../../shared/notifications";
import { request } from "./core";

// The signed-in user's notification center and email and text preferences.
const base = "/api/notifications";
export const notificationsApi = {
  inbox: () => request(notificationInboxSchema, base),
  markRead: (id: string) =>
    request(notificationSchema, `${base}/${encodeURIComponent(id)}/read`, "POST", {}),
  markAllRead: () => request(notificationInboxSchema, `${base}/read-all`, "POST", {}),
  preferences: () =>
    request(notificationPreferencesSchema, `${base}/preferences`),
  // Only what changed: a type or channel left out keeps its setting.
  setPreferences: (input: z.input<typeof notificationPreferencesInputSchema>) =>
    request(
      notificationPreferencesSchema,
      `${base}/preferences`,
      "PUT",
      input,
    ),
};
