import { describe, expect, it } from 'vitest';
import { createOpenApiDocument } from './openapi.js';

type OpenApiDocument = ReturnType<typeof createOpenApiDocument>;

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

const EXPECTED_OPERATIONS = [
  'GET /api/health/live',
  'GET /api/health/ready',
  'GET /api/openapi.json',
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'GET /api/auth/me',
  'POST /api/workspaces',
  'GET /api/workspaces/{workspaceId}/members',
  'PATCH /api/workspaces/{workspaceId}/members/{userId}',
  'DELETE /api/workspaces/{workspaceId}/members/{userId}',
  'GET /api/workspaces/{workspaceId}/invitations',
  'POST /api/workspaces/{workspaceId}/invitations',
  'DELETE /api/workspaces/{workspaceId}/invitations/{invitationId}',
  'POST /api/invitations/{token}/accept',
  'GET /api/workspaces/{workspaceId}/work-items',
  'POST /api/workspaces/{workspaceId}/work-items',
  'GET /api/workspaces/{workspaceId}/work-items/{workItemId}',
  'PATCH /api/workspaces/{workspaceId}/work-items/{workItemId}',
  'POST /api/workspaces/{workspaceId}/work-items/{workItemId}/submit-approval',
  'POST /api/workspaces/{workspaceId}/work-items/{workItemId}/approval/decide',
  'GET /api/workspaces/{workspaceId}/work-items/{workItemId}/comments',
  'POST /api/workspaces/{workspaceId}/work-items/{workItemId}/comments',
  'POST /api/workspaces/{workspaceId}/work-items/{workItemId}/attachments',
  'PUT /api/storage/stub/{storageKey}',
  'GET /api/workspaces/{workspaceId}/work-items/{workItemId}/attachments/{attachmentId}/download',
  'GET /api/workspaces/{workspaceId}/audit-entries',
  'GET /api/workspaces/{workspaceId}/notifications',
  'POST /api/workspaces/{workspaceId}/notifications/{notificationId}/read',
  'POST /api/workspaces/{workspaceId}/notifications/read-all',
];

const UNPROTECTED_OPERATIONS = [
  'GET /api/health/live',
  'GET /api/health/ready',
  'GET /api/openapi.json',
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/invitations/{token}/accept',
];

const REQUIRED_COMPONENT_SCHEMAS = [
  'ProblemDetails',
  'WorkItem',
  'Approval',
  'Comment',
  'AttachmentMetadata',
  'Notification',
  'AuditEntry',
];

interface OperationUnderTest {
  security?: Record<string, string[]>[];
  parameters?: { name?: string; in?: string; required?: boolean }[];
  requestBody?: { content?: Record<string, { schema?: unknown }> };
  responses?: Record<string, { content?: Record<string, { schema?: unknown }> }>;
}

function getOperation(
  doc: OpenApiDocument,
  path: string,
  method: (typeof HTTP_METHODS)[number],
): OperationUnderTest | undefined {
  const pathItem: unknown = doc.paths?.[path];
  if (pathItem === null || typeof pathItem !== 'object') {
    return undefined;
  }
  const operation: unknown = (pathItem as Record<string, unknown>)[method];
  if (operation === null || typeof operation !== 'object') {
    return undefined;
  }
  return operation as OperationUnderTest;
}

function parseExpectedOperation(entry: string): {
  method: (typeof HTTP_METHODS)[number];
  path: string;
} {
  const separatorIndex = entry.indexOf(' ');
  if (separatorIndex === -1) {
    throw new Error(`Malformed expected operation: ${entry}`);
  }

  return {
    method: entry.slice(0, separatorIndex).toLowerCase() as (typeof HTTP_METHODS)[number],
    path: entry.slice(separatorIndex + 1),
  };
}

function collectRefs(value: unknown, refs: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectRefs(item, refs);
    }
    return refs;
  }

  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (key === '$ref' && typeof nested === 'string') {
        refs.push(nested);
        continue;
      }
      collectRefs(nested, refs);
    }
  }

  return refs;
}

describe('OpenAPI 3.1 document', () => {
  const doc = createOpenApiDocument();

  it('generates a valid 3.1.0 document with API metadata', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Orbitdesk API');
    expect(doc.info.version).toBe('0.1.0');
    expect(doc.servers?.[0]?.url).toBe('/');
  });

  it('registers every documented method and path exactly once', () => {
    const actualOperations = Object.entries(doc.paths ?? {})
      .flatMap(([path, pathItem]) =>
        HTTP_METHODS.filter((method) => Object.prototype.hasOwnProperty.call(pathItem, method)).map(
          (method) => `${method.toUpperCase()} ${path}`,
        ),
      )
      .sort();

    expect(actualOperations).toEqual([...EXPECTED_OPERATIONS].sort());
  });

  it('exposes the required DTO components', () => {
    const schemaNames = Object.keys(doc.components?.schemas ?? {});

    for (const name of REQUIRED_COMPONENT_SCHEMAS) {
      expect(schemaNames).toContain(name);
    }
  });

  it('resolves every $ref to a registered component schema', () => {
    const schemaNames = Object.keys(doc.components?.schemas ?? {});
    const refs = collectRefs(doc);

    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref.startsWith('#/components/schemas/')).toBe(true);
      const name = ref.slice('#/components/schemas/'.length);
      expect(schemaNames).toContain(name);
    }
  });

  it('documents the HttpOnly session cookie security scheme', () => {
    expect(doc.components?.securitySchemes?.['sessionCookie']).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: 'orbitdesk_session',
    });
  });

  it('requires the session cookie on every protected operation', () => {
    for (const entry of EXPECTED_OPERATIONS) {
      const { method, path } = parseExpectedOperation(entry);
      const expectedSecurity = UNPROTECTED_OPERATIONS.includes(entry)
        ? undefined
        : [{ sessionCookie: [] }];

      expect(getOperation(doc, path, method)?.security).toEqual(expectedSecurity);
    }
  });

  it('returns RFC 9457 problem details with a ProblemDetails $ref for every error status', () => {
    for (const path of Object.keys(doc.paths ?? {})) {
      for (const method of HTTP_METHODS) {
        const operation = getOperation(doc, path, method);
        if (operation === undefined) {
          continue;
        }

        for (const [status, response] of Object.entries(operation.responses ?? {})) {
          const statusCode = Number(status);
          if (Number.isNaN(statusCode) || statusCode < 400) {
            continue;
          }

          expect(response.content?.['application/problem+json']).toEqual({
            schema: { $ref: '#/components/schemas/ProblemDetails' },
          });
        }
      }
    }
  });

  it('references the contract schemas from request bodies and parameters', () => {
    const createWorkItem = getOperation(doc, '/api/workspaces/{workspaceId}/work-items', 'post');
    expect(createWorkItem?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/CreateWorkItemRequest',
    });

    const decideApproval = getOperation(
      doc,
      '/api/workspaces/{workspaceId}/work-items/{workItemId}/approval/decide',
      'post',
    );
    expect(decideApproval?.requestBody?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/DecideApprovalRequest',
    });

    const listWorkItems = getOperation(doc, '/api/workspaces/{workspaceId}/work-items', 'get');
    const parameterNames = (listWorkItems?.parameters ?? []).map(
      (parameter) => `${parameter.in}:${parameter.name}`,
    );
    expect(parameterNames).toContain('path:workspaceId');
    expect(parameterNames).toContain('query:q');
    expect(parameterNames).toContain('query:limit');
  });
});
