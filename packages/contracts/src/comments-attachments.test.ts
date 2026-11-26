import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
  createAttachmentBodySchema,
  createCommentBodySchema,
  workItemDetailResponseSchema,
} from './index.js';

describe('comments and attachments contracts', () => {
  it('validates createAttachmentBodySchema against all 7 allowed MIME types and 10 MB limit', () => {
    expect(MAX_ATTACHMENT_BYTES).toBe(10_485_760);
    expect(ALLOWED_ATTACHMENT_MIME_TYPES).toHaveLength(7);

    for (const mimeType of ALLOWED_ATTACHMENT_MIME_TYPES) {
      expect(
        createAttachmentBodySchema.parse({
          fileName: '  evidence.pdf  ',
          mimeType,
          byteSize: MAX_ATTACHMENT_BYTES,
        }),
      ).toEqual({
        fileName: 'evidence.pdf',
        mimeType,
        byteSize: MAX_ATTACHMENT_BYTES,
      });
    }

    expect(() =>
      createAttachmentBodySchema.parse({
        fileName: 'empty.txt',
        mimeType: 'text/plain',
        byteSize: 0,
      }),
    ).toThrow();

    expect(() =>
      createAttachmentBodySchema.parse({
        fileName: 'too-big.pdf',
        mimeType: 'application/pdf',
        byteSize: MAX_ATTACHMENT_BYTES + 1,
      }),
    ).toThrow();

    for (const disallowedMime of ['application/x-msdownload', 'text/html']) {
      expect(() =>
        createAttachmentBodySchema.parse({
          fileName: 'bad.bin',
          mimeType: disallowedMime,
          byteSize: 128,
        }),
      ).toThrow();
    }
  });

  it('trims createCommentBodySchema and rejects blank comments', () => {
    expect(createCommentBodySchema.parse({ body: '  Looks good!  ' })).toEqual({
      body: 'Looks good!',
    });
    expect(() => createCommentBodySchema.parse({ body: '   ' })).toThrow();
  });

  it('requires attachments on workItemDetailResponseSchema and omits comments', () => {
    const now = new Date().toISOString();
    const parsed = workItemDetailResponseSchema.parse({
      workItem: {
        id: randomUUID(),
        workspaceId: randomUUID(),
        kind: 'request',
        status: 'open',
        priority: 'medium',
        title: 'Test item',
        description: '',
        requesterId: randomUUID(),
        assigneeId: null,
        dueAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      approvals: [],
      attachments: [],
      auditEntries: [],
    });
    expect(parsed.attachments).toEqual([]);
    expect('comments' in parsed).toBe(false);
  });
});
