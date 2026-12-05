import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Resolve symlinks; for a path that does not exist yet, resolve its nearest existing ancestor. */
function canonical(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) return realpathSync(abs);
  const parent = dirname(abs);
  if (parent === abs) return abs;
  return join(canonical(parent), basename(abs));
}

/** True when `target` is `base` or lies below it after resolving `..` and symlinks. Relative targets resolve against `base`. */
export function isPathWithin(base: string, target: string): boolean {
  const rel = relative(canonical(base), canonical(resolve(base, target)));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
