# Graph Report - cx-commons  (2026-12-01)

## Corpus Check
- 54 files · ~33,897 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 6 file(s) not represented in the graph (top: (none) 3, .woff2 2, .css 1)

## Summary
- 512 nodes · 1026 edges · 20 communities (16 shown, 4 thin omitted)
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 77 edges (avg confidence: 0.93)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `1e41a1c2`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- api-error.ts
- i18n.ts
- Product CX Commons Platform (`@vdatacloud/cx-commons`)
- package.json
- agreement-sig.ts
- canton-id-view.ts
- Parser
- pending-approvals.ts
- compilerOptions
- cx-commons color list
- test-next-version.sh
- Releasing
- EyebrowLabel.astro
- status-colors.ts
- next-version.sh
- sync-api-error-fixtures.sh
- operation-status.ts
- push.test.ts
- oidc-pkce.ts
- api-client.ts

## God Nodes (most connected - your core abstractions)
1. `getTranslator()` - 24 edges
2. `renderApiErrorNotice()` - 19 edges
3. `Internationalization (`sdk/i18n`, `sdk/cx-messages`)` - 17 edges
4. `vitest` - 15 edges
5. `renderOperationStatus()` - 14 edges
6. `shortCantonId()` - 13 edges
7. `ApiError` - 12 edges
8. `renderCantonId()` - 12 edges
9. `mountOperationStatus()` - 12 edges
10. `Sign-in, API calls and markup (`sdk/oidc-pkce`, `sdk/api-client`, `sdk/html`)` - 12 edges

## Surprising Connections (you probably didn't know these)
- `SDK: in-page dialogs (`sdk/dialogs`)` --references--> `ApiError`  [INFERRED]
  docs/COMPONENTS.md → src/sdk/api-error.ts
- `5. Shared SDK Contracts (errors and ids)` --references--> `fromCantonError()`  [INFERRED]
  docs/ARCHITECTURE.md → src/sdk/api-error.ts
- `Sign-in, API calls and markup (`sdk/oidc-pkce`, `sdk/api-client`, `sdk/html`)` --references--> `ApiRequestError`  [INFERRED]
  README.md → src/sdk/api-client.ts
- `Sign-in, API calls and markup (`sdk/oidc-pkce`, `sdk/api-client`, `sdk/html`)` --references--> `errorFromResponse()`  [INFERRED]
  README.md → src/sdk/api-client.ts
- `Internationalization (`sdk/i18n`, `sdk/cx-messages`)` --references--> `renderApiErrorNotice()`  [INFERRED]
  README.md → src/sdk/api-error-notice.ts

## Import Cycles
- None detected.

## Communities (20 total, 4 thin omitted)

### Community 0 - "api-error.ts"
Cohesion: 0.07
Nodes (46): Props, ApiError, ApiErrorCodes, ApiErrorDetail, apiErrorFromResponse(), ApiErrorUpstream, atDetail(), bounded() (+38 more)

### Community 1 - "i18n.ts"
Cohesion: 0.06
Nodes (64): 7. `LanguageSwitcher.astro`, Component Props, Import Path, Usage Example, Internationalization (`sdk/i18n`, `sdk/cx-messages`), Props, t, year (+56 more)

### Community 2 - "Product CX Commons Platform (`@vdatacloud/cx-commons`)"
Cohesion: 0.05
Nodes (38): 1. Design System Tokens (Data Cloud LNF Scale), 2. Utility Classes & Glassmorphism, 3. Astro Integration Plugin Mechanics, 4. Zero JS Policy & Theme Persistence, 5. Shared SDK Contracts (errors and ids), Architecture & Design System Specification (`cx-platform`), Brand Color Palette (`--color-brand-*`), Plugin Lifecycle Flow (+30 more)

### Community 3 - "package.json"
Cohesion: 0.04
Nodes (44): author, description, devDependencies, astro, happy-dom, @tailwindcss/typography, typescript, vitest (+36 more)

### Community 4 - "agreement-sig.ts"
Cohesion: 0.13
Nodes (30): Agreement signing (`sdk/agreement-sig`), AGREEMENT_SCHEMA, agreementCanonical(), agreementHash(), AgreementKind, agreementMessage(), AgreementSigError, AgreementSigReason (+22 more)

### Community 5 - "canton-id-view.ts"
Cohesion: 0.13
Nodes (28): 6. `CantonId.astro`, Component Props, Import Path, Usage Example, 4. Architecture & Package Exports, Canonical API errors (`sdk/api-error`, `sdk/api-error-notice`, `components/ApiErrorNotice`), Canton ids (`sdk/canton-id`, `sdk/canton-id-view`, `components/CantonId`), Props (+20 more)

### Community 6 - "Parser"
Cohesion: 0.08
Nodes (26): 1. `Nav.astro`, 2. `Footer.astro`, 3. `StatusBadge.astro`, 4. `EyebrowLabel.astro`, 5. `ApiErrorNotice.astro`, Component Props, Component Props, Component Props (+18 more)

### Community 7 - "pending-approvals.ts"
Cohesion: 0.15
Nodes (21): Pending approvals (`sdk/pending-approvals`), confirmDialog(), promptDialog(), act(), actionsFor(), ApprovalAction, ApprovalDecision, BUTTON_TONE (+13 more)

### Community 8 - "compilerOptions"
Cohesion: 0.17
Nodes (11): compilerOptions, allowJs, declaration, isolatedModules, module, moduleResolution, outDir, skipLibCheck (+3 more)

### Community 10 - "cx-commons color list"
Cohesion: 0.25
Nodes (7): Action tiers (warm = dangerous, cool = safe), Brand scale (500 = logo blue), cx-commons color list, Implementation checklist, Navigation (same in both modes), Status badges, Surfaces and text

### Community 11 - "test-next-version.sh"
Cohesion: 0.70
Nodes (4): c(), expect(), test-next-version.sh script, tg()

### Community 12 - "Releasing"
Cohesion: 0.50
Nodes (3): Automated (default), Major releases, Releasing

### Community 17 - "operation-status.ts"
Cohesion: 0.10
Nodes (36): Streaming and long-running writes (`sdk/push`, `sdk/operations`, `sdk/operation-status`, `components/OperationStatus`), Props, el(), elapsedText(), formatElapsed(), hydrateOperationStatus(), hydrateOperationStatuses(), MountedOperationStatus (+28 more)

### Community 18 - "push.test.ts"
Cohesion: 0.14
Nodes (12): openStream(), pump(), PushEvent, SSEParser, StreamHTTPError, StreamOptions, streamResponse(), subscribe() (+4 more)

### Community 19 - "oidc-pkce.ts"
Cohesion: 0.12
Nodes (26): RFC-6749, RFC-7636, Sign-in, API calls and markup (`sdk/oidc-pkce`, `sdk/api-client`, `sdk/html`), ENTITIES, esc(), fragment(), AuthorizationRequest, base64UrlEncode() (+18 more)

### Community 20 - "api-client.ts"
Cohesion: 0.15
Nodes (10): ApiClient, ApiClientOptions, ApiRequestError, createApiClient(), json(), request(), errorFromResponse(), formatApiError() (+2 more)

## Knowledge Gaps
- **180 isolated node(s):** `CxCommonsOptions`, `name`, `version`, `description`, `type` (+175 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 218 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `package.json` to `api-error.ts`, `i18n.ts`, `agreement-sig.ts`, `canton-id-view.ts`, `pending-approvals.ts`, `operation-status.ts`, `push.test.ts`, `oidc-pkce.ts`, `api-client.ts`?**
  _High betweenness centrality (0.288) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `renderApiErrorNotice()` (e.g. with `Internationalization (`sdk/i18n`, `sdk/cx-messages`)` and `.maybe()`) actually correct?**
  _`renderApiErrorNotice()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `CxCommonsOptions`, `name`, `version` to the rest of the system?**
  _180 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `api-error.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.07130333138515488 - nodes in this community are weakly interconnected._
- **Why does `Shared Component Catalog & API Reference (`cx-platform`)` connect `Parser` to `i18n.ts`, `Product CX Commons Platform (`@vdatacloud/cx-commons`)`, `canton-id-view.ts`?**
  _High betweenness centrality (0.100) - this node is a cross-community bridge._
- **Are the 16 inferred relationships involving `Internationalization (`sdk/i18n`, `sdk/cx-messages`)` (e.g. with `renderApiErrorNotice()` and `acknowledge()`) actually correct?**
  _`Internationalization (`sdk/i18n`, `sdk/cx-messages`)` has 16 INFERRED edges - model-reasoned connections that need verification._
- **Should `i18n.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05738615327656423 - nodes in this community are weakly interconnected._