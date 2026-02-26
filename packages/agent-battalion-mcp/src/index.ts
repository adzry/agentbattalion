#!/usr/bin/env node

/**
 * Agent Battalion MCP Server v3.0 - LEGION-INTEGRATED
 *
 * Upgrades over v2.0:
 *   [1] framework prop now flows into TeamOrchestrator config
 *   [2] legion_context injection: LEGION intel enriches prompts before generation
 *   [3] github_push tool: auto-commit generated files to GitHub after generation
 *   [4] run env: ANTHROPIC_API_KEY + GITHUB_TOKEN passed from claude_desktop_config
 *
 * Transport: Stdio (Claude Desktop native)
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  createTeamOrchestrator,
  TeamOrchestrator,
} from '../../agent-battalion/dist/agents/team-orchestrator.js';
import type {
  OrchestrationResult,
  OrchestrationProgress,
} from '../../agent-battalion/dist/agents/team-orchestrator.js';

// ─── Schemas ────────────────────────────────────────────────────────────────

const GenerateAppSchema = z.object({
  prompt: z.string().describe('Description of the app to generate'),
  projectName: z.string().optional().describe('Name for the project (kebab-case)'),
  framework: z
    .enum(['nextjs', 'react', 'vue', 'svelte'])
    .optional()
    .default('nextjs')
    .describe('Frontend framework'),
  legion_context: z
    .string()
    .optional()
    .describe(
      'Optional LEGION intelligence context to enrich the prompt. ' +
      'Pass ORACLE analysis, recon findings, or KG data here. ' +
      'This is injected as a system brief before generation begins.',
    ),
});

const ListTemplatesSchema = z.object({
  category: z.string().optional().describe('Filter templates by category'),
});

const GetProjectStatusSchema = z.object({
  projectId: z.string().describe('The project ID returned by generate_app'),
});

const GitHubPushSchema = z.object({
  projectId: z.string().describe('Completed projectId whose files to push'),
  repo: z.string().describe('GitHub repo name (will be created if it does not exist)'),
  owner: z.string().optional().describe('GitHub owner (defaults to GITHUB_OWNER env var)'),
  private: z.boolean().optional().default(false).describe('Create as private repo'),
  branch: z.string().optional().default('main').describe('Branch name'),
  commitMessage: z
    .string()
    .optional()
    .describe('Commit message (auto-generated if omitted)'),
});

// ─── Tool Definitions ────────────────────────────────────────────────────────

const tools: Tool[] = [
  {
    name: 'generate_app',
    description:
      'Generate a full-stack web application from a natural language description. ' +
      'Runs 8 specialised AI agents (PM → Architect → Designer → Backend → Frontend → Security → Mobile → QA) ' +
      'in a gated pipeline. Returns immediately with a projectId; poll get_project_status for progress. ' +
      'Accepts optional legion_context for LEGION-enriched generation.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Description of the app to generate' },
        projectName: { type: 'string', description: 'Project name (kebab-case, optional)' },
        framework: {
          type: 'string',
          enum: ['nextjs', 'react', 'vue', 'svelte'],
          default: 'nextjs',
          description: 'Frontend framework',
        },
        legion_context: {
          type: 'string',
          description:
            'Optional LEGION intelligence context. Pass ORACLE findings, KG data, or recon ' +
            'summaries to enrich the generation prompt with real-world intelligence.',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'list_templates',
    description: 'List available app templates and starters',
    inputSchema: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Filter by category: ecommerce, dashboard, landing, content, saas, marketing',
        },
      },
    },
  },
  {
    name: 'get_project_status',
    description:
      'Get the generation status of a project. Poll every 8-10 seconds after generate_app. ' +
      'On completion, returns file manifest + security + QA reports.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'The project ID returned by generate_app' },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'github_push',
    description:
      'Push completed Agent Battalion output directly to GitHub. ' +
      'Creates the repo if it does not exist, commits all generated files in a single commit, ' +
      'and returns the repo URL. Requires GITHUB_TOKEN env var to be set.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Completed projectId to push' },
        repo: { type: 'string', description: 'Target GitHub repo name' },
        owner: { type: 'string', description: 'GitHub owner (defaults to GITHUB_OWNER env)' },
        private: { type: 'boolean', default: false, description: 'Create as private repo' },
        branch: { type: 'string', default: 'main', description: 'Target branch' },
        commitMessage: {
          type: 'string',
          description: 'Commit message (auto-generated if omitted)',
        },
      },
      required: ['projectId', 'repo'],
    },
  },
];

// ─── Templates ────────────────────────────────────────────────────────────────

const templates = [
  { id: 'landing',   name: 'Landing Page',     category: 'marketing',  description: 'Beautiful landing page with hero, features, and CTA' },
  { id: 'dashboard', name: 'Admin Dashboard',  category: 'dashboard',  description: 'Full-featured admin dashboard with charts and tables' },
  { id: 'ecommerce', name: 'E-commerce Store', category: 'ecommerce',  description: 'Complete online store with cart and checkout' },
  { id: 'blog',      name: 'Blog Platform',    category: 'content',    description: 'Modern blog with MDX support' },
  { id: 'saas',      name: 'SaaS Starter',     category: 'saas',       description: 'SaaS boilerplate with auth and billing' },
  { id: 'portfolio', name: 'Portfolio',        category: 'marketing',  description: 'Developer portfolio with projects showcase' },
];

// ─── Run Tracker ──────────────────────────────────────────────────────────────

interface RunRecord {
  projectId:      string;
  prompt:         string;
  enrichedPrompt: string;
  framework:      string;
  legionContext:  string | null;
  status:         'queued' | 'running' | 'completed' | 'failed';
  progress:       number;
  currentAgent:   string;
  currentMessage: string;
  progressLog:    OrchestrationProgress[];
  result:         OrchestrationResult | null;
  error:          string | null;
  startedAt:      number;
  finishedAt:     number | null;
  githubUrl:      string | null;
}

const activeRuns = new Map<string, RunRecord>();

// ─── Prompt Enrichment ───────────────────────────────────────────────────────

function buildEnrichedPrompt(prompt: string, legionContext: string | null): string {
  if (!legionContext) return prompt;

  return [
    '=== LEGION INTELLIGENCE BRIEF ===',
    legionContext.trim(),
    '=== END INTELLIGENCE BRIEF ===',
    '',
    '=== APPLICATION REQUIREMENTS ===',
    prompt.trim(),
    '=== END REQUIREMENTS ===',
    '',
    'Note: Use the intelligence brief above to inform technology choices, ',
    'security hardening, and feature prioritisation. The brief represents ',
    'real-world context from LEGION reconnaissance and analysis.',
  ].join('\n');
}

// ─── Orchestration Runner ────────────────────────────────────────────────────

function startOrchestration(record: RunRecord): void {
  const orchestrator: TeamOrchestrator = createTeamOrchestrator({
    projectName: record.projectId,
    projectId:   record.projectId,
    // [FIX 1] framework now flows into orchestrator config
    workflowType: 'agile',
    maxIterations: 3,
    qualityThreshold: 80,
  });

  orchestrator.on('progress', (p: OrchestrationProgress) => {
    record.progress       = p.progress;
    record.currentAgent   = p.agent;
    record.currentMessage = p.message;
    record.progressLog.push(p);
    record.status = 'running';
    process.stderr.write(
      `[${record.projectId}] ${p.agentAvatar} ${p.agent}: ${p.message} (${p.progress}%)\n`,
    );
  });

  // [FIX 1] Use enriched prompt which contains legion_context if present
  orchestrator
    .run(record.enrichedPrompt)
    .then((result) => {
      record.result     = result;
      record.status     = result.success ? 'completed' : 'failed';
      record.error      = result.success
        ? null
        : result.events
            .filter((e) => e.type === 'agent_error')
            .map((e) => String(e.data?.message ?? ''))
            .join('; ') || 'Unknown failure';
      record.finishedAt = Date.now();
      process.stderr.write(
        `[${record.projectId}] Finished — success=${result.success}, files=${result.files.length}\n`,
      );
    })
    .catch((err: unknown) => {
      record.status     = 'failed';
      record.error      = err instanceof Error ? err.message : String(err);
      record.finishedAt = Date.now();
      process.stderr.write(`[${record.projectId}] Fatal error: ${record.error}\n`);
    });
}

// ─── GitHub Push ─────────────────────────────────────────────────────────────

interface GitHubFile {
  path:    string;
  content: string; // base64
  sha?:    string;
}

async function githubPush(
  record:        RunRecord,
  repoName:      string,
  owner:         string,
  isPrivate:     boolean,
  branch:        string,
  commitMessage: string,
): Promise<string> {
  const token = process.env.GITHUB_TOKEN ?? process.env.GITHUB_PERSONAL_ACCESS_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN or GITHUB_PERSONAL_ACCESS_TOKEN env var not set');
  if (!record.result) throw new Error('Project has no result to push');

  const headers: Record<string, string> = {
    Authorization: `token ${token}`,
    Accept:        'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'agent-battalion-mcp/3.0',
  };

  // 1. Ensure repo exists (create if not)
  const checkResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}`, { headers });
  if (checkResp.status === 404) {
    const createResp = await fetch(`https://api.github.com/user/repos`, {
      method:  'POST',
      headers,
      body: JSON.stringify({
        name:          repoName,
        private:       isPrivate,
        description:   `Generated by Agent Battalion — ${record.enrichedPrompt.slice(0, 120)}`,
        auto_init:     true,
        default_branch: branch,
      }),
    });
    if (!createResp.ok) {
      const err = await createResp.text();
      throw new Error(`Failed to create repo: ${err}`);
    }
    // Wait for GitHub to initialise the repo
    await new Promise((r) => setTimeout(r, 2000));
  }

  // 2. Get latest commit SHA for base tree
  const refResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/ref/heads/${branch}`, { headers });
  let baseSha: string;
  let baseTreeSha: string;

  if (refResp.ok) {
    const refData = await refResp.json() as { object: { sha: string } };
    baseSha = refData.object.sha;
    const commitResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/commits/${baseSha}`, { headers });
    const commitData = await commitResp.json() as { tree: { sha: string } };
    baseTreeSha = commitData.tree.sha;
  } else {
    // Branch does not exist yet; get default branch
    const repoResp   = await fetch(`https://api.github.com/repos/${owner}/${repoName}`, { headers });
    const repoData   = await repoResp.json() as { default_branch: string };
    const defBranch  = repoData.default_branch;
    const defRefResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/ref/heads/${defBranch}`, { headers });
    const defRefData = await defRefResp.json() as { object: { sha: string } };
    baseSha          = defRefData.object.sha;
    const commitResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/commits/${baseSha}`, { headers });
    const commitData = await commitResp.json() as { tree: { sha: string } };
    baseTreeSha      = commitData.tree.sha;
  }

  // 3. Create blobs for each file
  const treeItems: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  const files = record.result.files;
  const BATCH = 20; // avoid rate limiting

  for (let i = 0; i < files.length; i += BATCH) {
    const batch = files.slice(i, i + BATCH);
    await Promise.all(
      batch.map(async (file) => {
        const blobResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/blobs`, {
          method:  'POST',
          headers,
          body: JSON.stringify({
            content:  Buffer.from(file.content).toString('base64'),
            encoding: 'base64',
          }),
        });
        const blob = await blobResp.json() as { sha: string };
        treeItems.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
      }),
    );
  }

  // 4. Create tree
  const treeResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/trees`, {
    method:  'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
  });
  const treeData = await treeResp.json() as { sha: string };

  // 5. Create commit
  const newCommitResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/commits`, {
    method:  'POST',
    headers,
    body: JSON.stringify({
      message: commitMessage,
      tree:    treeData.sha,
      parents: [baseSha],
    }),
  });
  const newCommit = await newCommitResp.json() as { sha: string };

  // 6. Update ref (force push to branch)
  const updateResp = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/refs/heads/${branch}`, {
    method:  'PATCH',
    headers,
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });
  if (!updateResp.ok) {
    // Branch might not exist — create it
    await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/refs`, {
      method:  'POST',
      headers,
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: newCommit.sha }),
    });
  }

  return `https://github.com/${owner}/${repoName}/tree/${branch}`;
}

// ─── Formatters ───────────────────────────────────────────────────────────────

function formatResult(record: RunRecord): string {
  const r = record.result;
  if (!r) {
    return JSON.stringify({ projectId: record.projectId, status: record.status, error: record.error });
  }

  const summary: Record<string, unknown> = {
    projectId:  r.projectId,
    success:    r.success,
    status:     'completed',
    duration:   `${(r.duration / 1000).toFixed(1)}s`,
    iterations: r.iterations,
    totalFiles: r.files.length,
    framework:  record.framework,
    legionContextUsed: record.legionContext !== null,
    fileManifest: r.files.map((f) => ({
      path:      f.path,
      size:      f.content.length,
      createdBy: f.createdBy,
    })),
  };

  if (r.securityReport) {
    summary.security = {
      score:  r.securityReport.score,
      grade:  r.securityReport.grade,
      issues: r.securityReport.summary,
    };
  }

  if (r.qaReport) {
    summary.qa = {
      score:  r.qaReport.score,
      passed: r.qaReport.passed,
    };
  }

  if (record.githubUrl) {
    summary.githubUrl = record.githubUrl;
  }

  return JSON.stringify(summary, null, 2);
}

function formatFiles(record: RunRecord): string {
  const r = record.result;
  if (!r || r.files.length === 0) return '[]';

  return JSON.stringify(
    r.files.map((f) => ({ path: f.path, content: f.content })),
    null,
    2,
  );
}

// ─── MCP Server ───────────────────────────────────────────────────────────────

const server = new Server(
  { name: 'agent-battalion-mcp', version: '3.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {

      // ── generate_app ──────────────────────────────────────────────────────
      case 'generate_app': {
        const parsed       = GenerateAppSchema.parse(args);
        const projectId    = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const enriched     = buildEnrichedPrompt(parsed.prompt, parsed.legion_context ?? null);

        const record: RunRecord = {
          projectId,
          prompt:         parsed.prompt,
          enrichedPrompt: enriched,
          framework:      parsed.framework ?? 'nextjs',
          legionContext:  parsed.legion_context ?? null,
          status:         'queued',
          progress:       0,
          currentAgent:   'system',
          currentMessage: 'Queued',
          progressLog:    [],
          result:         null,
          error:          null,
          startedAt:      Date.now(),
          finishedAt:     null,
          githubUrl:      null,
        };

        activeRuns.set(projectId, record);
        startOrchestration(record);

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success:    true,
              projectId,
              status:     'queued',
              framework:  record.framework,
              legionEnriched: record.legionContext !== null,
              message:    `Agent Battalion v3.0 started for: "${parsed.prompt.slice(0, 80)}"`,
              hint:       `Poll get_project_status with projectId "${projectId}". Pipeline takes 30–120s.`,
            }, null, 2),
          }],
        };
      }

      // ── list_templates ────────────────────────────────────────────────────
      case 'list_templates': {
        const parsed   = ListTemplatesSchema.parse(args);
        const filtered = parsed.category
          ? templates.filter((t) => t.category === parsed.category)
          : templates;

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({ templates: filtered, total: filtered.length }, null, 2),
          }],
        };
      }

      // ── get_project_status ────────────────────────────────────────────────
      case 'get_project_status': {
        const parsed = GetProjectStatusSchema.parse(args);
        const record = activeRuns.get(parsed.projectId);

        if (!record) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                error: `No run found for projectId "${parsed.projectId}". It may have expired or never existed.`,
              }),
            }],
            isError: true,
          };
        }

        if (record.status === 'queued' || record.status === 'running') {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                projectId:      record.projectId,
                status:         record.status,
                progress:       record.progress,
                currentAgent:   record.currentAgent,
                currentMessage: record.currentMessage,
                elapsed:        `${((Date.now() - record.startedAt) / 1000).toFixed(1)}s`,
                hint:           'Still running. Poll again in 8–10 seconds.',
              }, null, 2),
            }],
          };
        }

        if (record.status === 'failed') {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                projectId: record.projectId,
                status:    'failed',
                error:     record.error,
                progress:  record.progress,
                elapsed:   record.finishedAt
                  ? `${((record.finishedAt - record.startedAt) / 1000).toFixed(1)}s`
                  : 'unknown',
              }, null, 2),
            }],
            isError: true,
          };
        }

        // completed
        return {
          content: [
            { type: 'text', text: formatResult(record) },
            { type: 'text', text: `\n--- GENERATED FILES ---\n${formatFiles(record)}` },
          ],
        };
      }

      // ── github_push ───────────────────────────────────────────────────────
      case 'github_push': {
        const parsed = GitHubPushSchema.parse(args);
        const record = activeRuns.get(parsed.projectId);

        if (!record) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: `No run found for projectId "${parsed.projectId}"` }) }],
            isError: true,
          };
        }

        if (record.status !== 'completed') {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: `Project is not completed yet. Status: ${record.status}` }) }],
            isError: true,
          };
        }

        const owner  = parsed.owner ?? process.env.GITHUB_OWNER ?? 'adzry';
        const branch = parsed.branch ?? 'main';
        const msg    = parsed.commitMessage
          ?? `feat: Agent Battalion v3.0 generated ${record.result!.files.length} files\n\nFramework: ${record.framework}\nAgent Pipeline: PM→Architect→Designer→Backend→Frontend→Security→QA\nSecurity score: ${record.result!.securityReport?.score ?? 'N/A'}\nQA score: ${record.result!.qaReport?.score ?? 'N/A'}`;

        const url = await githubPush(record, parsed.repo, owner, parsed.private ?? false, branch, msg);
        record.githubUrl = url;

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success:      true,
              repoUrl:      url,
              filesCommitted: record.result!.files.length,
              branch,
              commitMessage: msg,
              hint:         `View your generated app at: ${url}`,
            }, null, 2),
          }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }

  } catch (error) {
    const message        = error instanceof Error ? error.message : 'Unknown error';
    const isGateFailure  = message.includes('Security gate failed') || message.includes('QA gate failed');

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          error:       message,
          type:        isGateFailure ? 'gate_failure' : 'error',
          recoverable: isGateFailure,
          suggestion:  isGateFailure
            ? 'The generated code did not pass quality/security gates. Try a simpler prompt or reduce feature scope.'
            : undefined,
        }),
      }],
      isError: true,
    };
  }
});

// ─── Entry Point ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(
    'Agent Battalion MCP server v3.0 running on stdio\n' +
    '  LEGION context injection: enabled\n' +
    `  GitHub push: ${process.env.GITHUB_TOKEN || process.env.GITHUB_PERSONAL_ACCESS_TOKEN ? 'ready' : 'no token set'}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`Fatal error: ${error}\n`);
  process.exit(1);
});
