---
name: code-qa
description: Review perubahan kode, cari regresi dan susun pengujian sebelum rilis.
---

1. Baca diff dan pemanggil fungsi. Identifikasi perilaku yang wajib tetap sama. Fokus pada dampak nyata seperti data hilang atau akses keliru.

2. Buat kasus normal, batas, kegagalan dependensi dan pengulangan. Gunakan data uji tanpa menyentuh produksi. Bandingkan hasil aktual dengan ekspektasi.

3. Urutkan temuan menurut dampak. Cantumkan file, baris bila tersedia, cara reproduksi dan saran perbaikan. Pisahkan tes yang dijalankan dari usulan. Jika bersih, sebutkan cakupan yang belum teruji.
