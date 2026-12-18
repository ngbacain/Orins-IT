# Contoh integrasi

Contoh untuk bundler JavaScript modern. Sebelum menambah dependensi, periksa package.json dan lockfile. Gunakan package manager proyek.

## GSAP + ScrollTrigger + Lenis

Untuk contoh halaman yang dikelola oleh satu pemilik scroll. Asumsikan root adalah elemen DOM yang memuat section dan data sudah siap. Jika kode GSAP ticker dipakai di seluruh aplikasi, kelola konfigurasi lag smoothing pada level aplikasi.

```js
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import "lenis/dist/lenis.css";

gsap.registerPlugin(ScrollTrigger);

export function mountAnimations(root) {
  const media = gsap.matchMedia();

  media.add("(prefers-reduced-motion: no-preference)", () => {
    const smooth = new Lenis({ autoRaf: false, anchors: true });
    const syncScroll = () => ScrollTrigger.update();
    const tick = seconds => smooth.raf(seconds * 1000);

    smooth.on("scroll", syncScroll);
    gsap.ticker.add(tick);

    const scope = gsap.context(() => {
      root.querySelectorAll("[data-reveal]").forEach(section => {
        gsap.from(section, {
          opacity: 0,
          y: 16,
          duration: 0.42,
          ease: "power2.out",
          scrollTrigger: {
            trigger: section,
            start: "top 90%",
            once: true
          }
        });
      });
    }, root);

    ScrollTrigger.refresh();

    return () => {
      scope.revert();
      gsap.ticker.remove(tick);
      smooth.off("scroll", syncScroll);
      smooth.destroy();
    };
  }, root);

  return () => media.revert();
}
```

Kode ini mengasumsikan satu scroll root dokumen. Jika aplikasi memakai custom wrapper, tinjau konfigurasi scroller dan kebutuhan proxy berdasarkan DOM serta versi. Jangan tambahkan scrollerProxy secara otomatis. Panggil fungsi cleanup ketika meninggalkan halaman. Gunakan elemen reveal yang sudah terlihat secara default tanpa JavaScript.

## Motion untuk React

Jangan animasikan node yang sama dengan GSAP. Dalam contoh ini Motion hanya mengelola kemunculan panel. Pengelolaan fokus dan aksesibilitas modal tetap tanggung jawab komponen dialog.

```jsx
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

export function Details({ open, children }) {
  const reduce = useReducedMotion();
  const hidden = { opacity: 0, y: reduce ? 0 : 8 };
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.section
          key="details-panel"
          initial={hidden}
          animate={{ opacity: 1, y: 0 }}
          exit={hidden}
          transition={{ duration: reduce ? 0 : 0.18 }}
          aria-label="Detail"
        >
          {children}
        </motion.section>
      )}
    </AnimatePresence>
  );
}
```

## Dokumentasi

- GSAP ScrollTrigger: https://gsap.com/docs/v3/Plugins/ScrollTrigger/
- GSAP refresh: https://gsap.com/docs/v3/Plugins/ScrollTrigger/refresh()/
- GSAP React: https://gsap.com/resources/React/
- Lenis: https://github.com/darkroomengineering/lenis
- Motion React: https://motion.dev/docs/react
- Motion useScroll: https://motion.dev/docs/react-use-scroll
- Motion AnimatePresence: https://motion.dev/docs/react-animate-presence
- Motion reduced motion: https://motion.dev/docs/react-use-reduced-motion

Periksa API yang digunakan sesuai versi di lockfile. Contoh integrasi ini adalah referensi implementasi, bukan hasil pengujian browser.
