// SPDX-License-Identifier: Apache-2.0
// 3-Tier Sovereign LLM Router: AMD HX 370 (FastFlowLM/Lemonade) -> AMD EPYC (llama.cpp+ZenDNN) -> Termux Offline Queue.

import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export type SovereignTier = 'hx370-npu-fastflow' | 'epyc-zendnn-moe' | 'termux-offline-queue';
export type TaskComplexity = 'fast-tool' | 'deep-reasoning';

export interface SovereignPromptRequest {
  readonly requestId: string;
  readonly complexity: TaskComplexity;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly maxTokens?: number;
}

export interface SovereignRouterConfig {
  readonly hx370BaseUrl?: string; // e.g., http://hx370.tailnet:8000/api/v1 (Lemonade / FastFlowLM)
  readonly hx370Model?: string;
  readonly epycBaseUrl?: string;  // e.g., http://epyc.tailnet:8080/v1 (llama.cpp + ZenDNN)
  readonly epycModel?: string;
  readonly offlineQueuePath?: string;
}

export interface SovereignPromptResponse {
  readonly ok: boolean;
  readonly tierUsed: SovereignTier;
  readonly model: string;
  readonly content: string;
  readonly queuedOffline: boolean;
}

async function callOpenAiCompatible(
  baseUrl: string,
  model: string,
  req: SovereignPromptRequest,
  timeoutMs: number
): Promise<string | null> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens ?? 1024,
        messages: [
          { role: 'system', content: req.systemPrompt },
          { role: 'user', content: req.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (typeof data !== 'object' || data === null || !('choices' in data)) return null;
    const choices = (data as { choices: unknown }).choices;
    if (!Array.isArray(choices) || choices.length === 0) return null;
    const first = choices[0] as { message?: { content?: unknown } };
    return typeof first?.message?.content === 'string' ? first.message.content : null;
  } catch {
    return null;
  }
}

export async function routeSovereignPrompt(
  req: SovereignPromptRequest,
  cfg: SovereignRouterConfig
): Promise<SovereignPromptResponse> {
  const hx370Url = cfg.hx370BaseUrl ?? process.env.HARDONIAN_HX370_URL ?? '';
  const hx370Model = cfg.hx370Model ?? process.env.HARDONIAN_HX370_MODEL ?? 'qwen3-8b-npu';
  const epycUrl = cfg.epycBaseUrl ?? process.env.HARDONIAN_EPYC_URL ?? '';
  const epycModel = cfg.epycModel ?? process.env.HARDONIAN_EPYC_MODEL ?? 'qwen3-30b-a3b-zendnn';
  const offlinePath = cfg.offlineQueuePath ?? '.hardonian-forge/offline-prompts.jsonl';

  const order: readonly { readonly tier: SovereignTier; readonly url: string; readonly model: string; readonly timeout: number }[] =
    req.complexity === 'deep-reasoning'
      ? [
          { tier: 'epyc-zendnn-moe', url: epycUrl, model: epycModel, timeout: 45_000 },
          { tier: 'hx370-npu-fastflow', url: hx370Url, model: hx370Model, timeout: 15_000 },
        ]
      : [
          { tier: 'hx370-npu-fastflow', url: hx370Url, model: hx370Model, timeout: 12_000 },
          { tier: 'epyc-zendnn-moe', url: epycUrl, model: epycModel, timeout: 45_000 },
        ];

  for (const target of order) {
    if (!target.url) continue;
    const content = await callOpenAiCompatible(target.url, target.model, req, target.timeout);
    if (content !== null) {
      return { ok: true, tierUsed: target.tier, model: target.model, content, queuedOffline: false };
    }
  }

  // Deterministic Termux offline fallback: persist prompt for replay when Tailscale/LAN returns
  await mkdir(dirname(offlinePath), { recursive: true });
  await appendFile(offlinePath, `${JSON.stringify({ ts: new Date().toISOString(), ...req })}\n`, 'utf8');
  return {
    ok: false,
    tierUsed: 'termux-offline-queue',
    model: 'offline-deferred',
    content: '',
    queuedOffline: true,
  };
}
