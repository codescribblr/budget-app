import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashesLinkedToSavedCharges } from '../import-hash-resolution';

describe('hashesLinkedToSavedCharges', () => {
  it('marks a hash as imported when its record is linked, even if the charge moved', () => {
    const hashes = hashesLinkedToSavedCharges(
      [
        { id: 7477, hash: 'aug-9-qt' },
        { id: 7736, hash: 'aug-7-jack' },
        { id: 9000, hash: 'orphan' },
      ],
      new Set([7477, 7736])
    );

    assert.deepEqual(hashes, ['aug-9-qt', 'aug-7-jack']);
  });
});
