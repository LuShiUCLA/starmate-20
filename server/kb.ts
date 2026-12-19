import crypto from 'crypto';
import fs from 'fs';
import { KB_PATH } from './config.ts';
import { type KnowledgeBase, KnowledgeBaseSchema } from '../src/shared/types.ts';

export interface LoadedKb {
  kb: KnowledgeBase;
  rawJson: string;
  sha256: string;
  sha12: string;
  byteLength: number;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

let cached: LoadedKb | null = null;

export function loadKbFromDisk(filePath: string = KB_PATH): LoadedKb {
  const buf = fs.readFileSync(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const rawJson = buf.toString('utf8');
  const parsed = KnowledgeBaseSchema.parse(JSON.parse(rawJson));
  const frozen = deepFreeze(parsed);
  return {
    kb: frozen,
    rawJson,
    sha256,
    sha12: sha256.slice(0, 12),
    byteLength: buf.byteLength,
  };
}

export function getLoadedKb(): LoadedKb {
  if (!cached) {
    cached = loadKbFromDisk();
  }
  return cached;
}
