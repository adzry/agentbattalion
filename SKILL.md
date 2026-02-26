---
name: agent-battalion
description: Routes full-stack app generation requests to the Agent Battalion MCP server. Runs 8 specialized AI agents (PM → Architect → Designer → Backend → Frontend → Security → Mobile → QA) in a gated pipeline to produce complete, production-quality application code from natural language descriptions. v3.0 adds LEGION intelligence context injection and direct GitHub push capability.
---

# Agent Battalion — Orchestration Skill v3.0

## What Changed in v3.0

| Capability | v2.0 | v3.0 |
|---|---|---|
| MCP ↔ TeamOrchestrator wiring | ✅ | ✅ |
| framework prop to orchestrator | ❌ dropped | ✅ flows through |
| LEGION intel enrichment | ❌ | ✅ `legion_context` param |
| GitHub auto-push | ❌ | ✅ `github_push` tool |
| Env: GITHUB_TOKEN passthrough | ❌ | ✅ run-mcp.bat |
| Env: ANTHROPIC_API_KEY passthrough | ❌ | ✅ run-mcp.bat |
| stderr-only logging | ✅ | ✅ hardened |

---

## Purpose

Generate complete, production-quality full-stack web applications from natural
language descriptions. This skill bridges Claude Chat to the Agent Battalion MCP
server (v3.0), which runs 8 specialized TypeScript AI agents in a gated pipeline.

The system is NOT a code snippet generator. It is an autonomous software factory
that produces complete project scaffolds with real security and quality gates,
optionally enriched with LEGION reconnaissance intelligence.

---

## Chain of Command

```
┌─────────────────────────────────────────────────────────┐
│                   COMMAND HIERARCHY                      │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  TIER 0 — ENTRY POINT (receives user prompt)            │
│  ┌─────────────────────────────────────────────┐        │
│  │  👔 ALEX — Product Manager (LEAD)           │        │
│  │  Owns: Requirements, scope, feature matrix  │        │
│  │  Authority: Defines WHAT gets built          │        │
│  └──────────────────┬──────────────────────────┘        │
│                     │                                   │
│  TIER 1 — STRATEGIC LAYER                               │
│  ┌──────────────────▼──────────────────────────┐        │
│  │  🏗️ SAM — Architect                         │        │
│  │  Owns: System design, tech stack, schemas   │        │
│  │  Authority: Defines HOW it gets built        │        │
│  └──────────────────┬──────────────────────────┘        │
│                     │                                   │
│  TIER 2 — EXECUTION LAYER (sequenced pipeline)          │
│  ┌──────────────────▼──────────────────────────┐        │
│  │  🎨 MAYA — Designer                         │        │
│  │  Owns: UI/UX spec, component hierarchy      │        │
│  ├─────────────────────────────────────────────┤        │
│  │  🗄️ MORGAN — Backend Developer              │        │
│  │  Owns: API routes, database, server logic   │        │
│  ├─────────────────────────────────────────────┤        │
│  │  💻 JORDAN — Frontend Developer             │        │
│  │  Owns: UI code, components, state mgmt      │        │
│  ├─────────────────────────────────────────────┤        │
│  │  📱 TAYLOR — Mobile Specialist              │        │
│  │  Owns: Responsive patterns, mobile UX       │        │
│  └──────────────────┬──────────────────────────┘        │
│                     │                                   │
│  TIER 3 — GATE LAYER (hard-fail checkpoints)            │
│  ┌──────────────────▼──────────────────────────┐        │
│  │  🔐 CASEY — Security Analyst        [GATE]  │        │
│  │  HARD FAIL: Score < 70 OR critical vuln     │        │
│  ├─────────────────────────────────────────────┤        │
│  │  🔍 RILEY — QA Engineer             [GATE]  │        │
│  │  HARD FAIL: Below threshold after 3 retries │        │
│  └─────────────────────────────────────────────┘        │
└─────────────────────────────────────────────────────────┘
```

---

## MCP Tool Reference (v3.0 — 4 Tools)

### 1. `generate_app`
Starts the 8-agent pipeline. Returns immediately with a `projectId`.

```json
{
  "prompt": "A full-stack expense tracker with categories, monthly charts, and CSV export",
  "projectName": "expense-tracker",
  "framework": "nextjs",
  "legion_context": "Target stack: Next.js 14, PostgreSQL. Threat model: public-facing SaaS. Auth: clerk.dev. Avoid: eval(), unsafe-inline CSP."
}
```

**Parameters:**

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| prompt | string | YES | — | Full app description |
| projectName | string | no | auto | kebab-case name |
| framework | enum | no | nextjs | nextjs \| react \| vue \| svelte |
| legion_context | string | no | null | LEGION intel brief to inject. Pass ORACLE findings, KG data, threat model, recon output. |

**Returns:** `{ projectId, status: "queued", legionEnriched: bool }`

---

### 2. `get_project_status`
Poll pipeline progress every 8–10 seconds.

```json
{ "projectId": "proj_abc123" }
```

**Possible statuses:** `queued → running → completed | failed`

**On completion returns:**
- Full file manifest (path, size, createdBy per file)
- Security report (score, grade, critical count)
- QA report (score, passed)
- `githubUrl` if `github_push` was called

---

### 3. `list_templates`
Returns available starter templates.

```json
{ "category": "dashboard" }
```

**Available categories:** `landing | dashboard | ecommerce | content | saas | marketing`

---

### 4. `github_push` ⭐ NEW in v3.0
Push completed generation output directly to GitHub in a single atomic commit.
Creates the repo if it does not exist.

```json
{
  "projectId": "proj_abc123",
  "repo": "my-new-app",
  "owner": "adzry",
  "private": false,
  "branch": "main",
  "commitMessage": "feat: initial Agent Battalion generation"
}
```

**Parameters:**

| Param | Type | Required | Default | Description |
|---|---|---|---|---|
| projectId | string | YES | — | Completed projectId |
| repo | string | YES | — | GitHub repo name (created if missing) |
| owner | string | no | GITHUB_OWNER env | GitHub user/org |
| private | boolean | no | false | Repo visibility |
| branch | string | no | main | Target branch |
| commitMessage | string | no | auto-generated | Commit message with pipeline stats |

**Returns:** `{ repoUrl, filesCommitted, branch }`

**Requires:** `GITHUB_TOKEN` or `GITHUB_PERSONAL_ACCESS_TOKEN` env var (set in run-mcp.bat).

---

## LEGION Context Injection — How It Works

When `legion_context` is passed to `generate_app`, the MCP server builds an
enriched prompt using this structure:

```
=== LEGION INTELLIGENCE BRIEF ===
[Your ORACLE analysis / KG findings / recon data]
=== END INTELLIGENCE BRIEF ===

=== APPLICATION REQUIREMENTS ===
[Original user prompt]
=== END REQUIREMENTS ===

Note: Use the intelligence brief above to inform technology choices,
security hardening, and feature prioritisation...
```

This is injected as the single `userRequest` string into `TeamOrchestrator.run()`,
which means ALL 8 agents see the intel brief. Alex (PM) uses it for requirements
scoping. Sam (Architect) uses it for tech stack decisions. Casey (Security) uses
it for threat-aware auditing.

**Recommended LEGION context sources:**
- ORACLE `ai_analyze_data` output
- ATLAS `intel_recon_domain` findings
- SPIDER `intel_osint_sweep` summary
- Raw KG query results for the target domain

---

## Orchestration Patterns

### Pattern 1: Standard Generation
```
1. Detect trigger → extract prompt, framework
2. Enrich prompt if vague
3. generate_app → receive projectId
4. Poll get_project_status every 8s
5. Present files to user
6. On failure → report gate that failed
```

### Pattern 2: LEGION-Enriched Generation ⭐ v3.0
```
1. Run LEGION recon (ATLAS/ORACLE/SPIDER)
2. Extract key findings as legion_context string
3. generate_app with both prompt AND legion_context
4. Poll until complete
5. github_push to auto-create repo
6. Present repoUrl to user
```

### Pattern 3: Full Intelligence → Code → GitHub Pipeline ⭐ v3.0
```
LEGION intel_recon_domain(target)
  → ai_analyze_data(findings)
    → generate_app(prompt, legion_context=oracle_output)
      → get_project_status (poll until complete)
        → github_push(projectId, repo)
          → Present: repoUrl + security score + QA score
```

### Pattern 4: Template-First Generation
```
1. list_templates → show user available starters
2. User selects template
3. generate_app with template context
4. Standard polling
```

---

## Environment Variables (run-mcp.bat)

All required env vars are set in `run-mcp.bat`:

```bat
set GITHUB_TOKEN=<token>
set GITHUB_OWNER=adzry
set ANTHROPIC_API_KEY=<key>
set LLM_PROVIDER=anthropic
set LLM_MODEL=claude-sonnet-4-20250514
set USE_REAL_AI=true
set NODE_ENV=production
```

**Never commit tokens.** The `.bat` file is `.gitignore`d in production.
In CI, inject these as GitHub Actions secrets.

---

## Absolute Path Reference

| Resource | Path |
|---|---|
| MCP Entry (bat) | `C:\Users\User\Projects\agentbatallion\run-mcp.bat` |
| MCP Source | `C:\Users\User\Projects\agentbatallion\packages\agent-battalion-mcp\src\index.ts` |
| MCP Compiled | `C:\Users\User\Projects\agentbatallion\packages\agent-battalion-mcp\dist\index.js` |
| Orchestrator Source | `C:\Users\User\Projects\agentbatallion\packages\agent-battalion\src\agents\team-orchestrator.ts` |
| Orchestrator Compiled | `C:\Users\User\Projects\agentbatallion\packages\agent-battalion\dist\agents\team-orchestrator.js` |
| Skill File | `/mnt/skills/user/agent-battalion/SKILL.md` |
| Repo Root | `C:\Users\User\Projects\agentbatallion\` |

---

## Error Handling

| Error | Cause | Resolution |
|---|---|---|
| Security gate FAIL | Casey scored < 70 or critical vuln | Simplify prompt. Remove auth/payment features. |
| QA gate FAIL | Riley failed 3 iterations | Reduce feature count. Focus on core. |
| `github_push` 404 | Repo doesn't exist yet | Tool auto-creates it. Check GITHUB_TOKEN scope. |
| `github_push` 401 | Bad/missing token | Set GITHUB_TOKEN in run-mcp.bat. |
| Timeout >120s | Complex prompt | Poll longer. Check stderr logs. |
| MCP stdout pollution | console.log in source | All logging uses `process.stderr.write()`. |
| Module not found | Build not run | `npm run build --workspace=@meta/agent-battalion-mcp` |
| `rootDir` TS error | Cross-package import of .ts files | Import from `dist/` not `src/` in MCP package. |

---

## Supporting Infrastructure

- **Memory Manager:** Shared state between all 8 agents. Key-value store scoped per run.
- **Message Bus:** Async inter-agent communication via `process.stderr`. No stdout pollution.
- **Tool Registry:** Agent-specific tool collections registered at pipeline init.
- **RunStore:** Full artifact audit trail with agent attribution and timestamps.
- **Temporal Workflows:** Long-running fault-tolerant workflows (standup, audit, repair cycles).
- **LEGION Integration:** `legion_context` param bridges ORACLE/ATLAS/SPIDER findings into generation.
- **GitHub Integration:** `github_push` tool uses GitHub Trees API for atomic multi-file commits.
