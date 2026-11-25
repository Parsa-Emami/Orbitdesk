import { z } from 'zod';
import { apiSuccessEnvelopeSchema } from './common.js';

export const notificationIdParamsSchema = z.object({
  workspaceId: z.string().uuid(),
  notificationId: z.string().uuid(),
});
export type NotificationIdParams = z.infer<typeof notificationIdParamsSchema>;

export const notificationSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().uuid(),
  recipientUserId: z.string().uuid(),
  workItemId: z.string().uuid().nullable(),
  type: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  readAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type NotificationDto = z.infer<typeof notificationSchema>;

export const listNotificationsQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const listNotificationsResponseSchema = z.object({
  items: z.array(notificationSchema),
  unreadCount: z.number().int().min(0),
  nextCursor: z.string().nullable(),
});
export type ListNotificationsResponse = z.infer<typeof listNotificationsResponseSchema>;
export const listNotificationsSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  listNotificationsResponseSchema,
);

export const markNotificationReadResponseSchema = z.object({
  notification: notificationSchema,
  unreadCount: z.number().int().min(0),
});
export type MarkNotificationReadResponse = z.infer<typeof markNotificationReadResponseSchema>;
export const markNotificationReadSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  markNotificationReadResponseSchema,
);

export const markAllNotificationsReadResponseSchema = z.object({
  markedCount: z.number().int().min(0),
  unreadCount: z.number().int().min(0),
});
export type MarkAllNotificationsReadResponse = z.infer<
  typeof markAllNotificationsReadResponseSchema
>;
export const markAllNotificationsReadSuccessEnvelopeSchema = apiSuccessEnvelopeSchema(
  markAllNotificationsReadResponseSchema,
);
