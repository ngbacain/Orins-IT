# Orins IT

Portal TypeScript untuk Dept Head, Div Head, dan tim IT. Summary Board menempatkan tujuh modul di bagian **Ops. & Maintenance**. Buka kartu atau pilih modul dari menu untuk melihat detail dan memakai fungsi yang sudah ada.

## Jalankan di Windows

### Login, role, dan Audit Trail

Tanpa login, pengunjung dapat melihat daftar semua modul di Summary Board, menggunakan Number Requests dan membaca direktori Outlet beserta nomor teleponnya. Server menolak perubahan Outlet dan menyembunyikan kredensial POS, aset, tagihan serta ringkasan internal. Modul lain meminta pengunjung masuk. Navbar hanya menampilkan modul publik dan modul sesuai izin akun.

Sesudah pembaruan pertama, klik **Buat Admin Portal.cmd** di folder deployment yang menjalankan portal di server. Isi username dan password awal (minimal 8 karakter). Jika portal sedang berjalan, skrip mencocokkan database yang dibuka dengan database portal. Login tertutup sampai ada admin aktif.

Admin langsung masuk ke **Administrator Dashboard**. Buka **Access Management** untuk membuat role dan atur setiap modul ke **No access**, **View**, atau **Edit**. Buat akun dan pilih role-nya. Akun yang dinonaktifkan langsung kehilangan sesi. Pengguna harus masuk lagi jika izin role-nya berubah. Administrator selalu mendapat akses penuh.

**Audit Trail** tersedia untuk admin dan mulai mencatat sejak fitur ini aktif. Item menampilkan waktu WIB, akun, aksi, dan bidang yang berubah. Password, token, dan kredensial tidak disalin ke audit. Perubahan database yang dikerjakan portal tercatat. Untuk jadwal bersama, gunakan **Simpan jadwal ke portal**. Perubahan draft yang tinggal di browser dan perubahan manual di luar portal tidak tercatat sebagai perubahan portal.

Sebelum dipakai lintas VLAN, sajikan portal lewat reverse proxy HTTPS. Isi `OPS_PUBLIC_ORIGIN=https://alamat-portal` di `ops-app/.env`, pertahankan alamat Host pada proxy, lalu akses portal lewat domain HTTPS tersebut agar cookie memakai atribut Secure. HTTP tanpa setting ini hanya sesuai untuk pengujian atau jaringan yang diterima operator dengan sadar.

Butuh Node.js 24.12 atau lebih baru. Jalankan dari folder portal.

```powershell
cd ops-app
Copy-Item .env.example .env
npm.cmd ci
npm.cmd start
```

Buka [http://127.0.0.1:3000](http://127.0.0.1:3000). Aplikasi dapat langsung menampilkan ringkasan CSV dan mulai mencatat aktivitas. Jika port terpakai, ganti `OPS_PORT` di `.env`.

## Pasang di server dan tarik pembaruan

Untuk pemasangan pertama di server Windows, clone repo sekali dari folder tempat aplikasi akan disimpan.

```powershell
git clone --branch main https://github.com/ngbacain/Orins-IT.git
cd Orins-IT\ops-app
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }
```

Isi `.env` sesuai server. Untuk membawa data portal yang sudah ada, pulihkan `data/ops.sqlite` dan `data/ops.sqlite.key` dari cadangan yang sama sebelum menjalankan portal.

Collector lokal ikut dalam Git di `ops-app/collector/server.py`. Portal menjalankannya dengan Python 3.8+ dari Task Scheduler pada `http://127.0.0.1:8080`. Collector hanya menggunakan pustaka standar Python. Isi `OPS_PYTHON` dengan path lengkap ke `python.exe` jika akun task tidak menemukan Python. Riwayat pola VLAN collector bawaan disimpan di `ops-app/data/vlan_profile.json`.

Isi `ROUTER_HOST`, `ROUTER_USER`, dan `ROUTER_PASS` di `ops-app/.env` pada server. Tambahkan konfigurasi perangkat lain sesuai kebutuhan. Nilai environment dan `.env` diutamakan. Untuk pengaturan perangkat yang masih kosong, portal menggabungkan sumber berikut sesuai urutan prioritas.

1. File JSON yang ditunjuk `OPS_COLLECTOR_SETTINGS`, jika diisi.
2. `ops-app/data/collector.settings.json`.
3. `OrinsCorp Infrastructure/collector.settings.json`.
4. `OrinsCorp Infrastructure/monitoring.ps1` (hanya membaca nilai literal).

Jika pengaturan router lama lengkap, portal menyimpannya sekali ke `ops-app/data/collector.settings.json` saat mulai atau sebelum pull. Untuk perubahan berikutnya di server, edit `.env` atau file JSON yang dipakai. Git mengabaikan `.env` dan `ops-app/data`.

Jika `OPS_COLLECTOR_DIR` diisi, lokasi ini menggantikan folder `OrinsCorp Infrastructure` dan `server.py` di sana diprioritaskan jika tersedia. Simpan kredensial hanya di server. Jangan unggah file pengaturan ke GitHub. Bila memakai collector terpisah, arahkan `OPS_MONITOR_URL` ke alamatnya dan gunakan `OPS_AUTOSTART_COLLECTOR=0`.

Di server, klik dua kali **Tarik dari GitHub.cmd**. Tombol memperbarui `main` secara fast-forward, memasang dependensi bila diperlukan, lalu menjalankan ulang portal dan memeriksa collector. Jika masih ada portal yang berjalan lewat `npm.cmd start` atau service lama di port yang sama, tutup sekali sebelum pindah ke tombol ini. Bila Windows menolak pemasangan pertama, coba **Run as administrator** dengan akun Windows yang akan menjalankan portal. Akun tersebut perlu izin **Log on as a batch job** dan akses ke checkout lokal. Task `Orins IT` dibuat untuk checkout itu, berjalan saat Windows boot, dan dapat dilihat di Task Scheduler. Periksa **Last Run Result** di sana jika portal gagal mulai.

Di server non-Windows, jalankan `node ops-app/github-pull.mjs` dari root proyek untuk menarik kode, lalu kelola startup lewat service yang tersedia di server.

### Outlet 360°

Pilih outlet untuk melihat detail aset, nomor, Bills, dan POS. Ubah status menjadi Inactive bila outlet tutup. Penghapusan outlet dinonaktifkan. Data catatan manual lama tetap tersimpan di database.

Unduh PDF atau rekap Excel dari Billing Generator untuk menyimpan rincian ke SQLite. Bulan mengikuti akhir periode, atau awal periode bila tanggal akhir kosong. Nomor harus cocok dengan satu outlet. Untuk ISP, cek pilihan nomor internet sebelum mengunduh. Invoice ISP memakai total formulir, XL memakai Tagihan Bulan Ini dan Telkomsel memakai subtotal per nomor ditambah PPN sesuai generator. Biaya bersama di luar rincian nomor telekomunikasi tidak dibagi ke outlet.

Ekspor ulang memperbarui nomor dan provider yang sama untuk bulan itu. Baris yang tidak ada di ekspor baru tetap tersimpan. Pemindahan nomor tidak memindahkan tagihan sebelumnya. Pilih From dan To di direktori atau Outlet 360° untuk mengatur periode tagihan. Kedua batas termasuk dalam perhitungan. Ekspor dari Bills hanya memuat outlet yang sedang dibuka. Ekspor direktori mengikuti filter outlet. CSV memuat total per nomor dan mencantumkan total outlet sekali pada baris pertama. Excel memisahkan Outlets, Number totals dan Bill details. Tagihan yang dibuat sebelum fitur ini perlu diekspor ulang.

### Sinkronisasi nomor dari Billing ke Outlet

Di Billing Generator buka **Sync outlet numbers** setelah ekspor. Pilih bulan dan provider. Nama unit dari Unit lookup disimpan saat ekspor baru. Untuk tagihan lama, pratinjau menggunakan lookup di browser jika tersedia. Periksa saran berdasarkan kode MPO atau nama yang cocok persis, lalu pilih outlet untuk nomor yang belum dikenali. Pilihan kosong dilewati. Nomor yang muncul di XL dan Telkomsel pada bulan yang sama tidak dapat dipindahkan lewat fitur ini.

Buka **Remove from Outlets** setelah semua file provider dan bulan tersebut lengkap. Centang hanya nomor yang harus dihapus, lalu pilih **Apply selected changes** dan konfirmasi. Nomor yang masih ditagihkan pada bulan itu dilindungi. ISP tanpa nomor dan provider tanpa tagihan tidak digunakan untuk menghapus kontak. Sinkronisasi mengubah kontak saat ini, termasuk jika memilih bulan lama. SQLite menyimpan cadangan kontak terenkripsi di outlet_phone_backup dan relasi per periode di billing_assignment. Transaksi asli tetap utuh.

### Billing Generator untuk beberapa tagihan

Pilih beberapa berkas sekaligus. Setiap sheet rincian XL atau Telkomsel mendapat kartu tersendiri. Periksa periode, nominal, dan pasangan invoice serta faktur. Jika sistem tidak bisa menentukan pasangan, gunakan menu Move to di kartu dokumen. Unggahan ulang sheet identik dari file yang sama dan dokumen PDF duplikat dilewati. Periksa kartu bernomor tumpang tindih, terutama untuk periode yang belum terbaca. Kartu yang perlu diperiksa tidak ikut Select all. Centang tagihan yang ingin diproses lalu pilih format dan Download ZIP. PDF tersedia untuk semua jenis tagihan, Excel untuk rincian XL dan Telkomsel.

ZIP memuat dokumen terpisah dengan awalan nomor kartu. Nomor, provider dan periode yang sama di dua kartu pilihan perlu diperiksa sebelum ekspor agar tagihan tidak saling menimpa. Hanya ekspor yang berhasil dibuat yang diteruskan ke sinkronisasi. Periksa status sinkronisasi di setiap kartu.

### Monthly billing di Summary Board

Pilih From dan To untuk menjumlahkan seluruh bulan dalam rentang, termasuk kedua batas. Tampilan awal mencakup maksimal 12 bulan terakhir hingga bulan dengan catatan terbaru. Pilih bulan yang sama untuk melihat satu bulan atau perluas rentang hingga seluruh riwayat. Perbandingan memakai periode sebelumnya dengan jumlah bulan yang sama dan hanya muncul bila datanya lengkap. Klik batang untuk memeriksa rincian satu bulan tanpa mengubah total periode.

Total mencakup rincian XL dan Telkomsel serta tagihan ISP, termasuk yang belum cocok. Buka kartu Unmatched untuk melihat nomor, invoice tanpa nomor, dan alasan. Gunakan Sync outlet numbers untuk menghubungkan nomor langsung. Untuk invoice tanpa nomor, muat ulang berkas dan ekspor ulang periode yang sama setelah memilih nomor. Untuk ISP gunakan referensi invoice yang sama. Data yang belum cocok tidak masuk ke tagihan Outlet 360°. Tagihan yang sudah terhubung tidak dipindahkan otomatis ke outlet lain. Baris yang dilewati oleh versi lama hanya dapat dipulihkan lewat ekspor ulang berkas sumber.

### IP di Inventory & Documentation

Saat mulai dan setiap dua menit setelahnya, portal membaca IP WAN serta lease DHCP dari router dan tabel neighbor dari switch MikroTik yang dikonfigurasi. Portal mencocokkan nama perangkat pada lease atau identitas dan port pada tabel switch. Jika satu identitas cocok ke beberapa MAC atau alamat, hasil dari sumber itu dilewati. Device Topology dan **Inventory & documentation** memakai alamat yang sama. Status pembacaan tersedia di **Inventory & documentation**. Untuk mematikan pembacaan langsung dari perangkat, gunakan `OPS_TOPOLOGY_DISCOVERY=0`. [RouterOS Neighbor Discovery](https://help.mikrotik.com/docs/spaces/ROS/pages/24805517/Neighbor%20discovery)

Portal memakai alamat NAS dan Omada dari konfigurasi collector jika tersedia. Netwatch dan Omada memperbarui alamat yang tersedia saat polling. Kegagalan pembacaan RouterOS dicatat di log portal tanpa kredensial. Switch unmanaged ditampilkan tanpa alamat manajemen.

Untuk alamat tambahan, salin `ops-app/data/topology.json` secara privat ke lokasi yang sama di server sebelum restart. Gunakan objek JSON dengan kunci `hypernet`, `indibiz` (IPv4/CIDR), `ether19`, `ether21`, `ether2`, `ether23` (IPv4 sesuai port core). Verifikasi ulang jika perangkat pindah port. Jika tersedia, inventaris lama di `OrinsCorp Infrastructure/static/topology.js` hanya dibaca sebagai cadangan. Jangan unggah kedua file ini ke GitHub. Pengguna yang bisa mengakses API infrastruktur juga bisa membaca alamat tersebut.

### IP Omada di Asset Inventory

Di **Asset Inventory → PC/Laptop**, isi **Hostname** sesuai kolom **Hostname** pada daftar client Omada. Data dari **Comp. Name** dipakai langsung setelah migrasi. Portal mengisi **Omada IP** dan **Omada MAC** jika ada satu kecocokan di inventaris dan Omada, tanpa membedakan huruf besar dan kecil. Nama pendek dapat cocok dengan hostname lengkap jika hasilnya unik. Kolom **MAC Address** menyimpan catatan manual. Menyimpan perubahan aset memicu pembacaan ulang.

Collector bawaan menggunakan `OMADA_URL`, `OMADA_CLIENT_ID`, dan `OMADA_CLIENT_SECRET`. Jika collector dikelola terpisah, perbarui dan restart collector agar `/api/omada-clients` mengirim hostname beserta IP dan MAC.

### Memulihkan aset yang terhapus

Di **Audit Trail → Asset Inventory**, akun admin dapat memilih **Restore** pada catatan penghapusan yang punya salinan. Aset kembali ke kategori dan nomor baris semula, sehingga riwayat pengguna tetap mengikuti aset. Salinan terenkripsi mulai disimpan untuk penghapusan melalui portal setelah pembaruan ini. Penghapusan lama tanpa salinan ditandai **No saved copy**.

### Windows Laptop Agents

1. Di server Orins IT, jalankan **Buat Paket Agent Laptop.cmd** dari folder proyek. Masukkan nama komputer Windows dari perintah `hostname` pada PC tujuan dan konfirmasi alamat portal. Pembuat paket membaca database portal yang sama melalui `OPS_DB` atau lokasi bawaan di `ops-app/data`.
2. Kirim folder paket secara privat ke PC itu. Jalankan **Install Laptop Agent.cmd** di PC tujuan dan setujui UAC dengan akun administrator. Task **Orins IT Laptop Inventory** langsung dijalankan, lalu berjalan saat startup Windows dan setiap enam jam. Kegagalan pengiriman dicoba ulang lewat Task Scheduler.
3. Buka **Asset Inventory → Windows Laptop Agents**. Baris baru muncul setelah laporan pertama berhasil. Laporan berikutnya memperbarui baris komputer yang sama. Tab ini hanya-baca dan terpisah dari inventaris manual.

Paket berisi kredensial khusus satu PC. Untuk mengganti kredensial, buat paket baru untuk nama komputer yang sama, konfirmasi penggantian, lalu jalankan installer baru. Agent mengirim nama komputer, pabrikan, model, serial, versi Windows, CPU, RAM, dan disk. Gunakan HTTPS untuk melindungi isi inventaris saat transit. HTTP tersedia untuk alamat IPv4 privat dan laporan tetap ditandatangani. Jangan unggah paket atau kredensial ke Git.

### Akses dari VLAN lain

Checkout yang berjalan di host dengan IP `10.10.1.20` otomatis bind ke IP itu. Buka `http://10.10.1.20:3000` sesuai `OPS_PORT`. Akses langsung dibatasi ke `10.10.1.0/24` dan `10.10.{10,20,30,40,50,60}.0/24`. Saat pertama memasang aturan Windows Firewall, jalankan **Tarik dari GitHub.cmd** sebagai administrator bila akun biasa tidak punya izin mengubah firewall. Routing dan izin trafik TCP antar-VLAN tetap mengikuti konfigurasi jaringan. Host lain memakai `127.0.0.1` secara bawaan. `OPS_HOST` dapat dipakai untuk memilih bind secara eksplisit, termasuk `127.0.0.1` bila portal berada di belakang reverse proxy lokal.

Git membawa kode. Untuk memindahkan data SQLite yang sudah dipakai, salin cadangan database yang konsisten dan file `.key` dari instalasi yang sama. Jika `OPS_DB` diisi, tempatkan kedua file di path itu. Pastikan akun yang menjalankan portal dapat membaca kunci dan menulis database. Untuk data live Infrastruktur, siapkan atau hubungkan collector. Periksa `OPS_MONITOR_URL` dan pastikan `api/data` collector merespons dari server.

| Sumber | Cara menghubungkan | Isi ringkasan |
| --- | --- | --- |
| Infrastruktur | Untuk collector lokal, isi `OPS_MONITOR_URL=http://127.0.0.1:8080` dan jalankan `npm.cmd start`. Portal menyalakan collector jika port masih kosong dan mencoba lagi jika collector berhenti. Konfigurasi RouterOS bisa seluruhnya di `.env`. Portal membaca `monitoring.ps1` untuk nilai yang belum diisi. `OPS_COLLECTOR_DIR` dapat menunjuk folder lain yang berisi `server.py`. Jika collector lokal dikelola terpisah, isi `OPS_AUTOSTART_COLLECTOR=0` dan jalankan `npm.cmd run collector` secara manual atau melalui service. Status startup ada di `/api/health` pada properti `collectorStartup`. | Jalur internet berstatus aktif dan jumlah peringatan router dari collector. |
| Data Aset | Setelah impor, portal membaca dan menyimpan perubahan di SQLite. | Jumlah aset dan baris berstatus rusak, hilang, atau dalam servis pada kategori dengan kolom Status. |
| Outlet | Setelah impor, portal membaca direktori, jadwal, supervisor, nomor, dan data POS dari SQLite. Gunakan menu Outlet untuk mengubah data outlet. | Outlet aktif, upcoming, dan total dari SQLite. |
| Direktori telekomunikasi | Gunakan master entitas untuk menetapkan pemilik nomor dari daftar kontak Outlet, tagihan, atau input manual. | Nomor yang terhubung ke entitas, outlet yang tercakup, dan nomor yang perlu ditetapkan. |
| Permintaan Nomor, Generator Tagihan, Label Aset | Pakai fungsi ekspor dan cetak dari modul di portal. | Ekspor PDF form, ekspor PDF/XLSX tagihan, dan pembukaan dialog cetak label. Aktivitas dihitung sejak portal digunakan, dengan periode WIB. |

Board menyimpan data master hasil impor, agregat, dan kejadian aktivitas di `data/ops.sqlite`. Nilai baris aset dan rincian outlet dienkripsi dengan kunci lokal `data/ops.sqlite.key`. Dokumen dan isi formulir aktivitas tetap di masing-masing modul. Fitur modul yang memakai CDN tetap memerlukan akses ke CDN tersebut.

Untuk pindah server, pulihkan cadangan SQLite bersama kuncinya. Jika mulai dari database kosong, atur sumber impor di `.env` dengan `OPS_ASSETS_URL` dan `OPS_OUTLET_URL`, jalankan portal, lalu jalankan `npm.cmd run import-data` satu kali dari folder `ops-app`. Gunakan portal untuk perubahan selanjutnya.

SQLite cocok untuk satu instance portal internal. Jalankan server pada satu host dan letakkan reverse proxy internal dengan HTTPS dan autentikasi organisasi di depannya agar pimpinan dapat mengakses URL yang sama. Bind bawaan adalah loopback. Aplikasi tidak menyediakan login bawaan. Jika pimpinan hanya diberi akses board, izinkan `/`, `/style.css`, `/client.js`, `/animation.js`, `/model.js`, `/module-theme.css`, `/brand.png`, `/static/favicon.png`, aset `/ui/*`, `GET /api/summary`, dan `GET /api/attention/history`. Atur izin `POST /api/attention` untuk pengguna yang boleh mengubah PIC, status, dan catatan. Formulir yang memakai master outlet perlu akses `GET /api/outlet-master` dan `/bridge.js`. Pertahankan header Host asli untuk akses modul dan API tulis. Cadangkan SQLite melalui mekanisme backup SQLite, atau saat server berhenti.

Needs Attention menyimpan waktu pertama masalah terdeteksi oleh portal. Riwayat operasional mulai terisi saat fitur berjalan. Durasi gangguan dihitung dari sampel collector yang berurutan, dan hari tanpa sampel ditandai sebagai data belum tersedia.

Artefak HTML dan collector asli tetap dipakai untuk fungsi detail, termasuk impor, ekspor, dan cetak. Portal menyajikan modul tersebut dari satu alamat dan menghubungkannya ke Summary Board. Sumber operasional masing-masing modul tetap mengikuti konfigurasi di atas.

Jalankan `npm test` dari folder portal untuk menguji API, agregasi, proxy, dan penyajian keenam modul dengan sumber simulasi.
