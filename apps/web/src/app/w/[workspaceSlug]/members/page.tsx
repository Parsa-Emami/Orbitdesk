'use client';

import * as React from 'react';
import {
  createInvitationRequestSchema,
  type WorkspaceInvitation,
  type WorkspaceMember,
  type WorkspaceRole,
} from '@orbitdesk/contracts';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FOCUS_RING_CLASSES,
  FormField,
} from '@orbitdesk/ui';
import { useWorkspaceContext } from '../../../../features/workspace/workspace-context.js';
import {
  ApiClientError,
  createWorkspaceInvitation,
  listWorkspaceInvitations,
  listWorkspaceMembers,
  removeWorkspaceMember,
  revokeWorkspaceInvitation,
  updateWorkspaceMemberRole,
} from '../../../../lib/api-client.js';

interface AlertState {
  title: string;
  detail: string;
  requestId?: string | undefined;
}

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
};

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function WorkspaceMembersPage() {
  const { user, activeWorkspace } = useWorkspaceContext();
  const canManage = activeWorkspace.role === 'owner' || activeWorkspace.role === 'admin';
  const assignableRoles: WorkspaceRole[] =
    activeWorkspace.role === 'owner' ? ['owner', 'admin', 'member'] : ['admin', 'member'];

  const [members, setMembers] = React.useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = React.useState<WorkspaceInvitation[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [pageError, setPageError] = React.useState<AlertState | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);

  const [isInviteOpen, setIsInviteOpen] = React.useState(false);
  const [inviteEmail, setInviteEmail] = React.useState('');
  const [inviteRole, setInviteRole] = React.useState<WorkspaceRole>('member');
  const [inviteFieldError, setInviteFieldError] = React.useState<string | undefined>(undefined);
  const [inviteError, setInviteError] = React.useState<AlertState | null>(null);
  const [isInviting, setIsInviting] = React.useState(false);
  const inviteEmailRef = React.useRef<HTMLInputElement>(null);

  const loadData = React.useCallback(async () => {
    setIsLoading(true);
    setPageError(null);
    try {
      const membersPromise = listWorkspaceMembers(activeWorkspace.id);
      const invitationsPromise = canManage
        ? listWorkspaceInvitations(activeWorkspace.id)
        : Promise.resolve(null);

      const [membersRes, invitationsRes] = await Promise.all([membersPromise, invitationsPromise]);
      setMembers(membersRes.data.members);
      setInvitations(invitationsRes !== null ? invitationsRes.data.invitations : []);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setPageError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setPageError({
          title: 'Request Failed',
          detail: 'Unable to load workspace members.',
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [activeWorkspace.id, canManage]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleRoleChange(targetUserId: string, newRole: WorkspaceRole) {
    setPageError(null);
    setStatusMessage(null);
    setBusyKey(`role:${targetUserId}`);
    try {
      const res = await updateWorkspaceMemberRole(activeWorkspace.id, targetUserId, {
        role: newRole,
      });
      setMembers((prev) => prev.map((m) => (m.userId === targetUserId ? res.data.member : m)));
      setStatusMessage(
        `Updated ${res.data.member.displayName} to ${ROLE_LABELS[res.data.member.role]}.`,
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        setPageError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setPageError({
          title: 'Request Failed',
          detail: 'Unable to update member role.',
        });
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveMember(member: WorkspaceMember) {
    setPageError(null);
    setStatusMessage(null);
    setBusyKey(`remove:${member.userId}`);
    try {
      await removeWorkspaceMember(activeWorkspace.id, member.userId);
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
      setStatusMessage(`Removed ${member.displayName} from workspace.`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setPageError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setPageError({
          title: 'Request Failed',
          detail: 'Unable to remove workspace member.',
        });
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleInviteSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInviteError(null);
    setInviteFieldError(undefined);

    const parsed = createInvitationRequestSchema.safeParse({
      email: inviteEmail,
      role: inviteRole,
    });
    if (!parsed.success) {
      const emailIssue = parsed.error.issues.find((i) => i.path[0] === 'email');
      setInviteFieldError(emailIssue?.message ?? 'Please enter a valid email address.');
      inviteEmailRef.current?.focus();
      return;
    }

    setIsInviting(true);
    try {
      const res = await createWorkspaceInvitation(activeWorkspace.id, parsed.data);
      setInvitations((prev) => [res.data.invitation, ...prev]);
      setIsInviteOpen(false);
      setInviteEmail('');
      setInviteRole('member');
      setStatusMessage(
        res.data.inviteUrl !== undefined
          ? `Invitation sent to ${res.data.invitation.email}. Link: ${res.data.inviteUrl}`
          : `Invitation sent to ${res.data.invitation.email}.`,
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        setInviteError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setInviteError({
          title: 'Request Failed',
          detail: 'Unable to send invitation.',
        });
      }
    } finally {
      setIsInviting(false);
    }
  }

  async function handleRevokeInvitation(invitation: WorkspaceInvitation) {
    setPageError(null);
    setStatusMessage(null);
    setBusyKey(`revoke:${invitation.id}`);
    try {
      await revokeWorkspaceInvitation(activeWorkspace.id, invitation.id);
      setInvitations((prev) =>
        prev.map((inv) => (inv.id === invitation.id ? { ...inv, status: 'revoked' } : inv)),
      );
      setStatusMessage(`Revoked invitation for ${invitation.email}.`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setPageError({
          title: err.title,
          detail: err.detail,
          requestId: err.requestId,
        });
      } else {
        setPageError({
          title: 'Request Failed',
          detail: 'Unable to revoke invitation.',
        });
      }
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Members &amp; Invitations
          </h1>
          <p className="text-sm text-slate-600">
            Manage workspace membership roles and 7-day single-use invitations.
          </p>
        </div>

        {canManage ? (
          <Dialog
            open={isInviteOpen}
            onOpenChange={(open) => {
              setIsInviteOpen(open);
              if (!open) {
                setInviteError(null);
                setInviteFieldError(undefined);
              }
            }}
          >
            <DialogTrigger asChild>
              <Button>Invite member</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite workspace member</DialogTitle>
                <DialogDescription>
                  Send a 7-day single-use invitation to join {activeWorkspace.name}.
                </DialogDescription>
              </DialogHeader>

              {inviteError !== null ? (
                <div className="mt-4">
                  <Alert
                    variant="error"
                    title={inviteError.title}
                    requestId={inviteError.requestId}
                  >
                    {inviteError.detail}
                  </Alert>
                </div>
              ) : null}

              <form noValidate onSubmit={handleInviteSubmit} className="mt-4 space-y-4">
                <FormField
                  ref={inviteEmailRef}
                  id="invite-email"
                  name="email"
                  type="email"
                  label="Email address"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  error={inviteFieldError}
                  required
                />

                <div className="space-y-1.5">
                  <label htmlFor="invite-role" className="block text-sm font-medium text-slate-800">
                    Role
                  </label>
                  <select
                    id="invite-role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                    className={`h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 ${FOCUS_RING_CLASSES}`}
                  >
                    {assignableRoles.map((roleOption) => (
                      <option key={roleOption} value={roleOption}>
                        {ROLE_LABELS[roleOption]}
                      </option>
                    ))}
                  </select>
                </div>

                <DialogFooter>
                  <Button type="button" variant="secondary" onClick={() => setIsInviteOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" isLoading={isInviting}>
                    Send invitation
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>

      {pageError !== null ? (
        <Alert variant="error" title={pageError.title} requestId={pageError.requestId}>
          {pageError.detail}
        </Alert>
      ) : null}

      {statusMessage !== null ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-900"
        >
          {statusMessage}
        </div>
      ) : null}

      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm"
        >
          Loading members...
        </div>
      ) : (
        <>
          <section aria-labelledby="members-heading" className="space-y-3">
            <h2 id="members-heading" className="text-lg font-semibold text-slate-900">
              Members ({members.length})
            </h2>
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Member
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Role
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Joined
                    </th>
                    {canManage ? (
                      <th scope="col" className="px-4 py-3 text-right">
                        Actions
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {members.map((member) => {
                    const canEditRole =
                      activeWorkspace.role === 'owner' ||
                      (activeWorkspace.role === 'admin' && member.role !== 'owner');
                    const isRoleBusy = busyKey === `role:${member.userId}`;
                    const isRemoveBusy = busyKey === `remove:${member.userId}`;

                    return (
                      <tr key={member.userId}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">
                            {member.displayName}
                            {member.userId === user.id ? ' (You)' : ''}
                          </p>
                          <p className="text-xs text-slate-500">{member.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          {canManage && canEditRole ? (
                            <select
                              aria-label={`Role for ${member.displayName}`}
                              value={member.role}
                              disabled={isRoleBusy}
                              onChange={(e) =>
                                void handleRoleChange(
                                  member.userId,
                                  e.target.value as WorkspaceRole,
                                )
                              }
                              className={`h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 ${FOCUS_RING_CLASSES}`}
                            >
                              {assignableRoles.map((roleOption) => (
                                <option key={roleOption} value={roleOption}>
                                  {ROLE_LABELS[roleOption]}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                              {ROLE_LABELS[member.role]}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {formatShortDate(member.joinedAt)}
                        </td>
                        {canManage ? (
                          <td className="px-4 py-3 text-right">
                            <Button
                              variant="danger"
                              size="sm"
                              isLoading={isRemoveBusy}
                              aria-label={`Remove ${member.displayName}`}
                              onClick={() => void handleRemoveMember(member)}
                            >
                              Remove
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {canManage ? (
            <section aria-labelledby="invitations-heading" className="space-y-3">
              <h2 id="invitations-heading" className="text-lg font-semibold text-slate-900">
                Invitations ({invitations.length})
              </h2>
              {invitations.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
                  No invitations have been sent yet.
                </p>
              ) : (
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-600">
                      <tr>
                        <th scope="col" className="px-4 py-3">
                          Email
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Role
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Status
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Expires
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {invitations.map((invitation) => {
                        const isRevokeBusy = busyKey === `revoke:${invitation.id}`;
                        return (
                          <tr key={invitation.id}>
                            <td className="px-4 py-3 font-medium text-slate-900">
                              {invitation.email}
                            </td>
                            <td className="px-4 py-3 text-slate-700">
                              {ROLE_LABELS[invitation.role]}
                            </td>
                            <td className="px-4 py-3 capitalize text-slate-700">
                              {invitation.status}
                            </td>
                            <td className="px-4 py-3 text-slate-600">
                              {formatShortDate(invitation.expiresAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {invitation.status === 'pending' ? (
                                <Button
                                  variant="danger"
                                  size="sm"
                                  isLoading={isRevokeBusy}
                                  aria-label={`Revoke invitation for ${invitation.email}`}
                                  onClick={() => void handleRevokeInvitation(invitation)}
                                >
                                  Revoke
                                </Button>
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
