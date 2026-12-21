type AnimationWindow = Window & {
  gsap?: typeof import('gsap').gsap;
  ScrollTrigger?: typeof import('gsap/ScrollTrigger').ScrollTrigger;
  Lenis?: typeof import('lenis').default;
  Motion?: Pick<typeof import('motion'), 'animate'>;
};

const libraries = window as AnimationWindow;
const board = document.getElementById('board');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const desktopWheel = matchMedia('(min-width: 851px) and (pointer: fine)');
let boardVisible = false;
let previousChart: string | undefined;
let teardown: (() => void) | undefined;
let scrollPluginRegistered = false;
let moduleTransition: { cancel(): void } | undefined;

function enableBoardMotion() {
  teardown?.();
  teardown = undefined;
  if (!boardVisible || !board || reduced.matches) return;

  const { gsap, ScrollTrigger, Lenis } = libraries;
  if (!gsap || !ScrollTrigger) return;
  if (!scrollPluginRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    scrollPluginRegistered = true;
  }
  const context = gsap.context(() => {
    for (const part of board.querySelectorAll<HTMLElement>('[data-reveal]')) {
      gsap.fromTo(part, { y: 22, opacity: part.classList.contains('trends') ? 1 : 0.72 }, {
        y: 0,
        opacity: 1,
        duration: 0.86,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        immediateRender: false,
        scrollTrigger: { trigger: part, start: 'top 94%', once: true },
      });
    }
  }, board);

  const lenis = Lenis && desktopWheel.matches ? new Lenis({ autoRaf: false, lerp: 0.12 }) : undefined;
  const tick = (seconds: number) => lenis?.raf(seconds * 1000);
  if (lenis) {
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(tick);
  }
  void document.fonts.ready.then(() => { if (boardVisible && !reduced.matches) ScrollTrigger.refresh(); });
  teardown = () => {
    context.revert();
    if (lenis) {
      gsap.ticker.remove(tick);
      lenis.destroy();
    }
  };
}

export function setBoardAnimation(visible: boolean) {
  if (visible === boardVisible) return;
  boardVisible = visible;
  enableBoardMotion();
}

export function animateActivity(signature: string) {
  if (signature === previousChart) return;
  previousChart = signature;
  if (!boardVisible || reduced.matches) return;
  const bars = board?.querySelectorAll<HTMLElement>('.day:not([data-empty]) .track i');
  if (bars?.length) {
    libraries.Motion?.animate(bars, { scaleY: [0.18, 1] }, { duration: 0.78, ease: 'easeOut' });
  }
}

export function animateRefresh(button: HTMLButtonElement) {
  const icon = button.querySelector<HTMLElement>('.refresh-icon');
  if (icon && !reduced.matches) {
    libraries.Motion?.animate(icon, { rotate: [0, 360] }, { duration: 0.7, ease: 'easeOut' });
  }
}

export function animateModule(frame?: HTMLIFrameElement) {
  moduleTransition?.cancel();
  moduleTransition = undefined;
  if (!frame || reduced.matches) return;
  moduleTransition = libraries.Motion?.animate(frame, {
    opacity: [0.62, 1],
    y: [18, 0],
  }, { duration: 0.65, ease: 'easeOut' });
}

export function animateNavigation(link: HTMLAnchorElement) {
  if (reduced.matches) return;
  const icon = link.querySelector<HTMLElement>('.icon');
  if (icon) libraries.Motion?.animate(icon, { scale: [1, 0.84, 1.08, 1] }, { duration: 0.48, ease: 'easeOut' });
}

reduced.addEventListener('change', enableBoardMotion);
reduced.addEventListener('change', () => { if (reduced.matches) animateModule(); });
desktopWheel.addEventListener('change', enableBoardMotion);
window.addEventListener('pagehide', () => {
  teardown?.();
  teardown = undefined;
  animateModule();
});
window.addEventListener('pageshow', event => { if (event.persisted) enableBoardMotion(); });
