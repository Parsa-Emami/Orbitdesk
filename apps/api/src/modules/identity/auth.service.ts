import { createHash, randomBytes } from 'node:crypto';
import type {
  AuthResponse,
  AuthUser,
  AuthWorkspaceSummary,
  LoginRequest,
  RegisterRequest,
} from '@orbitdesk/contracts';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from './password.js';
import { listUserWorkspaces as queryUserWorkspaces } from './workspace.service.js';

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export interface SessionRequestMetadata {
  ipAddress: string | null;
  userAgent: string | null;
}

export interface RegisterResult {
  user: AuthUser;
  sessionId: string;
  sessionToken: string;
  sessionExpiresAt: Date;
}

export interface LoginResult {
  user: AuthUser;
  workspaces: AuthWorkspaceSummary[];
  sessionId: string;
  sessionToken: string;
  sessionExpiresAt: Date;
}

export interface AuthServiceDependencies {
  db: Kysely<Database>;
  sessionTtlHours: number;
  listUserWorkspaces?: (userId: string) => Promise<AuthWorkspaceSummary[]>;
}

export interface AuthService {
  register(input: RegisterRequest, meta: SessionRequestMetadata): Promise<RegisterResult>;
  login(input: LoginRequest, meta: SessionRequestMetadata): Promise<LoginResult>;
  logout(sessionId: string): Promise<void>;
  getMe(user: AuthUser): Promise<AuthResponse>;
}

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

export function createAuthService(deps: AuthServiceDependencies): AuthService {
  const ttlMs = deps.sessionTtlHours * 60 * 60 * 1000;
  const listUserWorkspaces =
    deps.listUserWorkspaces ?? ((userId: string) => queryUserWorkspaces(deps.db, userId));

  return {
    async register(input: RegisterRequest, meta: SessionRequestMetadata): Promise<RegisterResult> {
      const email = input.email.trim().toLowerCase();
      const displayName = input.displayName.trim();
      const passwordHash = await hashPassword(input.password);
      const sessionToken = generateSessionToken();
      const tokenHash = hashSessionToken(sessionToken);
      const expiresAt = new Date(Date.now() + ttlMs);

      return deps.db.transaction().execute(async (trx) => {
        let userRow: { id: string; email: string; display_name: string };
        try {
          userRow = await trx
            .insertInto('users')
            .values({
              email,
              password_hash: passwordHash,
              display_name: displayName,
            })
            .returning(['id', 'email', 'display_name'])
            .executeTakeFirstOrThrow();
        } catch (err) {
          if (isPgUniqueViolation(err)) {
            throw new AppError({
              code: 'CONFLICT',
              detail: 'A user with this email address already exists.',
              cause: err,
            });
          }
          throw err;
        }

        const sessionRow = await trx
          .insertInto('sessions')
          .values({
            token_hash: tokenHash,
            user_id: userRow.id,
            ip_address: meta.ipAddress,
            user_agent: meta.userAgent,
            expires_at: expiresAt,
          })
          .returning(['id', 'expires_at'])
          .executeTakeFirstOrThrow();

        return {
          user: {
            id: userRow.id,
            email: userRow.email,
            displayName: userRow.display_name,
          },
          sessionId: sessionRow.id,
          sessionToken,
          sessionExpiresAt: sessionRow.expires_at,
        };
      });
    },

    async login(input: LoginRequest, meta: SessionRequestMetadata): Promise<LoginResult> {
      const email = input.email.trim().toLowerCase();

      const userRow = await deps.db
        .selectFrom('users')
        .select(['id', 'email', 'display_name', 'password_hash'])
        .where(sql<boolean>`lower(email) = ${email}`)
        .executeTakeFirst();

      if (userRow === undefined) {
        await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
        throw new AppError({
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password.',
        });
      }

      const passwordValid = await verifyPassword(input.password, userRow.password_hash);
      if (!passwordValid) {
        throw new AppError({
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password.',
        });
      }

      const sessionToken = generateSessionToken();
      const tokenHash = hashSessionToken(sessionToken);
      const expiresAt = new Date(Date.now() + ttlMs);

      const sessionRow = await deps.db
        .insertInto('sessions')
        .values({
          token_hash: tokenHash,
          user_id: userRow.id,
          ip_address: meta.ipAddress,
          user_agent: meta.userAgent,
          expires_at: expiresAt,
        })
        .returning(['id', 'expires_at'])
        .executeTakeFirstOrThrow();

      const workspaces = await listUserWorkspaces(userRow.id);

      return {
        user: {
          id: userRow.id,
          email: userRow.email,
          displayName: userRow.display_name,
        },
        workspaces,
        sessionId: sessionRow.id,
        sessionToken,
        sessionExpiresAt: sessionRow.expires_at,
      };
    },

    async logout(sessionId: string): Promise<void> {
      await deps.db
        .updateTable('sessions')
        .set({ revoked_at: sql<Date>`now()` })
        .where('id', '=', sessionId)
        .where('revoked_at', 'is', null)
        .execute();
    },

    async getMe(user: AuthUser): Promise<AuthResponse> {
      const workspaces = await listUserWorkspaces(user.id);
      return {
        user,
        workspaces,
      };
    },
  };
}
