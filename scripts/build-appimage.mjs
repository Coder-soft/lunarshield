// Rebuild a runnable AppImage from the patched squashfs-root.
//
// We do not need appimagetool: an AppImage (type 2) is just the original ELF
// runtime followed by a squashfs image. `--appimage-offset` reports where the
// runtime ends, so we can keep the exact original runtime bytes and append a
// fresh squashfs built with mksquashfs.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TRANSIENT = ['resources/app.asar.lunarshield-orig', 'resources/app.asar.unpacked'];

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (res.status !== 0) {
    throw new Error(`${cmd} failed (${res.status}): ${(res.stderr || res.stdout || '').trim()}`);
  }
  return res;
}

export function appImageOffset(appImagePath) {
  try {
    fs.chmodSync(appImagePath, 0o755);
  } catch {
    /* already executable / read-only */
  }
  const res = spawnSync(appImagePath, ['--appimage-offset'], { encoding: 'utf8' });
  const n = Number((res.stdout || '').trim());
  if (res.status !== 0 || !Number.isFinite(n) || n <= 0) {
    throw new Error(`could not read AppImage offset: ${(res.stderr || '').trim() || res.error?.message || ''}`);
  }
  return n;
}

export async function concatRuntimeAndSquashfs(runtimePath, squashfsPath, outPath) {
  const runtime = await fsp.readFile(runtimePath);
  await fsp.writeFile(outPath, runtime);
  await new Promise((resolve, reject) => {
    const tail = fs.createWriteStream(outPath, { flags: 'a' });
    tail.on('error', reject);
    tail.on('finish', resolve);
    fs.createReadStream(squashfsPath).on('error', reject).pipe(tail);
  });
}

/**
 * Build <outPath> from the patched tree.
 * @returns {{outPath:string, size:number, compression:string}}
 */
export async function buildPatchedAppImage({ originalPath, patchedRoot, outPath, workDir }) {
  const offset = appImageOffset(originalPath);
  const squashfs = path.join(workDir, `${path.basename(outPath)}.squashfs`);
  await fsp.rm(squashfs, { force: true });

  const excludeArgs = TRANSIENT.flatMap((p) => ['-e', p]);
  let compression = null;
  let lastErr = null;
  for (const comp of ['zstd', 'xz', 'gzip']) {
    try {
      run('mksquashfs', [
        patchedRoot,
        squashfs,
        '-noappend',
        '-quiet',
        '-comp',
        comp,
        '-processors',
        '2',
        ...excludeArgs,
      ]);
      compression = comp;
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!compression) {
    throw new Error(`mksquashfs failed with all compressors: ${lastErr?.message ?? 'unknown'}`);
  }

  // runtime bytes = original[0:offset]
  const runtime = path.join(workDir, 'runtime.bin');
  await fsp.writeFile(runtime, await fsp.readFile(originalPath).then((b) => b.subarray(0, offset)));

  await concatRuntimeAndSquashfs(runtime, squashfs, outPath);
  await fsp.chmod(outPath, 0o755);

  const size = (await fsp.stat(outPath)).size;
  await fsp.rm(squashfs, { force: true });
  await fsp.rm(runtime, { force: true });
  return { outPath, size, compression };
}
