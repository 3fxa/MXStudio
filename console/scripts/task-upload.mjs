import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import busboy from 'busboy';
import { maxSourceBytes, maxSourceFiles, maxTaskRequestLength } from '../public/production-workflow.mjs';
import { requireThat } from './agent-store.mjs';

const metadataLimit = maxTaskRequestLength * 6 + 16384;
const sizeMessage = '附件合计最多 32 MB';

export async function createUploadedTask(req, root, create) {
  const parser = busboy({
    headers:req.headers, defParamCharset:'utf8', preservePath:true,
    limits:{fields:1, fieldSize:metadataLimit + 1, files:maxSourceFiles, fileSize:maxSourceBytes + 1}
  });
  const directory = await mkdtemp(path.join(root, '.upload-'));
  const files = [];
  const writes = [];
  let metadata, failure;
  let total = 0;
  const fail = message => { failure ??= Error(message); };
  parser.on('fieldsLimit', () => fail('只能提供一份任务信息'));
  parser.on('filesLimit', () => fail('最多添加 12 个原始附件'));
  parser.on('field', (field, value, info) => {
    if (field !== 'task' || info.valueTruncated) fail('任务信息无效或过大');
    else metadata = value;
  });
  parser.on('file', (field, stream, {filename}) => {
    if (field !== 'source_files') fail('附件字段无效');
    const file = {name:filename, temp:path.join(directory, String(files.length)), size:0};
    files.push(file);
    const hash = createHash('sha256');
    stream.on('limit', () => fail(sizeMessage));
    writes.push(pipeline(stream, async function* (source) {
      for await (const chunk of source) {
        total += chunk.length;
        if (total > maxSourceBytes) fail(sizeMessage);
        if (failure) continue;
        file.size += chunk.length;
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(file.temp, {flags:'wx', mode:0o600})).then(() => {
      file.sha256 = hash.digest('hex');
    }).catch(() => {
      fail('无法写入附件');
      parser.destroy(failure);
    }));
  });
  try {
    await pipeline(async function* () {
      let received = 0;
      for await (const chunk of req) {
        received += chunk.length;
        requireThat(received <= maxSourceBytes + metadataLimit + 65536, sizeMessage, 413);
        yield chunk;
      }
    }, parser);
    await Promise.all(writes);
    if (failure) throw failure;
    requireThat(metadata && files.length, '缺少任务信息或附件');
    const input = JSON.parse(metadata);
    requireThat(input && typeof input === 'object' && !Array.isArray(input) && !Object.hasOwn(input, 'source_files'), '任务信息无效');
    return create(input, files);
  } finally {
    await Promise.all(writes);
    await rm(directory, {recursive:true, force:true});
  }
}
