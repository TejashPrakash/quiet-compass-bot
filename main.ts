// Sandbox entrypoint for predicted-crypto-week-02 (program/v1, Node 22, standard library only).
// Copies PREDICTED.json from the repository root (/bot) to /output/PREDICTED.json.
// Live trading runs on the entrant's own machine with strategy/bot.mjs; this sandbox has no network.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(OUTPUT_DIR, { recursive: true });
const targetPath = join(OUTPUT_DIR, 'PREDICTED.json');
try {
  copyFileSync(join(BOT_DIR, 'PREDICTED.json'), targetPath);
} catch (err) {
  console.error(`PREDICTED.json could not be copied from ${BOT_DIR}: ${(err as Error).message}`);
  process.exit(1);
}

try {
  const content = readFileSync(targetPath, 'utf8');
  const data = JSON.parse(content);
  if (
    typeof data !== 'object' ||
    data === null ||
    typeof data.handle !== 'string' ||
    data.handle.length === 0 ||
    typeof data.order !== 'object' ||
    data.order === null ||
    Array.isArray(data.order) ||
    Object.keys(data.order).length === 0 ||
    typeof data.receipt !== 'object' ||
    data.receipt === null ||
    Array.isArray(data.receipt) ||
    Object.keys(data.receipt).length === 0
  ) {
    throw new Error('Invalid PREDICTED.json structure: expected non-empty string handle and non-empty objects order and receipt');
  }
} catch (err) {
  console.error(`Validation failed for PREDICTED.json: ${(err as Error).message}`);
  process.exit(1);
}
