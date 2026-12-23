import { json, jsonLines } from './json';
import type { Format } from './node';
import { toml } from './toml';
import { yaml } from './yaml';

export const DATA_EXTENSIONS = ['json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'geojson', 'webmanifest', 'mcmeta', 'yaml', 'yml', 'toml'];
export const formatOf = (ext: string): Format => (ext === 'yaml' || ext === 'yml' ? yaml : ext === 'toml' ? toml : ext === 'jsonl' || ext === 'ndjson' ? jsonLines : json);
