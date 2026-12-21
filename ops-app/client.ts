import { modules } from './model.js';
import { animateActivity, animateModule, animateNavigation, animateRefresh, setBoardAnimation } from './animation.js';
import type { AttentionHistory, AttentionItem, EventId, ITMember, ITOrganization, OperationsDay, Source, Summary } from './model.ts';

const select = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const nav = select('nav');
const icons: Record<string, string> = {
  grid: 'squares-four', network: 'pulse', box: 'package', store: 'storefront',
  phone: 'phone-call', receipt: 'receipt', tag: 'tag',
};
const statusText: Record<Source['status'], string> = {
  live: 'Live', offline: 'Offline', stale: 'Stale',
  unconfigured: 'Not connected', waiting: 'Waiting for data',
};
const eventInfo: Array<[EventId, string, string]> = [
  ['form_pdf', 'Number request PDFs', 'telekomunikasi'],
  ['billing_pdf', 'Billing PDFs', 'tagihan'],
  ['billing_xlsx', 'Billing summaries', 'tagihan'],
  ['label_print', 'Label print dialogs', 'label'],
];
const number = new Intl.NumberFormat('en-GB');
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const dayName = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', weekday: 'short' });
const format = (value?: number) => value === undefined ? '—' : number.format(value);
const icon = (name: string) => `<span class="icon" aria-hidden="true"><i class="ph ph-${icons[name]}"></i></span>`;
const arrow = '<i class="ph ph-arrow-up-right link-arrow" aria-hidden="true"></i>';
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

nav.innerHTML = `<a href="#/" data-route="">${icon('grid')}<span>Summary Board</span></a><p><span>Ops. &amp; Maintenance</span></p>` +
  modules.map(module => `<a href="#/${module.id}" data-route="${module.id}">${icon(module.icon)}<span>${module.name}</span></a>`).join('');
select('modules').innerHTML = modules.map(module =>
  `<a class="module" href="#/${module.id}">${icon(module.icon)}<span><strong>${module.name}</strong><small>${module.desc}</small></span>${arrow}</a>`).join('');

let organization: ITOrganization | undefined;
const organizationTree = select('organization-tree');
const organizationAdd = select<HTMLButtonElement>('organization-add');
const organizationDialog = select<HTMLDialogElement>('organization-dialog');
const organizationName = select<HTMLInputElement>('organization-name');
const organizationRoles = select<HTMLTextAreaElement>('organization-roles');
const organizationManager = select<HTMLSelectElement>('organization-manager');
let memberDraft: { id?: string; revision: number } | undefined;

function organizationBranch(members: ITMember[], manager?: string, managerName?: string): string {
  const reports = members.filter(member => member.manager === manager);
  if (!reports.length) return '';
  const label = managerName ? ` aria-label="Direct reports to ${escape(managerName)}"` : '';
  return `<ul class="${manager ? 'org-children' : 'org-tree'}" role="list"${label}>${reports.map(member => `
    <li class="org-node">
      <div class="org-person"${members.some(report => report.manager === member.id) ? ' data-lead' : ''}>
        <h3>${escape(member.name)}</h3>${member.roles.map(role => `<p>${escape(role)}</p>`).join('')}
        <button class="org-edit" type="button" data-edit-member="${escape(member.id)}" aria-label="Edit ${escape(member.name)}"><i class="ph ph-pencil-simple" aria-hidden="true"></i></button>
      </div>
      ${organizationBranch(members, member.id, member.name)}
    </li>`).join('')}</ul>`;
}

function applyOrganization(next: ITOrganization) {
  if (organization && organization.revision >= next.revision) return;
  organization = next;
  const focused = (document.activeElement as HTMLElement)?.dataset.editMember;
  organizationTree.innerHTML = organizationBranch(next.members);
  organizationAdd.disabled = false;
  if (focused) organizationTree.querySelector<HTMLElement>(`[data-edit-member="${CSS.escape(focused)}"]`)?.focus();
  if (picDialog.open && selectedIssue) populatePicOptions(picInput.value);
}

function editOrganization(member?: ITMember) {
  if (!organization) return;
  memberDraft = { id: member?.id, revision: organization.revision };
  select('organization-dialog-title').textContent = member ? 'Edit team member' : 'Add team member';
  organizationName.value = member?.name ?? '';
  organizationRoles.value = member?.roles.join('\n') ?? '';
  const members = organization.members;
  const managers = members.filter(person => {
    for (let lead: ITMember | undefined = person; lead; lead = members.find(candidate => candidate.id === lead?.manager)) {
      if (lead.id === member?.id) return false;
    }
    return true;
  });
  organizationManager.replaceChildren(new Option('No manager', ''), ...managers.map(person => new Option(person.name, person.id)));
  organizationManager.value = member?.manager ?? '';
  select('organization-error').textContent = '';
  organizationDialog.showModal();
}

organizationAdd.addEventListener('click', () => editOrganization());
organizationTree.addEventListener('click', event => {
  const id = (event.target as Element)?.closest<HTMLElement>('[data-edit-member]')?.dataset.editMember;
  const member = organization?.members.find(person => person.id === id);
  if (member) editOrganization(member);
});
select('organization-cancel').addEventListener('click', () => organizationDialog.close());
select('organization-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!memberDraft) return;
  const save = select<HTMLButtonElement>('organization-save');
  const error = select('organization-error');
  save.disabled = true;
  error.textContent = '';
  const draft = memberDraft;
  try {
    const result = await fetch('/api/organization', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...draft, name: organizationName.value, roles: organizationRoles.value.split('\n').map(role => role.trim()).filter(Boolean), manager: organizationManager.value }),
      signal: AbortSignal.timeout(8000) });
    const data = await result.json();
    if (!result.ok) {
      error.textContent = data.error || 'Could not save this team member.';
      if (result.status === 409) void refresh();
      return;
    }
    organizationDialog.close();
    applyOrganization(data);
    (draft.id && organizationTree.querySelector<HTMLElement>(`[data-edit-member="${CSS.escape(draft.id)}"]`) || organizationAdd).focus({ preventScroll: true });
    select('organization-status').textContent = draft.id ? 'Team member updated.' : 'Team member added.';
    recordsChannel?.postMessage('organization');
    void refresh();
  } catch {
    error.textContent = 'Could not save this team member. Try again.';
  } finally {
    save.disabled = false;
  }
});

const frames = new Map<string, HTMLIFrameElement>();
const menu = select<HTMLButtonElement>('menu');
function setMenuOpen(open: boolean) {
  menu.setAttribute('aria-expanded', String(open));
  nav.classList.toggle('open', open);
}
menu.addEventListener('click', () => setMenuOpen(!nav.classList.contains('open')));
document.addEventListener('pointerdown', event => {
  if (nav.classList.contains('open') && event.target instanceof Node && !menu.closest('.sidebar')?.contains(event.target)) setMenuOpen(false);
});
menu.closest('.sidebar')?.addEventListener('keydown', event => {
  if (!(event instanceof KeyboardEvent) || event.key !== 'Escape' || !nav.classList.contains('open')) return;
  setMenuOpen(false);
  menu.focus();
});
document.querySelector('.brand')?.addEventListener('click', () => window.scrollTo(0, 0));
nav.addEventListener('click', event => {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[data-route]') : null;
  if (!link) return;
  animateNavigation(link);
  if (nav.classList.contains('open') && link.hash === (location.hash || '#/')) {
    setMenuOpen(false);
    menu.focus();
  }
});

function showModule(frame: HTMLIFrameElement) {
  animateModule(frame);
  frame.contentWindow?.postMessage('orins:module-visible', location.origin);
}

function route() {
  const [id, query] = location.hash.slice(2).split('?', 2);
  const module = modules.find(item => item.id === id);
  const page = module?.name || 'Summary Board';
  document.title = `${page} · Orins IT`;
  select('current-page').textContent = page;
  select('board').hidden = !!module;
  setBoardAnimation(!module);
  select('workspace').hidden = !module;
  select('refresh').hidden = !!module;
  const standalone = select<HTMLAnchorElement>('standalone');
  standalone.hidden = !module;
  nav.querySelectorAll<HTMLAnchorElement>('a').forEach(link => {
    if (link.dataset.route === (module?.id || '')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  setMenuOpen(false);
  for (const [key, frame] of frames) frame.hidden = key !== module?.id;
  animateModule();
  if (module) {
    const url = `/modul/${module.id}/${query ? '?' + new URLSearchParams(query).toString() : ''}`;
    standalone.href = url;
    const existing = frames.get(module.id);
    if (existing?.dataset.url === url) {
      if (existing.dataset.ready) showModule(existing);
    } else {
      existing?.remove();
      const frame = document.createElement('iframe');
      frame.src = url;
      frame.dataset.url = url;
      frame.title = module.name;
      frame.addEventListener('load', () => {
        if (frame.dataset.ready) return;
        frame.dataset.ready = 'true';
        if (!frame.hidden && !select('workspace').hidden) showModule(frame);
      });
      select('frame-place').append(frame);
      frames.set(module.id, frame);
    }
  } else void refresh();
}

function card(id: string, name: string, iconName: string, source: Source | undefined, label: string, value: string, sub: string, reference = false) {
  const status = source?.status;
  const badge = reference ? 'CSV archive' : status ? statusText[status] : 'Loading';
  const date = source?.at ? time.format(new Date(source.at)) + ' WIB' : '';
  return `<a class="card" href="#/${id}" aria-label="Open ${name}" aria-describedby="metric-${iconName} label-${iconName} status-${iconName}"><header>${icon(iconName)}<span id="status-${iconName}" class="badge ${reference ? 'reference' : status || ''}">${badge}</span></header>
    <h3>${name}</h3><p id="metric-${iconName}" class="metric">${value}</p><p id="label-${iconName}" class="metric-label">${label}</p>
    <footer><span>${sub}${date ? `<small>${date}</small>` : ''}</span><span class="card-arrow">${arrow}</span></footer></a>`;
}

function renderSources(summary?: Summary) {
  const net = summary?.network;
  const assets = summary?.assets;
  const outlets = summary?.outlets;
  const directory = summary?.directory;
  const outletCounts = outlets?.values;
  const netValue = net?.values.total === undefined ? '—' : `${format(net.values.active)} <small>/ ${format(net.values.total)}</small>`;
  const sources = select('sources');
  const focused = document.activeElement;
  const focusLabel = focused instanceof HTMLAnchorElement && sources.contains(focused) ? focused.getAttribute('aria-label') : null;
  sources.innerHTML = [
    card('infrastruktur', 'Connectivity', 'network', net, 'Active internet links', netValue,
      net?.values.alerts !== undefined ? `${format(net.values.alerts)} router ${net.values.alerts === 1 ? 'alert' : 'alerts'}` : 'Network collector'),
    card('aset', 'Asset Inventory', 'box', assets, 'Recorded assets', format(assets?.values.total),
      assets?.values.attention !== undefined ? `${format(assets.values.attention)} need attention` : 'Asset inventory source'),
    card('outlet', 'Outlet Operations', 'store', outlets, 'Active outlets', format(outlets?.values.active),
      outletCounts?.total !== undefined
        ? [`${format(outletCounts.total)} total`, `${format(outletCounts.upcoming)} upcoming`,
          ...(outletCounts.newOpening ? [`${format(outletCounts.newOpening)} new`] : [])].join(' · ')
        : 'Waiting for outlet data'),
    card('outlet', 'Telecom Directory', 'phone',
      summary ? { status: directory ? 'live' : 'offline', at: null, values: {} } : undefined,
      directory?.source === 'outlets' ? 'Unique numbers on file' : 'Unique numbers in CSV', format(directory?.numbers),
      directory ? `${format(directory.outlets)} outlets · ${format(directory.review)} flagged for review` : 'Archived phone inventory', !!directory && !directory.source),
  ].join('');
  if (focusLabel) {
    Array.from(sources.querySelectorAll('a')).find(link => link.getAttribute('aria-label') === focusLabel)?.focus({preventScroll: true});
  }
}

const activityDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short' });
let selectedActivityDate = '';
const activityChart = select('chart');
function showActivityDay(days: Summary['activity']) {
  const today = days.at(-1);
  const selected = days.find(day => day.date === selectedActivityDate) ?? today;
  const isToday = selected === today;
  select('activity-day-title').textContent = isToday ? 'Today' : 'Daily activity';
  select('activity-day-date').textContent = isToday ? 'Activity since 00:00 WIB' :
    activityDate.format(new Date(`${selected!.date}T12:00:00+07:00`)) + ' · WIB';
  select('daily').innerHTML = eventInfo.map(([key, label, href]) =>
    `<li><a href="#/${href}">${label}</a><strong>${format(selected ? selected.counts[key] || 0 : undefined)}</strong></li>`).join('');
  activityChart.querySelectorAll<HTMLButtonElement>('[data-activity-date]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.activityDate === selected?.date)));
}

activityChart.addEventListener('click', event => {
  const button = (event.target as Element)?.closest<HTMLButtonElement>('[data-activity-date]');
  if (!button || !lastSummary) return;
  selectedActivityDate = button.dataset.activityDate === lastSummary.activity.at(-1)?.date ? '' : button.dataset.activityDate || '';
  showActivityDay(lastSummary.activity);
});

function renderActivity(summary?: Summary) {
  const days = summary?.activity || [];
  const focusedDate = activityChart.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.activityDate : '';
  const totals = days.map(day => Object.values(day.counts).reduce((sum, n) => sum + n, 0));
  select('week-total').textContent = totals.length ? format(totals.reduce((sum, n) => sum + n, 0)) : '—';
  if (!days.length) {
    select('chart').innerHTML = '<p class="chart-empty">The chart will appear when data loads.</p>';
    showActivityDay(days);
    return;
  }
  const max = Math.max(1, ...totals);
  select('chart').innerHTML = days.map((day, index) => {
    const label = dayName.format(new Date(day.date + 'T12:00:00+07:00'));
    return `<button class="day" type="button" data-activity-date="${day.date}" aria-controls="daily"${totals[index] === 0 ? ' data-empty' : ''} aria-label="${activityDate.format(new Date(day.date + 'T12:00:00+07:00'))}, ${totals[index]} ${totals[index] === 1 ? 'activity' : 'activities'}">
      <span>${format(totals[index])}</span><span class="track"><i style="height:${totals[index] / max * 100}%"></i></span><span>${label}</span></button>`;
  }).join('');
  showActivityDay(days);
  if (focusedDate) [...activityChart.querySelectorAll('button')].find(button => button.dataset.activityDate === focusedDate)?.focus({ preventScroll: true });
  animateActivity(days.map((day, index) => `${day.date}:${totals[index]}`).join('|'));
}

function age(firstSeen: string, now: string) {
  const minutes = Math.floor((Date.parse(now) - Date.parse(firstSeen)) / 60000);
  if (!(minutes >= 1)) return 'Just detected';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h`;
}

const severityText = { critical: 'Critical', warning: 'Needs action', planned: 'Planned' };
function renderAttention(summary: Summary) {
  const area = select('attention-list');
  const items = summary.attention;
  const focused = area.contains(document.activeElement)
    ? (document.activeElement as HTMLElement).dataset.issueFocus || '' : '';
  const badge = select('attention-count');
  const inProgress = items.filter(item => item.status === 'In Progress').length;
  badge.textContent = items.length ? `${items.length - inProgress} open${inProgress ? ` · ${inProgress} in progress` : ''}` : 'No active items';
  badge.className = `badge ${items.some(item => item.severity === 'critical') ? 'offline' : items.length ? 'waiting' : 'live'}`;
  area.innerHTML = items.length ? `
    <div class="attention-columns" aria-hidden="true"><span>Issue</span><span>Impact</span><span>PIC</span><span>Age</span><span></span></div>
    <ul class="attention-items">${items.map(item => `
      <li class="attention-row" data-severity="${item.severity}">
        <div class="attention-problem">
          <div><span class="attention-severity">${severityText[item.severity]}</span><span>${item.source}${item.stale ? ' · Last known' : ''}</span>
          <span class="handling-status" data-status="${escape(item.status)}">${escape(item.status)}</span></div>
          <a class="attention-link" data-issue-focus="open:${escape(item.id)}" href="${escape(item.route)}">${escape(item.problem)}</a>
        </div>
        <div class="attention-impact"><small>Impact</small>${escape(item.impact)}${item.notes ? `<span class="attention-note">${escape(item.notes)}</span>` : ''}</div>
        <div class="attention-owner"><small>PIC</small><button type="button" data-assign="${escape(item.id)}" data-issue-focus="assign:${escape(item.id)}" aria-label="Update handling for ${escape(item.problem)}">${escape(item.pic || 'Unassigned')} <i class="ph ph-pencil-simple" aria-hidden="true"></i>${item.picRoles?.length ? `<span class="attention-role">${escape(item.picRoles.join(' · '))}</span>` : ''}</button></div>
        <div class="attention-age"><small>Age</small><time datetime="${escape(item.firstSeen)}" title="First detected ${time.format(new Date(item.firstSeen))} WIB">${age(item.firstSeen, summary.generatedAt)}</time></div>
        <span class="attention-arrow" aria-hidden="true">${arrow}</span>
      </li>`).join('')}</ul>` : '<p class="attention-empty">No issues or upcoming launches require review.</p>';
  if (focused) [...area.querySelectorAll<HTMLElement>('[data-issue-focus]')].find(element => element.dataset.issueFocus === focused)?.focus();
}

const picDialog = select<HTMLDialogElement>('pic-dialog');
const picInput = select<HTMLSelectElement>('pic-value');
const picRole = select('pic-role');
const picStatus = select<HTMLSelectElement>('pic-status');
const picNotes = select<HTMLTextAreaElement>('pic-notes');
let selectedIssue: AttentionItem | undefined;
function updatePicRole() {
  const member = organization?.members.find(person => person.id === picInput.value);
  picRole.textContent = member?.roles.join(' · ') ?? '';
}
function populatePicOptions(value: string) {
  const existing = selectedIssue?.pic && !selectedIssue.picId ? selectedIssue.pic : '';
  picInput.replaceChildren(new Option('Unassigned', ''), ...(organization?.members ?? []).map(person =>
    new Option(`${person.name} — ${person.roles.join(' / ')}`, person.id)));
  if (existing) picInput.add(new Option(`${existing} (existing assignment)`, 'existing'), 1);
  picInput.value = value;
  updatePicRole();
}
picInput.addEventListener('change', updatePicRole);
select('attention-list').addEventListener('click', event => {
  const button = (event.target as Element)?.closest<HTMLElement>('[data-assign]');
  if (!button) return;
  selectedIssue = lastSummary?.attention.find(item => item.id === button.dataset.assign);
  if (!selectedIssue) return;
  select('pic-problem').textContent = selectedIssue.problem;
  populatePicOptions(selectedIssue.picId ?? (selectedIssue.pic ? 'existing' : ''));
  picStatus.value = selectedIssue.status;
  picNotes.value = selectedIssue.notes;
  select('pic-error').textContent = '';
  picDialog.showModal();
  picInput.focus();
});
select('pic-cancel').addEventListener('click', () => picDialog.close());
select('pic-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!selectedIssue) return;
  const save = select<HTMLButtonElement>('pic-save');
  const assignment = picInput.value === 'existing' ? { pic: selectedIssue.pic } : { picId: picInput.value };
  save.disabled = true;
  try {
    const response = await fetch('/api/attention', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: selectedIssue.id, ...assignment, status: picStatus.value, notes: picNotes.value, version: selectedIssue.version }),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 409 || response.status === 404) {
      select('pic-error').textContent = 'This item changed. Close this form and reopen the latest version.';
      void refresh();
      return;
    }
    if (!response.ok) throw new Error('Could not save handling');
    picDialog.close();
    recordsChannel?.postMessage('attention');
    if (historyPanel.open) void loadHistory(true);
    void refresh();
  } catch {
    select('pic-error').textContent = 'Could not save the update. Try again.';
  } finally {
    save.disabled = false;
  }
});

const historyPanel = select<HTMLDetailsElement>('attention-history');
const historyList = select('attention-history-list');
const historyMore = select<HTMLButtonElement>('attention-history-more');
let historyCursor: number | null = null;
let historyRequest: AbortController | undefined;
async function loadHistory(reset: boolean) {
  if (!reset && historyCursor === null) return;
  historyRequest?.abort();
  const controller = new AbortController();
  historyRequest = controller;
  historyMore.disabled = true;
  if (reset) historyList.textContent = 'Loading history…';
  try {
    const response = await fetch('/api/attention/history' + (reset ? '' : '?before=' + historyCursor),
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
    if (!response.ok) throw new Error('History unavailable');
    const { entries, next }: { entries: AttentionHistory[]; next: number | null } = await response.json();
    if (controller.signal.aborted) return;
    const content = entries.map(({ item, completedAt, automatic }) => `
      <article class="history-item">
        <div><span class="handling-status" data-status="Done">Done</span> <strong>${escape(item.problem)}</strong></div>
        <small>${escape([item.pic || 'Unassigned', ...(item.picRoles ?? [])].join(' · '))} · ${time.format(new Date(completedAt))} WIB${automatic ? ' · Resolved in source' : ''}</small>
        ${item.notes ? `<p>${escape(item.notes)}</p>` : ''}
      </article>`).join('');
    if (reset) historyList.innerHTML = content || '<p>No completed items yet.</p>';
    else historyList.insertAdjacentHTML('beforeend', content);
    historyCursor = next;
    historyMore.hidden = historyCursor === null;
  } catch {
    if (controller.signal.aborted) return;
    if (reset) historyList.textContent = 'Could not load history. Close and reopen this panel to retry.';
  } finally {
    if (historyRequest === controller) historyMore.disabled = false;
  }
}
historyPanel.addEventListener('toggle', () => { if (historyPanel.open) void loadHistory(true); });
historyMore.addEventListener('click', () => void loadHistory(false));

let trendDays = 7;
function renderTrends(summary?: Summary) {
  if (!summary) return;
  const days = summary.trends.slice(-trendDays);
  const sum = (key: keyof OperationsDay) => {
    const values = days.map(day => day[key]).filter((value): value is number => typeof value === 'number');
    return values.length ? values.reduce((total, value) => total + value, 0) : undefined;
  };
  const latest = (key: keyof OperationsDay) => [...days].reverse().find(day => day[key] !== null)?.[key] as number | undefined;
  const cards = [
    { title: 'Connectivity', tone: 'network', key: 'disruptionMinutes', label: 'Observed disruption', fact: `${format(sum('failovers'))} failovers`, metric: sum('disruptionMinutes'), unit: ' min' },
    { title: 'Asset Inventory', tone: 'asset', key: 'assetsPending', label: 'Assets needing attention', fact: `${format(sum('assetsAdded'))} added · ${format(sum('assetsRepaired'))} repaired`, metric: latest('assetsPending'), unit: '' },
    { title: 'Outlet readiness', tone: 'outlet', key: 'upcoming', label: 'Launches due in the next 14 days', fact: `${format(latest('ready'))} ready`, metric: latest('upcoming'), unit: '' },
  ] as const;
  const trends = select('operations-trends');
  const expanded = new Set([...trends.querySelectorAll<HTMLDetailsElement>('details[open]')].map(item => item.dataset.trend));
  const focused = trends.contains(document.activeElement) ? document.activeElement?.closest<HTMLDetailsElement>('details')?.dataset.trend : '';
  trends.innerHTML = cards.map(card => {
    const max = Math.max(1, ...days.map(day => day[card.key] ?? 0));
    return `<article class="panel trend-card" data-tone="${card.tone}">
      <h3>${card.title}</h3><strong>${format(card.metric)}${card.metric === undefined ? '' : card.unit}</strong>
      <p>${card.label}</p>
      <div class="trend-bars" role="img" aria-label="${card.label}, daily values over ${trendDays} days">
        ${days.map(day => {
          const v = day[card.key];
          return `<span ${v === null ? 'data-gap' : ''} title="${day.day} · ${v === null ? 'No sample' : format(v)}">
            <i style="--bar:${v === null ? 0 : Math.max(5, v * 100 / max)}%"></i></span>`;
        }).join('')}
      </div><p class="trend-fact">${card.fact}</p>
      <details class="trend-details" data-trend="${card.tone}"${expanded.has(card.tone) ? ' open' : ''}>
        <summary aria-label="Daily values for ${card.title}">Daily values</summary>
        <dl>${days.map(day => `<div><dt>${activityDate.format(new Date(day.day + 'T12:00:00+07:00'))}</dt><dd>${day[card.key] === null ? 'No sample' : format(day[card.key]) + card.unit}</dd></div>`).join('')}</dl>
      </details></article>`;
  }).join('');
  if (focused) trends.querySelector<HTMLElement>(`[data-trend="${CSS.escape(focused)}"] summary`)?.focus({ preventScroll: true });
}
document.querySelectorAll<HTMLButtonElement>('[data-days]').forEach(button => button.addEventListener('click', () => {
  trendDays = Number(button.dataset.days);
  document.querySelectorAll('[data-days]').forEach(option => option.setAttribute('aria-pressed', String(option === button)));
  renderTrends(lastSummary);
}));


// All amounts in the summary API are integer hundredths of a rupiah.
type CostKey='total'|'isp'|'telecom';
type CostMonth={month:string;total:number;isp:number|null;telecom:number|null;unmatched:number};
type CostLine={month:string;number:string;code:string;vendor:string;reason:string;amount:number;name:string};
const costLabels={total:'Total bill',isp:'ISP',telecom:'Telecom'};
const rupiah=(value:number)=>'Rp '+(value/100).toLocaleString('id-ID',{maximumFractionDigits:2});
const monthText=(month:string)=>new Date(month+'-01T00:00:00Z').toLocaleString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'});
function shiftMonth(month:string,offset:number){
  const [year,m]=month.split('-').map(Number);
  return new Date(Date.UTC(year,m-1+offset,1)).toISOString().slice(0,7);
}
const costFrom=select<HTMLSelectElement>('cost-from'), costTo=select<HTMLSelectElement>('cost-to');
const periodLabel=(start:string,end:string)=>start===end?monthText(start):monthText(start)+' – '+monthText(end);
function costMonths(from:string,to:string){
  const months:string[]=[];
  for(let m=from;m<=to;m=shiftMonth(m,1))months.push(m);
  return months;
}
function periodAmount(months:string[],key:CostKey,requireComplete=false){
  const values=months.map(m=>costs.get(m)?.[key]).filter((v):v is number=>v!=null);
  if(!values.length||(requireComplete&&values.length!==months.length))return null;
  return values.reduce((a,b)=>a+b,0);
}
const costCards=select('cost-cards'),costChart=select('cost-chart'),costDetail=select('cost-detail');
let costs=new Map<string,CostMonth>(), costFilter:CostKey|'unmatched'|null=null;
let renderedDetail='';
let costVersion=0,detailVersion=0,focusedMonth='',costSnapshot='';
let customPeriod=false;
function difference(value:number|null,previous:number|null|undefined){
  if(value==null||previous==null)return 'No comparison';
  const delta=value-previous;
  if(!delta)return 'No change';
  return (delta>0?'↑ ':'↓ ')+rupiah(Math.abs(delta))+(previous?' · '+(Math.abs(delta/previous)*100).toFixed(1)+'%':'');
}

async function loadCosts(){
  const version=++costVersion;
  try{
    const response=await fetch('/api/billing-summary',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error();
    const {months}:{months:CostMonth[]}=await response.json();
    if(version!==costVersion)return;
    const snapshot=JSON.stringify(months);
    if(snapshot===costSnapshot){
      if(costFilter)void showCostDetail();
      return;
    }
    costSnapshot=snapshot;
    const oldFrom=costFrom.value, oldTo=costTo.value;
    costs=new Map(months.map(m=>[m.month,m]));
    costFrom.disabled=costTo.disabled=!months.length;
    if(!months.length){
      select('cost-caption').textContent='No billing records yet. Export a bill from Billing Generator to start tracking.';
      costCards.innerHTML='<a href="#/tagihan">Open Billing Generator ↗</a>';
      costFrom.replaceChildren();costTo.replaceChildren();
      costChart.replaceChildren();costDetail.hidden=true;detailVersion++;costFilter=null;focusedMonth='';customPeriod=false;return;
    }
    const latest=months[0].month, earliest=months[months.length-1].month;
    const available=costMonths(earliest,latest);
    const options=available.slice().reverse().map(m=>'<option value="'+m+'">'+monthText(m)+'</option>').join('');
    costFrom.innerHTML=costTo.innerHTML=options;
    if(customPeriod&&available.includes(oldFrom)&&available.includes(oldTo)){
      costFrom.value=oldFrom;costTo.value=oldTo;
    }else{
      costFrom.value=available[Math.max(0,available.length-12)];costTo.value=latest;
      focusedMonth='';customPeriod=false;
    }
    drawCosts();
  }catch{
    if(version===costVersion){
      costSnapshot='';
      select('cost-caption').textContent=costs.size?'Refresh failed · Showing previous data':'Billing history unavailable. Try Refresh.';
    }
  }
}
function drawCosts(){
  const from=costFrom.value,chartEnd=costTo.value;
  if(!from||!chartEnd)return;
  const months=costMonths(from,chartEnd),length=months.length;
  const prior=months.map(m=>shiftMonth(m,-length));
  const recorded=months.filter(m=>costs.has(m));
  const unmatched=recorded.reduce((n,m)=>n+costs.get(m)!.unmatched,0);
  select('cost-caption').textContent=periodLabel(from,chartEnd)+' vs '+periodLabel(prior[0],prior[length-1])+
    ' · '+recorded.length+' of '+length+' months recorded · Includes unmatched charges';
  costCards.innerHTML=(['total','isp','telecom'] as const).map(key=>{
    const value=periodAmount(months,key);
    const comparison=difference(periodAmount(months,key,true),periodAmount(prior,key,true));
    return `<button data-cost="${key}" aria-pressed="${costFilter===key}"><span>${costLabels[key]} ↗</span>
      <strong>${value==null?'No data':rupiah(value)}</strong><small>${comparison}</small></button>`;
  }).join('')+`<button data-cost="unmatched" aria-pressed="${costFilter==='unmatched'}"><span>Unmatched ↗</span><strong>${recorded.length?unmatched:"—"}</strong><small>Billing lines</small></button>`;
  const values=months.flatMap(m=>[costs.get(m)?.isp??0,costs.get(m)?.telecom??0]);
  const max=Math.max(0,...values),min=Math.min(0,...values),scale=max-min||1;
  const base=-min/scale*100;
  const bar=(amount:number|null|undefined,kind:string)=>amount==null?'':`<i class="${kind}" style="bottom:${base+Math.min(0,amount)/scale*100}%;height:${Math.abs(amount)/scale*100}%"></i>`;
  const scroll=costChart.querySelector('.cost-scroll');
  const keep=scroll?.getAttribute('data-end')===chartEnd+length?scroll.scrollLeft:null;
  costChart.innerHTML=`<div class="cost-key"><span>ISP</span><span>Telecom</span><small>${monthText(months[0])} – ${monthText(chartEnd)} · Dash = no record</small></div>
    <div class="cost-scroll" data-lenis-prevent data-end="${chartEnd+length}"><div class="cost-plot" style="--count:${length}">${months.map(m=>{
      const item=costs.get(m), label=monthText(m);
      const text=item?label+' · ISP '+(item.isp==null?'—':rupiah(item.isp))+' · Telecom '+(item.telecom==null?'—':rupiah(item.telecom))+' · Total '+rupiah(item.total):label+' · No records';
      return `<button data-period="${m}" aria-label="${text}" title="${text}" aria-pressed="${m===focusedMonth}" ${item?'':'disabled'}>
       <span style="--base:${base}%">${item?bar(item.isp,'isp')+bar(item.telecom,'telecom'):'—'}</span>
       ${label.slice(0,3)}<small>${m.slice(0,4)}</small></button>`;
    }).join('')}</div></div>`;
  const track=costChart.querySelector('.cost-scroll')!;
  track.scrollLeft=keep??track.scrollWidth;
  if(costFilter)void showCostDetail();
  else {detailVersion++;costDetail.hidden=true;}
}
async function showCostDetail(){
  const version=++detailVersion,from=focusedMonth||costFrom.value,to=focusedMonth||costTo.value,filter=costFilter;
  if(!filter)return;
  const key=from+to+filter;
  costDetail.hidden=false;
  if(costDetail.dataset.key!==key)costDetail.textContent='Loading details…';
  costDetail.dataset.key=key;
  try{
    const response=await fetch('/api/billing-summary?from='+from+'&to='+to,{signal:AbortSignal.timeout(10000),cache:'no-store'});
    if(!response.ok)throw Error();
    const {lines}:{lines:CostLine[]}=await response.json();
    if(version!==detailVersion||!costFilter)return;
    const subset=lines.filter(l=>filter==='total'||(filter==='unmatched'?!l.code:filter==='isp'?l.vendor==='isp':l.vendor!=='isp'));
    const groups=new Map<string,CostLine[]>();
    for(const l of subset){
      if(!groups.has(l.code))groups.set(l.code,[]);
      groups.get(l.code)!.push(l);
    }
    const sum=(items:CostLine[])=>items.reduce((n,l)=>n+l.amount,0);
    const title=filter==='unmatched'?'Unmatched':costLabels[filter];
    const html=`<header><strong>${title} · ${periodLabel(from,to)} · ${rupiah(sum(subset))}</strong><button id="close-cost">Close ×</button></header>`+
      ([...groups].sort((a,b)=>sum(b[1])-sum(a[1])).map(([code,items])=>
        `<details ${!code||groups.size===1?'open':''}><summary>${code?escape(items[0].name||'MPO-'+code):'Unmatched'} · ${items.length} ${items.length===1?'line':'lines'} <b>${rupiah(sum(items))}</b></summary>
        ${items.map(l=>`<div><span>${monthText(l.month)} · ${escape(l.number.replace(/^ref:/,''))} · ${l.vendor==='telkomsel'?'Telkomsel':l.vendor.toUpperCase()}${l.reason?'<small>'+escape(l.reason)+'</small>':''}</span><b>${rupiah(l.amount)}</b></div>`).join('')}
        <a href="#/outlet${code?'?code='+code:''}">${code?'Open Outlet 360°':'Review outlet directory'} ↗</a></details>`).join('')||'<p>No records for this selection.</p>');
    if(renderedDetail!==html||!costDetail.querySelector('header')){
      costDetail.innerHTML=html;renderedDetail=html;
      select('close-cost').onclick=()=>{costFilter=null;focusedMonth='';drawCosts();costCards.querySelector<HTMLButtonElement>('[data-cost="'+filter+'"]')?.focus()};
    }
  }catch{if(version===detailVersion)costDetail.textContent='Could not load billing details. Select the card again to retry.'}
}
for(const control of [costFrom,costTo])control.onchange=()=>{
  if(costFrom.value>costTo.value){
    if(control===costFrom)costTo.value=costFrom.value;
    else costFrom.value=costTo.value;
  }
  customPeriod=true;
  focusedMonth='';
  drawCosts();
};
costCards.onclick=e=>{
  const button=(e.target as Element).closest<HTMLButtonElement>('[data-cost]');
  if(!button)return;
  focusedMonth='';
  costChart.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
  costFilter=button.dataset.cost as typeof costFilter;
  costCards.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  void showCostDetail();
  costDetail.scrollIntoView({block:'nearest'});
};
costChart.onclick=e=>{
  const button=(e.target as Element).closest<HTMLButtonElement>('[data-period]');
  if(!button||button.disabled)return;
  focusedMonth=button.dataset.period!;
  costFilter='total';drawCosts();
  costChart.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});
};

let lastSummary: Summary | undefined;
let refreshing = false;
let refreshQueued = false;
const refreshButton = select<HTMLButtonElement>('refresh');
async function refresh() {
  if (refreshing) { refreshQueued = true; return; }
  refreshing = true;
  void loadCosts();
  refreshButton.disabled = true;
  select('sources').setAttribute('aria-busy', 'true');
  try {
    const result = await fetch('/api/summary', { signal: AbortSignal.timeout(30000) });
    if (!result.ok) throw new Error('Summary unavailable');
    const data: Summary = await result.json();
    lastSummary = data;
    applyOrganization(data.organization);
    renderSources(data);
    renderActivity(data);
    renderAttention(data);
    renderTrends(data);
    select('updated').textContent = 'Updated ' + time.format(new Date(data.generatedAt)) + ' WIB';
  } catch {
    select('updated').textContent = lastSummary ? 'Refresh failed. Showing the latest available summary.' : 'Could not load the summary. Try refreshing.';
    if (!lastSummary) {
      organizationTree.textContent = 'Could not load IT Organization. Try refreshing.';
      select('attention-count').textContent = 'Unavailable';
      select('attention-list').textContent = 'Could not load issues. Try refreshing.';
      select('sources').querySelectorAll('.badge').forEach(badge => { badge.textContent = 'Unavailable'; });
    } else {
      select('sources').querySelectorAll('.badge.live').forEach(badge => {
        badge.textContent = 'Stale';
        badge.className = 'badge stale';
      });
    }
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
    select('sources').setAttribute('aria-busy', 'false');
    if (refreshQueued) {
      refreshQueued = false;
      if (!document.hidden && !select('board').hidden) void refresh();
    }
  }
}

refreshButton.addEventListener('click', () => {
  animateRefresh(refreshButton);
  void refresh();
});
const recordsChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('orins-it:records') : undefined;
recordsChannel?.addEventListener('message', event => {
  if (event.data === 'attention' && historyPanel.open) void loadHistory(true);
  if (!document.hidden && !select('board').hidden) void refresh();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !select('board').hidden) void refresh();
});
addEventListener('hashchange', () => {
  if (location.hash === '#main') return;
  route();
  window.scrollTo(0, 0);
  select('main').focus({ preventScroll: true });
});
setInterval(() => { if (!document.hidden && !select('board').hidden) void refresh(); }, 60000);
renderSources();
renderActivity();
route();
