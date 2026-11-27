# Design System

## 1. Design Direction & Brand
- **Style & Mood:** Technical, clean, high-contrast operational workspace UI (inspired by Linear / GitHub Issues clarity, optimized for dense work queues and keyboard speed).
- **Design Principles:**
  - **Keyboard-First Operability:** Every core journey (switching workspaces, filtering queues, creating a `Work Item`, submitting or deciding an `Approval`) must be completable via keyboard with visible focus indicators.
  - **Explicit State Communication:** Never leave the user guessing whether an action is pending, succeeded, conflicted (`409`), or failed validation (`422`).
  - **Accessible by Default:** Built on Radix UI primitives and semantic HTML inside `packages/ui`, never relying on color alone to convey status or role.
- **Brand Voice:** Direct, concise, operational, and unambiguous. Use canonical domain terms from [GLOSSARY.md](../GLOSSARY.md) (`Workspace`, `Work Item`, `Request`, `Task`, `Approval`, `Approver`, `Membership`, `Invitation`).

## 2. Color Palette
> Note: The accessible high-contrast Tailwind CSS Slate/Indigo scales and `Inter` / `JetBrains Mono` typography below are the locked v1.0 design tokens for Orbitdesk.

- **Primary / Secondary:** `#4F46E5` (Indigo 600) / `#334155` (Slate 700)
- **Background / Surface:** `#F8FAFC` (Slate 50) / `#FFFFFF` (White)
- **Text / Muted Text / Border:** `#0F172A` (Slate 900) / `#475569` (Slate 600 — WCAG AA compliant) / `#E2E8F0` (Slate 200)
- **Semantic (Success / Warning / Error):** `#15803D` (Green 700 — `Approved` / `completed`) / `#B45309` (Amber 700 — `Pending` / `in_review` / `ChangesRequested`) / `#B91C1C` (Red 700 — `Rejected` / destructive / error)
- **Focus Ring:** `#4F46E5` (`2px` solid offset ring on `:focus-visible`)

## 3. Typography
- **Font Families (Heading / Body / Mono):**
  - Heading & Body: `Inter`, system-ui, `-apple-system`, sans-serif
  - Mono (IDs, timestamps, audit codes): `JetBrains Mono`, `ui-monospace`, monospace
- **Scale (H1 / H2 / H3 / Body / Small):**
  - `H1` (Page Title): `1.5rem` (`24px`) / `600` weight / `1.3` line-height
  - `H2` (Section Header): `1.25rem` (`20px`) / `600` weight / `1.35` line-height
  - `H3` (Card / Panel Title): `1rem` (`16px`) / `600` weight / `1.4` line-height
  - `Body` (Default UI & Copy): `0.875rem` (`14px`) / `400` weight / `1.5` line-height
  - `Small` (Badges, Metadata, Audit timestamps): `0.75rem` (`12px`) / `500` weight / `1.4` line-height

## 4. Spacing, Radius & Elevation
- **Base Unit & Scale:** `4px` base scale (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`, `48px`, `64px`).
- **Border Radius (Small / Medium / Large / Pill):**
  - Small (Inputs, Badges): `4px` (`rounded`)
  - Medium (Buttons, Cards, Dropdowns): `6px` (`rounded-md`)
  - Large (Modals, Panels): `8px` (`rounded-lg`)
  - Pill (Status chips): `9999px` (`rounded-full`)
- **Shadows (Small / Medium / Large):**
  - Prefer `1px` solid borders (`#E2E8F0`) over heavy shadows for lists and panels; use `shadow-sm` for cards and `shadow-lg` exclusively for floating Radix Dialogs/Popovers.

## 5. Core Components & States
All reusable primitives live in `packages/ui` and must be reused by `apps/web` features before creating feature-local components:
- **Buttons (`Primary` / `Secondary` / `Danger` / `Disabled` / `Loading`):**
  - Must support keyboard activation (`Enter` / `Space`), render `aria-busy="true"` + spinner during in-flight mutations, and disable duplicate submissions.
- **Inputs (`Default` / `Focus` / `Error` / `Disabled` / `Placeholder`):**
  - Every input must associate with an explicit `<label>` and link validation messages via `aria-describedby` and `aria-invalid="true"`.
- **Status & Kind Badges:**
  - Always combine **text label + icon/shape** (never color alone) for `Work Item` kind (`Request` vs `Task`), status (`open`, `in_progress`, `in_review`, `completed`, `rejected`, `cancelled`), and `Approval` state (`Pending`, `Approved`, `ChangesRequested`, `Rejected`).
- **Cards & Queue Rows:**
  - Compact `12px–16px` padding, `1px` border, keyboard roving/tab focus support so users can traverse work queues and open details via keyboard.
- **Navigation (Workspace Header / Sidebar / Mobile):**
  - Displays current `Workspace` slug (`/w/[workspaceSlug]`) prominently with an accessible Radix Dropdown/Switcher to switch workspaces, plus main navigation links (`Work Items`, `Approvals`, `Members & Invitations`, `Notifications`, `Activity / Audit`).
- **UI States (`Loading` / `Empty` / `Error` / `Success` / `Disabled`):**
  - **Loading:** Skeleton placeholders with `role="status"` and `aria-live="polite"`.
  - **Empty:** Actionable guidance (e.g., *"No work items match this filter — Create a Request or Task"*).
  - **Error:** Renders RFC 9457 `detail` and `requestId` inside an alert region (`role="alert"`) with a retry or recovery action (e.g., reload on `409 VERSION_CONFLICT`).
- **Icons:** `lucide-react`, default size `16px` (`w-4 h-4`), `aria-hidden="true"` when decorative.

## 6. Responsive & Accessibility
- **Breakpoints (Mobile / Tablet / Desktop):**
  - Mobile (`< 640px`): Single-column queue, collapsible navigation drawer.
  - Tablet (`640px – 1024px`): Two-pane layout with slide-over detail drawer.
  - Desktop (`> 1024px`): Persistent workspace sidebar + filterable work queue + side-by-side detail/approval/audit panel.
- **Accessibility (Non-Negotiable Invariant):**
  - Semantic HTMLlandmarks (`<header>`, `<nav>`, `<main>`, `<aside>`), WCAG 2.1 AA contrast (`>= 4.5:1` for text), full keyboard operability (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, arrow keys in Radix menus/tabs), focus trapping and restoration in modals, and `aria-live` announcements for async mutation feedback.
