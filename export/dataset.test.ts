import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCard, CARD_SECTIONS } from './dataset.ts';

const full = CARD_SECTIONS.map(s => `## ${s}\n\nSomething true.\n`).join('\n');

test('a card with every section passes', () => assert.deepEqual(checkCard(full), []));
test('no card, a missing section, or a placeholder is refused', () => {
  assert.ok(checkCard(null).length);
  assert.ok(checkCard(full.replace('## Limits', '## Notes')).some(p => p.includes('Limits')));
  assert.ok(checkCard(full + '\nTODO: the licence\n').some(p => p.includes('placeholder')));
});
