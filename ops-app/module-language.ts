const common: Record<string, string> = {
  Hapus: 'Remove',
  Tutup: 'Close',
  Tambah: 'Add',
  Pemohon: 'Requester',
  'Unduh PDF': 'Download PDF',
  'Memproses…': 'Processing…',
  'Gagal membuat PDF. Coba lagi.': 'Could not create the PDF. Try again.',
};

const labels: Record<string, Record<string, string>> = {
  telekomunikasi: {
    'Form Permintaan Nomor Telekomunikasi': 'Telecom Number Request Form',
    'Bagian form': 'Form sections',
    Rincian: 'Details',
    'Tanda tangan': 'Signature',
    'Permintaan nomor': 'Telecom number',
    telekomunikasi: 'request',
    'Lengkapi data di sebelah kiri. Lembar permintaan di kanan ikut terisi saat Anda mengetik, lalu unduh sebagai PDF untuk diserahkan ke IT.':
      'Fill in the form to update the preview, then download a PDF to submit to IT.',
    'Informasi pemohon': 'Requester information',
    'Unit/Departemen': 'Unit / Department',
    Jabatan: 'Job title',
    'Tanggal permintaan': 'Request date',
    'Digunakan oleh Unit/Dept.': 'Used by unit / department',
    'Rincian permintaan': 'Request details',
    'Item Pengajuan': 'items',
    '+ Tambah Permintaan': '+ Add request',
    'Nama dan jabatan pemohon diisi otomatis dari Informasi pemohon.': 'The requester’s name and title are filled in automatically from the form.',
    'Atasan langsung': 'Direct supervisor',
    'Jabatan atasan': 'Supervisor’s title',
    'Tanda tangan pemohon': 'Requester’s signature',
    'Unggah tanda tangan (PNG atau JPG)': 'Upload signature (PNG or JPG)',
    'Ganti tanda tangan': 'Replace signature',
    'Pratinjau lembar permintaan': 'Request preview',
    'Tutup pratinjau': 'Close preview',
    'Lihat pratinjau': 'View preview',
    'Jenis Permintaan': 'Request type',
    'Pengajuan Nomor Baru': 'New number',
    'Penggantian Kartu SIM': 'SIM replacement',
    'Perubahan Paket Layanan': 'Service plan change',
    'Penonaktifan Nomor': 'Number deactivation',
    'Nomor Telepon yang Dinonaktifkan': 'Number to deactivate',
    'Nomor Telepon Eksisting': 'Existing phone number',
    'Tujuan Penggunaan Baru (opsional)': 'New purpose (optional)',
    'Tujuan Penggunaan Nomor': 'Purpose of the number',
    'Jenis Paket Baru': 'New plan type',
    'Jenis Paket': 'Plan type',
    'Jenis Kartu Pengganti': 'Replacement SIM type',
    'Jenis Kartu SIM': 'SIM type',
    'Kartu Fisik': 'Physical SIM',
    'Pengaturan Credit Limit (CLS)': 'Credit limit settings (CLS)',
    'Butuh Credit Limit (CLS)?': 'Credit limit required (CLS)?',
    'Nominal Batas Kredit Baru (Rp)': 'New credit limit (IDR)',
    'Nominal Batas Kredit (Rp)': 'Credit limit (IDR)',
    'Alasan Penggantian': 'Reason for replacement',
    'Alasan Penonaktifan': 'Reason for deactivation',
    'Tanggal Efektif Penonaktifan': 'Deactivation date',
    'Pilih provider dulu': 'Select a provider first',
    'Pilih…': 'Select…',
    'Abonemen / Tanpa Paket': 'Subscription / no plan',
    'Internet + Telepon/SMS': 'Data + calls/SMS',
    'Kartu Hilang': 'Lost SIM',
    'Kartu Rusak / Error': 'Damaged or faulty SIM',
    'Upgrade Jaringan 4G/5G': '4G/5G network upgrade',
    'Karyawan Resign': 'Employee departure',
    'Proyek / Event Selesai': 'Project or event ended',
    'Efisiensi Biaya': 'Cost reduction',
    'Nomor Sudah Tidak Terpakai': 'Number no longer in use',
    Perlu: 'Required',
    'Tidak Perlu': 'Not required',
    'Tetap Seperti Sebelumnya': 'Keep current limit',
    'Ubah Limit': 'Change limit',
    'Terkunci: 1 nomor per permintaan': 'One number per request',
    'Kurangi jumlah': 'Decrease quantity',
    'Tambah jumlah': 'Increase quantity',
    'Hapus permintaan': 'Remove request',
    'Pilih file gambar PNG atau JPG.': 'Select a PNG or JPG image.',
    'Library PDF belum termuat. Periksa koneksi internet lalu coba lagi.': 'The PDF library has not loaded. Check your connection and try again.',
    'Membuat PDF…': 'Creating PDF…',
    'Koneksi Internet / Modem (jaringan data/router)': 'Internet / modem (data network or router)',
    'Akun Bisnis & Platform Digital (Gojek/Grab, E-Commerce, WhatsApp Business)': 'Business accounts and platforms (Gojek/Grab, e-commerce, WhatsApp Business)',
    'Komunikasi Operasional (HP Staf, Sales Lapangan, CS)': 'Operations communications (staff phones, field sales, customer service)',
    'Perangkat & Sistem Kantor (EDC, CCTV, GPS, SMS Gateway/OTP)': 'Office devices and systems (payment terminals, CCTV, GPS, SMS gateway/OTP)',
    'Kebutuhan Sementara / Proyek (Event, Pameran, Jangka Pendek)': 'Temporary or project use (events, exhibitions, short-term use)',
  },
  label: {
    'Label Aset Orins - Tom & Jerry 107': 'Orins Asset Labels - Tom & Jerry 107',
    'Label Aset Orins': 'Orins Asset Labels',
    'Kertas label Tom & Jerry no. 107 · 50 × 18 mm': 'Tom & Jerry No. 107 label paper · 50 × 18 mm',
    '1 · Jenis aset': '1 · Asset type',
    'Nama jenis (custom)': 'Custom type name',
    'mis. Access Point': 'e.g. Access Point',
    '2 · Data aset': '2 · Asset details',
    'Pilih cepat outlet': 'Select an outlet',
    'Nama entitas': 'Company name',
    'Kode aset': 'Asset code',
    Lokasi: 'Location',
    'Nama lokasi': 'Location name',
    Merek: 'Brand',
    'Spesifikasi (pisahkan dengan | )': 'Specifications (separate with |)',
    'Tgl beli': 'Purchase date',
    'Tgl distribusi': 'Distribution date',
    Jumlah: 'Quantity',
    'Tambah ke daftar': 'Add to list',
    'Kosongkan form': 'Clear form',
    '3 · Daftar label': '3 · Label list',
    'Muat contoh': 'Load sample',
    'Hapus semua': 'Clear all',
    '4 · Mulai cetak dari label ke-': '4 · First label position',
    'Klik kotak untuk memilih posisi awal. Hitungan dari kiri atas ke kanan, lalu turun ke baris berikutnya (1–30). Kotak bergaris = sudah terpakai / dilewati.':
      'Select the first position. Positions run left to right and then down (1–30). Striped positions are skipped.',
    'Baris (1–10)': 'Row (1–10)',
    'Kolom (1–3)': 'Column (1–3)',
    '5 · Pengaturan cetak': '5 · Print settings',
    'Ukuran kertas di dialog cetak': 'Paper size in the print dialog',
    'A4 (210 × 297 mm), sheet label diumpan di tengah tray': 'A4 (210 × 297 mm), center the label sheet in the tray',
    'Custom 16,5 × 21 cm (sheet label)': 'Custom 16.5 × 21 cm (label sheet)',
    'Fine-tune posisi': 'Fine-tune position',
    'Geser horizontal (mm)': 'Horizontal offset (mm)',
    'Geser vertikal (mm)': 'Vertical offset (mm)',
    'Koreksi kolom 1': 'Column 1 adjustment',
    'Koreksi kolom 2': 'Column 2 adjustment',
    'Koreksi kolom 3': 'Column 3 adjustment',
    'Posisi dasar sudah dikalibrasi, jadi semua nilai di sini 0. Isi hanya kalau perlu koreksi tambahan: positif = ke kanan / ke bawah, negatif = ke kiri / ke atas. Koreksi kolom berlaku untuk semua baris.':
      'The default position is calibrated. Use positive values to move right or down, and negative values to move left or up. Column adjustments apply to all rows.',
    'Kembalikan ke bawaan': 'Restore defaults',
    'Cetak garis bantu (untuk uji cetak di kertas HVS)': 'Print guides (for testing on plain paper)',
    'Cetak label': 'Print labels',
    'Pratinjau ukuran asli (diperbesar di layar). Label kosong tidak ikut tercetak.': 'Label preview (enlarged on screen). Blank labels are skipped when printing.',
    'Daftar masih kosong.': 'The list is empty.',
    'Daftar label masih kosong.': 'The label list is empty.',
    'Isi minimal nama entitas, kode, atau data perangkat.': 'Enter at least a company name, asset code, or device detail.',
    'Hapus semua label dari daftar?': 'Remove all labels from the list?',
    'Belum ada label. Isi form lalu klik “Tambah ke daftar”.': 'No labels yet. Fill in the form and click “Add to list”.',
    'Simpan perubahan': 'Save changes',
    '— isi manual —': '— Enter manually —',
    '(bawaan)': '(default)',
    '(diubah)': '(custom)',
  },
  tagihan: {
    'Generator Tagihan': 'Billing Generator',
    'XL · Telkomsel · ISP · Domain — data mentah → rekap + form permohonan → PDF': 'XL, Telkomsel, ISP, and domain billing. Turn source files into summaries and payment request PDFs.',
    'Lookup unit': 'Unit lookup',
    Pengaturan: 'Settings',
    'Drop semua file mentah di sini': 'Drop billing source files here',
    'Boleh sekaligus campur: sistem mengenali sendiri mana XL, Telkomsel, atau ISP, lalu mengelompokkannya.': 'Upload multiple files at once. Files are grouped by provider automatically.',
    '.xlsx data tagihan XL': 'XL billing spreadsheet (.xlsx)',
    '.xlsx detail Telkomsel (MSISDN + Sub Total)': 'Telkomsel detail spreadsheet (.xlsx, MSISDN + Sub Total)',
    '.pdf invoice': 'Invoice (.pdf)',
    '.pdf faktur pajak': 'Tax invoice (.pdf)',
    '.xlsx lookup (opsional, ganti master)': 'Lookup spreadsheet (.xlsx, optional)',
    'screenshot perpanjangan domain (.png/.jpg, atau Ctrl+V)': 'Domain renewal screenshot (.png/.jpg, or Ctrl+V)',
    'Pilih file…': 'Choose files…',
    'Semua pemrosesan terjadi di browser ini; file tidak diunggah ke mana pun. Lookup, profil, dan tanda tangan tersimpan di browser (localStorage). Untuk screenshot domain, mesin OCR (±6 MB) diunduh sekali dari jsDelivr saat pertama dipakai; gambarnya tetap dibaca di browser ini.':
      'Files are processed in this browser. Lookup data, profiles, and signatures are stored locally. The OCR engine downloads once when you first process a domain screenshot.',
    'Pengaturan default & tanda tangan': 'Defaults and signatures',
    'Pemohon default': 'Default requester',
    'Posisi pemohon default': 'Default requester’s title',
    'Supervisor / atasan': 'Supervisor',
    'Jabatan atasan (di bawah TTD)': 'Supervisor’s title (under the signature)',
    'Tarif PPN/VAT efektif (%)': 'Effective VAT rate (%)',
    'Ini nilai default untuk tagihan baru. Tiap tagihan bisa diganti sendiri di bagian “Pemohon & persetujuan”. TTD pemohon dipilih per tagihan (Chaerul / Siroj / tanpa TTD); TTD atasan dipakai hanya kalau nama atasan di form sama dengan di sini.':
      'These defaults apply to new bills. Choose the requester’s signature per bill. The supervisor’s signature is used when the name on the form matches these settings.',
    'Logo perusahaan': 'Company logo',
    'TTD Chaerul (existing)': 'Chaerul’s signature',
    'TTD Siroj': 'Siroj’s signature',
    'TTD atasan': 'Supervisor’s signature',
    'PNG dengan latar transparan paling bagus. Disimpan di browser ini saja.': 'Use a PNG with a transparent background. Images are stored in this browser.',
    'Lookup nomor → unit': 'Phone number to unit lookup',
    'Cari nomor / nama unit…': 'Search number or unit name…',
    'Unduh .xlsx': 'Download .xlsx',
    'Ganti dari file…': 'Replace from file…',
    'No. telepon baru': 'New phone number',
    'No. telepon': 'Phone number',
    'Nama unit': 'Unit name',
    'Batal': 'Cancel',
    'Simpan perubahan': 'Save changes',
    'Isi nomor (min 8 digit) dan nama unit': 'Enter a phone number with at least 8 digits and a unit name.',
    'Entri sudah berubah. Batal lalu buka kembali untuk mengedit.': 'This entry has changed. Cancel and reopen it to edit.',
    'Nomor ini sudah terdaftar.': 'This phone number is already listed.',
    'Perubahan gagal disimpan di browser.': 'The browser could not save your changes.',
    'Perubahan tersimpan.': 'Changes saved.',
    'Nomor ditambahkan.': 'Phone number added.',
    'Perubahan tersimpan di browser ini. Klik “Unduh .xlsx” kalau mau memperbarui file master MPO Lookup Tagihan.xlsx.':
      'Changes are saved in this browser. Download the spreadsheet to update your master lookup file.',
    'Form permohonan pembayaran': 'Payment request form',
    'Aktivitas / judul tagihan': 'Activity / bill title',
    'Tanggal permohonan': 'Request date',
    'Jatuh tempo': 'Due date',
    'Periode dari': 'Period start',
    'Periode hingga': 'Period end',
    'Harga domain': 'Domain price',
    Materai: 'Stamp duty',
    'Total permohonan': 'Request total',
    'Catatan (opsional, tampil di form PDF)': 'Notes (optional, included in the PDF)',
    'Contoh: Mohon dibayarkan sebelum tanggal jatuh tempo agar layanan tidak terputus.': 'Example: Please pay by the due date to avoid service interruption.',
    'Pemohon & persetujuan': 'Requester and approval',
    Posisi: 'Job title',
    'TTD pemohon': 'Requester’s signature',
    'Jabatan atasan': 'Supervisor’s title',
    'Ganti pemohon → posisi & TTD ikut menyesuaikan (masih bisa diubah). Posisi tampil di kolom “Posisi” dan di bawah tanda tangan.':
      'Changing the requester updates the title and signature. You can still edit them for this bill.',
    'Lampirkan rincian asli XL': 'Attach original XL details',
    'Lampirkan screenshot': 'Attach screenshot',
    'Pemeriksaan otomatis': 'Validation checks',
    'Unduh rekap Excel': 'Download Excel summary',
    'Perlu diperbaiki': 'Needs correction',
    'Cek dulu': 'Needs review',
    Siap: 'Ready',
    'Data mentah (xlsx)': 'Source data (xlsx)',
    'Faktur pajak PDF': 'Tax invoice PDF',
    'File belum dikenali': 'Unrecognised files',
    'Kalau ini invoice/faktur dari vendor baru, beri nama vendor agar dibuatkan kelompok ISP baru:': 'For invoices from a new vendor, enter its name to create a group:',
    'Nama ISP, mis. Biznet': 'ISP name, e.g. Biznet',
    'Buat kelompok': 'Create group',
    Abaikan: 'Ignore',
    'Data tagihan XL (xlsx) belum ada': 'XL billing spreadsheet is missing',
    'Detail tagihan Telkomsel (xlsx) belum ada': 'Telkomsel detail spreadsheet is missing',
    'Invoice PDF Telkomsel belum ada': 'Telkomsel invoice PDF is missing',
    'Invoice PDF belum ada': 'Invoice PDF is missing',
    'Faktur pajak PDF belum ada (tidak akan ikut di PDF)': 'Tax invoice PDF is missing and will be omitted',
    'Angka invoice tidak terbaca otomatis, isi manual di kolom nominal': 'Invoice amounts could not be read. Fill them in manually.',
    'Mesin OCR tidak bisa dimuat (butuh internet sekali). Isi tanggal & nominal manual.': 'OCR could not load. Enter the date and amount manually.',
    'Harga domain tidak terbaca, isi manual': 'Domain price could not be read. Enter it manually.',
    'Total tidak terbaca dari screenshot': 'Total could not be read from the screenshot',
    'Nama pemohon masih kosong': 'Requester’s name is missing',
    'Total permohonan masih 0': 'Request total is zero',
    'Tanggal mulai durasi tidak terbaca, isi manual': 'The start date could not be read. Enter it manually.',
    'Tanggal akhir durasi tidak terbaca, isi manual': 'The end date could not be read. Enter it manually.',
    'Ada pemeriksaan yang gagal (tanda merah). Tetap export PDF?': 'Some validation checks failed. Export the PDF anyway?',
    'Catatan terlalu panjang untuk 1 halaman, sebagian akan terpotong di PDF. Tetap unduh?': 'The note is too long for one page and will be cut off. Download anyway?',
  },
};

const patterns: Array<[RegExp, string]> = [
  [/^(\d+) dari (\d+) bagian terisi$/, '$1 of $2 sections complete'],
  [/^Permintaan (\d+)$/, 'Request $1'],
  [/^Baris (\d+), kolom (\d+)$/, 'Row $1, column $2'],
  [/^\(baris (\d+), kolom (\d+)\)$/, '(row $1, column $2)'],
  [/^· mulai dari label ke-$/, '· starting at label '],
  [/^Selesai di halaman (\d+), label ke-(\d+) · total$/, 'Ends on page $1, label $2 · total'],
  [/^(\d+) lembar$/, '$1 sheets'],
  [/^Rekap per unit \((\d+) nomor\)$/, 'Summary by unit ($1 numbers)'],
  [/^Rekap per unit \((\d+) nomor · (\d+) belum ada di lookup\)$/, 'Summary by unit ($1 numbers, $2 missing from lookup)'],
  [/^Nama unit untuk (.+) \(Enter untuk simpan ke lookup\)$/, 'Unit name for $1 (press Enter to save to lookup)'],
  [/^PDF dibuat: (.+)$/, 'PDF created: $1'],
  [/^Gagal membuat PDF: (.+)$/, 'Could not create PDF: $1'],
  [/^Disimpan ke lookup: (.+)$/, 'Saved to lookup: $1'],
  [/^Menampilkan 300 dari (\d+); persempit pencarian\.$/, 'Showing 300 of $1 matches. Refine your search.'],
  [/^(\d+) baris punya nomor tapi nominalnya tidak terbaca sebagai angka \(dilewati\)\. Cek data mentah\.$/, '$1 rows were skipped because their amounts could not be read. Check the source file.'],
  [/^Ada sisa tagihan bulan lalu (.+) \(tidak ikut di form; form hanya tagihan bulan ini\)$/, 'Previous balance: $1. This form includes only the current month.'],
  [/^PPN dari detail (.+) vs PPN invoice (.+)$/, 'VAT from details: $1. Invoice VAT: $2.'],
  [/^Jatuh tempo di invoice (.+); yang tertulis di form (.+)$/, 'Invoice due date: $1. Form due date: $2.'],
  [/^Total detail (.+) cocok dengan sub total invoice \((.+)\)$/, 'Detail total $1 matches the invoice subtotal ($2).'],
  [/^Total detail (.+) BEDA dari sub total invoice \((.+)\)$/, 'Detail total $1 differs from the invoice subtotal ($2).'],
  [/^Durasi (\d+) bulan(.*)$/, 'Term: $1 months$2'],
  [/^Jatuh tempo diisi (.+) \(masa aktif domain berakhir\); ubah kalau perlu$/, 'The due date is set to $1 (domain expiry). Change it if needed.'],
  [/^(\d+) nomor belum ada di lookup \(isi nama unit di tabel rekap\)$/, '$1 numbers are missing from the lookup. Enter the unit names in the summary table.'],
  [/^Semua (\d+) nomor ditemukan di lookup$/, 'All $1 numbers were found in the lookup.'],
  [/^Nomor ganda di data mentah: (.+)$/, 'Duplicate numbers in the source data: $1'],
  [/^(.+) belum ada gambarnya \(cek Pengaturan\)$/, '$1 image is missing. Check Settings.'],
  [/^(.+) dipakai untuk pemohon (.+)$/, '$1 will be used for requester $2.'],
  [/^TTD atasan tidak dipasang: TTD tersimpan milik (.+), bukan (.+)$/, 'Supervisor signature omitted. The saved signature belongs to $1, while the request names $2.'],
  [/^(\d+) nomor belum ada di lookup dan akan tampil .+ di PDF\. Tetap export\?$/, '$1 numbers are missing from the lookup and will be marked as unmatched in the PDF. Export anyway?'],
];

const dictionary = { ...common, ...labels[document.documentElement.dataset.module || ''] };
const excluded = 'script, style, svg, noscript, textarea, [contenteditable], #sheet, #pages';
const attributes = ['placeholder', 'title', 'aria-label', 'alt'];

function translate(str: string) {
  const trimmed = str.trim();
  if (!trimmed) return str;
  const key = trimmed.replace(/\s+/g, ' ');
  const replacement = Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
  if (replacement) return str.replace(trimmed, () => replacement);
  for (const [pattern, value] of patterns) {
    if (pattern.test(key)) return str.replace(trimmed, () => key.replace(pattern, value));
  }
  return str;
}

function translateText(node: Node) {
  if (!node.parentElement || node.parentElement.closest(excluded)) return;
  const value = node.nodeValue || '';
  const english = translate(value);
  if (english === value) return;
  const option = node.parentElement.closest<HTMLOptionElement>('option');
  if (option && !option.hasAttribute('value')) option.value = option.value;
  node.nodeValue = english;
}

function translateAttributes(element: Element) {
  if (element.closest(excluded)) return;
  for (const attr of attributes) {
    const value = element.getAttribute(attr);
    if (value === null) continue;
    const english = translate(value);
    if (english !== value) element.setAttribute(attr, english);
  }
}

function walk(node: Node) {
  if (node.nodeType === Node.TEXT_NODE) return translateText(node);
  if (!(node instanceof Element) || node.closest(excluded)) return;
  translateAttributes(node);
  node.querySelectorAll('[placeholder], [title], [aria-label], [alt]').forEach(translateAttributes);
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) translateText(walker.currentNode);
}

document.title = translate(document.title);
walk(document.body);
const observer = new MutationObserver(records => {
  for (const change of records) {
    if (change.type === 'attributes' && change.target instanceof Element) translateAttributes(change.target);
    else if (change.type === 'characterData') translateText(change.target);
    else change.addedNodes.forEach(walk);
  }
});
observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes });

const showAlert = window.alert.bind(window);
const showConfirm = window.confirm.bind(window);
window.alert = message => showAlert(typeof message === 'string' ? translate(message) : message);
window.confirm = message => showConfirm(typeof message === 'string' ? translate(message) : message);
