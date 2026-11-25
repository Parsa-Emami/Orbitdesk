import { describe, expect, it } from 'vitest';
import {
  listNotificationsQuerySchema,
  listNotificationsResponseSchema,
  listNotificationsSuccessEnvelopeSchema,
  markAllNotificationsReadResponseSchema,
  markAllNotificationsReadSuccessEnvelopeSchema,
  markNotificationReadResponseSchema,
  markNotificationReadSuccessEnvelopeSchema,
  notificationIdParamsSchema,
  notificationSchema,
} from './index.js';

const sampleNotification = {
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId: '22222222-2222-4222-8222-222222222222',
  recipientUserId: '33333333-3333-4333-8333-333333333333',
  workItemId: '44444444-4444-4444-8444-444444444444',
  type: 'approval.requested',
  title: 'Approval requested',
  body: 'Please review Upgrade staging RDS instance class.',
  readAt: null,
  createdAt: '2026-11-25T10:00:00.000Z',
};

describe('notification contracts', () => {
  it('validates notificationIdParamsSchema', () => {
    expect(
      notificationIdParamsSchema.parse({
        workspaceId: sampleNotification.workspaceId,
        notificationId: sampleNotification.id,
      }),
    ).toEqual({
      workspaceId: sampleNotification.workspaceId,
      notificationId: sampleNotification.id,
    });

    expect(
      notificationIdParamsSchema.safeParse({
        workspaceId: 'not-a-uuid',
        notificationId: sampleNotification.id,
      }).success,
    ).toBe(false);
  });

  it('validates notificationSchema with nullable workItemId and readAt', () => {
    expect(notificationSchema.parse(sampleNotification)).toEqual(sampleNotification);

    const readNotification = {
      ...sampleNotification,
      workItemId: null,
      readAt: '2026-11-25T10:05:00.000Z',
    };
    expect(notificationSchema.parse(readNotification)).toEqual(readNotification);

    expect(notificationSchema.safeParse({ ...sampleNotification, title: '' }).success).toBe(false);
  });

  it('validates listNotificationsQuerySchema with cursor and coerced limit', () => {
    expect(listNotificationsQuerySchema.parse({})).toEqual({});
    expect(listNotificationsQuerySchema.parse({ cursor: 'abc123', limit: '25' })).toEqual({
      cursor: 'abc123',
      limit: 25,
    });
    expect(listNotificationsQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
  });

  it('validates list, mark-read, and mark-all-read responses and envelopes', () => {
    const listPayload = {
      items: [sampleNotification],
      unreadCount: 1,
      nextCursor: null,
    };
    expect(listNotificationsResponseSchema.parse(listPayload)).toEqual(listPayload);
    expect(
      listNotificationsSuccessEnvelopeSchema.parse({
        data: listPayload,
        meta: { requestId: 'req_123' },
      }).data.unreadCount,
    ).toBe(1);

    const markReadPayload = {
      notification: { ...sampleNotification, readAt: '2026-11-25T10:05:00.000Z' },
      unreadCount: 0,
    };
    expect(markNotificationReadResponseSchema.parse(markReadPayload)).toEqual(markReadPayload);
    expect(
      markNotificationReadSuccessEnvelopeSchema.parse({
        data: markReadPayload,
        meta: { requestId: 'req_124' },
      }).data.unreadCount,
    ).toBe(0);

    const markAllPayload = { markedCount: 3, unreadCount: 0 };
    expect(markAllNotificationsReadResponseSchema.parse(markAllPayload)).toEqual(markAllPayload);
    expect(
      markAllNotificationsReadSuccessEnvelopeSchema.parse({
        data: markAllPayload,
        meta: { requestId: 'req_125' },
      }).data.markedCount,
    ).toBe(3);

    expect(
      listNotificationsResponseSchema.safeParse({ ...listPayload, unreadCount: -1 }).success,
    ).toBe(false);
  });
});
