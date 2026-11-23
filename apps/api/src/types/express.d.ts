import type { AuthUser } from '@orbitdesk/contracts';
import type { Logger } from 'pino';

export interface AuthenticatedContext {
  user: AuthUser;
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    log: Logger;
    auth?: AuthenticatedContext;
  }
}

export {};
