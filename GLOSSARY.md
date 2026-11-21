# Orbitdesk

A multi-tenant workspace platform for team requests, tasks, and approvals.

## Language

### Tenancy & Identity

**Workspace**:
A multi-tenant team boundary that owns work items, memberships, invitations, and audit history.
_Avoid_: Tenant, Organization, Team, Account

**User**:
A global authenticated person who can belong to one or more workspaces.
_Avoid_: Account, Profile

**Membership**:
The association linking a User to a specific Workspace with an assigned Role.
_Avoid_: Member record, Seat

**Role**:
The workspace-scoped authority level (`Owner`, `Admin`, or `Member`) held by a Membership.
_Avoid_: Permission group

**Invitation**:
A workspace-scoped offer inviting an email address to join a Workspace with an initial Role.
_Avoid_: Invite link, Join request

**Session**:
An authenticated server-tracked period of access for a User, revocable immediately upon logout or security changes.
_Avoid_: Token, Cookie

### Work & Approvals

**Work Item**:
A tracked unit of work within a Workspace, categorized as either a Request or a Task, progressing through `open`, `in_progress`, `in_review`, `completed`, `rejected`, and `cancelled`.
_Avoid_: Ticket, Issue, Card

**Request**:
A Work Item submitted to seek a formal decision or approval.
_Avoid_: Approval ticket, Form

**Task**:
A Work Item representing an actionable piece of execution work.
_Avoid_: Todo, Subtask

**Approval**:
A single-stage decision lifecycle (`Pending`, `Approved`, `Rejected`, or `ChangesRequested`) attached to a Work Item during review.
_Avoid_: Sign-off, Workflow

**Approver**:
A workspace `Owner`, `Admin`, or explicitly designated `Member` authorized to record a decision on a pending Approval (never the Work Item's own requester).
_Avoid_: Reviewer, Signer

**Comment**:
A discussion message posted by a workspace Member on a Work Item.
_Avoid_: Note, Reply

**Attachment Metadata**:
Descriptive metadata for a file linked to a Work Item (filename, media type, byte size, and storage reference), stored separately from file bytes.
_Avoid_: File blob, Upload

### Audit & Notifications

**Audit Entry**:
An immutable record of a state transition, approval decision, or membership change within a Workspace.
_Avoid_: Log line, Event log

**Notification**:
A workspace-scoped alert delivered to a Member in response to a Work Item, Approval, or Membership change.
_Avoid_: Alert, Message
