/** Independent field audit. Reads only the hash-locked, frozen .day copies, never the installation. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDayBuffer } from '../../../../server/src/tdx/dayfile.ts';
const manifest = JSON.parse(readFileSync(new URL('../M9-IDE-COMPARE-01/output-evidence/native-capture/batch-01-inputs.json', import.meta.url), 'utf8'));
const hash = b => createHash('sha256').update(b).digest('hex');
const audit = manifest.samples.map(({code, files:{offline}}) => {
  const bytes = readFileSync(join(process.argv[2], 'preparation', offline.file));
  assert.equal(bytes.length, offline.bytes); assert.equal(hash(bytes), offline.sha256);
  const bars = parseDayBuffer(bytes); assert.equal(bars.length * 32, bytes.length);
  const differences = [], highBit = [];
  bars.forEach((bar,i) => {
    const offset = 32 * i, date = bytes.readUInt32LE(offset), expected = bytes.readUInt32LE(offset+24);
    assert.equal(Number(bar.date.replaceAll('-','')), date);
    ['open','high','low','close'].forEach((key,j) => assert.equal(bar[key], bytes.readInt32LE(offset+4*(1+j))/100));
    assert.equal(bar.amount, bytes.readFloatLE(offset+20));
    if (expected >= 2**31) highBit.push({date:bar.date, expected, actual:bar.volume});
    if (expected !== bar.volume) differences.push({date:bar.date, expected, actual:bar.volume});
  });
  return {code, inputSha256:offline.sha256, rows:bars.length, differences, highBit};
});
console.log(JSON.stringify({readerSha256:hash(readFileSync(new URL('../../../../server/src/tdx/dayfile.ts',import.meta.url))),audit}, null, 2));
if (audit.some(s=>s.differences.length)) process.exitCode=1;
