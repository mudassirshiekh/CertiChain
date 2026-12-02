import {
  Award,
  BarChart3,
  Building2,
  FileStack,
  FilePlus2,
  FlaskConical,
  Globe,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  Medal,
  ScrollText,
  Settings,
  ShieldCheck,
  Briefcase,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@/lib/types';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
  /** Matches only the exact path (e.g. /certificates must not light up on /certificates/new) */
  end?: boolean;
  /** Extra words the command palette matches */
  keywords?: string;
}
export interface NavGroup {
  section: string;
  items: NavItem[];
}

const INSTITUTION: Role[] = ['INSTITUTION_ADMIN', 'ISSUER'];
const ALL_STAFF: Role[] = [...INSTITUTION, 'PLATFORM_ADMIN'];

/**
 * The one navigation model: the sidebar, the mobile drawer and the command palette all read it, and
 * every entry lists the roles that may see it. Only routes that exist are listed.
 */
export const APP_NAV: NavGroup[] = [
  {
    section: 'Overview',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: INSTITUTION },
      {
        to: '/analytics',
        label: 'Analytics',
        icon: BarChart3,
        roles: INSTITUTION,
        keywords: 'statistics charts',
      },
    ],
  },
  {
    section: 'Credentials',
    items: [
      { to: '/certificates', label: 'Certificates', icon: Award, roles: INSTITUTION, end: true },
      {
        to: '/certificates/new',
        label: 'Issue certificate',
        icon: FilePlus2,
        roles: INSTITUTION,
        keywords: 'new create',
      },
      {
        to: '/batches',
        label: 'Bulk issuance',
        icon: FileStack,
        roles: INSTITUTION,
        keywords: 'csv upload',
      },
      {
        to: '/templates',
        label: 'Templates and designer',
        icon: LayoutTemplate,
        roles: INSTITUTION,
        keywords: 'design',
      },
      { to: '/badges', label: 'Skill badges', icon: Medal, roles: INSTITUTION },
    ],
  },
  {
    section: 'People',
    items: [
      { to: '/recipients', label: 'Recipients', icon: Users, roles: INSTITUTION },
      { to: '/team', label: 'Team', icon: UsersRound, roles: ['INSTITUTION_ADMIN'] },
    ],
  },
  {
    section: 'Verification and trust',
    items: [
      {
        to: '/verify',
        label: 'Verify a certificate',
        icon: ShieldCheck,
        roles: ALL_STAFF,
        keywords: 'public check',
      },
      {
        to: '/employers',
        label: 'Employer verification',
        icon: Briefcase,
        roles: ALL_STAFF,
        keywords: 'batch csv',
      },
      { to: '/lab', label: 'Blockchain Lab', icon: FlaskConical, roles: ALL_STAFF },
    ],
  },
  {
    section: 'Administration',
    items: [
      {
        to: '/admin/institutions',
        label: 'Institutions',
        icon: Building2,
        roles: ['PLATFORM_ADMIN'],
      },
      {
        to: '/admin/wallets',
        label: 'Institution wallets',
        icon: KeyRound,
        roles: ['PLATFORM_ADMIN'],
        keywords: 'wallet management',
      },
      {
        to: '/activity',
        label: 'Activity log',
        icon: ScrollText,
        roles: ['INSTITUTION_ADMIN', 'PLATFORM_ADMIN'],
        keywords: 'audit',
      },
      {
        to: '/settings',
        label: 'Settings',
        icon: Settings,
        roles: ALL_STAFF,
        keywords: 'profile wallet sign-in public profile',
      },
    ],
  },
];

export const STUDENT_NAV: NavItem[] = [
  { to: '/student', label: 'My certificates', icon: Award, roles: ['STUDENT'], end: true },
  { to: '/student/badges', label: 'My badges', icon: Medal, roles: ['STUDENT'] },
  { to: '/verify', label: 'Verify a certificate', icon: ShieldCheck, roles: ['STUDENT'] },
  { to: '/lab', label: 'Blockchain Lab', icon: FlaskConical, roles: ['STUDENT'] },
];

/** Links every visitor sees in the public header */
export const PUBLIC_NAV: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/verify', label: 'Verify a certificate', icon: ShieldCheck },
  { to: '/employers', label: 'Employer verification', icon: Briefcase },
  { to: '/lab', label: 'Blockchain Lab', icon: FlaskConical },
  { to: '/', label: 'Home', icon: Globe },
];

export const navFor = (role: Role): NavGroup[] =>
  APP_NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(role)) })).filter(
    (g) => g.items.length > 0,
  );

/** Readable names for breadcrumbs */
export const CRUMBS: Record<string, string> = {
  dashboard: 'Dashboard',
  analytics: 'Analytics',
  certificates: 'Certificates',
  new: 'Issue certificate',
  batches: 'Bulk issuance',
  templates: 'Templates',
  design: 'Designer',
  badges: 'Skill badges',
  recipients: 'Recipients',
  team: 'Team',
  activity: 'Activity log',
  settings: 'Settings',
  admin: 'Administration',
  institutions: 'Institutions',
  wallets: 'Wallets',
  student: 'My certificates',
};
