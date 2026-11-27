import { randomBytes } from 'node:crypto';

export function slugify(input: string): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || 'institution';
}

export const withRandomSuffix = (slug: string) => `${slug}-${randomBytes(3).toString('hex')}`;
