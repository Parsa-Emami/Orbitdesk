'use client';

import * as React from 'react';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
  type AttachmentMetadata,
  type AttachmentMimeType,
  type CreateAttachmentResponse,
  type WorkspaceMember,
} from '@orbitdesk/contracts';
import { Alert, Button, FOCUS_RING_CLASSES } from '@orbitdesk/ui';
import { ApiClientError, createAttachment, uploadAttachmentObject } from '../../lib/api-client.js';
import { createMemberNameIndex, formatDateTime } from './work-item-meta.js';

export interface AttachmentsPanelProps {
  workspaceId: string;
  workItemId: string;
  attachments: readonly AttachmentMetadata[];
  members: readonly WorkspaceMember[];
  onUploaded: (result: CreateAttachmentResponse) => void;
}

interface PanelAlertState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

const MAX_ATTACHMENT_MEGABYTES = MAX_ATTACHMENT_BYTES / (1024 * 1024);

function formatByteSize(byteSize: number): string {
  if (byteSize >= 1024 * 1024) {
    return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (byteSize >= 1024) {
    return `${Math.round(byteSize / 1024)} KB`;
  }
  return `${byteSize} B`;
}

function isAllowedMimeType(value: string): value is AttachmentMimeType {
  return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(value);
}

export function AttachmentsPanel({
  workspaceId,
  workItemId,
  attachments,
  members,
  onUploaded,
}: AttachmentsPanelProps) {
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [isUploading, setIsUploading] = React.useState(false);
  const [alert, setAlert] = React.useState<PanelAlertState | null>(null);

  const memberNameById = React.useMemo(() => createMemberNameIndex(members), [members]);

  async function handleUpload() {
    if (selectedFile === null) {
      return;
    }

    if (selectedFile.size > MAX_ATTACHMENT_BYTES) {
      setAlert({
        title: 'File Too Large',
        detail: `"${selectedFile.name}" is ${formatByteSize(selectedFile.size)}. Attachments must be ${MAX_ATTACHMENT_MEGABYTES} MB or smaller.`,
      });
      return;
    }

    if (!isAllowedMimeType(selectedFile.type)) {
      setAlert({
        title: 'Unsupported File Type',
        detail: `"${selectedFile.name}" is ${selectedFile.type || 'an unrecognised type'}. Allowed types: ${ALLOWED_ATTACHMENT_MIME_TYPES.join(', ')}.`,
      });
      return;
    }

    setAlert(null);
    setIsUploading(true);

    try {
      const res = await createAttachment(workspaceId, workItemId, {
        fileName: selectedFile.name,
        mimeType: selectedFile.type,
        byteSize: selectedFile.size,
      });

      try {
        await uploadAttachmentObject(res.data.uploadUrl, selectedFile);
      } catch {
        setAlert({
          title: 'Upload Failed',
          detail: `"${selectedFile.name}" was registered but its contents were not stored. Please upload it again.`,
        });
        return;
      }

      onUploaded(res.data);
      setSelectedFile(null);
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = '';
      }
    } catch (err) {
      setAlert(
        err instanceof ApiClientError
          ? { title: err.title, detail: err.detail, requestId: err.requestId }
          : {
              title: 'Upload Failed',
              detail: 'Could not register this attachment. Please try again.',
            },
      );
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <section
      aria-labelledby="attachments-heading"
      aria-busy={isUploading ? 'true' : undefined}
      className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
    >
      <h2 id="attachments-heading" className="text-base font-semibold text-slate-900">
        Attachments
      </h2>

      {attachments.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">No attachments yet.</p>
      ) : (
        <ul className="mt-4 divide-y divide-slate-200">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-900">{attachment.fileName}</p>
                <p className="mt-1 text-xs text-slate-600">
                  {formatByteSize(attachment.byteSize)} ·{' '}
                  {memberNameById.get(attachment.uploadedByUserId) ?? attachment.uploadedByUserId} ·{' '}
                  {formatDateTime(attachment.createdAt)}
                </p>
              </div>
              <a
                href={`/api/workspaces/${encodeURIComponent(workspaceId)}/work-items/${encodeURIComponent(workItemId)}/attachments/${encodeURIComponent(attachment.id)}/download`}
                download={attachment.fileName}
                className={`shrink-0 rounded text-sm font-medium text-indigo-600 hover:text-indigo-700 ${FOCUS_RING_CLASSES}`}
              >
                Download {attachment.fileName}
              </a>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 space-y-2 border-t border-slate-200 pt-4">
        <label htmlFor="attachment-file" className="block text-xs font-medium text-slate-700">
          Upload attachment
        </label>
        <input
          id="attachment-file"
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_ATTACHMENT_MIME_TYPES.join(',')}
          onChange={(e) => {
            setSelectedFile(e.target.files?.[0] ?? null);
            setAlert(null);
          }}
          className={`block w-full text-sm text-slate-700 ${FOCUS_RING_CLASSES}`}
        />
        <Button
          size="sm"
          disabled={selectedFile === null}
          isLoading={isUploading}
          onClick={() => void handleUpload()}
        >
          Upload
        </Button>
      </div>

      {alert !== null ? (
        <div className="mt-3">
          <Alert variant="error" title={alert.title} requestId={alert.requestId}>
            {alert.detail}
          </Alert>
        </div>
      ) : null}
    </section>
  );
}
