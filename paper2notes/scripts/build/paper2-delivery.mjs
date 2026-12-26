import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A browser can keep a scan for seven days. A replacement must arrive with
// its new crop boundaries, not the cached pixels from the previous edition.
export function publisherImageUrl({ notes_path, replaces_sha256, sha256 }) {
  return replaces_sha256 ? `${notes_path}?v=${sha256}` : notes_path;
}

// Only the reviewed publication paths and hashes authorize publisher images.
// The staging PNGs and MC answers are not delivery inputs.
export function publisherDelivery(manifest, items) {
  const { project_id, bucket, key_prefix } = manifest.gcs ?? {};
  if (project_id !== 'paper2notes-site' || bucket !== 'p2e-derived-152505675251' || key_prefix !== 'v1/sha256/') {
    throw new Error('Unexpected elective publisher storage location');
  }
  const records = manifest.elective_publisher;
  if (!Array.isArray(records) || records.length !== 158 || Object.keys(items).length !== 120) {
    throw new Error('Unexpected elective publisher inventory');
  }
  const expected = new Map();
  function include(id, role, path, sha256) {
    const suffix = { stem: '', answer: '.ans' }[role];
    if (path !== `practice/electives/crops/${id}${suffix}.webp` || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error(`Invalid publisher ${role}: ${id}`);
    }
    expected.set(path, { id, role, sha256 });
  }
  for (const [id, item] of Object.entries(items)) {
    if (!/^PHY\d{8}$/.test(id) || !['mc', 'lq'].includes(item.type)) throw new Error(`Invalid publisher question: ${id}`);
    const { stem, answer } = item.images;
    include(id, 'stem', stem.published, stem.sha256);
    if (item.type === 'lq') {
      include(id, 'answer', answer?.published, answer?.sha256);
    } else if (answer || !/^[A-D]$/.test(item.key)) {
      throw new Error(`${id}: expected only a publisher MC key`);
    }
  }
  const assets = records.map((record, index) => {
    const { notes_path, sha256, size, md5, gcs_key, gcs_generation } = record;
    const owner = expected.get(notes_path);
    if (!owner || owner.sha256 !== sha256 || gcs_key !== `${key_prefix}${sha256}` ||
        typeof gcs_generation !== 'string' || !/^[1-9]\d*$/.test(gcs_generation) ||
        !Number.isSafeInteger(size) || size <= 0 || !/^[A-Za-z0-9+/]{22}==$/.test(md5) ||
        (index && records[index - 1].notes_path >= notes_path)) {
      throw new Error(`Unverified elective publisher image: ${notes_path}`);
    }
    expected.delete(notes_path);
    return { ...owner, notes_path, url: publisherImageUrl(record), path: `paper2notes/notes/${notes_path}`, format: 'webp', size, md5, gcs_key, gcs_generation };
  });
  if (expected.size) throw new Error(`Missing elective publisher image: ${expected.keys().next().value}`);
  return assets;
}

export function paper2ImageUrl({ notes_path, sha256 }) {
  return notes_path === 'dse/p2/E02/2023-B-MC-2.1-1.png' ? `${notes_path}?v=${sha256}` : notes_path;
}

// Use the same verified join for the fetcher, lesson builder and question bank.
// Do not infer publication from bucket membership, or use answer records as crops.
export function paper2Delivery(manifest, metadataDir) {
  const pe = manifest.planned_electives;
  if (pe?.status !== 'approved-question-context-only' || pe.excluded_marking_schemes?.approved_for_public_delivery !== false) {
    throw new Error('Paper 2 approval must cover questions and contexts only');
  }
  const read = file => JSON.parse(readFileSync(join(metadataDir, file), 'utf8'));
  const index = read('index.json');
  const parts = new Map(pe.items.map(it => [`${it.source_id}:${it.part}`, it]));
  const assets = [], books = [], ids = new Set(), canonicalIds = new Set();
  const hashes = new Set(manifest.assets.map(a => a.sha256));
  function image(source, crop, part) {
    const key = `${source.id}:${part}`;
    const it = parts.get(key);
    if (!it || !['question', 'context'].includes(it.role) || it.delivery_status !== 'stored-verified-in-gcs' ||
        it.format !== 'png' || !/^[A-Za-z0-9.-]+$/.test(source.id) || !/^E0[1-4]$/.test(it.elective) ||
        ['elective','section','book','year','paper','role'].some(k => it[k] !== source[k]) ||
        ['width','height','image_rgb_sha256'].some(k => it[k] !== crop[k]) || hashes.has(it.encoded_sha256) ||
        (it.role === 'question' && ['canonical_id','type','topic','placement'].some(k => it[k] !== source[k])) ||
        (it.role === 'context' && JSON.stringify(it.linked_questions) !== JSON.stringify(source.linked_questions))) {
      throw new Error(`Unverified or mismatched Paper 2 part ${key}`);
    }
    parts.delete(key);
    hashes.add(it.encoded_sha256);
    const path = `dse/p2/${it.elective}/${source.id}-${part}.png`;
    const asset = { ...it, sha256: it.encoded_sha256, notes_path: path, path: `paper2notes/notes/${path}` };
    assets.push(asset);
    return { path: paper2ImageUrl(asset), width: it.width, height: it.height, sourceId: source.id, role: it.role, part };
  }
  for (const entry of index.electives) {
    if (!/^e0[1-4]_[a-z_]+\.json$/.test(entry.file)) throw new Error('Unexpected classification file');
    const book = read(entry.file);
    if (book.elective !== entry.elective || book.questions.length !== 144 || books.some(b => b.elective === book.elective)) {
      throw new Error(`Invalid Paper 2 elective ${entry.elective}`);
    }
    const contexts = new Map(book.contexts.map(c => [c.id, { ...c, image: image(c, c.crop, 1) }]));
    const questions = book.questions.map(q => {
      if (ids.has(q.id) || !q.canonical_id || canonicalIds.has(q.canonical_id) || q.elective !== entry.elective ||
          q.role !== 'question' || !q.crops.length) throw new Error(`Invalid Paper 2 ID ${q.id}`);
      ids.add(q.id);
      canonicalIds.add(q.canonical_id);
      const shared = q.context_ids.map(id => {
        const context = contexts.get(id);
        if (!context?.linked_questions.includes(q.id)) throw new Error(`Invalid context ${id} for ${q.id}`);
        return context.image;
      });
      const crops = q.crops.map((crop, i) => {
        if (crop.part !== i + 1) throw new Error(`Out-of-order part for ${q.id}`);
        return image(q, crop, crop.part);
      });
      return { ...q, crops: [...shared, ...crops] };
    });
    books.push({ elective: book.elective, title: book.title, topics: book.topics, questions });
  }
  if (parts.size || ids.size !== 576 || assets.length !== 589 || assets.length !== pe.items.length) {
    throw new Error('Incomplete Paper 2 inventory');
  }
  return { assets, books };
}
