import type { AuthUser, WorkspaceRole } from '@orbitdesk/contracts';
import type { Logger } from 'pino';

export interface AuthenticatedContext {
  user: AuthUser;
  sessionId: string;
}

export interface WorkspaceContext {
  id: string;
  slug: string;
  name: string;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MembershipContext {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    log: Logger;
    auth?: AuthenticatedContext;
    workspace?: WorkspaceContext;
    membership?: MembershipContext;
  }
}

export {};
