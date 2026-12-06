// SPDX-License-Identifier: Apache-2.0
// Exports JSONL traces into Unsloth-compatible ShareGPT conversations JSONL.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface TraceRecord {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly assistantOutput: string;
}

export interface UnslothShareGptRow {
  readonly conversations: readonly {
    readonly from: 'system' | 'human' | 'gpt';
    readonly value: string;
  }[];
}

export function toUnslothRow(rec: TraceRecord): UnslothShareGptRow {
  return {
    conversations: [
      { from: 'system', value: rec.systemPrompt },
      { from: 'human', value: rec.userPrompt },
      { from: 'gpt', value: rec.assistantOutput },
    ],
  };
}

export async function exportUnslothDataset(
  inputJsonlPath: string,
  outputJsonlPath: string
): Promise<number> {
  const raw = await readFile(inputJsonlPath, 'utf8');
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const outRows: string[] = [];

  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) continue;
    const rec = parsed as Partial<TraceRecord>;
    if (
      typeof rec.systemPrompt === 'string' &&
      typeof rec.userPrompt === 'string' &&
      typeof rec.assistantOutput === 'string'
    ) {
      outRows.push(JSON.stringify(toUnslothRow(rec as TraceRecord)));
    }
  }

  await mkdir(dirname(outputJsonlPath), { recursive: true });
  await writeFile(outputJsonlPath, outRows.length ? `${outRows.join('\n')}\n` : '', 'utf8');
  return outRows.length;
}
