import { modules as allModules } from './model.js';
import { animateActivity, animateModule, animateNavigation, animateRefresh, setBoardAnimation } from './animation.js';
import type { AttentionHistory, AttentionItem, EventId, ITMember, ITOrganization, OperationsDay, Source, Summary } from './model.ts';

const select = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const nav = select('nav');
const sessionResponse=await fetch('/api/portal-session',{cache:'no-store'});
if(sessionResponse.status===401)location.replace('/login');
if(!sessionResponse.ok)throw Error('Portal session unavailable');
const {user}=await sessionResponse.json();
const canViewBoard=user.canViewBoard===true;
const boardTheme=select<HTMLButtonElement>('board-theme');
const preferenceKey='orins:summary-board-theme';
function setBoardTheme(light: boolean) {
  document.documentElement.dataset.boardTheme=light?'light':'dark';
  boardTheme.setAttribute('aria-pressed',String(light));
  document.querySelectorAll<HTMLIFrameElement>('#frame-place iframe').forEach(frame=>{
    frame.contentWindow?.postMessage({type:'orins:theme',light},location.origin);
  });
}
try{setBoardTheme(localStorage.getItem(preferenceKey)==='light')}catch{}
boardTheme.addEventListener('click',()=>{
  const light=boardTheme.getAttribute('aria-pressed')!=='true';
  setBoardTheme(light);
  try{localStorage.setItem(preferenceKey,light?'light':'dark')}catch{}
});
addEventListener('storage',event=>{
  if(event.key===preferenceKey||event.key===null)setBoardTheme(event.newValue==='light');
});
const homePage=canViewBoard?'Summary Board':'Operations Modules';
const canView=(module:string)=>user.admin||Boolean(user.permissions[module]);
const canEdit=(module:string)=>user.admin||user.permissions[module]==='edit';
const modules=allModules.filter(module=>canView(module.id));
if(user.guest){
  document.body.classList.add('guest');
  const signIn=select('account-name').closest('a')!;
  signIn.href='/login';
  signIn.setAttribute('aria-label','Sign in');
}
select('account-name').textContent=user.name;
select('organization-add').hidden=!user.admin;
select('cost-title').closest<HTMLElement>('.costs')!.hidden=!canView('tagihan');
const icons: Record<string, string> = {
  grid: 'squares-four', network: 'pulse', box: 'package', store: 'storefront',
  phone: 'phone-call', receipt: 'receipt', tag: 'tag', calendar: 'calendar',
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

type BoardChoice = { value: string; label: string; detail?: string };

function boardCombobox(id: string, onSelect?: () => void) {
  const input = select<HTMLInputElement>(id);
  const wrapper = input.closest('.board-combo')!;
  const toggle = wrapper.querySelector<HTMLButtonElement>('button')!;
  const popup = wrapper.querySelector<HTMLElement>('.board-combo-popup')!;
  const list = popup.querySelector('ul')!;
  const empty = popup.querySelector('.board-combo-empty')!;
  const anchored = typeof popup.showPopover === 'function' && CSS.supports('top: anchor(bottom)');
  if (anchored) popup.setAttribute('popover', 'manual');
  let choices: BoardChoice[] = [];
  let selected: BoardChoice | undefined;
  let matches: BoardChoice[] = [];
  let query = '';
  let active = -1;

  function highlight(index: number) {
    list.children[active]?.removeAttribute('data-active');
    active = index;
    const option = list.children[active];
    if (!option) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    option.setAttribute('data-active', '');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function render(preferredId?: string) {
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    matches = choices.filter(choice => {
      const text = `${choice.label} ${choice.detail ?? ''}`.toLowerCase();
      return words.every(word => text.includes(word));
    });
    list.replaceChildren(...matches.map((choice, index) => {
      const option = document.createElement('li');
      option.id = `${list.id}-${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(choice === selected));
      option.dataset.index = String(index);
      option.textContent = choice.label;
      if (choice.detail) {
        const detail = document.createElement('small');
        detail.textContent = choice.detail;
        option.append(detail);
      }
      return option;
    }));
    empty.textContent = matches.length ? '' : 'No matches. Try another search.';
    const preferred = matches.findIndex(choice => choice.value === preferredId);
    highlight(matches.length ? Math.max(0, preferred) : -1);
  }

  function open(search: string) {
    query = search;
    popup.hidden = false;
    if (anchored && !popup.matches(':popover-open')) popup.showPopover();
    input.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-expanded', 'true');
    render(search ? undefined : selected?.value);
  }

  function close() {
    if (anchored && popup.matches(':popover-open')) popup.hidePopover();
    popup.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    input.value = selected?.label ?? '';
  }

  function choose(index: number) {
    const choice = matches[index];
    if (!choice) return;
    selected = choice;
    close();
    onSelect?.();
  }

  input.addEventListener('focus', () => input.select());
  input.addEventListener('click', () => {
    if (!popup.hidden) return;
    open('');
    input.select();
  });
  input.addEventListener('input', () => open(input.value));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (popup.hidden) open('');
      else if (matches.length) highlight(Math.min(matches.length - 1, Math.max(0, active + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (!popup.hidden && event.key === 'Enter') {
      event.preventDefault();
      choose(active);
    } else if (!popup.hidden && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  // Keep focus on the text field when interacting with the options or toggle.
  toggle.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const option = (event.target as Element).closest<HTMLElement>('[data-index]');
    if (option) choose(Number(option.dataset.index));
  });
  toggle.addEventListener('click', () => {
    input.focus({ preventScroll: true });
    if (popup.hidden) {
      open('');
      input.select();
    } else close();
  });

  return {
    input,
    get value() { return selected?.value ?? ''; },
    setChoices(next: BoardChoice[], value: string) {
      choices = next;
      selected = choices.find(choice => choice.value === value) ?? choices[0];
      if (popup.hidden) input.value = selected?.label ?? '';
      else render(matches[active]?.value);
    },
  };
}

nav.innerHTML = `<a href="#/" data-route="">${icon('grid')}<span>${homePage}</span></a><p><span>Ops. &amp; Maintenance</span></p>` +
  modules.map(module => `<a href="#/${module.id}" data-route="${module.id}">${icon(module.icon)}<span>${module.name}</span></a>`).join('')+
  (user.admin?'<p><span>Administration</span></p><a href="/access#admin">'+icon('grid')+'<span>Administrator Dashboard</span></a><a href="/access#audit">'+icon('receipt')+'<span>Audit Trail</span></a>':'');
select(canViewBoard?'modules':'directory-modules').innerHTML = modules.map(module =>
  `<a class="module" href="#/${module.id}">${icon(module.icon)}<span><strong>${module.name}</strong><small>${module.desc}</small></span>${arrow}</a>`).join('');

let organization: ITOrganization | undefined;
const organizationTree = select('organization-tree');
const organizationAdd = select<HTMLButtonElement>('organization-add');
const organizationDialog = select<HTMLDialogElement>('organization-dialog');
const organizationName = select<HTMLInputElement>('organization-name');
const organizationRoles = select<HTMLTextAreaElement>('organization-roles');
const organizationManager = boardCombobox('organization-manager');
let memberDraft: { id?: string; revision: number } | undefined;

function organizationBranch(members: ITMember[], manager?: string, managerName?: string): string {
  const reports = members.filter(member => member.manager === manager);
  if (!reports.length) return '';
  const label = managerName ? ` aria-label="Direct reports to ${escape(managerName)}"` : '';
  return `<ul class="${manager ? 'org-children' : 'org-tree'}" role="list"${label}>${reports.map(member => `
    <li class="org-node">
      <div class="org-person"${members.some(report => report.manager === member.id) ? ' data-lead' : ''}>
        <h3>${escape(member.name)}</h3>${member.roles.map(role => `<p>${escape(role)}</p>`).join('')}
        ${user.admin?`<button class="org-edit" type="button" data-edit-member="${escape(member.id)}" aria-label="Edit ${escape(member.name)}"><i class="ph ph-pencil-simple" aria-hidden="true"></i></button>`:''}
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
  organizationManager.setChoices([{ label: 'No manager', value: '' }, ...managers.map(person => ({
    label: person.name, value: person.id, detail: person.roles.join(' · '),
  }))], member?.manager ?? '');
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
  const module = (user.guest?allModules:modules).find(item => item.id === id);
  const showBoard=canViewBoard&&!module;
  const page = module?.name || homePage;
  document.title = `${page} · Orins IT`;
  select('current-page').textContent = page;
  select('board').hidden = !showBoard;
  select('module-directory').hidden = canViewBoard||!!module;
  setBoardAnimation(showBoard);
  select('workspace').hidden = !module;
  select('refresh').hidden = !showBoard;
  const standalone = select<HTMLAnchorElement>('standalone');
  const locked=!!module&&!canView(module.id);
  standalone.hidden = !module||locked;
  select('login-required').hidden=!locked;
  nav.querySelectorAll<HTMLAnchorElement>('a').forEach(link => {
    if (link.dataset.route === (module?.id || '')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  setMenuOpen(false);
  for (const [key, frame] of frames) frame.hidden = key !== module?.id;
  animateModule();
  if(locked){
    select('locked-title').textContent=page;
    return;
  }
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
  } else if(showBoard) void refresh();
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
        <div class="attention-owner"><small>PIC</small>${canEdit({'Infrastructure':'infrastruktur','Asset Inventory':'aset','Outlets':'outlet'}[item.source])?`<button type="button" data-assign="${escape(item.id)}" data-issue-focus="assign:${escape(item.id)}" aria-label="Update handling for ${escape(item.problem)}">${escape(item.pic || 'Unassigned')} <i class="ph ph-pencil-simple" aria-hidden="true"></i>${item.picRoles?.length?`<span class="attention-role">${escape(item.picRoles.join(' · '))}</span>`:''}</button>`:`<span>${escape(item.pic||'Unassigned')}</span>`}</div>
        <div class="attention-age"><small>Age</small><time datetime="${escape(item.firstSeen)}" title="First detected ${time.format(new Date(item.firstSeen))} WIB">${age(item.firstSeen, summary.generatedAt)}</time></div>
        <span class="attention-arrow" aria-hidden="true">${arrow}</span>
      </li>`).join('')}</ul>` : '<p class="attention-empty">No issues or upcoming launches require review.</p>';
  if (focused) [...area.querySelectorAll<HTMLElement>('[data-issue-focus]')].find(element => element.dataset.issueFocus === focused)?.focus();
}

const picDialog = select<HTMLDialogElement>('pic-dialog');
const picInput = boardCombobox('pic-value', updatePicRole);
const picRole = select('pic-role');
const picForm = select<HTMLFormElement>('pic-form');
const picStatus = picForm.elements.namedItem('pic-status') as RadioNodeList;
const picNotes = select<HTMLTextAreaElement>('pic-notes');
let selectedIssue: AttentionItem | undefined;
function updatePicRole() {
  const member = organization?.members.find(person => person.id === picInput.value);
  picRole.textContent = member?.roles.join(' · ') ?? '';
}
function populatePicOptions(value: string) {
  const existing = selectedIssue?.pic && !selectedIssue.picId ? selectedIssue.pic : '';
  const choices = [{ label: 'Unassigned', value: '' }];
  if (existing) choices.push({ label: `${existing} (existing assignment)`, value: 'existing' });
  picInput.setChoices([...choices, ...(organization?.members ?? []).map(person => ({
    label: person.name, value: person.id, detail: person.roles.join(' · '),
  }))], value);
  updatePicRole();
}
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
  picInput.input.focus();
});
select('pic-cancel').addEventListener('click', () => picDialog.close());
picForm.addEventListener('submit', async event => {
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
select('trend-range').addEventListener('change', event => {
  trendDays = Number((event.target as HTMLInputElement).value);
  renderTrends(lastSummary);
});


// All amounts in the summary API are integer hundredths of a rupiah.
type Provider='isp'|'xl'|'telkomsel';
type CostKey='total'|Provider;
type CostMonth={month:string;total:number;isp:number|null;xl:number|null;telkomsel:number|null;unmatched:number;lookupOnly:number} & Record<`${'unmatched'|'lookupOnly'}_${Provider}`,number>;
type CostLine={month:string;number:string;code:string;vendor:Provider;reason:string;amount:number;name:string;unit:string};
const costLabels={total:'Total bill',isp:'ISP',telkomsel:'Telkomsel',xl:'XL'};
const colors={isp:'#008e79',telkomsel:'#b00404',xl:'#1644bb'};
const costProvider=select<HTMLSelectElement>('cost-provider');
const providers=():Provider[]=>costProvider.value==='all'?['isp','telkomsel','xl']:[costProvider.value as Provider];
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
  const series=key==='total'?providers():[key];
  const values=months.flatMap(m=>series.map(p=>costs.get(m)?.[p])).filter((v):v is number=>v!=null);
  if(!values.length||(requireComplete&&values.length!==months.length*series.length))return null;
  return values.reduce((a,b)=>a+b,0);
}
const costCards=select('cost-cards'),costChart=select('cost-chart'),costDetail=select('cost-detail');
let costs=new Map<string,CostMonth>(), costFilter:CostKey|'unmatched'|'lookup'|null=null;
let renderedDetail='';
let costVersion=0,detailVersion=0,focusedMonth='',costSnapshot='';
let customPeriod=false;
function difference(value:number|null,previous:number|null|undefined){
  if(value==null||previous==null)return 'Comparison unavailable · missing provider months';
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
      costFrom.replaceChildren(new Option('—', ''));costTo.replaceChildren(new Option('—', ''));
      select('cost-coverage').textContent='';chartObserver?.disconnect();
      dismissCostTip?.();dismissCostTip=undefined;
      costChart.replaceChildren();costDetail.hidden=true;detailVersion++;costFilter=null;focusedMonth='';customPeriod=false;return;
    }
    const latest=months[0].month, earliest=months[months.length-1].month;
    const available=costMonths(earliest,latest);
    const options=available.map(m=>'<option value="'+m+'">'+monthText(m)+'</option>').join('');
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
let chartObserver:ResizeObserver|undefined;
let dismissCostTip: (()=>void)|undefined;
document.addEventListener('pointerdown',event=>{
  if(!(event.target instanceof Element)||!event.target.closest('.cost-bar-hit'))dismissCostTip?.();
});
document.addEventListener('keydown',event=>{if(event.key==='Escape')dismissCostTip?.()});
window.addEventListener('scroll',()=>dismissCostTip?.(),{passive:true});
function drawCostChart(months:string[],prior:string[],series:Provider[]){
  const hasPrior=prior.some(month=>series.some(provider=>costs.get(month)?.[provider]!=null));
  const groupSize=series.length*(hasPrior?2:1);
  const width=Math.max(370,66+months.length*Math.max(48,groupSize*10+12));
  costChart.innerHTML='<div class="cost-key">'+series.map(p=>'<span style="--series:'+colors[p]+'">'+(p==='isp'?'Hypernet / ISP':costLabels[p])+'</span>').join('')+
    '<small>Filled bars · Selected period / Outlined bars · Previous period / Blank · No saved bill</small></div>'+
    '<div class="cost-scroll" data-lenis-prevent><div style="min-width:'+width+'px"><div class="cost-graph"><canvas class="cost-series" aria-hidden="true"></canvas>'+
    '<div class="cost-bar-hits" role="group" aria-label="Billing summary amounts by provider"></div></div>'+
    '<div class="cost-plot cost-months" style="--count:'+months.length+'">'+months.map((m,i)=>{
      const label=series.map(p=>costLabels[p]+' '+(costs.get(m)?.[p]==null?'No data':rupiah(costs.get(m)![p]!))+
        ' · previous '+(costs.get(prior[i])?.[p]==null?'No data':rupiah(costs.get(prior[i])![p]!))).join(' / ');
      return '<button data-period="'+m+'" aria-pressed="'+(m===focusedMonth)+'" title="'+label+'" aria-label="'+monthText(m)+' · '+label+'">'+monthText(m).slice(0,3)+'<small>'+m.slice(0,4)+'</small></button>';
    }).join('')+'</div></div></div><div class="cost-tip" popover="manual" role="status" aria-live="polite" hidden></div>';
  const canvas=costChart.querySelector('canvas')!;
  const hits=costChart.querySelector<HTMLElement>('.cost-bar-hits')!;
  const tip=costChart.querySelector<HTMLElement>('.cost-tip')!;
  const scroll=costChart.querySelector('.cost-scroll')!;
  let pinned:HTMLButtonElement|null=null;
  const dismiss=()=>{
    pinned=null;
    if(tip.matches(':popover-open'))tip.hidePopover();
    tip.hidden=true;
    tip.replaceChildren();
  };
  dismissCostTip=dismiss;
  scroll.addEventListener('scroll',dismiss,{passive:true});
  function showTip(button:HTMLButtonElement,clientY?:number){
    const heading=document.createElement('span'),amount=document.createElement('strong');
    heading.textContent=button.dataset.label||'';
    amount.textContent=button.dataset.amount||'';
    tip.replaceChildren(heading,amount);tip.hidden=false;
    if(!tip.matches(':popover-open'))tip.showPopover();
    const bar=button.getBoundingClientRect();
    const gap=6,edge=6;
    const anchorY=clientY==null?bar.top+bar.height/2:Math.max(bar.top,Math.min(bar.bottom,clientY));
    const right=bar.right+gap,left=bar.left-tip.offsetWidth-gap;
    const x=right+tip.offsetWidth<=innerWidth-edge?right:left>=edge?left:bar.left+(bar.width-tip.offsetWidth)/2;
    const beside=x===right||x===left;
    const above=bar.top-tip.offsetHeight-gap;
    const y=beside?anchorY-tip.offsetHeight/2:above>=edge?above:bar.bottom+gap;
    tip.style.left=Math.max(edge,Math.min(innerWidth-tip.offsetWidth-edge,x))+'px';
    tip.style.top=Math.max(edge,Math.min(innerHeight-tip.offsetHeight-edge,y))+'px';
  }
  hits.addEventListener('pointerover',event=>{
    if(event.pointerType!=='mouse'||pinned)return;
    const button=(event.target as Element).closest<HTMLButtonElement>('.cost-bar-hit');
    if(button)showTip(button,event.clientY);
  });
  hits.addEventListener('pointerleave',()=>{if(!pinned&&!hits.querySelector(':focus-visible'))dismiss()});
  hits.addEventListener('focusin',event=>{
    if(event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible')){
      pinned=null;showTip(event.target);
    }
  });
  hits.addEventListener('focusout',()=>{if(!pinned)dismiss()});
  hits.addEventListener('click',event=>{
    const button=(event.target as Element).closest<HTMLButtonElement>('.cost-bar-hit');
    if(!button)return;
    if(pinned===button){dismiss();return;}
    pinned=button;showTip(button,event.detail?event.clientY:undefined);
  });
  chartObserver?.disconnect();
  chartObserver=new ResizeObserver(()=>{
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const pixel=devicePixelRatio||1;
    canvas.width=Math.round(w*pixel);canvas.height=Math.round(h*pixel);
    const ctx=canvas.getContext('2d');
    if(!ctx)return;
    ctx.scale(pixel,pixel);
    const values=[...months,...prior].flatMap(m=>series.map(p=>costs.get(m)?.[p]??0));
    const min=Math.min(0,...values),max=Math.max(1,...values);
    const monthWidth=(w-66)/months.length;
    const gap=3;
    const barWidth=Math.min(22,(monthWidth*.82-(groupSize-1)*gap)/groupSize);
    const barsWidth=groupSize*barWidth+(groupSize-1)*gap;
    const y=(value:number)=>h-12-(h-24)*(value-min)/(max-min);
    const baseline=y(0);
    const compact=new Intl.NumberFormat('id-ID',{notation:'compact',maximumFractionDigits:1});
    ctx.font='11px system-ui';ctx.fillStyle='#574569';
    for(let step=0;step<=4;step++){
      const value=min+(max-min)*step/4,position=y(value);
      ctx.fillText('Rp '+compact.format(value/100),3,position+3);
      ctx.strokeStyle='#68418d25';ctx.beginPath();ctx.moveTo(66,position);ctx.lineTo(w,position);ctx.stroke();
    }
    ctx.strokeStyle='#68418d66';
    ctx.beginPath();ctx.moveTo(66,baseline);ctx.lineTo(w,baseline);ctx.stroke();
    const periods=hasPrior?[months,prior]:[months];
    const buttons:HTMLButtonElement[]=[];
    series.forEach((provider,providerIndex)=>{
      ctx.strokeStyle=ctx.fillStyle=colors[provider];
      ctx.lineWidth=1.5;
      periods.forEach((period,periodIndex)=>{
        const slot=providerIndex*periods.length+periodIndex;
        period.forEach((month,i)=>{
          const value=costs.get(month)?.[provider];
          if(value==null)return;
          const x=66+i*monthWidth+(monthWidth-barsWidth)/2+slot*(barWidth+gap);
          const top=Math.min(baseline,y(value)),height=Math.max(2,Math.abs(y(value)-baseline));
          if(periodIndex)ctx.strokeRect(x+.75,top+.75,barWidth-1.5,height-1.5);
          else ctx.fillRect(x,top,barWidth,height);
          const button=document.createElement('button');
          button.type='button';
          button.className='cost-bar-hit';
          const label=(provider==='isp'?'Hypernet / ISP':costLabels[provider])+' · '+monthText(month);
          const amount=rupiah(value);
          button.dataset.label=label;
          button.dataset.amount=amount;
          button.setAttribute('aria-label',label+' · '+amount+(periodIndex?' · Previous period':''));
          const hitHeight=Math.max(height,14);
          Object.assign(button.style,{left:x+'px',top:Math.max(0,Math.min(h-hitHeight,top-(hitHeight-height)/2))+'px',
            width:barWidth+'px',height:hitHeight+'px'});
          buttons.push(button);
        });
      });
    });
    dismiss();
    hits.replaceChildren(...buttons);
  });
  chartObserver.observe(canvas);
}
costProvider.onchange=()=>{costFilter=null;focusedMonth='';drawCosts()};
function drawCosts(){
  const from=costFrom.value,chartEnd=costTo.value;
  if(!from||!chartEnd)return;
  const months=costMonths(from,chartEnd),length=months.length;
  const prior=months.map(m=>shiftMonth(m,-length));
  const recorded=months.filter(m=>costs.has(m));
  const series=providers();
  const coverage=(period:string[])=>period.reduce((sum,month)=>sum+series.filter(p=>costs.get(month)?.[p]!=null).length,0);
  const expected=length*series.length;
  select('cost-caption').textContent='Selected '+periodLabel(from,chartEnd)+'. Compared with '+periodLabel(prior[0],prior[length-1])+' (the preceding '+length+' months).';
  select('cost-coverage').textContent=coverage(months)+' of '+expected+' provider-months with saved bills · Previous period '+coverage(prior)+' of '+expected+
    '. A provider-month is counted once a bill is saved. Totals include charges without an outlet assignment.';
  costCards.innerHTML=(['total',...series] as CostKey[]).map(key=>{
    const value=periodAmount(months,key);
    const comparison=difference(periodAmount(months,key,true),periodAmount(prior,key,true));
    return `<button data-cost="${key}" aria-pressed="${costFilter===key}"><span>${costLabels[key]} ↗</span>
      <strong>${value==null?'No data':rupiah(value)}</strong><small>${comparison}</small></button>`;
  }).join('')+(['unmatched','lookup'] as const).map(key=>{
    const label=key==='unmatched'?'Unmatched':'Unit only',field=key==='unmatched'?'unmatched':'lookupOnly';
    const count=recorded.reduce((sum,month)=>sum+series.reduce((n,p)=>n+costs.get(month)![`${field}_${p}`],0),0);
    return `<button data-cost="${key}" aria-pressed="${costFilter===key}"><span>${label} ↗</span><strong>${count}</strong><small>${key==='unmatched'?'No outlet or lookup entry':'Lookup entry without an outlet code'}</small></button>`;
  }).join('');
  drawCostChart(months,prior,series);
  if(costFilter)void showCostDetail();
  else {detailVersion++;costDetail.hidden=true;}
}
type BillingExcel={
  utils:{
    book_new():unknown;
    aoa_to_sheet(rows:(string|number)[][]):unknown;
    book_append_sheet(book:unknown,sheet:unknown,name:string):void;
  };
  writeFile(book:unknown,name:string):void;
};
let excelLoader:Promise<BillingExcel>|undefined;
function loadBillingExcel(){
  if(!excelLoader){
    excelLoader=new Promise<BillingExcel>((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='/ui/xlsx.js';
      script.onload=()=>{
        const excel=(window as Window & {XLSX?:BillingExcel}).XLSX;
        if(excel)resolve(excel);else reject(Error('Workbook unavailable'));
      };
      script.onerror=reject;
      document.head.append(script);
    }).catch(error=>{excelLoader=undefined;throw error});
  }
  return excelLoader;
}
async function exportCostOutlets(lines:CostLine[],from:string,to:string,filter:string){
  const excel=await loadBillingExcel(),workbook=excel.utils.book_new();
  const totals=new Map<string,{name:string;code:string;isp:number;xl:number;telkomsel:number}>();
  for(const line of lines){
    const key=line.code||(line.unit?'unit:'+line.unit:'');
    const total=totals.get(key)||{name:line.name||line.unit||'Unmatched',code:line.code,isp:0,xl:0,telkomsel:0};
    total[line.vendor]+=line.amount;
    totals.set(key,total);
  }
  const details=[['Month','Outlet code','Outlet / Unit','Phone / Reference','Provider','Amount (IDR)'],
    ...lines.map(line=>[line.month,line.code?'MPO-'+line.code:'',line.name||line.unit||'Unmatched',line.number.replace(/^ref:/,''),costLabels[line.vendor],line.amount/100])];
  const summary=[['From','To','Outlet code','Outlet / Unit','ISP (IDR)','Telkomsel (IDR)','XL (IDR)','Total (IDR)'],
    ...[...totals.values()].map(row=>[from,to,row.code?'MPO-'+row.code:'',row.name,row.isp/100,row.telkomsel/100,row.xl/100,(row.isp+row.telkomsel+row.xl)/100])];
  excel.utils.book_append_sheet(workbook,excel.utils.aoa_to_sheet(summary),'Outlet totals');
  excel.utils.book_append_sheet(workbook,excel.utils.aoa_to_sheet(details),'Billing lines');
  excel.writeFile(workbook,'orins-billing-'+filter+'-'+from+'_'+to+'.xlsx');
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
    const activeProviders=providers();
    const subset=lines.filter(l=>activeProviders.includes(l.vendor) &&
      (filter==='total'||(filter==='unmatched'?!l.code&&!l.unit:filter==='lookup'?!l.code&&!!l.unit:l.vendor===filter)));
    const groups=new Map<string,CostLine[]>();
    for(const l of subset){
      const group=l.code||(l.unit?'unit:'+l.unit:'');
      if(!groups.has(group))groups.set(group,[]);
      groups.get(group)!.push(l);
    }
    const sum=(items:CostLine[])=>items.reduce((n,l)=>n+l.amount,0);
    const title=filter==='unmatched'?'Unmatched':filter==='lookup'?'Unit only':costLabels[filter];
    const html=`<header><strong>${title} · ${periodLabel(from,to)} · ${rupiah(sum(subset))}</strong><div><button id="cost-export" ${subset.length?'':'disabled'}>Export Excel</button> <button id="close-cost">Close ×</button></div></header>`+
      ([...groups].sort((a,b)=>sum(b[1])-sum(a[1])).map(([code,items])=>
        `<details ${!code||groups.size===1?'open':''}><summary>${escape(items[0].name||items[0].unit||(code?'MPO-'+code:'Unmatched'))} · ${items.length} ${items.length===1?'line':'lines'} <b>${rupiah(sum(items))}</b></summary>
        ${items.map(l=>`<div><span>${monthText(l.month)} · ${escape(l.number.replace(/^ref:/,''))} · ${l.vendor==='telkomsel'?'Telkomsel':l.vendor.toUpperCase()}${l.reason?'<small>'+escape(l.reason)+'</small>':''}</span><b>${rupiah(l.amount)}</b></div>`).join('')}
        <a href="#/outlet${items[0].code?'?code='+items[0].code:''}">${items[0].code?'Open Outlet 360°':'Review outlet directory'} ↗</a></details>`).join('')||'<p>No records for this selection.</p>');
    if(renderedDetail!==html||!costDetail.querySelector('header')){
      costDetail.innerHTML=html;renderedDetail=html;
      const exportButton=select<HTMLButtonElement>('cost-export');
      exportButton.onclick=async()=>{
        exportButton.disabled=true;
        try{await exportCostOutlets(subset,from,to,filter==='total'?costProvider.value:filter);}
        catch{exportButton.textContent='Retry Excel export';}
        finally{exportButton.disabled=false;}
      };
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
  if(!canViewBoard)return;
  if (refreshing) { refreshQueued = true; return; }
  refreshing = true;
  if(canView('tagihan'))void loadCosts();
  refreshButton.disabled = true;
  select('sources').setAttribute('aria-busy', 'true');
  try {
    const result = await fetch('/api/summary', { signal: AbortSignal.timeout(30000) });
    if(result.status===401)location.replace('/login');
    if(result.status===403)location.reload();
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
  if(!canViewBoard)return;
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
if(canViewBoard){
  renderSources();
  renderActivity();
}
route();
