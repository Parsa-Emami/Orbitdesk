import { expect, it, vi } from 'vitest';
import { uploadAttachmentObject } from './api-client.js';

it.each(['/api/storage/stub/key', 'https://attachments.example.com/presigned-key'])(
  'restricts upload credentials to the application origin (%s)',
  async (uploadUrl) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    await uploadAttachmentObject(uploadUrl, file, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(uploadUrl, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'text/plain' },
      body: file,
    });
  },
);
