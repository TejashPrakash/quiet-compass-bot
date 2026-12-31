import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

function fail(msg: string): never {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
}

function main() {
  const botDir = process.env.MAKEFUN_BOT_DIR || '/bot';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

  const sourceFile = path.join(botDir, 'PREDICTED.json');
  const destFile = path.join(outputDir, 'PREDICTED.json');

  if (!fs.existsSync(sourceFile)) {
    fail(`Source PREDICTED.json not found at ${sourceFile}`);
  }

  try {
    fs.mkdirSync(outputDir, { recursive: true });
    fs.copyFileSync(sourceFile, destFile);
  } catch (err: any) {
    fail(`Failed to copy PREDICTED.json: ${err.message}`);
  }

  let content: string;
  try {
    content = fs.readFileSync(destFile, 'utf8');
  } catch (err: any) {
    fail(`Failed to read copied PREDICTED.json: ${err.message}`);
  }

  let data: any;
  try {
    data = JSON.parse(content);
  } catch (err: any) {
    fail(`Failed to parse PREDICTED.json as JSON: ${err.message}`);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    fail('PREDICTED.json root must be a non-empty object');
  }

  if (typeof data.handle !== 'string' || data.handle.trim() === '') {
    fail('PREDICTED.json must contain a non-empty string "handle"');
  }

  const checkObjectField = (field: string) => {
    const val = data[field];
    if (!val || typeof val !== 'object' || Array.isArray(val) || Object.keys(val).length === 0) {
      fail(`PREDICTED.json field "${field}" must be a non-empty, non-array object`);
    }
  };

  checkObjectField('order');
  checkObjectField('receipt');

  console.log('Sandbox validation passed successfully.');
}

main();
