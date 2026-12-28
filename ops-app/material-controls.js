(() => {
  'use strict';

  const comboSelector = 'select[data-m3-combo]';
  const controls = new WeakMap();
  let nextId = 0;
  const language = document.currentScript?.dataset.m3Language || document.documentElement.lang;
  const indonesian = language === 'id';
  const text = indonesian
    ? { search: 'Cari pilihan…', empty: 'Tidak ada pilihan yang cocok.', invalid: 'Pilih satu opsi.', file: 'Pilih satu file dengan format yang didukung.' }
    : { search: 'Search choices…', empty: 'No matching choices.', invalid: 'Select an option.', file: 'Choose one file in a supported format.' };

  function enhance(select) {
    if (controls.has(select)) return controls.get(select);
    const field = document.createElement('span');
    field.className = 'm3-combo';
    field.innerHTML = '<span class="m3-combo-field"><input class="m3-combo-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false"><span class="m3-combo-caret" aria-hidden="true"></span></span><span class="m3-combo-popup" hidden><span role="listbox" data-lenis-prevent></span><span class="m3-combo-empty" role="status"></span></span>';
    const input = field.querySelector('input');
    const popup = field.querySelector('.m3-combo-popup');
    const list = field.querySelector('[role="listbox"]');
    const status = field.querySelector('[role="status"]');
    const label = select.labels?.[0];
    const name = select.dataset.m3Combo || select.getAttribute('aria-label');
    const id = 'm3-combo-' + (++nextId);
    input.id = id;
    input.placeholder = text.search;
    list.id = id + '-options';
    input.setAttribute('aria-controls', list.id);
    if (name) {
      input.setAttribute('aria-label', name);
      list.setAttribute('aria-label', name);
    }
    if (label) label.htmlFor = id;
    if (select.getAttribute('aria-describedby')) input.setAttribute('aria-describedby', select.getAttribute('aria-describedby'));
    select.before(field);
    if (label?.contains(select)) label.after(select);
    select.hidden = true;
    if (select.required) {
      input.required = true;
      select.required = false;
    }

    const anchored = typeof popup.showPopover === 'function' && CSS.supports('top: anchor(bottom)');
    if (anchored) {
      popup.setAttribute('popover', 'manual');
      input.style.anchorName = '--' + id;
      popup.style.positionAnchor = '--' + id;
    }
    let matches = [];
    let active = -1;

    function sync() {
      input.disabled = select.disabled;
      if (popup.hidden) input.value = select.selectedOptions[0]?.text ?? '';
      if (input.required) input.setCustomValidity(select.value ? '' : text.invalid);
    }

    function close() {
      if (anchored && popup.matches(':popover-open')) popup.hidePopover();
      popup.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      sync();
    }

    function highlight(index) {
      list.children[active]?.removeAttribute('data-active');
      active = index;
      const option = list.children[index];
      if (!option) {
        input.removeAttribute('aria-activedescendant');
        return;
      }
      option.setAttribute('data-active', '');
      input.setAttribute('aria-activedescendant', option.id);
      const top = option.offsetTop;
      const bottom = top + option.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }

    function open(query) {
      const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
      matches = [...select.options].filter(option => {
        const searchable = (option.text + ' ' + option.value).toLowerCase();
        return !option.disabled && words.every(word => searchable.includes(word));
      });
      list.replaceChildren(...matches.map((option, index) => {
        const item = document.createElement('span');
        item.id = list.id + '-' + index;
        item.dataset.index = String(index);
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(option.selected));
        item.textContent = option.text;
        return item;
      }));
      popup.hidden = false;
      if (anchored && !popup.matches(':popover-open')) popup.showPopover();
      input.setAttribute('aria-expanded', 'true');
      status.textContent = matches.length ? '' : text.empty;
      const selectedIndex = words.length ? 0 : matches.indexOf(select.selectedOptions[0]);
      highlight(matches.length ? Math.max(0, selectedIndex) : -1);
    }

    function choose(index) {
      const option = matches[index];
      if (!option) return;
      const changed = select.selectedIndex !== option.index;
      select.selectedIndex = option.index;
      close();
      if (changed) {
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    input.addEventListener('focus', () => { sync(); input.select(); });
    input.addEventListener('click', () => { if (popup.hidden) { open(''); input.select(); } });
    input.addEventListener('input', () => open(input.value));
    input.addEventListener('blur', close);
    input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (popup.hidden) open('');
        else if (matches.length) highlight(Math.max(0, Math.min(matches.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
      } else if (!popup.hidden && (event.key === 'Enter' || event.key === 'Escape')) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Enter') choose(active);
        else close();
      }
    });
    list.addEventListener('mousedown', event => event.preventDefault());
    list.addEventListener('click', event => {
      const option = event.target.closest('[data-index]');
      if (option) choose(Number(option.dataset.index));
    });
    select.addEventListener('change', sync);

    const control = { input, close, sync };
    controls.set(select, control);
    sync();
    return control;
  }

  window.orinsMaterial = {
    sync(select) { controls.get(select)?.sync(); },
    focus(select) { if (select) (select.matches(comboSelector) ? enhance(select).input : select).focus(); },
  };

  document.querySelectorAll(comboSelector).forEach(enhance);
  new MutationObserver(records => {
    const pending = new Set();
    for (const record of records) {
      const select = record.target.closest?.(comboSelector);
      if (select) pending.add(select);
      for (const node of record.addedNodes) {
        if (node.matches?.(comboSelector)) pending.add(node);
        node.querySelectorAll?.(comboSelector).forEach(item => pending.add(item));
      }
    }
    pending.forEach(select => { if (select.isConnected) enhance(select).close(); });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

  const dropSelector = '[data-m3-drop]';
  let activeDrop;
  function setDrop(zone) {
    if (zone === activeDrop) return;
    if (activeDrop) {
      activeDrop.removeAttribute('data-m3-dragging');
      activeDrop.querySelector('[data-m3-drop-message]').hidden = true;
    }
    activeDrop = zone;
    if (zone) {
      zone.setAttribute('data-m3-dragging', '');
      zone.querySelector('[data-m3-drop-message]').hidden = false;
    }
  }
  function trackFile(event) {
    if (!event.dataTransfer?.types.includes('Files')) return;
    const zone = event.target.closest?.(dropSelector);
    const input = zone?.querySelector('input[type="file"]');
    setDrop(input && !input.disabled ? zone : undefined);
    if (zone) {
      event.preventDefault();
      event.dataTransfer.dropEffect = input && !input.disabled ? 'copy' : 'none';
    }
  }
  function accepts(input, file) {
    if (!input.accept) return true;
    const mime = file.type.toLowerCase();
    return input.accept.toLowerCase().split(',').some(value => {
      const rule = value.trim();
      if (!rule) return false;
      if (rule.startsWith('.')) return file.name.toLowerCase().endsWith(rule);
      return rule.endsWith('/*') ? mime.startsWith(rule.slice(0, -1)) : mime === rule;
    });
  }
  if (document.querySelector(dropSelector)) {
    document.addEventListener('dragenter', trackFile);
    document.addEventListener('dragover', trackFile);
    document.addEventListener('dragleave', event => {
      const next = event.relatedTarget ?? document.elementFromPoint(event.clientX, event.clientY);
      if (!activeDrop?.contains(next)) setDrop();
    });
    document.addEventListener('drop', event => {
      setDrop();
      const zone = event.target.closest?.(dropSelector);
      const files = event.dataTransfer?.files;
      if (!zone || !files?.length) return;
      event.preventDefault();
      const input = zone.querySelector('input[type="file"]');
      if (input.disabled) return;
      const status = zone.querySelector('[data-m3-drop-error]');
      if ((!input.multiple && files.length !== 1) || [...files].some(file => !accepts(input, file))) {
        status.textContent = zone.dataset.m3DropError || text.file;
        return;
      }
      status.textContent = '';
      input.files = files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    document.addEventListener('change', event => {
      if (event.target.type === 'file') {
        const status = event.target.closest(dropSelector)?.querySelector('[data-m3-drop-error]');
        if (status) status.textContent = '';
      }
    });
    document.addEventListener('dragend', () => setDrop());
    document.addEventListener('close', event => {
      if (activeDrop && event.target.contains(activeDrop)) setDrop();
      event.target.querySelectorAll?.('[data-m3-drop] [data-m3-drop-error]').forEach(status => { status.textContent = ''; });
    }, true);
    window.addEventListener('blur', () => setDrop());
  }

  for (const details of document.querySelectorAll('details[data-m3-multi]')) {
    const trigger = details.querySelector('summary');
    details.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !details.open) return;
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      trigger.focus();
    });
    document.addEventListener('pointerdown', event => {
      if (details.open && !details.contains(event.target)) details.open = false;
    });
  }
})();
