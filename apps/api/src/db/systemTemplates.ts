import { findStarter } from '@certichain/shared';
import type { Prisma } from '../generated/prisma/client';
import type { TemplateLayout } from '../generated/prisma/enums';
import type { Db } from './prisma';

/**
 * Built-in templates available to every institution. IDs are fixed so seeding is idempotent. They are
 * designer templates (layout CUSTOM): institutions can use them as they are, or "Customize a copy" to
 * edit one in the designer. The first three keep the IDs of the original Classic, Modern and Minimal
 * built-ins; certificates issued with those earlier looks keep them (see the migration that pins every
 * certificate's template as it was).
 */
const BUILTIN = [
  { id: '00000000-0000-4000-8000-000000000001', key: 'classic', isDefault: false },
  { id: '00000000-0000-4000-8000-000000000002', key: 'modern', isDefault: true },
  { id: '00000000-0000-4000-8000-000000000003', key: 'minimal', isDefault: false },
  { id: '00000000-0000-4000-8000-000000000004', key: 'royal-premium', isDefault: false },
  { id: '00000000-0000-4000-8000-000000000005', key: 'modern-corporate', isDefault: false },
  { id: '00000000-0000-4000-8000-000000000006', key: 'academic-classic', isDefault: false },
] as const;

export const SYSTEM_TEMPLATES: {
  id: string;
  key: string;
  name: string;
  layout: TemplateLayout;
  isDefault: boolean;
  config: Prisma.InputJsonObject;
  design: Prisma.InputJsonObject;
}[] = BUILTIN.map((b) => {
  const starter = findStarter(b.key)!;
  return {
    id: b.id,
    key: b.key,
    name: starter.name,
    layout: 'CUSTOM',
    isDefault: b.isDefault,
    config: { primaryColor: '#0f1b3d', accentColor: '#0d9488', signatories: [] },
    design: starter.build() as unknown as Prisma.InputJsonObject,
  };
});

/** Key-order independent text of a JSON value (Postgres jsonb does not keep key order). */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  );

/**
 * Brings the built-in templates in line with the code. A built-in whose design changed gets a new
 * version; one that is already up to date is left alone (so running this repeatedly changes nothing).
 */
export async function ensureSystemTemplates(db: Db) {
  for (const t of SYSTEM_TEMPLATES) {
    const { key: _key, ...data } = t;
    const existing = await db.template.findUnique({
      where: { id: t.id },
      select: { name: true, layout: true, design: true, isDefault: true },
    });
    if (!existing) {
      await db.template.create({ data: { ...data, institutionId: null } });
    } else if (
      existing.layout !== t.layout ||
      existing.name !== t.name ||
      stable(existing.design) !== stable(t.design)
    ) {
      await db.template.update({
        where: { id: t.id },
        data: { ...data, version: { increment: 1 } },
      });
    } else if (existing.isDefault !== t.isDefault) {
      await db.template.update({ where: { id: t.id }, data: { isDefault: t.isDefault } });
    }
  }
  return SYSTEM_TEMPLATES.length;
}
