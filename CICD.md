# CI/CD of the GrowPath frontend

How the single-page application (React, Vite, TypeScript) in this repository is checked, built and published to AWS.

Markers: **[fact]** confirmed by the files of this repository as of 2026-12-04; **[verify]** the value lives in GitHub or AWS settings and cannot be seen from the files; **[gap]** a requirement of the criterion that is not met yet (section 9).

## 1. Scope and tools

- Tool: **GitHub Actions**, one workflow: `.github/workflows/deploy.yml` ("CI and deploy").
- The pipeline builds the application and publishes it to a private S3 bucket behind CloudFront (`https://growpath.social`). The bucket, the distribution and the deployment role are created by the Terraform repository; this repository only uses them.

## 2. Pipeline diagram

```mermaid
flowchart LR
  A["pull request or push"] --> B["npm ci (npm cache)"]
  B --> C["eslint"] --> D["tsc typecheck"] --> E["vitest, about 260 tests"] --> F["vite build"]
  F --> G["artifact dist"]
  G --> H{"push to main?"}
  H -- yes --> I["OIDC sign-in, environment prod"]
  I --> J["S3: assets, root files, index.html"] --> K["CloudFront invalidation"]
  H -- no --> L["stop: build only"]
```

Text version:

```
PR / push -> npm ci -> lint -> typecheck -> unit tests -> build -> artifact dist
main only -> sign in to AWS by OIDC (environment prod) -> S3 sync (assets, root files, index.html) -> CloudFront invalidation
```

## 3. Pipeline (`deploy.yml`) [fact]

Triggers: `push` to `main`, `pull_request`, `workflow_dispatch`. A new run of the same branch cancels the previous one on a PR (`concurrency`).

| Job | Condition | Steps |
|---|---|---|
| `build` | every PR and push | `npm ci` (npm cache through `actions/setup-node`, Node 22); on `main` a check that the build variables `VITE_COGNITO_ENDPOINT`, `VITE_COGNITO_CLIENT_ID`, `VITE_MEDIA_BASE_URL`, `VITE_CSP_EXTRA_ORIGINS` are set (the job fails with the variable name otherwise); `npm run lint` (ESLint); `npm run typecheck` (`tsc`); `npm test` (Vitest); `npm run build`; upload of the artifact `dist` (kept 7 days, fails if empty) |
| `deploy` | `main` only (push or manual run), GitHub environment `prod` | Downloads the artifact **of the same run**, signs in to AWS by OIDC, then publishes |

A failed build stops the deployment (`needs: build`).

Publishing order, chosen so that a visitor never gets a page that points to files already deleted:

1. `assets/` (file names carry a content hash) to S3 with `Cache-Control: public,max-age=31536000,immutable`;
2. the other root files (`favicon.svg`, `robots.txt`, `theme-init.js`) with `no-cache`;
3. `index.html` last, with `no-cache`;
4. a CloudFront invalidation of the files that keep their names.

`media/` in the bucket is never touched, and `security-headers.json` (used only by `vite preview`) is not published.

Rollback: revert the commit on `main` (the same pipeline publishes the previous version), or re-run a failed `deploy` from the Actions tab.

## 4. Tests [fact]

| Level | Tool | Where it runs |
|---|---|---|
| Unit and component tests | Vitest, Testing Library, MSW (network faked at the HTTP level; a request without a handler fails the test) | CI, every PR and push: about 260 tests in 57 files (`docs/testing.md`) |
| End to end | Playwright with axe-core (accessibility, WCAG 2.1 A and AA), content security policy check, a phone-sized screen | locally only (`npm run test:e2e`, needs the backend stack): 41 tests in 7 files; **not in CI** [gap] |
| Performance | Lighthouse (`npm run lighthouse`) | locally only |

## 5. Environments [fact]

| Environment | What it is | How it is created |
|---|---|---|
| Local (dev) | Vite dev server against the backend stack | `npm run dev` |
| Frontend mock | The SPA with a stand-in backend in Docker | `docker-compose.mock.yml` (`npm run mock:up`) |
| Test (CI) | The `build` job: a clean runner, `npm ci`, Vitest with MSW | automatic |
| Production | S3 + CloudFront, `https://growpath.social` | the `deploy` job, environment `prod` (deployment branches limited to `main`) |

There is no cloud Dev or Staging; the project has one cloud environment because the AWS budget is limited.

## 6. Artifacts

| Artifact | Created by | Stored in | Version |
|---|---|---|---|
| Built application `dist` | job `build` | GitHub Actions artifact (7 days), then the S3 bucket behind CloudFront | the commit on `main` |

## 7. Security [fact]

- No AWS keys anywhere: the `deploy` job gets short-lived credentials by **OIDC** and assumes the role `GitHubActionsFrontendDeploy`. The role trusts only jobs of the GitHub environment named `prod`; it may only list, read, write and delete objects in the site bucket and create invalidations for one distribution. Pull requests and plain branches cannot assume it.
- `permissions: contents: read` for the whole workflow; `id-token: write` only on `deploy`. The build job has no AWS access and no secrets.
- The role ARN, bucket name and distribution id are not secrets and are written in the workflow; the `VITE_*` build values are public and are kept as repository variables.
- Actions are pinned by commit SHA; `persist-credentials: false` on checkout.
- The built application carries a strict Content Security Policy (`src/shared/security/csp.ts`), checked in a real browser by `e2e/security.spec.ts`.
- There is no dependency audit step (`npm audit` or similar) and no Dependabot configuration: [gap].

## 8. Mapping to the criterion

| Requirement | Where it is implemented | How to check |
|---|---|---|
| Pipeline diagram | section 2 | this file |
| Tool description | section 1 | |
| What is automated and why | sections 3-4 | |
| List of artifacts | section 6 | Actions run > Artifacts: `dist` |
| Environments | section 5 | |
| CI: lint and formatting | `eslint` and `tsc` in CI; Prettier (`npm run format:check`) exists but is not run in CI [gap] | job `build`, steps `npm run lint`, `npm run typecheck` |
| CI: build | `npm run build` (`tsc -b && vite build`) | job `build` |
| CI: unit tests | Vitest, about 260 tests | job `build`, step `npm test` |
| CD (at least one type) | cloud: S3 + CloudFront | job `deploy` |
| Automatic triggers | `push`, `pull_request`, `workflow_dispatch` | Actions tab |
| Dependency cache | `actions/setup-node` with `cache: npm` | `Cache restored` line in the log |
| Artifacts | `dist`, uploaded and reused by `deploy` | Artifacts section of a run |
| Fails on errors | every step stops the job on a non-zero exit; `deploy` needs `build` | a PR with a red check |
| Logs and reports | ESLint output, Vitest summary (files, tests) | any run |
| Deployment cancelled when the build fails | `needs: build` | job graph |
| Secrets outside the code | section 7 | Settings > Variables, no keys in the repository |
| Static security analysis | **[gap]** | section 9 |
| No manual artifact upload | `dist` is published only by CI | |
| Pipeline documentation | this file, `docs/deployment.md`, `docs/testing.md`, `docs/security.md` | |

Directions of the maximum covered by this repository: none fully. The deployment order and the rollback by revert are a simple form of safe delivery, but zero-downtime rollouts, orchestration and infrastructure as code are in the GitOps and Terraform repositories.

## 9. Known gaps [gap]

1. **Static security analysis** (required by the minimum): no `npm audit`, Sonar, CodeQL or similar; no Dependabot for `npm` or for the actions.
2. **Formatting check**: the Prettier script `format:check` exists but the workflow does not run it.
3. **End-to-end tests** (Playwright) are not part of CI; they need the backend stack.
4. **Test report**: results are only in the job logs; there is no coverage report or JUnit file.
5. **Branch protection and required checks** on `main` [verify] in Settings > Branches.
6. No notifications about pipeline status.

## 10. Evidence for the reviewer

| What to show | Where to find it |
|---|---|
| A successful run with lint, typecheck, tests, build and deploy | Actions > CI and deploy > a green run on `main` |
| A failed run | any earlier red run, or a PR with a deliberate lint error |
| The artifact | the run page > Artifacts > `dist` |
| The deployed site | `https://growpath.social` (if the environment is on) |
| Pipeline files and history | `.github/workflows/deploy.yml` and the commit history |
