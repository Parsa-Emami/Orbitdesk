'use client';

import * as React from 'react';
import type { AuthUser, AuthWorkspaceSummary } from '@orbitdesk/contracts';

export interface WorkspaceContextValue {
  user: AuthUser;
  workspaces: readonly AuthWorkspaceSummary[];
  activeWorkspace: AuthWorkspaceSummary;
  refreshAuth: () => Promise<void>;
}

export const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null);

export function useWorkspaceContext(): WorkspaceContextValue {
  const ctx = React.useContext(WorkspaceContext);
  if (ctx === null) {
    throw new Error('useWorkspaceContext must be used within WorkspaceLayout.');
  }
  return ctx;
}
