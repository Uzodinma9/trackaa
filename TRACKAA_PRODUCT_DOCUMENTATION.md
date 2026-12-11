# TRACKAA Product Documentation and Codebase Audit

**Audit date:** 11 December 2026  
**Audit scope:** Repository source files, checked-in Supabase migrations, package configuration, PWA configuration, and implementation status documentation available in the workspace.  
**Live verification limitation:** This audit did not query the deployed Vercel site or live Supabase project, and did not use authenticated production accounts. Migration deployment and live database behavior are therefore not claimed as verified.

## 1. Executive summary

### 1.1 What Trackaa is

TRACKAA is a personal finance and salary-management web application for recording income and expenses, organising spending categories, creating monthly budgets, tracking financial commitments, capturing receipt images, and planning discretionary spending until the next payday.

The implemented interface uses Nigerian naira (`₦`) and Lagos/Africa time-zone-aware date handling.

### 1.2 What has already been built

The repository contains:

- Supabase email/password, Google OAuth, and anonymous guest authentication.
- A responsive React dashboard split into Home, Analytics, Transactions, Budget, Profile, and Smart Spend views.
- Manual income, expense, and savings transaction entry.
- Full client-side receipt image upload and manual transaction review, with private Supabase Storage.
- User-owned category management, category spending limits, custom categories, archive/restore behavior, and 17 simplified default expense/savings categories.
- Monthly category budgets.
- Opening-balance setup and opening-balance corrections.
- Commitment creation, one-time and monthly commitment periods, payment recording, existing-expense linking, unlinking, cancellation, category reassignment, waivers, and audit history.
- Safe-to-Spend calculation.
- Rule-based Smart Spend payday planning, weekday/weekend weighting, historical-spending weighting, manual allocations, rollover logic, and overspend adjustments.
- PWA manifest and service-worker generation.

### 1.3 Most important working features

The following areas have complete frontend and backend integration code, but require live migration/account verification:

- Authentication and session restoration.
- Manual transaction entry.
- Private receipt capture and manual confirmation.
- Category and budget management.
- Commitment management and linked payments.
- Rule-based Smart Spend planning.
- Responsive desktop/mobile navigation.

### 1.4 Current technical architecture

- Frontend: React 19 with TypeScript.
- Build tool: Vite 8.
- Backend and database: Supabase/PostgreSQL.
- Authentication: Supabase Auth.
- Storage: Supabase Storage private receipt bucket.
- State: local React state and hooks; no separate state-management library.
- Routing: application-path routing with `window.history` for authentication and hash-based routing for dashboard views.
- PWA: `vite-plugin-pwa` with an auto-updating generated service worker.
- Deployment target: Vercel, according to the product brief; no Vercel-specific configuration file is present in the inspected repository.

### 1.5 Major incomplete areas

- No OCR/AI receipt extraction is implemented.
- No notifications or push-notification system is implemented.
- No report export, downloadable statements, or separate report-generation flow is implemented.
- No account-deletion or privacy-management flow is implemented.
- No UI exists for editing or deleting previously recorded transactions.
- Budget UI supports creation and viewing, but not editing or deleting category budgets.
- Smart Spend is rule-based rather than connected to an external AI API.
- Live migration, RLS, storage, OAuth, and end-to-end account behavior were not verified.
- The repository README is still the generic Vite template rather than product documentation.

### 1.6 Recommended next steps

1. Apply all six migrations in sequence to the deployed Supabase project and verify RLS and storage policies with separate test accounts.
2. Add end-to-end tests for authentication, transactions, budgets, commitments, receipt review, and payday rollover.
3. Complete transaction edit/delete controls and budget edit/delete controls.
4. Configure server-side receipt OCR and retain manual verification.
5. Add notifications, report export, account deletion, and privacy controls.
6. Replace the generic README and retain this product document as a maintained source of product truth.

---

## 2. Product overview

### 2.1 Product name

The source consistently uses **TRACKAA** as the product name. PWA metadata uses the short name **Tracka**, while the HTML title and logo use **TRACKAA**.

### 2.2 What Trackaa does

TRACKAA combines expense and income tracking with monthly budgeting and salary-oriented planning.

Users can:

- Sign up, log in, continue with Google, or use a guest account.
- Record income, expenses, and savings.
- Capture and manually review receipt images.
- Organise spending into categories and category spending limits.
- Create monthly category budgets.
- Track recurring and one-time financial commitments.
- Calculate a Safe-to-Spend figure based on available money, unspent budgets, and commitment reservations.
- Generate and accept dated Smart Spend allocations until a payday.
- View financial summaries, transaction history, budget progress, and commitment information.

### 2.3 Problem solved

TRACKAA aims to help a salary earner know:

- What money came in.
- What money was spent.
- What remains allocated to budgets.
- What commitments remain outstanding.
- How much discretionary money may remain.
- How the remaining discretionary money could be distributed across the days until payday.

### 2.4 Target users

The implementation indicates individual salary earners and personal-finance users, particularly users who:

- Budget by month and expense category.
- Need to reserve rent, bills, savings, and recurring obligations.
- Want manually dated Nigerian currency transaction tracking.
- Prefer a mobile-first standalone PWA experience.

### 2.5 Core value proposition

TRACKAA is positioned as “a personal finance and salary management assistant” rather than only an expense tracker.

Its strongest differentiators in the checked-in code are:

- Nigerian naira formatting.
- Lagos/Africa time-zone handling.
- Commitment-aware Safe-to-Spend calculations.
- Rule-based daily and weekly spending allocations.
- Private receipt-image storage with manual review.

### 2.6 Main product objectives

1. Provide a clear view of income and expenses.
2. Make monthly budgets visible and understandable.
3. Prevent unallocated spending from being confused with budgeted or reserved money.
4. Help users preserve money until payday.
5. Support private mobile-first capture and data entry.

### 2.7 Implemented versus not implemented

- **Implemented in frontend and Supabase integration code:** authentication, transactions, budgets, categories, receipts, commitments, Safe to Spend, Smart Spend, PWA.
- **Rule-based only:** Smart Spend recommendations.
- **Not implemented:** external AI API, OCR, notifications, report export, account deletion, privacy settings.
- **Unable to verify live:** deployed migrations, live RLS/storage behavior, OAuth provider setup, Vercel routing configuration, and real data results.

---

## 3. Complete feature inventory

### 3.1 Email/password registration

- **Purpose:** Create a permanent Trackaa account.
- **User actions:** Enter full name, email, password, and confirmation password.
- **Access:** Welcome screen → Create an account.
- **Implementation:** `src/Auth.tsx` calls `supabase.auth.signUp()` and requests an email redirect to `/login`.
- **Status:** **Partially implemented**; frontend and Supabase integration exist, but live email confirmation behavior is not verified.

### 3.2 Email/password login

- **Purpose:** Restore an existing account session.
- **User actions:** Enter email and password.
- **Access:** Welcome screen → Log in.
- **Implementation:** `signInWithPassword()` in `src/Auth.tsx`.
- **Status:** **Partially implemented**; backend integration exists and live success requires Supabase/Vercel verification.

### 3.3 Google OAuth login

- **Purpose:** Authenticate through Google.
- **User actions:** Select “Continue with Google.”
- **Implementation:** `signInWithOAuth({ provider: 'google' })` with dashboard redirect.
- **Status:** **Backend implemented** for the initiation flow, but provider credentials and allowed redirect domains are external configuration and **Unable to verify**.

### 3.4 Forgot password

- **Purpose:** Request a password reset link.
- **User actions:** Enter email.
- **Implementation:** `resetPasswordForEmail()` and `/reset-password` route.
- **Status:** **Partially implemented**; live email delivery and Supabase redirect configuration are not verified.

### 3.5 Password reset

- **Purpose:** Set a new password after a valid recovery session.
- **Access:** Password reset link.
- **Implementation:** `updateUser({ password })`.
- **Status:** **Partially implemented**; requires live recovery-link testing.

### 3.6 Anonymous guest account

- **Purpose:** Allow a user to try Trackaa without first creating an email/password account.
- **User actions:** Enter a name and continue as guest.
- **Implementation:** `signInAnonymously()` with the name in user metadata.
- **Status:** **Backend implemented** and **Unable to verify** against the live Supabase project.

### 3.7 Guest account upgrade

- **Purpose:** Convert the guest session to an email/password account.
- **Access:** Sidebar account action or guest profile controls.
- **Implementation:** `updateUser({ email, password })`.
- **Status:** **Partially implemented**; data migration semantics and email confirmation behavior require live testing.

### 3.8 Session restoration and logout

- **Purpose:** Keep a signed-in user authenticated after refresh and allow logout.
- **Implementation:** `getSession()`, `onAuthStateChange()`, and `auth.signOut({ scope: 'local' })`.
- **Status:** **Backend implemented**; live persistence requires testing.

### 3.9 Home page

- **Purpose:** Present only the primary actions.
- **Access:** Home navigation or `#home`.
- **Implemented cards:**
  - **Capture Receipt**
  - **Add Transaction**
  - **Trackaa Smart Spend** introduction
- **Status:** **Fully implemented** in the inspected frontend.

### 3.10 Capture Receipt

- **Purpose:** Store private receipt/screenshot images and later convert them into transactions.
- **User actions:** Take a photo or choose JPG/PNG/WebP, review a signed private preview, enter transaction details, and confirm or reject.
- **Limits:** 10 MB maximum, one file at a time.
- **Implementation:** Browser file input, Supabase Storage upload, `receipt_captures` row, signed URL, and `confirm_receipt_capture` RPC.
- **Status:** **Partially implemented**. Capture and manual confirmation are wired to Supabase. Receipt OCR, text extraction, confidence scoring, and duplicate detection are not implemented.

### 3.11 Add Transaction

- **Purpose:** Record income, ordinary expenses, or savings contributions.
- **User actions:** Choose a transaction type, description, amount, category when relevant, and date/time.
- **Implementation:** Supabase `expenses` insert.
- **Status:** **Fully implemented** in the source for add/create behavior.
- **Gap:** No transaction edit or delete UI was found.

### 3.12 Income/salary tracking

- **Purpose:** Record salary or other income.
- **Access:** Add Transaction → Income · salary.
- **Implementation:** `entry_type='income'`, no category ID.
- **Status:** **Backend implemented**. Salary is not a separate salary entity; it is a dated income transaction.

### 3.13 Expense tracking

- **Purpose:** Record ordinary spending against active expense categories.
- **Implementation:** `entry_type='expense'` with category ID and category name snapshot.
- **Status:** **Backend implemented** and visible in transaction/history calculations.
- **Gap:** No direct edit/delete UI.

### 3.14 Savings tracking

- **Purpose:** Record savings contributions separately from ordinary expenses.
- **Implementation:** `entry_type='savings'` with the active Savings category.
- **Status:** **Backend implemented** in the latest migration and frontend.
- **Gap:** Savings target allocations or savings goals are not implemented.

### 3.15 Transaction history

- **Purpose:** Review all recorded income, expense, and savings transactions.
- **Access:** Transactions navigation.
- **User actions:** Filter all/income/expense/savings and load more in batches of 50.
- **Implementation:** Paged Supabase reads in 500-row blocks, then client-side filtering.
- **Status:** **Fully implemented** for read/filter behavior. Only category reassignment is available for transactions; edit/delete is not.

### 3.16 Transaction category reassignment

- **Purpose:** Correct an expense category.
- **Access:** Transactions table category dropdown.
- **Implementation:** Direct Supabase update of category name and ID.
- **Status:** **Backend implemented** for ordinary expense rows.

### 3.17 Category management

- **Purpose:** Organise transactions and budgets.
- **User actions:** Add custom categories, search, edit owned category names/groups, set/remove spending limits, archive/restore categories.
- **Implementation:** `src/Categories.tsx` and Supabase category/limit tables.
- **Status:** **Partially implemented**. Frontend and migration policies exist, but live behavior still requires testing.

### 3.18 Category spending limits

- **Purpose:** Provide warning thresholds for categories.
- **Implementation:** `category_spending_limits` plus progress/limit UI.
- **Status:** **Backend implemented**.
- **Note:** Spending limits are warning thresholds, not the same as a monthly budget allocation.

### 3.19 Monthly budgets

- **Purpose:** Allocate salary money to expense categories for a selected month.
- **Access:** Budget page and Budget modal.
- **User actions:** Select month, category, and budget amount.
- **Implementation:** `budgets` table and `buildMonthlyBudgetSummary()`.
- **Status:** **Partially implemented**. Creation and read-only progress are implemented; no edit/delete UI exists.

### 3.20 Budget page

- **Purpose:** Show monthly budget and commitment management in one dedicated view.
- **Access:** Budget bottom/sidebar navigation.
- **Status:** **Fully implemented** in the frontend with data integration.

### 3.21 Commitment management

- **Purpose:** Plan one-time or recurring payments and reserve the money.
- **Access:** Budget page → Commitments section.
- **User actions:** Add/edit/cancel commitments, record or link payments, unlink payments, reassign period categories, and view audit history.
- **Implementation:** Supabase commitment tables and security-definer RPC functions.
- **Status:** **Backend implemented** and **Unable to verify live**.

### 3.22 Safe to Spend

- **Purpose:** Show discretionary money after opening money, budgets, and outstanding commitments.
- **Access:** Dedicated Smart Spend page.
- **Status:** **Partially implemented**. Frontend logic and database RPC exist, but the live migration and live calculated values are not verified.

### 3.23 Opening available balance

- **Purpose:** Establish money available before/at the point of Trackaa tracking.
- **Access:** Smart Spend → Safe-to-Spend setup/correction.
- **Implementation:** `create_safe_to_spend_setup()` and `adjust_safe_to_spend_opening()`.
- **Status:** **Backend implemented**; amount-correction audit is append-oriented.

### 3.24 Smart Spend rule engine

- **Purpose:** Allocate a positive Safe-to-Spend balance across days until payday.
- **Access:** Home → Explore Smart Spend or Smart Spend hash.
- **Implemented behavior:**
  - Next-payday calculation.
  - 1–31 monthly payday setting.
  - Weekend preference.
  - Weekday/weekend calendar weights.
  - Historical weekday pattern if 20+ expense records and at least 28 days of span exist.
  - Default weights when insufficient history exists.
  - Upcoming commitment deweighting.
  - Manual allocation constraints.
  - Rollover/reduction logic.
  - Accepted-plan persistence.
- **Status:** **Backend implemented** as rule-based logic; no external AI model or API.

### 3.25 Smart Spend UI

- **Purpose:** Show assistant messages, metrics, dated allocations, and progress.
- **Status:** **Fully implemented** in the inspected frontend.
- **No external AI:** The assistant explicitly identifies itself as a transparent rule-based assistant.

### 3.26 Analytics

- **Purpose:** Show monthly income, budgets, spending, remaining budget, breakdown, and insights.
- **Access:** Analytics navigation.
- **Implementation:** In-app derived calculations and category chart rendering.
- **Status:** **Frontend implemented** from live Supabase data. No report export or server-generated reports.

### 3.27 Profile

- **Purpose:** Display name, email, account type, and logout controls.
- **Access:** Profile navigation or topbar profile link.
- **Status:** **Fully implemented** for the fields shown.
- **Gap:** No profile editing, avatar management, account deletion, or privacy settings.

### 3.28 PWA installation

- **Purpose:** Install and launch Trackaa as a standalone mobile app.
- **Implementation:** `vite-plugin-pwa`, 192px/512px icons, manifest, theme-color, Apple touch icon, and service worker.
- **Status:** **Frontend/build implemented**. Live installation and offline behavior require browser testing.

### 3.29 Notifications

- **Status:** **Not implemented**. No push service, notification UI, or notification records were found.

### 3.30 Reports/export

- **Status:** **Not implemented**. Analytics is in-app only.

### 3.31 Account deletion/privacy

- **Status:** **Not implemented**. Database cascade relationships exist for some user-owned records, but no in-app deletion workflow or privacy screen is present.

---

## 4. Dashboard and user journey

### 4.1 Entry and authentication

The application starts from `src/main.tsx`, which mounts `App.tsx`.

`App.tsx` restores the session using Supabase, displays an auth loading state, and routes unauthenticated users to authentication screens.

Authentication paths:

| Path | Screen |
|---|---|
| `/` | Welcome |
| `/login` | Login |
| `/signup` | Sign-up |
| `/guest` | Anonymous guest |
| `/forgot-password` | Password reset request |
| `/reset-password` | Password reset |
| `/upgrade` | Guest upgrade |

When a session exists, the app forces authenticated routes to `/dashboard`, retaining hash content for dashboard subviews.

### 4.2 First-time user experience

An unauthenticated user sees the welcome screen with:

- Create an account.
- Log in.
- Continue with Google.
- Continue as Guest.

A guest or registered user reaches the dashboard only after Supabase establishes a session.

No onboarding wizard or sample tutorial was found. The first dashboard view is not pre-populated with demo financial data.

### 4.3 Home dashboard

The Home view is the only view that uses `activeSection === 'Home'`.

It shows exactly three feature cards:

1. **CAPTURE RECEIPT**
2. **ADD TRANSACTION**
3. **TRACKAA SMART SPEND**

The old Safe-to-Spend dashboard card is not rendered on Home in the inspected implementation.

### 4.4 Desktop navigation

The fixed left sidebar displays:

- Home
- Analytics
- Transactions
- Budget
- Profile

The sidebar also shows the product logo, a motivational note, account identity, logout, and guest upgrade action.

### 4.5 Mobile navigation

At widths below 780 px, the sidebar is hidden and replaced by a fixed bottom navigation bar containing the same five icons.

The bottom bar uses existing iconography and active styling. It does not create a duplicate navigation set at desktop.

### 4.6 Dashboard navigation behavior

Dashboard subpages are selected using URL hashes:

| Hash | View |
|---|---|
| `#home` | Home |
| `#analytics` | Analytics |
| `#transactions` | Transactions |
| `#budget` | Budget |
| `#profile` | Profile |
| `#smart-spend` | Trackaa Smart Spend |

The view state is initialised from the hash and synchronized through `hashchange`. Clicking only changes the rendered view; it does not render all dashboard sections simultaneously.

### 4.7 Smart Spend entry

The Home card provides an Explore button to `#smart-spend`. That dedicated view renders:

- Safe-to-Spend setup/card.
- Payday and weekend controls.
- Rule-based allocation plan.
- Dated spending recommendations.
- Smart Spend progress and assistant copy.

### 4.8 Receipt entry

The Capture Receipt card opens a modal. A separate Transactions page also includes an Add receipt action for the receipt inbox.

### 4.9 Add transaction entry

The Add Transaction card opens the existing transaction modal. Users can switch between expense, income/salary, and savings.

### 4.10 Profile entry

Profile is available from the bottom/sidebar navigation or topbar profile link.

---

## 5. Financial calculations

### 5.1 Income recording

Income is stored as an expense-table row with:

- `entry_type='income'`
- `category='Income'`
- `category_id=null`
- Positive `amount`
- Lagos-converted `occurred_at`

Monthly salary/income is the sum of income rows in the current Lagos calendar month.

### 5.2 Expense recording

Expenses are stored with:

- `entry_type='expense'`
- Positive amount.
- Category ID.
- Historical category-name snapshot.
- Dated transaction timestamp.

Monthly ordinary expenses are the sum of expense rows in the current Lagos calendar month.

Savings are stored separately with `entry_type='savings'` and excluded from ordinary expense totals.

### 5.3 Monthly totals

The dashboard loads all transaction history and separately derives the current month using a month-start and next-month-start timestamp pair.

Current-month totals:

- **Income:** sum of `income`.
- **Ordinary expenses:** sum of `expense`.
- **Savings:** sum of `savings`.

### 5.4 Budget calculations

`buildMonthlyBudgetSummary()`:

1. Filters to active expense categories.
2. Resolves each budget to a category ID or unique category name.
3. Adds expense transactions belonging to that category.
4. Calculates remaining and unspent amounts in integer kobo.
5. Calculates percentage, excess, and status.

Statuses:

- `on-track`: below 80%.
- `approaching`: at least 80% and less than 100%.
- `reached`: exactly 100%.
- `exceeded`: above 100%.

Total budget remaining can be negative because exceeded category amounts are included as negative remaining values. The summary exposes `unspentAllocations` as zero-clamped unspent totals for Safe-to-Spend purposes.

### 5.5 Remaining budget

For a category:

- `remaining = budget - spent`.
- `unspent = max(remaining, 0)`.

Across categories:

- `totalRemaining` sums potentially negative remaining values.
- `unspentAllocations` sums only positive values.

Safe-to-Spend uses `unspentAllocations`, not `totalRemaining`.

### 5.6 Safe to Spend

The code calculates:

```text
Safe to Spend =
tracked money
- unspent category budget allocations
- outstanding commitment reservations not covered by unspent category budgets
```

The fallback tracked-money calculation is:

```text
income - ordinary expenses - savings
```

The database RPC `get_safe_to_spend()` is used when an opening balance setup exists. It incorporates an opening amount and cumulative opening corrections.

Commitment reservation matching:

- A reservation is considered covered if there is an unspent allocation in the same category.
- The remaining commitment reserve outside budgets is deducted once.
- The frontend requires the total commitment reservations to match the reserved amount returned by the RPC.

If no setup exists, the UI can ask for an opening available balance and then set that setup using `create_safe_to_spend_setup()`.

### 5.7 Salary and commitment budgeting

There is no single salary table or salary budget entity. Salary is represented by an income transaction, and budget allocations are separate `budgets` rows.

Commitments are separate one-time or monthly obligations, and their outstanding periods are reserved against Safe-to-Spend.

### 5.8 Smart Spend allocation

`generateSmartSpendPlan()`:

1. Finds the next payday for the configured day.
2. Creates one allocation for every calendar date from today until (but not including) payday.
3. Assigns default weights based on weekday.
4. Applies the weekend preference.
5. Uses historical weights if sufficient data exists.
6. Deweights days immediately before/at commitment due dates.
7. Distributes cents proportionally by weight using largest-remainder distribution.

Default weight pattern:

- Sunday: 1.4
- Saturday: 1.1
- Monday: 1.15
- Tuesday–Friday: 0.85

The default weights are multiplied by the selected weekend preference on Saturday/Sunday.

Historical data requires at least 20 expense records and a 28-day record span.

### 5.9 Rollover

For an accepted plan, the logic:

- Subtracts today's discretionary spending from today's planned allocation.
- Carries a `safeBalance - scheduledTotal` remainder forward when the plan has started and today is after the plan start.
- Constrains the result to the current Safe-to-Spend maximum.
- Never adds money beyond Safe-to-Spend.

Overspending is not subtracted from a negative balance. It reduces future allocations and appears as a warning.

### 5.10 Automatic recalculation

Recalculation is triggered by:

- Expense/budget realtime Supabase subscriptions.
- Loading new transaction and budget data.
- Commitment data subscriptions.
- Payday and preference changes.
- Safe-to-Spend refresh events.
- Smart Spend state recalculation when props change.

### 5.11 Potential calculation issues

- Month calculations in `src/App.tsx` combine UTC-derived ISO boundaries with Lagos display logic; reviewed source uses careful month boundaries, but live DST/calendar edge cases need testing.
- `SafeToSpendCard` fallback and RPC calculations can differ if setup and fallback states do not reconcile.
- `calculateSafeToSpend()` rejects the calculation if commitment reservations do not exactly match the RPC reserved money.
- The current rollover logic first subtracts discretionary spend from today's plan and then redistributes a Safe-balance remainder; this can differ from a true cumulative remaining-balance model and requires scenario testing.
- `recalculateSmartSpendAllocations()` currently uses the original planned allocation for carry logic and may not preserve the exact manual distribution once the balance changes.
- `progressPercent` compares starting Safe-to-Spend with the current balance, not actual discretionary spending alone.
- The Analytics category chart uses `categoryTotal` based on category spending, not the total sum of all expense transactions, though it is only used for category distribution.

---

## 6. Database and data structure

### 6.1 Database technology

The backend is Supabase, built on PostgreSQL, with:

- Supabase Auth.
- Postgres tables and RLS.
- Supabase Storage.
- Supabase RPC functions.
- Realtime channels.

### 6.2 Tables visible in migrations

#### Core financial

- `expenses`
- `budgets`
- `categories`
- `category_spending_limits`

#### Receipt

- `receipt_captures`
- Private storage bucket `transactions-receipt`

#### Safe to Spend and commitments

- `safe_to_spend_setups`
- `safe_to_spend_opening_adjustments`
- `commitments`
- `commitment_periods`
- `commitment_payment_links`
- `commitment_period_waivers`
- `commitment_events`
- `commitment_payment_events`
- `commitment_period_events`

#### Smart Spend

- `smart_spend_preferences`

### 6.3 Key columns

#### `expenses`

- `id`
- `user_id`
- `description`
- `category`
- `category_id`
- `amount`
- `entry_type`: income, expense, savings
- `occurred_at`
- `created_at`

#### `budgets`

- `id`
- `user_id`
- `category`
- `category_id`
- `amount`
- `period_start`
- `period_end`

#### `categories`

- `id`
- `user_id`: null for shared defaults
- `category_type`: expense or savings
- `name`
- `group_name`
- `archived_at`

#### `receipt_captures`

- `id`
- `user_id`
- `image_path`
- `original_name`
- `content_type`
- `file_size`
- `status`
- `expense_id`
- `reviewed_at`

#### `smart_spend_preferences`

- `payday_day`
- `weekend_weight`
- `daily_allocations`
- `plan_start`
- `plan_end`
- `plan_start_balance`
- `updated_at`

### 6.4 Relationships

- Every financial/commitment preference record belongs to an authenticated `auth.users` record.
- Expenses and budgets point optionally to categories.
- A receipt capture points optionally to a confirmed expense.
- Commitments generate commitment periods.
- Commitment periods link to expenses through payment links.
- Waivers release commitment-period amounts.
- Commitment events and period/payment events provide audit records.
- Deleting a user cascades through many user-owned tables.
- Custom/deleted categories use null category relations where migration policies permit historical snapshot preservation.

### 6.5 Authentication storage

Authentication is managed by Supabase Auth. The frontend stores session state only through Supabase client/session handling.

The user name is read from `user_metadata.full_name`, with email-prefix fallback.

### 6.6 Frontend/backend communication

The frontend directly uses the Supabase JS client for:

- CRUD queries.
- Storage upload, signed URLs, and deletion.
- RPC calls for financial and commitment operations.
- Realtime subscriptions.
- Session/auth operations.

There is no separate custom REST API or server application in the repository.

### 6.7 Migration deployment

Six migration files are checked in. Their presence does not prove deployment.

Required order:

1. `20261106000100_private_user_data.sql`
2. `20261106000200_categories.sql`
3. `20261106000300_receipt_captures.sql`
4. `20261106000400_simplified_expense_categories_and_savings.sql`
5. `20261107000100_commitments_safe_to_spend.sql`
6. `20261209000100_smart_spend_preferences.sql`

The implementation status file explicitly states that live migration application was not verified.

---

## 7. Technology stack

### 7.1 Verified frontend

- React 19.
- React DOM 19.
- TypeScript 7.
- Vite 8.
- `@vitejs/plugin-react`.
- Browser native SVG icons.
- Custom CSS and responsive media queries.
- No UI component framework or chart library found.

### 7.2 Styling

The application uses custom:

- `src/index.css`
- `src/App.css`
- `src/Auth.css`

The design language uses forest green, lime, neutral off-white, circular avatars, cards, panels, and custom SVG icons.

### 7.3 Backend

- Supabase JS SDK.
- Supabase/PostgreSQL.
- SQL migration/RPC functions.
- Supabase Auth.
- Supabase Storage.
- Realtime subscriptions.

### 7.4 PWA

- `vite-plugin-pwa` 2.0.
- Auto-update registration.
- Standalone portrait manifest.
- 192×192 and 512×512 icons.
- Theme color `#16a34a`.

### 7.5 State management

- React `useState`.
- React `useEffect`.
- React `useMemo`.
- React `useCallback`.
- No Redux, Zustand, TanStack Query, or external state-management package found.

### 7.6 Routing

- No React Router dependency.
- Browser History API for auth paths.
- URL hash state for dashboard/subpage selection.
- No URL route for dashboard sections in server routing aside from hash routing.

### 7.7 Build and quality

- `npm run build`: `tsc -b && vite build`.
- `npm run lint`: Oxlint.
- `npm run dev`: Vite development server.
- `npm run preview`: Vite preview.

### 7.8 Hosting

Vercel is stated by the product brief as the deployed host. The repository has no Vercel configuration file or deployment workflow evidence in the inspected files.

---

## 8. Application architecture

### 8.1 Simplified beginner explanation

The application is a single-page React app:

1. `main.tsx` starts React.
2. `App.tsx` restores Supabase authentication and owns the main dashboard state.
3. The authenticated dashboard decides which view to render from a URL hash.
4. React calls Supabase directly for user data.
5. Specialized components handle auth, categories, commitments, and Smart Spend.
6. SQL migrations define database tables, functions, storage, and policies.

### 8.2 Project structure

```text
src/
  main.tsx                 React entry point
  App.tsx                  Main app, auth session, dashboard, transaction/budget UI
  App.css                  Dashboard styles
  Auth.tsx                 Authentication screens
  Auth.css                 Authentication styles
  Categories.tsx           Category manager
  Commitments.tsx          Commitment/Safe-to-Spend components
  SmartSpend.tsx           Smart Spend UI and preferences
  financials.ts            Budgets, commitments, and Safe-to-Spend calculations
  smartSpendModel.ts       Smart Spend allocation algorithms
  lib/supabase.ts          Supabase client setup
  index.css                Global styles

supabase/migrations/
  20261106000100_private_user_data.sql
  20261106000200_categories.sql
  20261106000300_receipt_captures.sql
  20261106000400_simplified_expense_categories_and_savings.sql
  20261107000100_commitments_safe_to_spend.sql
  20261209000100_smart_spend_preferences.sql

public/
  trackaa-logo.png
  pwa-192x192.png
  pwa-512x512.png
  favicon.svg
  icons.svg
```

### 8.3 Important components

- `AuthScreen`: all authentication and guest-account screens.
- `Dashboard`: loaded once authenticated; owns transactions, categories, budgets, receipts, navigation, and modals.
- `CategoryManager`: custom category and spending-limit management.
- `SafeToSpendCard`: opening setup, correction, and Safe-to-Spend data.
- `CommitmentsSection`: commitments and payment/audit flows.
- `SmartSpend`: preferences, plan generation, acceptance, manual edits, and dated recommendations.

### 8.4 Data flow

1. Supabase Auth creates a session.
2. `App.tsx` loads expenses, categories, limits, budgets, receipts, and historical spending.
3. React transforms database rows into dashboard models.
4. `buildMonthlyBudgetSummary()` derives budget metrics.
5. `CommitmentsSection` loads or creates commitment periods and passes reservations to the parent.
6. `calculateSafeToSpend()` combines tracked money, budgets, and commitments.
7. `SmartSpend` generates dated allocations from Safe-to-Spend and preferences.
8. Supabase realtime events or manual refreshes reload affected data.

### 8.5 Realtime behavior

Realtime subscriptions are used for:

- Expense changes.
- Budget changes.
- Commitment records, periods, payment links, and waivers.

The implementation reloads from database queries instead of applying realtime payload diffs.

---

## 9. Security and data handling

### 9.1 Authentication

Authentication is delegated to Supabase Auth:

- Email/password sign-up and login.
- Anonymous sign-in.
- Google OAuth.
- Password reset.
- Guest upgrade.

The frontend requires `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The source throws startup errors when these are absent.

Secret or private key values are not hard-coded or reproduced in this document.

### 9.2 User data isolation

Checked-in migrations enable RLS on:

- Expenses.
- Budgets.
- Categories.
- Category limits.
- Receipt captures.
- Commitment tables.
- Safe-to-Spend tables.
- Smart Spend preferences.

Most read/write policies require `(select auth.uid()) = user_id`.

Default categories are shared and readable, while custom categories are owner-scoped.

### 9.3 Storage isolation

The private `transactions-receipt` bucket has:

- 10 MB limit.
- JPG, PNG, and WebP MIME allowlist.
- User-folder ownership checks.
- Insert/read/delete storage policies.

Receipt metadata also stores image paths constrained to the owner's user ID folder.

### 9.4 API security

The frontend uses the Supabase publishable key, not a service-role key.

Mutating commitment and Safe-to-Spend operations use Supabase RPC functions with `auth.uid()` checks and grant execution only to authenticated users.

The `confirm_receipt_capture` function validates owner and category access before creating an expense.

### 9.5 Append and guard protections

The commitments migration includes:

- Append-only audit history triggers.
- Payment-link unlink-once guards.
- Protection against modifying linked commitment expenses.
- Protected period generation and waiver behavior.
- SQL `search_path` restrictions on functions.

### 9.6 Potential security concerns and limitations

- Live RLS and storage-policy behavior cannot be verified.
- The migrations are only useful if actually applied in the deployed project.
- Anonymous guest accounts are subject to the same authenticated RLS model, but guest/anon table access should be tested specifically.
- Google OAuth configuration is external to the repository.
- A publishable Supabase key is intentionally public; it must always rely on RLS and RPC security.
- No account-deletion workflow was found.
- No explicit privacy or consent screen was found beyond auth legal copy.
- No data-export flow was found.
- Realtime subscriptions use direct table channels and rely on RLS.

---

## 10. Bugs, limitations and gaps

### 10.1 Confirmed gaps from source

1. **No receipt OCR:** The UI explicitly says automatic extraction is not configured.
2. **No transaction edit/delete:** only category reassignment and add/create actions exist.
3. **No budget edit/delete:** Budget UI creates and reads budgets only.
4. **No notification system:** no push, email, or in-app notification implementation.
5. **No external AI integration:** Smart Spend is rule-based.
6. **No reports/export:** Analytics contains in-app summaries only.
7. **No account-deletion/privacy UI:** profile only exposes identity and logout.
8. **No live migration verification:** migrations may not be applied to the deployed database.
9. **Generic README:** product README is still the Vite starter template.
10. **PWA identity inconsistency:** the app name is TRACKAA, while PWA manifest uses “Tracka.”

### 10.2 Potential navigation issues

- Dashboard navigation uses hashes while authenticated routing is managed separately. Refreshing or opening a hash in an environment with SPA routing should be tested under Vercel.
- The topbar and Sidebar profile links use hashes and should switch views through `hashchange`.
- There is no explicit 404 or unsupported hash fallback beyond Home for unknown hashes.

### 10.3 Potential form/function issues

- Transaction form amount uses a minimum of `1`; migration functions accept positive numeric values, so amounts between zero and one may be rejected in UI but accepted in SQL. The UI wording is consistent for whole-naira entry but not for fractional minimum validation.
- Category reassignment UI does not support setting an expense back to an income or savings record.
- Category manager can archive custom categories but does not show a direct delete action.
- The receipt confirmation UI offers income, expense, and savings choices.
- Removing a receipt image happens before the receipt row deletion; if row deletion fails, an orphaned row can remain pointing to a missing file.
- Rejecting a receipt deletes storage first and database second, so partial failure can leave metadata behind.

### 10.4 Potential calculation issues

- Historical Smart Spend only activates with 20 expense records and at least 28 days.
- The historical weight calculation divides by weekday counts but may need a scenario test for sparse activity.
- `recalculateSmartSpendAllocations()` may redistribute unspent Safe-to-Spend across all dates and could require future-only rollover rules.
- Commitment forecasts marked as future reservations use category ID/name fields that are not currently returned from `buildUpcomingCommitmentReservations()` (`null` and empty name), while outstanding reservations are more specific. The Smart Spend planner recognizes due dates but the commitment category matching can differ.
- The opening balance RPC and frontend fallback could return a mismatch if setup or RPC errors are not handled consistently.

### 10.5 Data/dependency limitations

- Supabase environment variables are required at runtime. Missing values prevent app startup.
- The checked-in migrations do not include an automated deployment workflow.
- No test suite or test runner dependency was found.
- Build output had a bundle-size advisory over 500 kB in prior build verification, but this audit did not run or depend on that output.

### 10.6 Unable to verify

- Live login and logout.
- Live OAuth provider setup.
- Live Supabase migration status.
- RLS behavior with multiple users.
- Storage access with separate users.
- Receipt upload at Vercel.
- PWA install prompt and offline behavior.
- Live deployed dashboard and navigation.
- Production real-data calculations.
- External hosting redirects and SPA fallback behavior.

---

## 11. Product roadmap recommendations

### 11.1 Highest priority

1. Add a migration verification and deployment checklist.
2. Add end-to-end test accounts and automated tests.
3. Verify RLS and storage isolation with at least two authenticated users and guest accounts.
4. Complete transaction edit/delete.
5. Complete budget edit/delete.
6. Improve live reconciliation of Safe-to-Spend setup, opening corrections, budgets, and commitments.

### 11.2 High-value product improvements

1. Server-side receipt OCR with manual confirmation and confidence indicators.
2. Duplicate receipt detection.
3. Push and in-app reminders for commitments and budget limits.
4. Monthly reports and exportable CSV/PDF statements.
5. Search and date/category filters for transaction history.
6. Salary setup separate from ad-hoc income transactions.
7. Savings goals and investment allocation targets.

### 11.3 Smart Spend improvements

1. Add persisted expense activity by day for deterministic rollover.
2. Clarify accepted-plan baseline and cumulative overspend behavior.
3. Add future-only rollovers rather than rebalancing past dates.
4. Introduce optional external AI through a backend-only provider while keeping the rule engine as fallback.
5. Add previous pay-cycle performance history.

### 11.4 Account and security improvements

1. Add account deletion.
2. Add export of personal data.
3. Add privacy/consent and data-retention screens.
4. Add session/device management.
5. Consider MFA or additional auth options after usage is established.

### 11.5 Engineering improvements

1. Add unit tests for money and rollover calculations.
2. Add integration tests for Supabase RPC and RLS.
3. Add route-level tests for auth and hash navigation.
4. Split large page bundles to address chunk-size warnings.
5. Replace the template README with the product and setup documentation.
6. Add a CI build/lint/migration validation workflow.

---

## 12. Source evidence index

| Area | Evidence |
|---|---|
| React entry | `src/main.tsx` |
| Main app/dashboard/navigation | `src/App.tsx` |
| Dashboard styling | `src/App.css` |
| Authentication | `src/Auth.tsx`, `src/Auth.css` |
| Supabase client | `src/lib/supabase.ts` |
| Categories | `src/Categories.tsx` |
| Commitments/Safe to Spend | `src/Commitments.tsx` |
| Smart Spend UI | `src/SmartSpend.tsx` |
| Budget/Safe-to-Spend calculations | `src/financials.ts` |
| Smart Spend allocation model | `src/smartSpendModel.ts` |
| PWA configuration | `vite.config.ts`, `index.html` |
| Core financial tables/RLS | `supabase/migrations/20261106000100_private_user_data.sql` |
| Categories/limits | `supabase/migrations/20261106000200_categories.sql` |
| Receipt storage/capture confirmation | `supabase/migrations/20261106000300_receipt_captures.sql` |
| Savings/category forward migration | `supabase/migrations/20261106000400_simplified_expense_categories_and_savings.sql` |
| Commitments/Safe-to-Spend RPC | `supabase/migrations/20261107000100_commitments_safe_to_spend.sql` |
| Smart Spend preferences | `supabase/migrations/20261209000100_smart_spend_preferences.sql` |
| Existing implementation caveats | `TRACKAA_IMPLEMENTATION_STATUS.md` |

---

## 13. Audit conclusion

TRACKAA already contains a substantial personal-finance implementation spanning authentication, transaction tracking, private receipt storage, category and budget management, commitments, Safe-to-Spend, and rule-based Smart Spend.

The main remaining product limitations are not missing source scaffolding but missing external/live capabilities and complete lifecycle controls: OCR, notifications, reports/export, account deletion, transaction/budget editing and deletion, and verified deployed database and OAuth configuration.

This document distinguishes source implementation from live operation and should be maintained alongside the database migrations and deployment environment.
