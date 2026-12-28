(() => {
  const root = document.documentElement;
  if (!root.dataset.module) return;
  const preferenceKey = 'orins:summary-board-theme';
  let button: HTMLButtonElement | undefined;

  function applyTheme(light: boolean) {
    root.dataset.portalTheme = light ? 'light' : 'dark';
    button?.setAttribute('aria-pressed', String(light));
  }

  let light = false;
  try {
    light = localStorage.getItem(preferenceKey) === 'light';
    if (parent !== window) light = parent.document.documentElement.dataset.boardTheme === 'light';
  } catch {}
  applyTheme(light);

  addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) applyTheme(event.newValue === 'light');
  });
  addEventListener('message', event => {
    if (event.origin === location.origin && event.source === parent &&
        event.data?.type === 'orins:theme' && typeof event.data.light === 'boolean') {
      applyTheme(event.data.light);
    }
  });

  if (parent !== window) return;
  document.addEventListener('DOMContentLoaded', () => {
    button = document.createElement('button');
    button.id = 'module-theme-control';
    button.type = 'button';
    button.textContent = 'Light mode';
    applyTheme(root.dataset.portalTheme === 'light');
    button.addEventListener('click', () => {
      const next = root.dataset.portalTheme !== 'light';
      applyTheme(next);
      try { localStorage.setItem(preferenceKey, next ? 'light' : 'dark'); } catch {}
    });
    document.body.append(button);
  });
})();
