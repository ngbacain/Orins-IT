export const modules = [
  { id: 'aset', name: 'Asset Inventory', desc: 'Office and outlet assets', icon: 'box' },
  { id: 'label', name: 'Asset Labels', desc: 'Create and print inventory labels', icon: 'tag' },
  { id: 'tagihan', name: 'Billing Generator', desc: 'Process bills and export summaries', icon: 'receipt' },
  { id: 'infrastruktur', name: 'Infrastructure', desc: 'Network, devices, and connectivity', icon: 'network' },
  { id: 'telekomunikasi', name: 'Number Requests', desc: 'Telecommunications number request form', icon: 'phone' },
  { id: 'outlet', name: 'Outlets', desc: 'Operating status and outlet directory', icon: 'store' },
  { id: 'shift', name: 'Shift Generator', desc: 'Plan and export tech support shifts', icon: 'calendar' },
  { id:'nomor',name:'Nomor Telekomunikasi',desc:'Outlet and office phone numbers',icon:'phone' },
  { id:'email',name:'Email',desc:'Company and outlet accounts',icon:'mail' },
  { id:'dokumentasi',name:'Dokumentasi',desc:'Network and device documentation',icon:'book' },
] as const;

export type ModuleId = typeof modules[number]['id'];

export type ITMember = { id: string; name: string; roles: readonly string[]; manager?: string };
export const initialITMembers: readonly ITMember[] = [
  { id: 'agus-suwandhi', name: 'Agus Suwandhi', roles: ['HR & Ops. Support'] },
  { id: 'iwan-surjadi', name: 'Iwan Surjadi', roles: ['IT Department Head', 'IT Developer Section Head'], manager: 'agus-suwandhi' },
  { id: 'chaerul-rachman', name: 'Muhammad Chaerul Rachman', roles: ['IT Ops. & Maintenance Section Head'], manager: 'iwan-surjadi' },
  { id: 'agung-permana', name: 'Agung Permana', roles: ['Tech Support'], manager: 'chaerul-rachman' },
  { id: 'siroj', name: 'Siroj', roles: ['Tech Support'], manager: 'chaerul-rachman' },
  { id: 'yudianto-prasetyo', name: 'Yudianto Agung Prasetyo', roles: ['Tech Support'], manager: 'chaerul-rachman' },
  { id: 'rizqi-ardiansyah', name: 'Rizqi Ardiansyah', roles: ['Dev Ops'], manager: 'iwan-surjadi' },
  { id: 'abdurrahman-alfaruqi', name: 'Abdurrahman Alfaruqi', roles: ['Junior Full-Stack Developer'], manager: 'iwan-surjadi' },
];
export type ITOrganization = { revision: number; members: ITMember[] };

const monthNumbers: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8,
  aug: 8, ags: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12,
};

export function parseOutletDate(value = '') {
  const text = value.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  const numeric = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/.exec(text);
  const named = /(\d{1,2})\s+([a-z]+)\s+(\d{4})/i.exec(text);
  const year = Number(iso?.[1] || numeric?.[3] || named?.[3]);
  let month = Number(iso?.[2] || numeric?.[2]) || monthNumbers[named?.[2].slice(0, 3).toLowerCase() || ''];
  let day = Number(iso?.[3] || numeric?.[1] || named?.[1]);
  if (numeric && month > 12 && day <= 12) [day, month] = [month, day];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10) : '';
}

export function outletOpeningStatus(status: string, date: string, today: string) {
  const elapsed = (Date.parse(today) - Date.parse(date)) / 86400000;
  if (status === 'Non Aktif' || !(elapsed >= 0)) return status;
  return elapsed < 14 ? 'New Opening' : 'Aktif';
}
export function outletOperatingStatus(status: string, date: string, today: string) {
  const opening = outletOpeningStatus(status, date, today);
  return opening === 'New Opening' ? 'Aktif' : opening;
}
export type EventId = 'form_pdf' | 'billing_pdf' | 'billing_xlsx' | 'label_print';
export type Status = 'live' | 'stale' | 'offline' | 'unconfigured' | 'waiting';
export type Source = { status: Status; at: string | null; values: Record<string, number> };
export const handlingStatuses = ['Open', 'In Progress', 'Done'] as const;
export type HandlingStatus = typeof handlingStatuses[number];
export type OutletMasterEntry = { code: string; name: string; company: string; status: string };
export type AttentionItem = {
  id: string; source: 'Infrastructure' | 'Asset Inventory' | 'Outlets';
  problem: string; impact: string; pic: string; firstSeen: string; stale: boolean;
  picId?: string; picRoles?: readonly string[];
  severity: 'critical' | 'warning' | 'planned'; route: string;
  status: HandlingStatus; notes: string; version: number;
};
export type AttentionHistory = { item: AttentionItem; completedAt: string; automatic: boolean };
export type OperationsDay = {
  day: string; disruptionMinutes: number | null; failovers: number | null;
  assetsAdded: number | null; assetsRepaired: number | null; assetsPending: number | null;
  upcoming: number | null; ready: number | null;
};
export type Summary = {
  generatedAt: string;
  network: Source;
  assets: Source;
  outlets: Source;
  directory: { numbers: number; outlets: number; review: number; source?: 'outlets'|'nomor' } | null;
  activity: Array<{ date: string; counts: Partial<Record<EventId, number>> }>;
  attention: AttentionItem[];
  trends: OperationsDay[];
  organization: ITOrganization;
};
