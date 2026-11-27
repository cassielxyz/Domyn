# DESIGN.md — Domyn Visual & Interaction Design System

**Product:** Domyn — *One Dashboard. Every Domain. Fully Automated.*  
**Style Direction:** Minimalism & Swiss Precision — Light-first, monochrome surfaces, near-black typography, hairline `1px` structural borders, and minimal blue (`#2563EB`) strictly reserved for primary actions and active operational focus.

---

## 1. Visual Philosophy & Anti-Patterns

Domyn feels like precision infrastructure tooling (inspired by Swiss grid typography and quiet developer control planes).

- **Light Mode Default:** Pure white cards on an ultra-subtle zinc canvas; no dark-mode-first defaults or neon SaaS tropes.
- **No Visual Clutter:** Zero decorative gradients, zero glassmorphism blurs on cards, zero rainbow metric cards, zero ornamental charts, and zero gratuitous entrance choreography.
- **Hierarchy via Typography & Hairlines:** Structural separation uses `1px solid` borders, crisp tabular alignment, and clear weight contrast rather than heavy shadows.

---

## 2. Color & Semantic Tokens (Tailwind v4 `@theme` + CSS Custom Properties)

| Token | Hex Value | Role | Contrast Check |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FAFAFA` | App shell & page background | — |
| `--bg-surface` | `#FFFFFF` | Primary cards, tables, sheets, dialogs | — |
| `--bg-muted` | `#F4F4F5` | Subtle hover rows, code pills, secondary badges | — |
| `--text-primary` | `#09090B` | Headings, domain names, primary data | > 18:1 on `#FFFFFF` |
| `--text-secondary` | `#52525B` | Body labels, metadata, descriptions | > 7:1 on `#FFFFFF` |
| `--text-muted` | `#71717A` | Timestamps, table column headers, hints | ≥ 4.6:1 on `#FFFFFF` |
| `--border-subtle` | `#E4E4E7` | Hairline borders, table dividers, sidebar rules | — |
| `--border-strong` | `#D4D4D8` | Input borders, hover outlines | — |
| `--accent-primary` | `#2563EB` | Primary CTA buttons, active focus rings, active nav indicator | 5.17:1 white text on `#2563EB` |
| `--accent-primary-hover` | `#1D4ED8` | Primary CTA hover state | > 6.5:1 white text |
| `--accent-subtle` | `#EFF6FF` | Selected row tint, informational active banner | — |
| `--status-success` | `#15803D` (bg `#F0FDF4`, border `#BBF7D0`) | Verified / Active / SSL Active states only | ≥ 4.8:1 text |
| `--status-warning` | `#B45309` (bg `#FFFBEB`, border `#FDE68A`) | Pending propagation / Awaiting approval / Expiring soon | ≥ 5.0:1 text |
| `--status-danger` | `#B91C1C` (bg `#FEF2F2`, border `#FECACA`) | Failed / Misconfigured / Destructive action | ≥ 5.9:1 text |

*Rule:* Never hardcode raw Tailwind colors (`bg-blue-500`, `text-emerald-600`) inside components. Always map through semantic classes/tokens (`bg-primary`, `text-muted-foreground`, `StatusBadge`).

---

## 3. Typography & Scale

- **UI Sans:** `Inter` (`--font-sans`) — clean, geometric neutrality, weights `400`, `500`, `600`.
- **Technical Monospace:** `JetBrains Mono` (`--font-mono`) — used exclusively for domain FQDNs (when tabular alignment helps), IPv4/IPv6 targets, DNS record values, TTLs, nameservers, and key previews.
- **Numeric Precision:** Apply `tabular-nums` on all metric counts, expiration dates, TTLs, and IP columns.
- **Typographic Restraint:**
  - Sentence case for UI labels and copy (never noisy all-caps tracked eyebrows everywhere).
  - Ellipsis character `…` instead of `...` in loading strings (`"Syncing domains…"`, `"Verifying DNS…"`).
  - Headings use `text-wrap: balance`; maximum prose line width `72ch`.

| Role | Size / Line-Height | Weight | Tracking |
| :--- | :--- | :--- | :--- |
| Page Title (`h1`) | `24px / 32px` | `600` | `-0.02em` |
| Section Heading (`h2`) | `16px / 24px` | `600` | `-0.01em` |
| Card Title / Drawer Title | `14px / 20px` | `600` | `0` |
| Body / Table Cell | `14px / 20px` | `400` | `0` |
| Secondary Metadata / Caption | `12px / 16px` | `400`–`500` | `0` |
| Mono DNS Value / FQDN | `13px / 18px` | `400` | `0` |

---

## 4. Layout Grid, Spacing & Elevation

- **Spacing Scale:** Strict `4px` base unit (`gap-1` `4px`, `gap-2` `8px`, `gap-3` `12px`, `gap-4` `16px`, `gap-6` `24px`, `gap-8` `32px`). Never use `space-x-*` / `space-y-*`; always use `flex`/`grid` with `gap-*`.
- **Radius Scale:** Crisp, subtle corners — `rounded-md` (`6px`) for buttons/inputs, `rounded-lg` (`8px`) for cards/tables/dialogs, `rounded-full` for status dots and pills.
- **Shadows:** Flat by default (`border border-border` only); subtle `shadow-sm` reserved strictly for floating popovers, dropdowns, and elevated dialogs (`--shadow-popover: 0 4px 16px -2px rgb(9 9 11 / 0.08)`).

---

## 5. Responsive Viewport Architecture

Every page must pass Playwright verification with zero horizontal overflow at all 4 breakpoints:

| Breakpoint | Width | Navigation | Domains View | Detail & Actions |
| :--- | :--- | :--- | :--- | :--- |
| **Desktop** | `≥ 1280px` (`1440×900`) | Expandable left sidebar (`240px` expanded / `64px` collapsed with keyboard toggle) | Full multi-column `Table` + bulk toolbar + inline status pills | Right-hand contextual `Sheet` (`max-w-xl`) for domain detail, DNS inspector, and step-by-step progress timeline |
| **Laptop** | `1024–1279px` (`1024×768`) | Collapsible/compact sidebar (`64px` icon rail expandable on hover/toggle) | Responsive `Table` prioritizing Domain, Registrar, CF, Vercel, Status; secondary columns in drawer | Right-hand `Sheet` |
| **Tablet** | `768–1023px` (`768×1024`) | Compact icon rail or slide-over `Sheet` menu | Adaptive card-table / compact 2-row table items | Right-hand `Sheet` (`w-full max-w-lg`) |
| **Mobile** | `375–767px` (`375×812`) | Sticky top header + fixed bottom navigation bar (≤ 5 primary items: Overview, Domains, Subdomains, Providers, More) with `env(safe-area-inset-bottom)` | Stacked `DomainCard` list with single-tap `Continue Process` / details trigger | Full-width bottom `Drawer` / `Sheet`, full-width form inputs, minimum `44×44px` (`min-h-11 min-w-11`) touch targets |

---

## 6. Component & Interaction Engineering Rules

1. **shadcn/ui Composition Discipline:**
   - Forms strictly use `FieldGroup`, `Field`, `FieldLabel`, `FieldDescription`, and `data-invalid` + `aria-invalid` inline validation.
   - Modals (`Dialog`) for focused creation flows (Connect Provider, Create Subdomain); `AlertDialog` for destructive or NS-mutating confirmations; `Sheet` (`side="right"`) for Domain Inspector & Automation Timeline; `Empty` for zero-state onboarding; `Skeleton` for async loading; `Sonner` for non-blocking toast notifications (`aria-live="polite"`).
2. **Emil Kowalski Motion & Tactile Precision:**
   - Custom easing: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`.
   - Button press tactile feedback: `active:scale-[0.97]` (`120ms` `var(--ease-out)`), gated safely without layout shift.
   - Popovers/dropdowns scale from `scale(0.96)` + `opacity: 0` with `transform-origin: var(--transform-origin)` (`150ms` `var(--ease-out)`). Never animate from `scale(0)` and never use `transition: all`.
   - **Zero animation on keyboard-initiated actions** (command palette, keyboard row navigation).
   - **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` eliminates positional transforms while preserving subtle `150ms` opacity fades.
3. **Accessibility & Keyboard Guarantees:**
   - Every icon-only button has explicit `aria-label`; decorative SVGs have `aria-hidden="true"`.
   - Visible `:focus-visible` `2px` `#2563EB` focus ring (`outline-offset: 2px`) across every control, table row action, and modal trigger.
   - URL query parameters reflect filter/search/tab/selected-domain state for deep linking and browser back/forward navigation.
4. **Domain Status Matrix Component Pattern:**
   Each domain detail drawer renders a crisp monochrome status checklist matching Section 11:
   - `Cloudflare:` `Connected` / `Pending NS` / `Not configured`
   - `Nameservers:` `Verified` / `Propagating` / `Mismatch`
   - `Vercel:` `Connected` / `Challenge required` / `Not attached`
   - `DNS:` `Verified` / `Misconfigured`
   - `SSL:` `Active` / `Provisioning`
   - `Subdomains:` `<N> configured`
   - Primary workflow button: **Continue Process** (intelligently jumps to the next safe automated or approval step for that domain).
