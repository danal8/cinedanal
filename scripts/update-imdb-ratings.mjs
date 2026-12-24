import { mkdir, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';

const API_URL = 'https://odtbtugzilxsfqxlpofq.supabase.co/functions/v1/cinedanal-api';
const DATASET_URL = 'https://datasets.imdbws.com/title.ratings.tsv.gz';
const MAX_IDS = 50_000;

const trackedResponse = await fetch(API_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ action: 'trackedRatingIds' }),
});
if (!trackedResponse.ok) throw new Error(`Tracked IDs request failed: ${trackedResponse.status}`);
const tracked = await trackedResponse.json();
const ids = Array.isArray(tracked.ids) ? tracked.ids.filter(id => /^tt\d+$/.test(id)) : [];
if (!ids.length) throw new Error('No tracked IMDb IDs returned; refusing to overwrite the current ratings file.');
if (ids.length > MAX_IDS) throw new Error(`Tracked IMDb ID limit exceeded: ${ids.length}`);

const wanted = new Set(ids);
const seasons = new Set((tracked.seasons || []).filter(key => /^tt\d+:\d+$/.test(key)));
if (!seasons.size) throw Error('Missing tracked seasons, retaining previous file');
const episodeKeys = new Map();
const links = await fetch('https://datasets.imdbws.com/title.episode.tsv.gz');
if (!links.ok || !links.body) throw Error('IMDb episode index unavailable');
const linkLines = createInterface({
  input: Readable.fromWeb(links.body).pipe(createGunzip()), crlfDelay: Infinity,
});
for await (const line of linkLines) {
  const [id, parent, season, number] = line.split('\t');
  const key = parent + ':' + season;
  if (!seasons.has(key) || !/^tt\d+$/.test(id) || !(Number(number) > 0)) continue;
  episodeKeys.set(id, key + ':' + number);
}
if (!episodeKeys.size) throw Error('No episode mappings, retaining previous file');
const episodes = {};
const datasetResponse = await fetch(DATASET_URL);
if (!datasetResponse.ok || !datasetResponse.body) {
  throw new Error(`IMDb dataset download failed: ${datasetResponse.status}`);
}

const ratings = new Map();
const lines = createInterface({
  input: Readable.fromWeb(datasetResponse.body).pipe(createGunzip()),
  crlfDelay: Infinity,
});
let firstLine = true;
for await (const line of lines) {
  if (firstLine) { firstLine = false; continue; }
  const [id, ratingText, votesText] = line.split('\t');
  if (episodeKeys.has(id) && Number(ratingText) > 0 && Number(ratingText) <= 10 && Number(votesText) > 0) {
    episodes[episodeKeys.get(id)] = {id, r:Number(ratingText)};
  }
  if (!wanted.has(id)) continue;
  const rating = Number(ratingText);
  const votes = Number(votesText);
  if (Number.isFinite(rating) && rating > 0) ratings.set(id, { r: rating, v: votes });
}
if (!Object.keys(episodes).length || !ratings.size) throw new Error('No tracked IDs matched the IMDb dataset; refusing to overwrite.');

const sortedRatings = Object.fromEntries([...ratings.entries()].sort(([a], [b]) => a.localeCompare(b)));
const output = {
  updatedAt: new Date().toISOString(),
  source: 'IMDb Non-Commercial Datasets',
  ratings: sortedRatings,
  episodes,
};
await mkdir('data', { recursive: true });
await writeFile('data/imdb-ratings.json', `${JSON.stringify(output)}\n`, 'utf8');
console.log(`Saved ${ratings.size} official IMDb ratings for ${ids.length} tracked titles.`);

