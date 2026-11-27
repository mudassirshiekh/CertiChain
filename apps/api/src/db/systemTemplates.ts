import type { Prisma } from '../generated/prisma/client';
import type { TemplateLayout } from '../generated/prisma/enums';
import type { Db } from './prisma';

/** Built-in templates available to every institution. IDs are fixed so seeding is idempotent. */
export const SYSTEM_TEMPLATES: {
  id: string;
  name: string;
  layout: TemplateLayout;
  isDefault: boolean;
  config: Prisma.InputJsonObject;
}[] = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Classic',
    layout: 'CLASSIC',
    isDefault: false,
    config: { primaryColor: '#0f1b3d', accentColor: '#b08d57', signatories: [] },
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Modern',
    layout: 'MODERN',
    isDefault: true,
    config: { primaryColor: '#0f1b3d', accentColor: '#0d9488', signatories: [] },
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    name: 'Minimal',
    layout: 'MINIMAL',
    isDefault: false,
    config: { primaryColor: '#111827', accentColor: '#0d9488', signatories: [] },
  },
];

export async function ensureSystemTemplates(db: Db) {
  for (const t of SYSTEM_TEMPLATES) {
    await db.template.upsert({
      where: { id: t.id },
      create: { ...t, institutionId: null },
      update: { name: t.name, layout: t.layout, config: t.config, isDefault: t.isDefault },
    });
  }
  return SYSTEM_TEMPLATES.length;
}
