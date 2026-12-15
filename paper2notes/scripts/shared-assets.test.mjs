import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { checkSharedAssets } from './checks/ci-check.mjs';

const paper2notesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const realNotesDir = join(paper2notesRoot, 'notes');

function writeTree(root, files) {
  for (const [rel, body] of Object.entries(files)) {
    const dest = join(root, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body, 'utf8');
  }
}

function withNotesTree(files, run) {
  const root = mkdtempSync(join(tmpdir(), 'shared-assets-check-'));
  try {
    writeTree(root, files);
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const baselineTree = {
  'notes/css/notes.css': '/* shared */\n',
  'notes/css/p2n-shell.css': '/* shell */\n',
  'notes/js/checks.js': '/* shared checks */\n',
  'notes/book1/css/book.css': '/* book1 accent */\n',
  'notes/book1/js/quiz-data.js': 'window.P2N_QUIZ = { paperLos: {}, quizKeys: {} };\n',
  'notes/book1/index.html': '<link rel="stylesheet" href="../css/notes.css"><link rel="stylesheet" href="css/book.css">\n',
  'notes/book1/ch01-temperature-and-heat-transfer/1-1.html':
    '<link rel="stylesheet" href="../../css/notes.css"><link rel="stylesheet" href="../css/book.css"><script src="../../js/checks.js"></script><script src="../js/quiz-data.js"></script>\n',
  'notes/book2/css/book.css': '/* book2 accent */\n',
  'notes/book2/ch01-position-and-displacement/css/notes.css': '/* chapter sheet */\n',
  'notes/book2/ch01-position-and-displacement/index.html':
    '<link rel="stylesheet" href="../../css/notes.css"><link rel="stylesheet" href="../css/book.css"><link rel="stylesheet" href="css/notes.css">\n',
  'notes/book6/css/notes.css': '/* book6 design sheet */\n',
  'notes/book6/css/p2n.css': '/* book6 design layer */\n',
  'notes/book6/ch01-a-cosmic-journey/1-1.html':
    '<link rel="stylesheet" href="../../css/p2n-shell.css"><link rel="stylesheet" href="../css/notes.css"><link rel="stylesheet" href="../css/p2n.css"><script src="../../js/checks.js"></script>\n',
  'notes/book6/ch01-a-cosmic-journey/index.html':
    '<link rel="stylesheet" href="../../css/p2n-shell.css"><link rel="stylesheet" href="../../css/notes.css">\n',
  'notes/book9/css/notes.css': '/* book9 design sheet */\n',
  'notes/book9/css/p2n.css': '/* book9 design layer */\n',
  'notes/book9/index.html':
    '<link rel="stylesheet" href="../css/p2n-shell.css"><link rel="stylesheet" href="css/notes.css"><link rel="stylesheet" href="css/p2n.css">\n',
  'notes/book9/ch01-vision-and-hearing/1-1.html':
    '<link rel="stylesheet" href="../../css/p2n-shell.css"><link rel="stylesheet" href="../css/notes.css"><link rel="stylesheet" href="../css/p2n.css"><script src="../../js/checks.js"></script>\n',
};

test('shared-asset check passes on the real notes tree with Book 6/9 design exceptions and no Book 1 checks.js copy', () => {
  assert.deepEqual(checkSharedAssets({ notesDir: realNotesDir, repoRoot: paper2notesRoot }), []);
  assert.equal(existsSync(join(realNotesDir, 'book6/css/notes.css')), true);
  assert.equal(existsSync(join(realNotesDir, 'book6/css/p2n.css')), true);
  assert.equal(existsSync(join(realNotesDir, 'book9/css/notes.css')), true);
  assert.equal(existsSync(join(realNotesDir, 'book9/css/p2n.css')), true);
  assert.equal(existsSync(join(realNotesDir, 'book1/js/checks.js')), false);
  assert.equal(existsSync(join(realNotesDir, 'book1/js/quiz-data.js')), true);
});

test('Book 6 and Book 9 design-sheet exceptions remain narrow and still reject copies, retired sheets, and cross-book links', () => {
  withNotesTree(baselineTree, (root) => {
    const notesDir = join(root, 'notes');
    assert.deepEqual(checkSharedAssets({ notesDir, repoRoot: root }), []);
  });

  const invalidCases = [
    {
      name: 'Book 1 copied checks.js',
      extra: { 'notes/book1/js/checks.js': '/* stale copy */\n' },
      expected: /Book copy of a shared asset: notes\/book1\/js\/checks\.js/,
    },
    {
      name: 'Book 6 copied checks.js and local script ref',
      extra: {
        'notes/book6/js/checks.js': '/* disallowed */\n',
        'notes/book6/ch01-a-cosmic-journey/1-1.html':
          '<link rel="stylesheet" href="../css/notes.css"><script src="../js/checks.js"></script>\n',
      },
      expected: /notes\/book6\/ch01-a-cosmic-journey\/1-1\.html loads "\.\.\/js\/checks\.js", not the shared notes\/js\/checks\.js/,
    },
    {
      name: 'Book 1 book-level notes.css and p2n.css',
      extra: {
        'notes/book1/css/notes.css': '/* disallowed */\n',
        'notes/book1/css/p2n.css': '/* disallowed */\n',
      },
      expected: /Book copy of a shared asset: notes\/book1\/css\/p2n\.css/,
    },
    {
      name: 'Book 6 retired p2n-tokens.css',
      extra: { 'notes/book6/css/p2n-tokens.css': '/* retired */\n' },
      expected: /Book copy of a shared asset: notes\/book6\/css\/p2n-tokens\.css/,
    },
    {
      name: 'Book 6 chapter-level p2n.css',
      extra: { 'notes/book6/ch01-a-cosmic-journey/css/p2n.css': '/* disallowed */\n' },
      expected: /Book copy of a shared asset: notes\/book6\/ch01-a-cosmic-journey\/css\/p2n\.css/,
    },
    {
      name: 'Book 6 page linking Book 9 design sheets across books',
      extra: {
        'notes/book6/ch01-a-cosmic-journey/1-1.html':
          '<link rel="stylesheet" href="../../book9/css/notes.css"><link rel="stylesheet" href="../../book9/css/p2n.css">\n',
      },
      expected: [
        /loads "\.\.\/\.\.\/book9\/css\/notes\.css", not the shared notes\/css\/notes\.css/,
        /loads retired book stylesheet "\.\.\/\.\.\/book9\/css\/p2n\.css"/,
      ],
    },
    {
      name: 'Book 1 overview linking book-root css/notes.css as if it were a chapter sheet',
      extra: {
        'notes/book1/index.html': '<link rel="stylesheet" href="css/notes.css">\n',
      },
      expected: /notes\/book1\/index\.html loads "css\/notes\.css", not the shared notes\/css\/notes\.css/,
    },
  ];

  for (const { name, extra, expected } of invalidCases) {
    withNotesTree({ ...baselineTree, ...extra }, (root) => {
      const problems = checkSharedAssets({ notesDir: join(root, 'notes'), repoRoot: root });
      const patterns = Array.isArray(expected) ? expected : [expected];
      for (const pattern of patterns) {
        assert.ok(problems.some((p) => pattern.test(p)), `${name}: expected match for ${pattern}, got ${JSON.stringify(problems)}`);
      }
    });
  }
});
