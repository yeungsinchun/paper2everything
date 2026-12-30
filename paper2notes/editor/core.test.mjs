import assert from 'node:assert/strict';
import { test } from 'node:test';
import { id, keyedQueue } from './core.mjs';

test('approved retry behavior: a busy browser does not block other browsers or skip its own next write', async () => {
  const enqueue = keyedQueue();
  const browser = id(), other = id();
  const commit = Promise.withResolvers();
  const events = [];
  const first = enqueue(browser, async () => {
    events.push('first started');
    await commit.promise;
    events.push('first ended');
    throw new Error('transaction rejected');
  });
  const rejected = assert.rejects(first, /transaction rejected/);
  const second = enqueue(browser, () => events.push('second started'));
  try {
    await enqueue(other, () => events.push('other browser started'));
    assert.deepEqual(events, ['first started', 'other browser started']);
  } finally { commit.resolve(); }
  await Promise.all([rejected, second]);
  assert.deepEqual(events, ['first started', 'other browser started', 'first ended', 'second started']);
});
