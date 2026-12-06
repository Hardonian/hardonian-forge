// SPDX-License-Identifier: Apache-2.0
// Sovereign prompt router with offline JSONL queue fallback for HX 370 / EPYC / Termux.

import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

export type PromptComplexity = 'fast-tool' | 'reasoning' | 'batch-eval';

export interface SovereignPromptRequest {
  readonly requestId: string;
  readonly complexity: PromptComplexity;
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

export interface SovereignRouterOptions {
  readonly endpointUrl?: string;
  readonly offlineQueuePath?: string;
  readonly timeoutMs?: number;
}

export interface SovereignRouteResult {
  readonly requestId: string;
  readonly status: 'routed' | 'queued-offline';
  readonly target: string;
  readonly output?: string;
  readonly queuePath?: string;
}

export async function routeSovereignPrompt(
  req: SovereignPromptRequest,
  opts: SovereignRouterOptions = {}
): Promise<SovereignRouteResult> {
  const endpoint = opts.endpointUrl ?? process.env.SOVEREIGN_LLM_ENDPOINT ?? '';
  const queuePath =
    opts.offlineQueuePath ??
    join(homedir(), 'repos', 'hardonian-forge', '.forge', 'offline-prompts.jsonl');

  if (endpoint) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 8_000),
      });
      if (res.ok) {
        const output = await res.text();
        return { requestId: req.requestId, status: 'routed', target: endpoint, output };
      }
    } catch {
      // Fall through to offline JSONL queue
    }
  }

  await mkdir(dirname(queuePath), { recursive: true });
  const record = { ...req, queuedAt: new Date().toISOString() };
  await appendFile(queuePath, `${JSON.stringify(record)}\n`, 'utf8');
  return {
    requestId: req.requestId,
    status: 'queued-offline',
    target: 'offline-jsonl-queue',
    queuePath,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prompt = process.argv.slice(2).join(' ').trim() || 'ping';
  routeSovereignPrompt({
    requestId: `cli-${Date.now()}`,
    complexity: 'fast-tool',
    systemPrompt: 'Hardonian Sovereign CLI',
    userPrompt: prompt,
  })
    .then((r) => console.log(JSON.stringify(r)))
    .catch((err: unknown) => {
      console.error('[ERROR]', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
