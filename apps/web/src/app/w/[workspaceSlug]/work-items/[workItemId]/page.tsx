'use client';

import * as React from 'react';
import { useParams } from 'next/navigation.js';
import { WorkItemDetail } from '../../../../../features/work-items/work-item-detail.js';

export default function WorkspaceWorkItemDetailPage() {
  const params = useParams<{ workspaceSlug?: string; workItemId?: string }>();
  const workItemId = typeof params.workItemId === 'string' ? params.workItemId : '';

  return <WorkItemDetail workItemId={workItemId} />;
}
