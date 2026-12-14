# RULES.md — GradPath

Sistem kuota & bimbingan tugas akhir (Tema 5, Final Project Vibe Coding).

| Atribut | Nilai |
|---|---|
| Versi dokumen | 2.0 (Node.js + MySQL) |
| Tanggal | 2026-12-05 |
| Status | Standar implementasi; scaffold `server/` sudah ada, fitur dan test konkurensi belum |
| Acuan | `REQUIREMENTS.md` dan `ARCHITECTURE.md` |
| Berlaku untuk | Semua kode yang mengubah kuota, status pengajuan, atau pembimbing |

Dokumen ini menetapkan aturan wajib saat implementasi. Dokumen ini **tidak**
menyatakan bahwa masalah konkurensi sudah selesai. Scaffold `server/` sudah ada,
tetapi belum ada service transaksi, endpoint, atau test otomatis konkurensi di
repo. E-01 dan E-07 baru berstatus rancangan dan wajib lulus pengujian Tahap 6
sebelum ada klaim penyelesaian.

---

## 1. Prinsip Dasar

1. **Server dan database adalah otoritas final.** Pengecekan di klien hanya
   untuk pengalaman pengguna.
2. **Satu perubahan kuota, satu transaksi.** Status pengajuan, `terisi`, dan
   data pembimbing berubah bersama atau tidak sama sekali.
3. **Locking read atau update bersyarat, bukan baca biasa lalu simpan.**
4. **Urutan kunci selalu sama:** `dosens` → `pengajuans` → `pembimbings`.
5. **Constraint database adalah jaring pengaman terakhir**, bukan pengganti
   logika transaksi.
6. **Transaksi pendek.** Tidak ada pemanggilan layanan eksternal di dalam
   transaksi.
7. **Setiap aturan kuota wajib punya test otomatis** yang dapat dijalankan
   ulang.
8. **Klaim konkurensi hanya boleh dibuat setelah test paralel lulus.**

---

## 2. Strategi Kuota

### 2.1 Titik Perubahan Kuota

| Operasi | Efek `terisi` | Wajib transaksi | Kunci |
|---|---|---|---|
| Membuat pengajuan | Tidak berubah | Tidak untuk kuota | Tidak ada kunci dosen |
| Menyetujui pengajuan | +1 | Ya | Dosen → pengajuan → pembimbing |
| Menolak pengajuan | Tidak berubah | Ya untuk status | Pengajuan |
| Mahasiswa membatalkan pengajuan `diajukan` | Tidak berubah | Ya untuk status | Pengajuan |
| Kaprodi membatalkan pengajuan `disetujui` | −1 | Ya | Dosen → pengajuan → pembimbing |
| Kaprodi mengubah kuota | Tidak berubah | Ya | Dosen |

Pengajuan yang masih `diajukan` **tidak** memesan slot. Kuota baru berkurang
saat pengajuan disetujui.

### 2.2 Langkah Wajib Persetujuan

Semua langkah berikut berada di dalam satu transaksi:

1. Baca pengajuan **tanpa kunci** hanya untuk memperoleh `pengajuan_id` dan
   `dosen_id`. Nilai status dari pembacaan ini tidak boleh dipakai sebagai
   dasar keputusan.
2. Mulai transaksi.
3. **Kunci baris dosen** dengan `SELECT ... FOR UPDATE` pada primary key.
   Jalankan lewat `conn.execute()` pada koneksi transaksi.
4. **Kunci baris pengajuan** dengan `SELECT ... FOR UPDATE`.
5. Baca ulang pengajuan dari database setelah kunci diperoleh.
6. Periksa ulang bahwa status masih `diajukan`. Jika sudah final, rollback dan
   kembalikan 409 `SUDAH_DIPUTUSKAN`.
7. Periksa bahwa `pengajuans.dosen_id` sama dengan dosen yang dikunci. Jika
   tidak sama, anggap anomali integritas data: rollback, log, dan kembalikan
   500 `INTERNAL_ERROR` tanpa membocorkan detail.
8. Jalankan update atomik:

   ```sql
   UPDATE dosens
   SET terisi = terisi + 1
   WHERE id = ? AND terisi < kuota;
   ```

9. Periksa jumlah baris yang berubah. Nilai harus tepat **1**.
   - Jika 0 baris, rollback dan kembalikan 409 `KUOTA_PENUH`.
   - Jangan melanjutkan ke perubahan status atau pembuatan pembimbing.
10. Ubah status pengajuan menjadi `disetujui`, isi `diputuskan_oleh` dan
    `diputuskan_pada`.
11. Buat satu baris pembimbing aktif untuk mahasiswa, dosen, dan pengajuan
    tersebut.
12. Commit.
13. Kembalikan 200 beserta data pengajuan terbaru.

Kunci dosen dan update bersyarat dipakai **keduanya**:

- Kunci dosen menyerialkan request yang memperebutkan dosen yang sama.
- Update bersyarat memastikan invariant `terisi < kuota` tetap diperiksa pada
  nilai baris terkini, walaupun ada jalur lain yang tidak mengikuti urutan
  kunci.
- Jumlah baris terpengaruh 0 adalah sinyal pasti kuota sudah penuh.

### 2.3 Pengurangan Kuota

Saat Kaprodi membatalkan pengajuan yang sudah `disetujui`:

1. Kunci dosen, lalu pengajuan, lalu pembimbing.
2. Periksa ulang status pengajuan; harus `disetujui`.
3. Nonaktifkan pembimbing aktif: `aktif = false` dan isi `selesai_pada`.
4. Jalankan update bersyarat:

   ```sql
   UPDATE dosens
   SET terisi = terisi - 1
   WHERE id = ? AND terisi > 0;
   ```

5. Jumlah baris terpengaruh harus tepat 1. Jika 0, rollback, log sebagai
   anomali integritas data prioritas tinggi, dan kembalikan 500
   `INTERNAL_ERROR`. Kondisi ini menandakan `terisi` tidak konsisten, bukan
   konflik bisnis yang normal.
6. Ubah status pengajuan menjadi `dibatalkan`; isi `alasan_pembatalan`,
   `dibatalkan_oleh`, dan `dibatalkan_pada`. Jangan menimpa `diputuskan_oleh`
   dan `diputuskan_pada` dari persetujuan sebelumnya.
7. Commit.

`terisi` tidak boleh menjadi negatif. Penolakan dan pembatalan pengajuan
`diajukan` tidak menyentuh `terisi`.

Alasan pembatalan disimpan pada `alasan_pembatalan`; pelaku dan waktu pada
`dibatalkan_oleh` dan `dibatalkan_pada`. Pembatalan oleh Kaprodi mewajibkan
alasan (422 `VALIDATION_ERROR` jika kosong); pembatalan oleh mahasiswa boleh
tanpa alasan tetapi tetap mengisi `dibatalkan_oleh` dan `dibatalkan_pada`.

### 2.4 Perubahan Kuota oleh Kaprodi

1. Kunci baris dosen.
2. Baca `terisi` terbaru setelah kunci diperoleh.
3. Tolak kuota baru yang lebih kecil dari `terisi` dengan 409
   `KUOTA_DI_BAWAH_TERISI`.
4. Simpan kuota baru.
5. Commit.

### 2.5 Peran `CHECK (terisi <= kuota)`

- `CHECK` adalah **jaring pengaman terakhir**, bukan validasi utama.
- Pelanggaran `CHECK` (MySQL error 3819) berarti ada bug pada logika
  aplikasi atau ada jalur tulis yang melewati aturan ini.
- Jika `CHECK` terpicu: rollback, log sebagai error prioritas tinggi, dan
  kembalikan 409 `KUOTA_PENUH`. Jangan menganggapnya sebagai alur normal.
- Constraint unique pengajuan aktif dan pembimbing aktif juga wajib dipertahankan
  sebagai penjaga integritas.

---

## 3. Larangan

1. **Dilarang** menghitung kuota dari `SELECT` biasa lalu menyimpan hasilnya.
   Contoh yang dilarang: membaca `terisi`, menghitung `terisi + 1` di JavaScript,
   lalu menyimpan nilai tersebut tanpa syarat.
2. **Dilarang** memakai pola baca-cek-simpan tanpa transaksi atau tanpa
   penguncian.
3. **Dilarang** mengandalkan pembacaan biasa untuk keputusan kuota. Pada
   isolasi **REPEATABLE READ** (default MySQL), `SELECT` biasa memakai snapshot
   lama. Dua request dapat sama-sama melihat `terisi = 4` dari kuota 5.
4. **Dilarang** menganggap pengecekan di klien atau di UI sebagai validasi
   final.
5. **Dilarang** menaikkan `terisi` tanpa update bersyarat dan pemeriksaan `affectedRows`.
6. **Dilarang** melakukan update kuota di luar transaksi.
7. **Dilarang** memakai `SELECT ... FOR UPDATE` di luar transaksi; dalam
   autocommit, kunci dilepas segera dan tidak melindungi apa pun.
8. **Dilarang** membalik urutan kunci atau mengunci pengajuan lebih dahulu
   untuk operasi yang mengubah kuota.
9. **Dilarang** mengunci lebih dari satu dosen sekaligus pada versi ini.
10. **Dilarang** memakai `sleep`, bergantung pada input pengguna, atau memanggil
    layanan eksternal di dalam transaksi.
11. **Dilarang** melakukan retry otomatis untuk konflik bisnis 409, validasi
    422, otorisasi 403, atau data tidak ditemukan 404.
12. **Dilarang** melakukan retry setelah transaksi commit. Retry hanya boleh
    setelah transaksi dipastikan rollback.
13. **Dilarang** menelan error lalu melanjutkan transaksi. Error harus
    memicu rollback.
14. **Dilarang** menaruh password, token, `DB_PASSWORD`, atau isi `.env` pada kode,
    log, respons, test, atau dokumentasi.

Alasan larangan pembacaan biasa: pada REPEATABLE READ, snapshot transaksi tidak
berubah walaupun baris sudah diubah transaksi lain. Locking read
(`FOR UPDATE`) membaca versi terbaru dan mengantre sampai pemegang kunci
melepasnya. Update
bersyarat juga mengevaluasi kondisi pada baris terkini. Keduanya harus dipakai
sesuai Bagian 2.

---

## 4. Urutan Penguncian

### 4.1 Urutan Baku

Selalu:

1. `dosens`
2. `pengajuans`
3. `pembimbings`

Urutan ini tidak boleh dibalik pada jalur mana pun.

### 4.2 Pembacaan Awal Tanpa Kunci

Pembacaan pengajuan tanpa kunci hanya boleh dipakai untuk:

- memastikan resource ada (404),
- memperoleh `dosen_id`,
- keperluan otorisasi awal.

Pembacaan awal **tidak boleh** dipakai untuk:

- memutuskan status final,
- menghitung kuota,
- menentukan bahwa persetujuan boleh dilakukan.

Setelah kunci pengajuan diperoleh, status dan relasi dosen wajib dibaca ulang.

### 4.3 Urutan per Operasi

| Operasi | Urutan kunci | Catatan |
|---|---|---|
| Setujui pengajuan | Dosen → pengajuan → pembimbing | Wajib; menambah kuota. |
| Kaprodi batalkan pengajuan disetujui | Dosen → pengajuan → pembimbing | Wajib; mengurangi kuota. |
| Tolak pengajuan | Pengajuan | Tidak mengubah kuota; status diperiksa ulang setelah kunci. |
| Mahasiswa batalkan pengajuan diajukan | Pengajuan | Tidak mengubah kuota. |
| Kaprodi ubah kuota | Dosen | Periksa `terisi` setelah kunci. |
| Buat pengajuan | Tanpa kunci dosen | Andalkan unique pengajuan aktif. |
| Operasi baca | Tanpa kunci | Gunakan indeks dan pagination. |

### 4.4 Konkurensi Antarjalur

- Persetujuan dan pembatalan Kaprodi sama-sama mengunci dosen lebih dahulu,
  sehingga terserialisasi dan tidak membentuk siklus kunci.
- Penolakan dan pembatalan mahasiswa hanya mengunci pengajuan. Keduanya tidak
  pernah meminta kunci dosen, sehingga tidak dapat membentuk siklus dengan
  persetujuan.
- Pihak yang kalah selalu melihat status yang sudah final setelah mendapat
  kunci dan wajib menerima 409, bukan menimpa keputusan pemenang.
- Pada persetujuan vs penolakan bersamaan, pemenang adalah pihak yang lebih
  dahulu memperoleh kunci pengajuan. Persetujuan yang menunggu tetap memegang
  kunci dosen, tetapi penolakan tidak pernah meminta kunci dosen sehingga
  tidak terbentuk siklus kunci.
- Satu pengajuan hanya boleh menghasilkan satu keputusan final.

### 4.5 Aturan Anti-Deadlock

1. Jangan membalik urutan kunci.
2. Jangan mengunci baris tambahan yang tidak diperlukan.
3. Jangan menahan kunci sambil ada input atau proses lambat yang belum selesai.
4. Lakukan otorisasi dan validasi bentuk sebelum transaksi dimulai.
5. Gunakan primary key atau unique index sebagai dasar penguncian.
6. Setelah kunci diperoleh, baca ulang data yang akan diputuskan.
7. Tangani deadlock dan lock timeout sesuai Bagian 5.

---

## 5. Standar Transaksi

### 5.1 Pembungkusan Transaksi

- Semua operasi pada Bagian 2 wajib memakai helper `withTransaction`:

  ```ts
  export async function withTransaction<T>(
    work: (conn: PoolConnection) => Promise<T>,
  ): Promise<T> {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await work(conn);
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }
  ```

- Semua query di dalam transaksi memakai `conn`, **bukan** `pool`. Query lewat
  `pool` bisa berjalan di koneksi lain, di luar transaksi.
- Setiap query wajib di-`await`; jangan commit saat masih ada query berjalan.
- Retry deadlock dilakukan dengan memanggil ulang `withTransaction`.
- Jangan memakai transaksi bersarang untuk operasi kuota.
- Rollback wajib terjadi pada setiap error, termasuk error domain.

### 5.2 Isolasi dan Pembacaan

- Isolation default: MySQL **REPEATABLE READ**.
- Pembacaan biasa memakai snapshot transaksi dan bisa basi.
- Pembacaan yang menentukan kuota atau status final wajib memakai
  `SELECT ... FOR UPDATE` di dalam transaksi.
- Setelah kunci diperoleh, jangan memakai objek yang dibaca sebelum kunci.
  Muat ulang atau gunakan hasil query terkunci.

### 5.3 Retry untuk Deadlock (1213)

- Deadlock MySQL: error **1213**, SQLSTATE **40001**.
- Retry hanya untuk deadlock, bukan untuk konflik bisnis.
- Jumlah percobaan maksimum: **3 percobaan total** (1 percobaan awal +
  2 ulangan).
- Setiap ulangan mengulang **seluruh transaksi** dari awal: mulai transaksi,
  kunci ulang, baca ulang status dan kuota, lalu putuskan kembali.
- Jangan memakai ulang objek, status, atau hasil hitung dari percobaan yang
  gagal.
- Beri jeda singkat dengan jitter antarpercobaan (misalnya puluhan
  milidetik). Jangan memakai jeda panjang yang menahan request.
- Jika semua percobaan gagal: rollback, log, dan kembalikan 409
  `KONFLIK_SEMENTARA`.
- Retry aman dari efek ganda karena keputusan selalu diperiksa ulang di bawah
  kunci. Jika status sudah final, percobaan berikutnya menghasilkan 409
  `SUDAH_DIPUTUSKAN` tanpa menambah kuota lagi.
- Jangan retry jika transaksi sudah commit.

### 5.4 Lock Timeout (1205)

- Lock wait timeout MySQL: error **1205**, SQLSTATE **HY000**.
- Tetapkan `innodb_lock_wait_timeout` pada nilai yang wajar dan terdokumentasi
  pada konfigurasi lingkungan.
- Secara default MySQL hanya membatalkan statement yang timeout, bukan seluruh
  transaksi, sehingga `ROLLBACK` eksplisit wajib.
- Saat timeout: rollback, log, dan kembalikan 409 `KONFLIK_SEMENTARA`.
- Jangan melakukan retry tanpa batas. Jika retry dipakai, batasnya harus sama
  dengan Bagian 5.3 dan tidak boleh menahan request terlalu lama.
- Jangan mengembalikan 500 untuk lock timeout; ini konflik sementara, bukan
  kesalahan server.

### 5.5 Transaksi Singkat

Di dalam transaksi **tidak boleh** ada:

- request HTTP ke layanan lain,
- pengiriman email, WhatsApp, atau notifikasi,
- unggah atau pemrosesan file,
- dispatch job queue yang langsung dieksekusi,
- input pengguna yang belum tersedia,
- `sleep` yang panjang.

Pekerjaan tersebut dilakukan **setelah commit**, di luar `withTransaction`.

### 5.6 Hasil dan Rollback

- Setiap update bersyarat wajib memeriksa jumlah baris terpengaruh.
- Jumlah 0 bukan alasan untuk melanjutkan; lempar error domain yang
  memicu rollback.
- Jangan menangkap error database lalu mengembalikan sukses.
- Jangan meninggalkan status `disetujui` tanpa baris pembimbing, atau
  sebaliknya.
- Kegagalan di langkah mana pun membatalkan seluruh perubahan.

### 5.7 Database

- Wajib MySQL 8.0.16+ InnoDB (bukan MariaDB bawaan XAMPP; kode error dan
  perilaku constraint-nya berbeda). Constraint `CHECK` dan generated column tidak boleh
  diuji dengan SQLite.
- Test memakai database `gradpath_test`.
- Skrip reset database (`npm run db:reset`) hanya boleh diarahkan ke database lokal `gradpath` atau
  `gradpath_test`; jangan pernah ke database bersama atau produksi.

---

## 6. Standar Kode dan Penamaan

### 6.1 Umum

- TypeScript mode `strict`, ESLint, dan Prettier.
- Gunakan deklarasi tipe parameter dan return pada kode domain baru.
- Gunakan union type / objek `as const` untuk status dan peran; jangan memakai string literal
  berulang.
- Pisahkan tanggung jawab:
  - Controller: terima request, panggil service, kembalikan resource.
  - Validator (Zod): validasi bentuk.
  - Policy: otorisasi resource.
  - Service: aturan bisnis dan batas transaksi.
  - Repository: query SQL berparameter.
  - Serializer: bentuk respons.
- Jangan menaruh aturan kuota di controller, repository, atau komponen React.
- Jangan meneruskan `req.body` mentah ke query; pilih kolom secara eksplisit.
- Jangan menulis query bisnis kompleks di controller.
- Jangan menambahkan dependensi baru tanpa kebutuhan yang jelas.

### 6.2 Penamaan

| Elemen | Aturan | Contoh |
|---|---|---|
| Tabel | plural, snake_case | `users`, `dosens`, `pengajuans`, `pembimbings` |
| Kolom | snake_case | `mahasiswa_id`, `diputuskan_pada`, `alasan_penolakan` |
| Foreign key | `<model>_id` | `dosen_id`, `pengajuan_id` |
| Boolean | kata sifat / status | `aktif` |
| Timestamp | akhiran `_pada` | `mulai_pada`, `selesai_pada` |
| Tipe domain | singular, PascalCase | `Pengajuan`, `Pembimbing` |
| Konstanta status | PascalCase, value lowercase | `StatusPengajuan.Diajukan` = `diajukan` |
| Class | PascalCase | `ApprovalService` |
| Method / variabel | camelCase | `sisaKuota()`, `dosenId` |
| Route resource | `/api/<resource>` | `/api/pengajuans` |
| Route aksi | kata kerja Indonesia | `/setujui`, `/tolak`, `/batalkan` |
| Kode error | UPPER_SNAKE_CASE | `KUOTA_PENUH` |
| Key JSON | snake_case | `diputuskan_pada` |
| Test | `test_<kondisi>_<hasil>` | `test_kuota_penuh_ditolak_409` |

Nama domain memakai istilah Indonesia yang sudah ada (`pengajuan`,
`pembimbing`, `terisi`, `kuota`). Jangan memperkenalkan sinonim baru untuk
status dan istilah domain, termasuk padanan bahasa Inggris pada data dan API.

### 6.3 Logging dan Keamanan

- Log keputusan memuat `request_id`, aktor, `pengajuan_id`, kode hasil, dan
  alasan singkat.
- Jangan log password, token, `DB_PASSWORD`, cookie, isi `.env`, atau dokumen
  proposal mentah.
- Jangan kirim SQL, stack trace, atau nama tabel internal ke klien.
- Pesan error untuk pengguna bersifat umum; detail teknis hanya di log.
- Semua endpoint selain login wajib terautentikasi.
- Otorisasi diperiksa di server melalui policy di `src/policies/`, bukan hanya di UI.
- Urutan pemeriksaan resource: 404 jika resource tidak ada, lalu 403 jika ada
  tetapi aktor tidak berhak, lalu 422/409 untuk validasi bentuk dan konflik
  keadaan. Respons 403 tidak memuat isi resource.

---

## 7. Kode Error Aplikasi

Error `mysql2` dikenali lewat `errno`: 1062 (`ER_DUP_ENTRY`), 3819
(`ER_CHECK_CONSTRAINT_VIOLATED`), 1213 (`ER_LOCK_DEADLOCK`), 1205
(`ER_LOCK_WAIT_TIMEOUT`).

Kode error dikirim pada field `code` dan bersifat stabil untuk klien.

| HTTP | Kode | Kapan dipakai |
|---|---|---|
| 401 | `UNAUTHENTICATED` | Belum login atau token tidak valid. |
| 403 | `FORBIDDEN` | Peran atau kepemilikan resource tidak sesuai. |
| 404 | `NOT_FOUND` | Resource tidak ditemukan. |
| 422 | `VALIDATION_ERROR` | Validasi bentuk atau field gagal. |
| 409 | `KUOTA_PENUH` | `terisi` sudah sama dengan `kuota`; update bersyarat 0 baris. |
| 409 | `SUDAH_DIPUTUSKAN` | Pengajuan sudah final; keputusan kedua ditolak. |
| 409 | `PENGAJUAN_AKTIF_SUDAH_ADA` | Mahasiswa sudah punya pengajuan aktif. |
| 409 | `TRANSISI_TIDAK_VALID` | Perubahan status tidak diizinkan. |
| 409 | `KUOTA_DI_BAWAH_TERISI` | Kuota baru lebih kecil dari `terisi`. |
| 409 | `KONFLIK_PEMBIMBING` | Pembimbing aktif sudah ada atau unique bentrok. |
| 409 | `KONFLIK_SEMENTARA` | Deadlock 1213 atau lock timeout 1205 setelah penanganan. |
| 500 | `INTERNAL_ERROR` | Kesalahan tak terduga atau anomali integritas data. |
| 503 | `SERVICE_UNAVAILABLE` | Database atau layanan inti tidak tersedia. |

Aturan pemetaan:

- Pelanggaran `CHECK` kuota → 409 `KUOTA_PENUH`.
- Duplikat unique pengajuan aktif → 409 `PENGAJUAN_AKTIF_SUDAH_ADA`.
- Duplikat unique pembimbing aktif → 409 `KONFLIK_PEMBIMBING`.
- Duplikat unique `pengajuan_id` pada pembimbing → 409 `SUDAH_DIPUTUSKAN`.
- Deadlock 1213 → retry terbatas; jika habis → 409 `KONFLIK_SEMENTARA`.
- Lock timeout 1205 → 409 `KONFLIK_SEMENTARA`.
- Kuota di bawah `terisi` adalah konflik keadaan → 409, bukan 422.
- Format field salah → 422.
- Jangan memakai 500 untuk konflik bisnis yang sudah dikenal.

---

## 8. Format Respons JSON

### 8.1 Sukses

Satu resource:

```json
{
  "data": {
    "id": 1,
    "status": "diajukan"
  }
}
```

Daftar:

```json
{
  "data": [],
  "meta": {
    "current_page": 1,
    "per_page": 15,
    "total": 0,
    "last_page": 1
  }
}
```

Aturan:

- Selalu `Content-Type: application/json`.
- Key memakai snake_case.
- Nilai status memakai enum lowercase: `diajukan`, `disetujui`, `ditolak`,
  `dibatalkan`.
- Waktu memakai format ISO 8601.
- ID dikirim sebagai angka.
- Respons sukses tidak menyertakan password, token, atau data sensitif lain.
- Logout berhasil memakai 204 tanpa body.

### 8.2 Error

```json
{
  "message": "Kuota dosen sudah penuh.",
  "code": "KUOTA_PENUH",
  "request_id": "..."
}
```

Validasi:

```json
{
  "message": "Data yang dikirim tidak valid.",
  "code": "VALIDATION_ERROR",
  "errors": {
    "judul": ["Judul wajib diisi."]
  },
  "request_id": "..."
}
```

Aturan:

- Field `message` ramah pengguna dan tidak membocorkan detail internal.
- Field `code` wajib dan stabil.
- Field `errors` hanya untuk 422.
- Field `request_id` membantu penelusuran log.
- Jangan menyertakan stack trace, SQL, nama file internal, atau isi `.env`.
- Untuk 409 kuota, klien harus memuat ulang sisa kuota, bukan mengulang
  request yang sama tanpa perubahan.

---

## 9. Aturan Pengujian

### 9.1 Kewajiban Umum

- Setiap aturan kuota dan transaksi di dokumen ini wajib memiliki test
  otomatis.
- Test memakai Vitest + Supertest dan database MySQL
  `gradpath_test`.
- Reset data test sebelum setiap test; guard dengan `SELECT DATABASE()` agar
  hanya berjalan di `gradpath_test`.
- Jangan memakai SQLite untuk menguji `CHECK`, generated column, atau
  penguncian.
- Setiap test memeriksa **respons HTTP dan keadaan database**.
- `npm test` yang hijau tanpa cakupan Bagian 9.2 bukan bukti kualitas.
- Test harus dapat dijalankan ulang tanpa langkah manual.

### 9.2 Cakupan Wajib

| Aturan | Test minimum |
|---|---|
| Persetujuan menambah `terisi` tepat 1 | Setujui satu pengajuan; assert `terisi` dan pembimbing. |
| Kuota penuh ditolak | `terisi = kuota`; setujui; assert 409 `KUOTA_PENUH` dan tidak ada perubahan. |
| Update bersyarat 0 baris | Simulasikan kuota penuh; assert rollback penuh. |
| `CHECK (terisi <= kuota)` | Coba tulis melewati kuota; assert error database dan rollback. |
| Satu pengajuan aktif | Dua pengajuan aktif untuk satu mahasiswa; assert 409 dan unique 1062. |
| Satu pembimbing aktif | Dua pembimbing aktif; assert 409 dan unique 1062. |
| Keputusan ganda | Setujui dua kali; assert satu efek dan 409 pada keputusan kedua. |
| Rollback transaksi | Paksa kegagalan setelah update; assert `terisi`, status, dan pembimbing kembali. |
| Pembatalan mahasiswa | Batalkan pengajuan `diajukan`; assert `terisi` tetap. |
| Pembatalan Kaprodi | Batalkan pengajuan `disetujui`; assert `terisi` −1, pembimbing nonaktif, `alasan_pembatalan`/`dibatalkan_oleh` terisi, dan `diputuskan_oleh` awal tidak berubah. |
| Alasan pembatalan wajib | Kaprodi membatalkan tanpa alasan; assert 422 `VALIDATION_ERROR` dan tidak ada perubahan. |
| Anomali `terisi` saat pembatalan | Set `terisi = 0` pada pengajuan disetujui; batalkan; assert 500 `INTERNAL_ERROR` dan rollback. |
| Perubahan kuota | Turunkan kuota di bawah `terisi`; assert 409. |
| Otorisasi | Lintas peran; assert 403. |
| Ordering kunci | Uji persetujuan dan pembatalan bersamaan; assert tanpa deadlock permanen. |
| Retry deadlock | Picu deadlock terkendali; assert transaksi diulang dan hanya satu efek. |
| Lock timeout | Set timeout kecil; assert 409 `KONFLIK_SEMENTARA`. |

### 9.3 Uji Konkurensi

- Uji konkurensi wajib memakai **proses paralel nyata**, bukan loop berurutan
  dan bukan mock.
- Jalankan server sebagai proses terpisah dengan `connectionLimit` minimal sebesar
  jumlah request, lalu kirim request HTTP bersamaan (`Promise.all` atau
  `child_process`).
- Sinkronkan titik mulai agar request benar-benar berbarengan.
- Jangan mengandalkan `sleep` sebagai pengganti sinkronisasi.
- Jalankan skenario berulang (minimal 10 kali) untuk mendeteksi flakiness.
- Test konkurensi tidak boleh dijalankan terhadap database aplikasi nyata.

Skenario minimum:

**E-01 — sisa 1 slot, 3 persetujuan bersamaan**

- Kondisi: Dosen A kuota 5, `terisi` 4; tiga pengajuan `diajukan`.
- Assert:
  - tepat 1 respons sukses,
  - tepat 2 respons 409 `KUOTA_PENUH`,
  - `terisi` akhir tepat 5,
  - jumlah pembimbing aktif tepat 5,
  - tidak ada data parsial dari request yang gagal.

**Kontrol negatif E-01 — versi naif khusus test**

- Tujuan: membuktikan test E-01 benar-benar mendeteksi race condition.
- Versi naif sengaja memakai pola terlarang: baca `terisi` dengan `SELECT`
  biasa, hitung `terisi + 1` di JavaScript, lalu simpan **tanpa kunci dan
  tanpa syarat** `terisi < kuota`. Tidak boleh memakai transaksi terkunci,
  `FOR UPDATE`, atau conditional update.
- Kode naif hanya boleh berada di `tests/integration/helpers/` dan **tidak
  boleh** diimpor oleh `src/`, dipasang ke route, atau dapat dipanggil dari
  aplikasi. Test wajib memeriksa tidak ada import dari `src/` ke modul naif.
- Paksa ketiga request menyelesaikan pembacaan sebelum ada yang menulis:
  fase baca+hitung untuk ketiganya (`Promise.all`), tunggu selesai, baru fase
  simpan untuk ketiganya.
- Assert kontrol negatif: jumlah pembimbing aktif Dosen A **melebihi 5**
  (harapan 7), bukan tepat 5. Ini membuktikan versi naif gagal dan versi
  terkunci pada E-01 memang yang menjaga invariant.
- Kontrol negatif hanya dijalankan terhadap `gradpath_test` dan tidak dihitung
  sebagai bukti penyelesaian E-01.

**E-07 — dosen dan Kaprodi memutuskan bersamaan**

- Kombinasi: setujui–setujui, setujui–tolak, tolak–setujui, tolak–tolak.
- Assert:
  - hanya satu keputusan final,
  - pihak kedua 409 `SUDAH_DIPUTUSKAN`,
  - `terisi` berubah paling banyak satu kali,
  - satu pembimbing untuk pengajuan yang disetujui,
  - `diputuskan_oleh` mencatat pemenang.

**E-02 — dua pengajuan bersamaan**

- Assert hanya satu pengajuan aktif tersimpan; pihak kedua 409.

**E-04 — kegagalan di tengah transaksi**

- Assert rollback penuh: `terisi`, status, dan pembimbing tidak berubah.

### 9.4 Struktur dan Penamaan Test

- Test domain di `tests/integration`.
- Nama test menjelaskan kondisi dan hasil.
- Satu test fokus pada satu perilaku.
- Gunakan fungsi fixture untuk data, bukan data produksi.
- Assert keadaan database memakai query langsung, bukan hanya objek hasil cache.
- Untuk konkurensi, kumpulkan hasil dari semua proses sebelum membuat assert.
- Test yang lambat boleh diberi group terpisah, tetapi tetap wajib dijalankan
  pada validasi akhir.

### 9.5 Utang Pengujian yang Harus Ditutup

- Pemeriksaan constraint database harus ditulis sebagai test di
  `tests/integration` (TASKS 6.5).
- Skenario E-01 dan E-07 belum ada dan belum lulus.
- Selama test paralel belum lulus, masalah konkurensi **belum selesai** dan
  tidak boleh dinyatakan selesai.

---

## 10. Checklist Sebelum Merge

- [ ] Operasi kuota berada dalam satu transaksi.
- [ ] Baris dosen dikunci dengan `SELECT ... FOR UPDATE` sebelum perubahan.
- [ ] Update memakai syarat `terisi < kuota` dan jumlah baris diperiksa.
- [ ] Jumlah baris 0 menghasilkan rollback dan 409 `KUOTA_PENUH`.
- [ ] Urutan kunci dosen → pengajuan → pembimbing dipatuhi.
- [ ] Status pengajuan dibaca ulang setelah kunci.
- [ ] Tidak ada pembacaan biasa yang dipakai untuk keputusan kuota.
- [ ] Tidak ada panggilan eksternal di dalam transaksi.
- [ ] Deadlock 1213 ditangani dengan retry terbatas.
- [ ] Lock timeout 1205 ditangani sebagai 409 `KONFLIK_SEMENTARA`.
- [ ] Error memakai kode aplikasi dan format JSON yang ditetapkan.
- [ ] Pembatalan Kaprodi menyimpan `alasan_pembatalan`/`dibatalkan_oleh`/`dibatalkan_pada` tanpa menimpa keputusan awal.
- [ ] Ada test otomatis untuk aturan yang berubah.
- [ ] Tidak ada password, token, `DB_PASSWORD`, atau isi `.env` di commit.
- [ ] Dokumentasi tidak mengklaim konkurensi selesai sebelum test lulus.

---

## 11. Status dan Gerbang

Dokumen ini adalah **standar**, bukan bukti implementasi. Saat dokumen ini
ditulis:

- Scaffold `server/` (Express, TypeScript, `mysql2`, Zod, `bcrypt`, Vitest,
  Supertest, `withTransaction`) sudah ada.
- Belum ada service transaksi alokasi.
- Belum ada endpoint REST.
- Belum ada test konkurensi paralel, termasuk kontrol negatif E-01.
- E-01 dan E-07 belum diimplementasikan dan belum diuji.
- Belum ada test constraint database.

Gerbang yang wajib dilewati sebelum klaim penyelesaian:

1. E-01 lulus dengan tepat 1 sukses, 2 penolakan 409, dan `terisi` tetap 5.
2. E-07 lulus untuk semua kombinasi dua penyetuju.
3. E-04 membuktikan rollback penuh.
4. Seluruh aturan pada Bagian 2 dan 9.2 memiliki test otomatis yang dapat
   dijalankan ulang.

Sampai keempat hal di atas lulus, masalah konkurensi **belum selesai** dan
tidak boleh dinyatakan selesai dalam laporan, presentasi, atau dokumentasi
lain.
