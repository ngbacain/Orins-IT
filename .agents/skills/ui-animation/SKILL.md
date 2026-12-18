---
name: ui-animation
description: Rancang, implementasikan, atau debug animasi UI web dengan GSAP, ScrollTrigger, Lenis, dan Motion pada HTML, JavaScript, React, atau Next.js. Gunakan untuk scroll reveal, pinned section, parallax, smooth scrolling, microinteraction, transisi halaman dan animasi layout yang responsif serta aksesibel.
---

# UI Animation

## Alur kerja

1. Periksa stack, package manager, versi dependensi, struktur DOM, routing, data dinamis dan animasi yang sudah ada. Hormati batas perubahan. Jika pengguna meminta perubahan visual saja, pertahankan API, event bisnis, selector penting dan logika data.
2. Pilih animasi sesuai tujuan. Buat UI stabil dan dapat digunakan sebelum menambahkan animasi. Hindari animasi dekoratif yang menunda tugas pengguna.
3. Untuk hover, fokus dan perubahan sederhana, gunakan CSS jika mencukupi. Gunakan GSAP untuk timeline kompleks, stagger, scrub dan pin melalui ScrollTrigger. Gunakan Lenis jika smooth scrolling diperlukan. Gunakan Motion untuk state komponen, layout, gesture dan enter/exit, terutama pada React. Jangan wajib memasang semua library.
4. Pisahkan kepemilikan properti per elemen. Jangan gabungkan transform GSAP dan Motion pada node yang sama. Gunakan wrapper terpisah jika keduanya diperlukan. Pastikan hanya satu pemilik loop smooth scrolling dan satu sistem pin pada suatu section.
5. Sesuaikan animasi untuk layar sentuh, viewport kecil dan prefers-reduced-motion. Pertahankan navigasi dengan keyboard, anchor, fokus, text selection, modal, nested scroll, dan scroll native sebagai fallback.
6. Uji implementasi dan laporkan hasil yang benar-benar diperiksa.

## Teknik

- GSAP dan ScrollTrigger. Register plugin satu kali di sisi client. Scope selector ke komponen. Gunakan timeline untuk rangkaian yang perlu sinkronisasi. Bedakan toggleActions untuk reveal dan scrub untuk progres yang mengikuti scroll. Gunakan start/end sesuai dimensi konten. Batasi pin dan parallax pada layar kecil. Refresh setelah perubahan layout relevan seperti gambar atau font, bukan setiap frame. Gunakan markers hanya saat debugging. Bersihkan instance melalui gsap.context().revert(), gsap.matchMedia().revert(), atau hook useGSAP dengan scope. Jangan kill trigger milik komponen lain.
- Lenis. Inisialisasi satu instance per scroll root. Gunakan CSS resmi Lenis. Saat mengintegrasikan GSAP, sinkronkan callback scroll ke ScrollTrigger.update dan jalankan Lenis dari ticker GSAP dengan konversi detik ke milidetik. Jangan sekaligus memakai autoRaf atau RAF manual. Pengaturan lag smoothing memengaruhi ticker global. Konfigurasi pada pemilik aplikasi bila diperlukan, bukan sembarang komponen. Lepas ticker dan destroy instance pada teardown. Gunakan native scroll jika reduced motion aktif.
- Motion. Gunakan paket motion dan import motion/react untuk proyek React yang kompatibel, atau pertahankan framer-motion bila proyek sudah bergantung padanya. Pakai variants, whileHover, whileTap, layout dan AnimatePresence untuk state layout dan transisi. Gunakan key stabil, tempatkan AnimatePresence di luar kondisi mount anak, dan kelola fokus modal. Gunakan useScroll/useTransform untuk progres scroll bila section tersebut tidak dimiliki GSAP. Untuk JavaScript non-React gunakan API Motion yang sesuai versi.
- Untuk React/Next.js, pasang kode yang mengakses window/document hanya di client. Hindari mismatch hydration, duplikasi listener pada StrictMode, dan inisialisasi ulang pada setiap render. Bersihkan referensi ketika komponen unmount atau rute berubah.
- Mulai dari transform dan opacity. Hindari perubahan layout pada setiap frame. Batasi will-change, blur, shadow besar dan animasi simultan. Animasi tidak boleh mengganggu refresh data, input, klik, filter, tabel, atau status kritis dashboard. Tentukan duration, easing dan stagger berdasarkan kebutuhan UI. Contoh awal untuk feedback tombol 120–200 ms dan reveal 300–500 ms; sesuaikan hasil observasi.

## Pemeriksaan

- Preview desktop, tablet, mobile, resize, refresh, reload, navigasi maju/mundur dan scroll cepat.
- Pastikan tidak ada halaman kosong akibat initial opacity sebelum JS siap, overflow horizontal, loncat ketika pin selesai, elemen terhalang overlay, atau transform yang bersaing.
- Uji prefers-reduced-motion, keyboard Tab, anchor, modal, area scroll bersarang, dan tombol dengan animasi.
- Periksa console, build, listener/ticker/trigger setelah mount ulang dan beberapa perpindahan rute.
- Bila browser profiling tersedia, amati frame lambat dan layout shift saat interaksi. Jangan mengklaim FPS, CLS atau dukungan browser yang belum diukur.

Baca [contoh integrasi](references/integrasi.md) ketika memerlukan contoh source dan lifecycle. Periksa dokumentasi resmi sesuai versi yang terpasang sebelum memakai API baru.
