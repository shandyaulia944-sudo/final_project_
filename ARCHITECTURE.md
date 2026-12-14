# ARCHITECTURE.md — GradPath

Sistem kuota & bimbingan tugas akhir (Tema 5, Final Project Vibe Coding).

| Atribut | Nilai |
|---|---|
| Versi dokumen | 2.0 (Node.js + MySQL) |
| Tanggal | 2026-12-05 |
| Status | Rancangan arsitektur; scaffold `server/` sudah ada, fitur dan test konkurensi belum |
| Acuan | `REQUIREMENTS.md`, `TASKS.md`, skema SQL yang direncanakan |

Dokumen ini merancang struktur, kontrak API, alur data, dan strategi penguncian.
Dokumen ini **tidak** menyatakan bahwa masalah konkurensi sudah selesai.
Scaffold `server/` (Express 5, TypeScript strict, `mysql2`, Zod, `bcrypt`,
Vitest, Supertest, `withTransaction`) **sudah ada**, tetapi fitur domain,
migrasi, endpoint, transaksi alokasi, integrasi klien, dan uji konkurensi versi
Node.js **belum diimplementasikan dan belum diuji**.

---

## 1. Prinsip Arsitektur

1. **Tiga lapisan (3-tier)**: klien, REST API JSON, dan database relasional.
2. **Server adalah otoritas validasi**: kuota, status, kepemilikan data, dan
   otorisasi diperiksa di server dan dijaga constraint database. Klien hanya
   memberi validasi awal untuk pengalaman pengguna.
3. **Database adalah penjaga terakhir**: `CHECK (terisi <= kuota)`, unique
   pengajuan aktif, unique pembimbing aktif, dan foreign key.
4. **Satu transaksi per perubahan kuota**: status, `terisi`, dan data
   pembimbing berubah bersama atau tidak sama sekali.
5. **Urutan kunci konsisten**: semua operasi yang menyentuh kuota mengunci
   baris dosen lebih dahulu, lalu baris pengajuan, lalu pembimbing.
6. **Klien tidak mengakses database langsung** dan tidak menyimpan aturan
   bisnis final.
7. **Rancangan ini belum menjadi bukti konkurensi**: skenario ekstrem baru
   dinyatakan lulus setelah test Tahap 6 berhasil.

---

## 2. Struktur 3-Tier

```mermaid
flowchart LR
    UI["Klien Web<br/>React + Vite"] -->|"HTTPS JSON + Bearer token"| MW["Middleware<br/>Auth token + Role"]
    MW --> CTRL["Controller API"]
    CTRL --> REQ["Schema Zod<br/>Validasi input"]
    CTRL --> POL["Policy<br/>Otorisasi resource"]
    CTRL --> SVC["Service Domain<br/>Aturan + Transaksi"]
    SVC --> MDL["Repository<br/>SQL berparameter"]
    MDL --> DB[("MySQL 8 InnoDB<br/>Constraint + Row Lock")]
    CTRL --> RES["Serializer<br/>Bentuk JSON"]
    RES -->|"JSON"| UI
```

### 2.1 Lapisan Klien

Tanggung jawab:

- Menampilkan halaman dan formulir: login, daftar dosen, pengajuan, status,
  keputusan, pembatalan, dan monitoring kuota.
- Mengirim request JSON ke REST API dengan Bearer token.
- Menampilkan sisa kuota sebagai informasi, termasuk peringatan ketika kuota
  tinggal 0 atau 1.
- Melakukan validasi bentuk input untuk kenyamanan, tetapi tidak dianggap
  sebagai validasi final.
- Menangani respons 401, 403, 404, 409, dan 422 dengan pesan yang ramah.
- Memuat ulang status setelah menerima 409; tidak mengulang keputusan secara
  otomatis.
- Tidak menyimpan password, tidak mengakses database, dan tidak menghitung
  kuota sebagai dasar keputusan.
- Token API disimpan di `sessionStorage` (cukup untuk tugas ini; hilang saat tab ditutup), bukan di cookie yang dapat diakses skrip lain tanpa kebutuhan.

Klien: SPA React + Vite (TypeScript). Semua panggilan API lewat `client/src/services/api.ts`.
Saat pengembangan, pakai proxy Vite untuk `/api` ke server Express.

### 2.2 Lapisan REST API (Node.js + Express)

Lapisan ini memakai Node.js 22 LTS, Express, TypeScript, dan `mysql2/promise`:

| Komponen | Tanggung jawab |
|---|---|
| `src/routes/` | Memetakan endpoint, middleware, dan controller. |
| `src/middleware/` | Autentikasi token, pembatasan peran, rate limit, request id, penanganan error. |
| `src/controllers/` | Menerjemahkan HTTP request menjadi pemanggilan service; tanpa aturan bisnis berat. |
| `src/validators/` | Schema Zod: tipe data, field wajib, dan format. |
| `src/policies/` | Otorisasi resource: pemilik pengajuan, dosen tujuan, atau Kaprodi. |
| `src/services/` | Aturan bisnis, batas transaksi, urutan penguncian, dan pemetaan hasil. |
| `src/repositories/` | Query SQL berparameter; menerima koneksi transaksi dari service. |
| `src/db/` | Connection pool, helper `withTransaction`, migrasi SQL, dan seeder. |
| `src/serializers/` | Bentuk respons JSON; menyembunyikan field sensitif. |
| Error middleware | Memetakan error domain dan error MySQL menjadi status HTTP yang konsisten. |
| Log | Mencatat keputusan dan konflik tanpa password, token, atau isi `.env`. |

Autentikasi: password di-hash dengan `bcrypt`. Login menghasilkan token acak; yang
disimpan di tabel `api_tokens` hanya hash SHA-256 beserta waktu kedaluwarsanya.
Logout menghapus token tersebut.

Service yang direncanakan:

- **PengajuanService**: membuat pengajuan, memeriksa satu pengajuan aktif, dan
  membaca status sesuai peran.
- **ApprovalService**: menyetujui atau menolak pengajuan dalam satu transaksi.
- **CancellationService**: membatalkan pengajuan diajukan atau disetujui.
- **QuotaService**: membaca dan mengubah kuota dosen dengan batas `terisi`.

Aturan penting:

- Controller tidak menjalankan query bisnis yang kompleks.
- Service tidak mengetahui detail HTTP; service mengembalikan hasil domain dan
  error middleware memetakan ke status HTTP.
- Semua operasi yang mengubah kuota dimulai dan diakhiri di service.
- Tidak ada pemanggilan email, file eksternal, atau layanan pihak ketiga di
  dalam transaksi database.

### 2.3 Lapisan Database

- MySQL 8.0.16 atau lebih baru (InnoDB, `utf8mb4`, foreign key aktif).
- Menyimpan data domain: `users`, `dosens`, `pengajuans`, `pembimbings`.
- Menjaga invariant dengan constraint, bukan dengan trigger bisnis.
- Menyediakan row lock untuk transaksi persetujuan dan pembatalan.
- Tabel pendukung (`schema_migrations`, `api_tokens`) tidak digambarkan pada ERD domain.

Isolation dan penguncian:

- Isolation default MySQL (REPEATABLE READ).
- Satu transaksi memakai satu koneksi dari pool (`pool.getConnection()`).
- Operasi kuota memakai `SELECT ... FOR UPDATE` pada baris dosen, lalu baris
  pengajuan.
- Conditional update dipakai sebagai penguat: perubahan hanya dianggap
  berhasil jika kondisi kuota/status masih terpenuhi.
- Transaksi dijaga pendek: otorisasi dan validasi bentuk dilakukan sebelum
  transaksi dimulai.

---

## 3. ERD

```mermaid
erDiagram
    USERS ||--o| DOSENS : "memiliki profil dosen"
    USERS ||--o{ PENGAJUANS : "mengajukan"
    DOSENS ||--o{ PENGAJUANS : "menerima pengajuan"
    USERS o|--o{ PENGAJUANS : "memutuskan"
    PENGAJUANS ||--o| PEMBIMBINGS : "menghasilkan pembimbing"
    USERS ||--o{ PEMBIMBINGS : "dibimbing"
    DOSENS ||--o{ PEMBIMBINGS : "membimbing"

    USERS {
        bigint id PK
        varchar nama
        varchar email UK
        varchar password_hash

        string role "mahasiswa | dosen | kaprodi"
        timestamp email_verified_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    DOSENS {
        bigint id PK
        bigint user_id FK,UK
        varchar nidn UK
        tinyint kuota "default 5"
        tinyint terisi "default 0"
        timestamp created_at
        timestamp updated_at
    }

    PENGAJUANS {
        bigint id PK
        bigint mahasiswa_id FK
        bigint dosen_id FK
        varchar judul
        text deskripsi
        varchar dokumen_path "nullable"
        string status "diajukan | disetujui | ditolak | dibatalkan"
        text alasan_penolakan "nullable"
        bigint diputuskan_oleh FK "nullable"
        timestamp diputuskan_pada "nullable"
        text alasan_pembatalan "nullable"
        bigint dibatalkan_oleh FK "nullable"
        timestamp dibatalkan_pada "nullable"
        timestamp created_at
        timestamp updated_at
        bigint mahasiswa_aktif_id UK "generated, NULL jika tidak aktif"
    }

    PEMBIMBINGS {
        bigint id PK
        bigint mahasiswa_id FK
        bigint dosen_id FK
        bigint pengajuan_id FK,UK
        boolean aktif "default true"
        timestamp mulai_pada "nullable"
        timestamp selesai_pada "nullable"
        timestamp created_at
        timestamp updated_at
        bigint mahasiswa_aktif_id UK "generated, NULL jika tidak aktif"
    }
```

### 3.1 Constraint dan indeks

| Tabel | Constraint / indeks | Tujuan |
|---|---|---|
| `users` | `email` unik; `role` enum mahasiswa/dosen/kaprodi; indeks `role` | Identitas dan pembatasan peran. |
| `dosens` | `user_id` unik; `nidn` unik; `CHECK (terisi <= kuota)`; kolom unsigned | Satu profil per dosen dan kuota tidak pernah terlampaui. |
| `pengajuans` | `mahasiswa_aktif_id` unik; indeks `(mahasiswa_id, status)`, `(dosen_id, status)`, `status` | Satu pengajuan aktif per mahasiswa dan query monitoring. |
| `pengajuans` | Foreign key `mahasiswa_id`, `dosen_id`, `diputuskan_oleh`, `dibatalkan_oleh` | Integritas relasi dan jejak keputusan/pembatalan. |
| `pembimbings` | `pengajuan_id` unik; `mahasiswa_aktif_id` unik; foreign key restrict | Satu pembimbing per pengajuan dan satu pembimbing aktif per mahasiswa. |

Cara kerja unique pengajuan aktif:

- `mahasiswa_aktif_id` adalah generated column.
- Nilainya `mahasiswa_id` jika status `diajukan` atau `disetujui`.
- Nilainya `NULL` untuk status `ditolak` atau `dibatalkan`.
- MySQL mengizinkan banyak `NULL` pada unique index, sehingga mahasiswa dapat
  memiliki riwayat pengajuan lama, tetapi hanya satu yang aktif.

Cara kerja unique pembimbing aktif:

- `mahasiswa_aktif_id` adalah generated column.
- Nilainya `mahasiswa_id` jika `aktif = true`.
- Nilainya `NULL` jika pembimbing sudah tidak aktif.
- Dengan demikian, satu mahasiswa hanya dapat memiliki satu pembimbing aktif,
  tetapi riwayat pembimbing lama tetap tersimpan.

Catatan:

- Constraint `CHECK` dan generated column adalah fitur MySQL 8. Pengujian
  otomatis harus memakai MySQL `gradpath_test`, bukan SQLite.
- Alasan dan pelaku pembatalan disimpan pada kolom `alasan_pembatalan`,
  `dibatalkan_oleh`, dan `dibatalkan_pada`. Kolom `diputuskan_oleh` dan
  `diputuskan_pada` tetap menyimpan keputusan awal (disetujui/ditolak) dan
  tidak ditimpa saat pembatalan, sehingga jejak audit tidak hilang.
- Belum ada tabel riwayat perubahan kuota; ini masih keputusan terbuka Tahap 4.

---

## 4. Kontrak REST API

Konvensi:

- Base path: `/api`.
- Format: JSON.
- Autentikasi: Bearer token acak (tabel `api_tokens`), kecuali login.
- Sukses: `{ "data": ... }`; daftar memakai `data` dan `meta` pagination.
- Error: `{ "message": ..., "code": ..., "errors": ... }`.
- Semua endpoint terautentikasi dapat mengembalikan 401.
- Endpoint dengan peran tertentu dapat mengembalikan 403.
- Resource yang tidak ada mengembalikan 404.

### 4.1 Daftar endpoint

| Metode | Path | Peran | Sukses | Error utama |
|---|---|---|---|---|
| POST | `/api/login` | Publik | 200 | 401, 422 |
| POST | `/api/logout` | Semua yang login | 204 | 401 |
| GET | `/api/me` | Semua yang login | 200 | 401 |
| GET | `/api/dosens` | Semua yang login | 200 | 401 |
| GET | `/api/dosens/{id}` | Semua yang login | 200 | 401, 404 |
| PATCH | `/api/dosens/{id}/kuota` | Kaprodi | 200 | 401, 403, 404, 409, 422 |
| GET | `/api/pengajuans` | Semua yang login, scope per peran | 200 | 401, 403 |
| POST | `/api/pengajuans` | Mahasiswa | 201 | 401, 403, 409, 422 |
| GET | `/api/pengajuans/{id}` | Pemilik, dosen tujuan, atau Kaprodi | 200 | 401, 403, 404 |
| POST | `/api/pengajuans/{id}/setujui` | Dosen tujuan atau Kaprodi | 200 | 401, 403, 404, 409 |
| POST | `/api/pengajuans/{id}/tolak` | Dosen tujuan atau Kaprodi | 200 | 401, 403, 404, 409, 422 |
| POST | `/api/pengajuans/{id}/batalkan` | Mahasiswa pemilik (diajukan) | 200 | 401, 403, 404, 409, 422 |
| POST | `/api/pengajuans/{id}/batalkan-persetujuan` | Kaprodi (disetujui, alasan wajib) | 200 | 401, 403, 404, 409, 422 |
| GET | `/api/pembimbings` | Semua yang login, scope per peran | 200 | 401, 403 |

Catatan endpoint:

- `GET /api/dosens` mendukung filter `tersedia=1` untuk dosen dengan sisa kuota.
- `GET /api/pengajuans` mendukung filter `status` dan `q` (kaprodi); hasil tetap
  dibatasi oleh peran peminta.
- `POST /api/pengajuans` hanya menerima satu pengajuan aktif per mahasiswa.
- `POST /api/pengajuans/{id}/tolak` mewajibkan alasan.
- `POST /api/pengajuans/{id}/batalkan-persetujuan` (Kaprodi) mewajibkan alasan.
- Respons pembatalan menyertakan `alasan_pembatalan`, `dibatalkan_oleh`, dan
  `dibatalkan_pada`, tanpa menimpa `diputuskan_oleh`/`diputuskan_pada`.
- `PATCH /api/dosens/{id}/kuota` menolak kuota yang lebih kecil dari `terisi`.

### 4.2 Kode status

| Kode | Penggunaan |
|---|---|
| 200 | Operasi baca atau perubahan berhasil. |
| 201 | Pengajuan baru berhasil dibuat. |
| 204 | Logout berhasil. |
| 401 | Belum terautentikasi atau token tidak valid. |
| 403 | Peran atau kepemilikan resource tidak sesuai. |
| 404 | Resource tidak ditemukan. |
| 409 | Konflik kuota, status, duplikasi aktif, atau keputusan ganda. |
| 422 | Validasi input gagal. |
| 500 | Kesalahan tak terduga di server. |
| 503 | Database tidak tersedia atau konflik sementara yang tidak dapat dilayani. |

---

## 5. Alur Data Persetujuan

Aktor: dosen tujuan atau Kaprodi.

### 5.1 Urutan langkah

1. Klien mengirim request setujui dengan token.
2. Middleware memeriksa autentikasi dan peran.
3. Controller memuat pengajuan; jika tidak ada, kembalikan 404.
4. Policy memastikan aktor adalah dosen tujuan atau Kaprodi.
5. Service memulai transaksi.
6. **Kunci baris dosen lebih dahulu** dengan `SELECT ... FOR UPDATE`.
7. **Kunci baris pengajuan kedua** dengan `SELECT ... FOR UPDATE`.
8. Periksa ulang status pengajuan; harus `diajukan`.
9. Periksa `terisi < kuota`.
10. Tambah `terisi` dengan conditional update; jumlah baris terpengaruh harus 1.
11. Ubah status pengajuan menjadi `disetujui`, catat `diputuskan_oleh` dan
    `diputuskan_pada`.
12. Buat baris pembimbing aktif untuk mahasiswa, dosen, dan pengajuan tersebut.
13. Commit.
14. Kembalikan 200 beserta data pengajuan terbaru.

Jika langkah 8–12 gagal, seluruh transaksi rollback dan tidak ada perubahan
kuota, status, atau pembimbing.

### 5.2 Diagram urutan

```mermaid
sequenceDiagram
    autonumber
    participant C as Klien
    participant A as API
    participant D as MySQL
    C->>A: POST /api/pengajuans/{id}/setujui
    A->>A: Auth, Policy, validasi
    A->>D: BEGIN
    A->>D: SELECT dosen FOR UPDATE (kunci 1)
    A->>D: SELECT pengajuan FOR UPDATE (kunci 2)
    A->>A: Cek status diajukan dan terisi < kuota
    alt status/kuota tidak valid
        A->>D: ROLLBACK
        A-->>C: 409
    else valid
        A->>D: UPDATE dosens terisi = terisi + 1
        A->>D: UPDATE pengajuans status = disetujui
        A->>D: INSERT pembimbings aktif
        A->>D: COMMIT
        A-->>C: 200 + data pengajuan
    end
```

### 5.3 Aturan penguncian

- Kunci dosen lebih dahulu karena dosen adalah sumber daya yang diperebutkan.
- Kunci pengajuan kedua, lalu periksa ulang status setelah kunci diperoleh.
- Jangan membaca status final sebelum kunci dan memakainya sebagai dasar
  keputusan.
- Gunakan conditional update sebagai penguat: walaupun baris sudah dikunci,
  perubahan `terisi` tetap mensyaratkan `terisi < kuota`.
- Jangan menahan transaksi saat pengguna masih mengisi input atau memanggil layanan
  eksternal.
- Penguncian dilakukan berdasarkan primary key atau unique index.

### 5.4 Kemungkinan hasil

| Kondisi | Hasil |
|---|---|
| Pengajuan tidak ada | 404 |
| Aktor bukan dosen tujuan/Kaprodi | 403 |
| Status bukan diajukan | 409 `SUDAH_DIPUTUSKAN` |
| Kuota sudah penuh | 409 `KUOTA_PENUH` |
| Unique pembimbing bentrok | 409 `KONFLIK_PEMBIMBING` |
| Gagal database tak terduga | 500, transaksi rollback |
| Lock timeout/deadlock | 409 `KONFLIK_SEMENTARA`, transaksi rollback |

---

## 6. Alur Data Pembatalan

Ada dua jalur pembatalan dengan konsekuensi kuota yang berbeda.

### 6.1 Mahasiswa membatalkan pengajuan berstatus diajukan

1. Middleware memeriksa autentikasi dan peran mahasiswa.
2. Policy memastikan pengajuan milik mahasiswa tersebut.
3. Service memulai transaksi.
4. Kunci baris pengajuan.
5. Periksa ulang status; harus `diajukan`.
6. Ubah status menjadi `dibatalkan` dan catat pelaku/waktu.
7. Commit.
8. Kembalikan 200.

Tidak ada kunci dosen karena operasi ini tidak mengubah `terisi`.

Konkurensi dengan persetujuan:

- Persetujuan memegang kunci dosen lalu meminta kunci pengajuan.
- Pembatalan ini hanya memegang kunci pengajuan dan tidak meminta kunci dosen.
- Tidak ada siklus kunci. Salah satu pihak menang lebih dahulu; pihak kedua
  melihat status yang sudah berubah dan mendapat 409.
- Jika persetujuan menang, pembatalan mahasiswa ditolak karena status sudah
  disetujui. Jika pembatalan menang, persetujuan ditolak karena status sudah
  dibatalkan.

### 6.2 Kaprodi membatalkan pengajuan berstatus disetujui

1. Middleware memeriksa autentikasi dan peran Kaprodi.
2. Service memulai transaksi.
3. **Kunci baris dosen lebih dahulu.**
4. **Kunci baris pengajuan kedua.**
5. Periksa ulang status; harus `disetujui`.
6. Kunci dan nonaktifkan baris pembimbing aktif: `aktif = false` dan isi
   `selesai_pada`.
7. Ubah status pengajuan menjadi `dibatalkan`; isi `alasan_pembatalan`,
   `dibatalkan_oleh`, `dibatalkan_pada`. Kolom `diputuskan_oleh` dan
   `diputuskan_pada` dari persetujuan sebelumnya **tidak** diubah.
8. Kurangi `terisi` dengan conditional update; jumlah baris terpengaruh harus 1.
9. Commit.
10. Kembalikan 200.

Urutan kunci: dosen, lalu pengajuan, lalu pembimbing. Urutan ini sama dengan
awalan alur persetujuan sehingga tidak membentuk siklus kunci.

Konkurensi:

- Jika persetujuan dan pembatalan Kaprodi berjalan bersamaan, keduanya
  diserialisasi oleh kunci dosen.
- Jika persetujuan menang lebih dahulu, pembatalan melihat status disetujui,
  menonaktifkan pembimbing, dan mengurangi `terisi`. Efek akhirnya nol.
- Jika pembatalan mendapat kunci lebih dahulu saat status masih diajukan,
  pembatalan ditolak 409 karena hanya status disetujui yang boleh dibatalkan.
- Dua pembatalan bersamaan hanya menghasilkan satu pengurangan `terisi`.

Catatan skema:

- Alasan pembatalan disimpan pada `alasan_pembatalan` (wajib untuk pembatalan
  oleh Kaprodi, opsional untuk pembatalan mahasiswa).
- Pelaku dan waktu pembatalan memakai `dibatalkan_oleh` dan `dibatalkan_pada`,
  terpisah dari pelaku/waktu keputusan awal pada `diputuskan_oleh` dan
  `diputuskan_pada`.
- Karena kolom-kolom ini belum ada pada database lama, migrasi Tahap 4.1 wajib
  menambahkannya sebelum endpoint pembatalan Kaprodi diimplementasikan.

### 6.3 Tabel urutan penguncian

| Operasi | Urutan kunci | Catatan |
|---|---|---|
| Persetujuan | `dosens` → `pengajuans` → `pembimbings` | Wajib untuk semua jalur yang menambah kuota. |
| Pembatalan Kaprodi atas disetujui | `dosens` → `pengajuans` → `pembimbings` | Wajib karena mengurangi kuota. |
| Pembatalan mahasiswa atas diajukan | `pengajuans` saja | Tidak menyentuh kuota; tidak meminta kunci dosen. |
| Perubahan kuota oleh Kaprodi | `dosens` saja | Periksa `terisi` setelah kunci. |
| Operasi baca | Tanpa kunci | Gunakan indeks dan pagination. |

Aturan anti-deadlock:

1. Selalu kunci dosen sebelum pengajuan untuk operasi yang mengubah kuota.
2. Jangan membalik urutan di jalur mana pun.
3. Jangan mengunci beberapa dosen sekaligus pada versi ini.
4. Jangan melakukan operasi baca yang memegang kunci lama.
5. Tangani deadlock (1213) dengan rollback dan retry terbatas sesuai
   `RULES.md`; tangani lock wait timeout (1205) sebagai konflik tanpa retry
   tanpa batas.
6. Setelah kunci diperoleh, baca ulang status dan kuota dari database, bukan
   dari data yang sudah dibaca sebelumnya.
7. Jaga transaksi tetap pendek dan lakukan otorisasi sebelum transaksi.

---

## 7. Penanganan Error

### 7.1 Prinsip

- Error bisnis tidak boleh menghasilkan 500.
- Error validasi bentuk menjadi 422.
- Error otorisasi menjadi 403.
- Konflik kuota, status, dan duplikasi menjadi 409.
- Detail internal, SQL, stack trace, dan data sensitif tidak dikirim ke klien.
- Semua error konflik dicatat untuk observability.

### 7.2 Pemetaan error

| Kondisi | HTTP | Kode aplikasi | Tindakan klien |
|---|---|---|---|
| Belum login atau token tidak valid | 401 | `UNAUTHENTICATED` | Login ulang. |
| Peran/kepemilikan tidak sesuai | 403 | `FORBIDDEN` | Tampilkan pesan tidak berwenang. |
| Resource tidak ditemukan | 404 | `NOT_FOUND` | Muat ulang daftar. |
| Field wajib kosong atau format salah | 422 | `VALIDATION_ERROR` | Tampilkan error per field. |
| Kuota sudah penuh | 409 | `KUOTA_PENUH` | Muat ulang sisa kuota; pilih dosen lain. |
| Pengajuan sudah diputuskan | 409 | `SUDAH_DIPUTUSKAN` | Muat ulang status. |
| Mahasiswa sudah punya pengajuan aktif | 409 | `PENGAJUAN_AKTIF_SUDAH_ADA` | Tampilkan pengajuan aktif. |
| Transisi status tidak diizinkan | 409 | `TRANSISI_TIDAK_VALID` | Muat ulang status. |
| Kuota baru lebih kecil dari terisi | 409 | `KUOTA_DI_BAWAH_TERISI` | Tampilkan nilai terisi. |
| Pembimbing aktif sudah ada | 409 | `KONFLIK_PEMBIMBING` | Muat ulang data. |
| Deadlock atau lock timeout | 409 | `KONFLIK_SEMENTARA` | Deadlock 1213 di-retry terbatas di server; klien memuat ulang, bukan mengulang sendiri. |
| Kesalahan tak terduga | 500 | `INTERNAL_ERROR` | Tampilkan pesan umum dan log. |

### 7.3 Pemetaan error database

| Gejala database | Arti | Respons |
|---|---|---|
| Pelanggaran CHECK `terisi <= kuota` | Kuota akan terlampaui | 409 `KUOTA_PENUH`, rollback. |
| Duplikat unique `pengajuans_mahasiswa_aktif_unique` | Mahasiswa sudah punya pengajuan aktif | 409 `PENGAJUAN_AKTIF_SUDAH_ADA`. |
| Duplikat unique `pembimbings_mahasiswa_aktif_unique` | Mahasiswa sudah punya pembimbing aktif | 409 `KONFLIK_PEMBIMBING`. |
| Duplikat unique `pembimbings_pengajuan_id_unique` | Pengajuan sudah punya pembimbing | 409 `SUDAH_DIPUTUSKAN`. |
| Foreign key restrict | Relasi tidak valid atau data sedang dipakai | 409 atau 422 sesuai konteks. |
| Deadlock 1213 / timeout 1205 | Konflik kunci sementara | Rollback, 409 `KONFLIK_SEMENTARA`. |

### 7.4 Rincian 403, 409, dan 422

**403 Forbidden**

- Dipakai ketika pengguna sudah login tetapi bukan dosen tujuan, bukan Kaprodi,
  bukan pemilik pengajuan, atau bukan pemilik data.
- Urutan pemeriksaan resource: **404 lebih dahulu** jika resource benar-benar
  tidak ada, lalu **403** jika resource ada tetapi aktor tidak berhak.
  Keputusan ini diambil agar E-06 dan AC-09 dapat diuji secara eksplisit.
  Respons 403 tidak boleh memuat isi resource, hanya pesan umum.
- Contoh: dosen B menyetujui pengajuan dosen A; mahasiswa menyetujui
  pengajuannya sendiri; mahasiswa melihat pengajuan mahasiswa lain.

**409 Conflict**

- Dipakai untuk konflik keadaan, bukan kesalahan format.
- Wajib menyertakan kode aplikasi yang dapat dibedakan klien.
- Contoh: kuota penuh, pengajuan sudah final, pengajuan aktif ganda, kuota
  diturunkan di bawah `terisi`, atau dua penyetuju berebut pengajuan yang sama.
- Klien harus memuat ulang data, bukan mengulang request yang sama.

**422 Unprocessable Entity**

- Dipakai untuk validasi bentuk dan aturan input.
- Contoh: judul kosong, deskripsi kosong, dosen tidak valid, alasan penolakan
  kosong, alasan pembatalan Kaprodi kosong, kuota bukan bilangan bulat, kuota
  negatif.
- Respons menyertakan `errors` per field agar klien dapat menampilkan pesan
  yang tepat.
- Kuota yang lebih kecil dari `terisi` bukan 422, melainkan 409 karena merupakan
  konflik keadaan data.

---

## 8. Skenario Konkurensi

Semua skenario di bawah adalah **rancangan pengujian**, bukan bukti bahwa
konkurensi sudah selesai.

### E-01 — Tiga persetujuan untuk satu slot tersisa

- Dosen A: kuota 5, terisi 4.
- Tiga pengajuan diajukan kepada Dosen A disetujui bersamaan.
- Target: 1 sukses, 2 gagal 409 `KUOTA_PENUH`, `terisi` tetap 5, pembimbing
  aktif tepat 5, tidak ada data parsial.
- Status: belum diimplementasikan dan belum diuji.

### E-03 — Dua keputusan berbeda

- Dosen A menyetujui dan Kaprodi menolak pengajuan yang sama hampir bersamaan.
- Target: satu keputusan final; pihak kedua 409; kuota hanya berubah jika
  keputusan yang menang adalah menyetujui.
- Status: belum diimplementasikan dan belum diuji.

### E-07 — Dua penyetuju memutuskan pengajuan yang sama bersamaan (baru)

Kondisi:

- Pengajuan M1 berstatus diajukan kepada Dosen A.
- Dosen A dan Kaprodi sama-sama mengirim keputusan untuk pengajuan M1 hampir
  bersamaan.
- Kombinasi yang diuji: setujui–setujui, setujui–tolak, tolak–setujui, dan
  tolak–tolak.

Mekanisme yang dirancang:

1. Kedua request melewati autentikasi dan otorisasi.
2. Jalur **setujui** mengunci baris dosen lebih dahulu, lalu baris pengajuan.
   Jalur **tolak** hanya mengunci baris pengajuan (tidak mengubah kuota).
3. Untuk kombinasi setujui–setujui, kunci dosen menyerialkan kedua request.
4. Untuk kombinasi campuran, pemenang adalah request yang lebih dahulu
   memperoleh kunci pengajuan.
   - Jika tolak menang, setujui menunggu kunci pengajuan sambil memegang kunci
     dosen. Tidak ada siklus kunci karena jalur tolak tidak pernah meminta
     kunci dosen.
   - Jika setujui menang, tolak menunggu kunci pengajuan sampai setujui commit.
5. Pihak yang menang memeriksa status setelah kunci pengajuan diperoleh dan
   menyelesaikan keputusan.
6. Pihak yang kalah mendapat kunci setelah commit, membaca ulang status yang
   sudah final, lalu menerima 409. Jalur setujui yang kalah tidak menjalankan
   update `terisi` karena pemeriksaan status dilakukan lebih dahulu.

Hasil yang wajib:

| Kombinasi | Hasil |
|---|---|
| Setujui–setujui | Satu berhasil; satu 409; `terisi` bertambah 1; satu pembimbing. |
| Setujui–tolak | Pemenang kunci pengajuan menang; yang kedua 409; `terisi` +1 hanya jika pemenang menyetujui. |
| Tolak–setujui | Pemenang kunci pengajuan menang; yang kedua 409; `terisi` +1 hanya jika pemenang menyetujui. |
| Tolak–tolak | Satu alasan tersimpan; yang kedua 409; kuota tidak berubah. |

Jaminan:

- Tidak ada dua keputusan final untuk satu pengajuan.
- `diputuskan_oleh` mencatat aktor yang menang.
- `terisi` berubah paling banyak satu kali.
- Tidak ada pembimbing ganda untuk satu pengajuan.
- Pihak yang kalah menerima pesan 409 yang jelas, bukan 500.

Status: **belum diimplementasikan dan belum diuji.** Skenario ini harus
ditambahkan ke test Tahap 6 bersama E-01.

### E-02, E-04, E-05 — Skenario pendukung

- E-02: dua pengajuan bersamaan untuk mahasiswa yang sama; unique pengajuan
  aktif harus menolak salah satunya dengan 409.
- E-04: kegagalan di tengah transaksi; `terisi`, status, dan pembimbing harus
  kembali seperti semula.
- E-05: kuota sudah penuh; persetujuan harus 409, sedangkan pengajuan tetap
  boleh tersimpan sebagai diajukan.

---

## 9. Keamanan, Kinerja, dan Observability

Keamanan:

- Token acak dengan masa berlaku, disimpan sebagai hash, dan dicabut saat logout.
- `helmet` untuk header keamanan; CORS hanya untuk origin klien.
- Semua query memakai parameter (`execute` dengan `?`), tanpa menyambung string.
- Policy untuk setiap resource; peran diperiksa di server.
- Rate limit pada endpoint login, pengajuan, dan keputusan.
- Validasi input dengan Zod; hanya kolom yang diizinkan yang ditulis.
- Dokumen proposal disimpan di storage privat dan diakses melalui otorisasi.
- Password, token, `DB_PASSWORD`, dan isi `.env` tidak masuk log atau respons.

Kinerja:

- Indeks pada kolom yang dipakai filter dan kunci: primary key, unique
  pengajuan aktif, `(mahasiswa_id, status)`, `(dosen_id, status)`.
- Pagination untuk daftar pengajuan, dosen, dan pembimbing.
- Transaksi pendek; tidak ada proses file atau email di dalam transaksi.
- Lock timeout dan deadlock ditangani sebagai konflik, bukan kegagalan server.

Observability:

- Request id pada setiap respons error.
- Log keputusan: aktor, pengajuan, hasil, dan alasan tanpa data sensitif.
- Metrik jumlah 409 per kode untuk melihat konflik kuota.
- Audit memakai `diputuskan_oleh`, `diputuskan_pada`, `alasan_penolakan`,
  `alasan_pembatalan`, `dibatalkan_oleh`, `dibatalkan_pada`, dan `selesai_pada`
  pada pembimbing.

---

## 10. Rencana Implementasi

| Tahap | Pekerjaan | Status |
|---|---|---|
| 2.1 | Dokumen arsitektur 3-tier | Selesai (dokumen ini). |
| 2.2 | ERD dan constraint pada dokumen | Selesai (dokumen ini). |
| 2.3 | `RULES.md`: standar kode dan ACID | Selesai (`RULES.md`). |
| 2.4 | Strategi kuota tertulis di `RULES.md` | Selesai (`RULES.md` bagian 2). |
| 3.1 | Branch Git baru sebelum perubahan | Selesai (branch `tahap4-backend`). |
| 3.2 | Scaffold `server/` (Express, TypeScript, mysql2, Zod, bcrypt, Vitest) | Selesai (`server/`). |
| 3.3 | `.env.example` dan database `gradpath`/`gradpath_test` | Selesai (diverifikasi pada MySQL 8.0.30 lokal). |
| 4.1 | Migrasi SQL dan `api_tokens` | Belum. |
| 4.3 | Implementasi transaksi persetujuan | Belum. |
| 4.4 | Endpoint REST API | Belum. |
| 4.5 | Penanganan error 409/403/422 | Belum. |
| 4.6 | Autentikasi dan otorisasi | Belum. |
| 5 | Klien | Belum. |
| 6.1 | Uji konkurensi E-01 | Belum. |
| 6.2 | Edge case termasuk E-07 | Belum. |
| 6.5 | test otomatis yang dapat dijalankan ulang | Belum. |

---

## 11. Risiko dan Keputusan Terbuka

1. **Alasan pembatalan**: sudah diputuskan memakai kolom `alasan_pembatalan`,
   `dibatalkan_oleh`, dan `dibatalkan_pada`. Risikonya kini hanya pada
   penerapan migrasi Tahap 4.1; sampai migrasi dijalankan, kolom belum ada di
   database.
2. **Riwayat kuota**: belum ada tabel audit perubahan kuota. Saat ini hanya
   nilai akhir yang tersimpan.
3. **Retry otomatis**: hanya untuk deadlock 1213, dengan batas percobaan dan
   pengulangan seluruh transaksi. Konflik bisnis 409 tidak di-retry otomatis.
   Klien diminta memuat ulang status.
4. **Idempotency key**: belum ada. Perlindungan sementara berasal dari status
   final dan unique constraint.
5. **Lock timeout**: `innodb_lock_wait_timeout` dan respons 409
   `KONFLIK_SEMENTARA` ditetapkan pada `RULES.md`.
6. **Kesesuaian database**: constraint dan generated column bergantung pada
   MySQL 8; test tidak boleh memakai SQLite.
7. **Konkurensi belum terbukti**: E-01 dan E-07 baru rancangan. Masalah utama
   belum selesai sampai test otomatis lulus.

---

## 12. Pernyataan Status

Dokumen ini adalah rancangan. Scaffold `server/` sudah ada, tetapi skema, endpoint, service transaksi, integrasi klien,
dan test konkurensi **belum diimplementasikan**. Hasil uji dari implementasi lain tidak berlaku di sini. Karena itu:

- Arsitektur ini **tidak** membuktikan bahwa kuota aman terhadap request
  bersamaan.
- E-01 dan E-07 **belum lulus**.
- Masalah konkurensi **belum selesai** dan tidak boleh dinyatakan selesai
  sampai pengujian Tahap 6 berhasil.
