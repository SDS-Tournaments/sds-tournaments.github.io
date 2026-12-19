import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { SUPABASE_KEY, SUPABASE_URL } from '../src/app/supabase.config.ts';

// Only mirror versioned, public WebP uploads from our own buckets.
const prefix = SUPABASE_URL + '/storage/v1/object/public/';
const output = 'public/media-cache';
const index = {};
const deadline = AbortSignal.timeout(45_000);

async function read(path, headers = {}) {
  const response = await fetch(SUPABASE_URL + path, {
    headers, redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

// Ограничиваем и фактически полученные байты, даже когда нет Content-Length.
async function readImage(response, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error('Image too large for Pages');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

async function mirror(table, column, bucket, filename) {
  const query = table + '?select=id,' + column + '&' + column + '=not.is.null' + (table === 'stages' ? '&status=neq.draft' : '');
  const rows = await (await read('/rest/v1/' + query, { apikey: SUPABASE_KEY })).json();
  let total = 0, bytes = 0, count = 0;
  for (const row of rows) {
    if (deadline.aborted) break;
    const url = row[column];
    if (!Number.isSafeInteger(row.id) || typeof url !== 'string') continue;
    const path = bucket + '/' + row.id + '/' + filename + '.webp?v=';
    if (!url.startsWith(prefix + path)) continue;
    const version = url.slice((prefix + path).length);
    if (!/^\d{13}$/.test(version)) continue;
    try {
      const response = await read('/storage/v1/object/public/' + path + version);
      const source = await readImage(response, table === 'teams' ? 512 * 1024 : 2 * 1024 * 1024);
      const image = sharp(source, { limitInputPixels: 24_000_000 });
      if ((await image.metadata()).format !== 'webp') throw new Error('Expected WebP');
      const data = table === 'teams'
        ? await image.resize(128, 128, { fit: 'cover', withoutEnlargement: true }).webp({quality: 85}).toBuffer()
        : source;
      const name = filename + '-' + row.id + '-' + version + '.webp';
      await writeFile(output + '/' + name, data);
      index[path + version] = '/media-cache/' + name;
      total += source.length;
      bytes += data.length;
      count++;
    } catch (error) {
      console.warn('Using Storage for', table, row.id, error.message);
    }
  }
  console.log(table, count, 'of', rows.length, 'files:', total, '->', bytes, 'bytes');
}

await mkdir(output, { recursive: true });
await Promise.all([
  mirror('teams', 'logo_url', 'team-logos', 'logo'),
  mirror('stages', 'track_map_url', 'tracks', 'map'),
].map(job => job.catch(error => console.warn('Using Storage:', error.message))));
await writeFile('src/app/data/media-index.json', JSON.stringify(index, null, 2) + '\n');
