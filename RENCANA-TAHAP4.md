# RENCANA-TAHAP4.md — GradPath

Rencana eksekusi Tahap 4 (Backend) per file. Dokumen ini turunan dari
`REQUIREMENTS.md`, `ARCHITECTURE.md`, dan `RULES.md`; jika ada konflik,
ketiga dokumen itu yang menang.

| Atribut | Nilai |
|---|---|
| Versi | 1.0 |
| Tanggal | 2026-12-14 |
| Status | Rencana; kode backend belum diimplementasikan |
| Prasyarat | `server/` scaffold selesai (Tahap 3.2–3.3), MySQL 8.0.30 lokal aktif |

---

## 0. Kondisi awal yang harus diketahui

- `server/` sudah berisi Express 5, TypeScript strict, `mysql2`, Zod, `bcrypt`,
  Vitest, Supertest, `withTransaction`, `withDeadlockRetry`, request id, dan
  error handler dasar.
- Database `gradpath` dan `gradpath_test` **sudah ada** dan masih berisi tabel
  era Laravel: `users`, `dosens`, `pengajuans`, `pembimbings`, `migrations`,
  `personal_access_tokens`, dll. Data demo lama masih ada.
- Perbedaan schema lama yang wajib ditangani migrasi:
  - `users.password` (bukan `password_hash`).
  - `users.remember_token` (tidak dipakai, dibiarkan).
  - `pengajuans` belum punya `alasan_pembatalan`, `dibatalkan_oleh`,
    `dibatalkan_pada`.
  - Belum ada `api_tokens` dan `schema_migrations` versi Node.
- Karena itu **migrasi 001 harus aditif dan idempoten**, bukan `DROP TABLE`.
  `db:reset` (destruktif) hanya untuk `gradpath`/`gradpath_test` dan hanya
  dijalankan setelah pemilik data menyetujui.

---

## 1. Pohon file target Tahap 4

```text
server/
├─ scripts/
│  ├─ db-create.ts              (sudah)
│  ├─ db-check.ts               (sudah)
│  ├─ db-migrate.ts             (4.1)
│  ├─ db-reset.ts               (4.1, destruktif + guard)
│  └─ db-seed.ts                (4.4)
├─ src/
│  ├─ db/
│  │  ├─ pool.ts                (sudah)
│  │  ├─ transaction.ts         (sudah)
│  │  ├─ migrate.ts             (4.1)
│  │  ├─ migrations/
│  │  │  └─ 001_baseline.sql    (4.1)
│  │  └─ seeds/
│  │     └─ demo.ts             (4.4)
│  ├─ repositories/
│  │  ├─ UserRepository.ts      (4.6)
│  │  ├─ ApiTokenRepository.ts  (4.6)
│  │  ├─ DosenRepository.ts     (4.3/4.4)
│  │  ├─ PengajuanRepository.ts (4.3/4.4)
│  │  └─ PembimbingRepository.ts(4.3/4.4)
│  ├─ services/
│  │  ├─ AuthService.ts         (4.6)
│  │  ├─ PengajuanService.ts    (4.4b)
│  │  ├─ ApprovalService.ts     (4.3)
│  │  ├─ CancellationService.ts (4.3b/4.3c)
│  │  └─ QuotaService.ts        (4.4/4.4b)
│  ├─ policies/
│  │  ├─ PengajuanPolicy.ts     (4.6)
│  │  └─ DosenPolicy.ts         (4.6)
│  ├─ validators/
│  │  ├─ auth.schema.ts         (4.6)
│  │  ├─ pengajuan.schema.ts    (4.4b)
│  │  └─ dosen.schema.ts        (4.4)
│  ├─ middleware/
│  │  ├─ auth.ts                (4.6)
│  │  ├─ require-role.ts        (4.6)
│  │  ├─ validate.ts            (4.5)
│  │  └─ error-handler.ts       (sudah; dilengkapi 4.5)
│  ├─ controllers/
│  │  ├─ AuthController.ts      (4.6)
│  │  ├─ DosenController.ts     (4.4)
│  │  ├─ PengajuanController.ts (4.4b)
│  │  └─ PembimbingController.ts(4.4)
│  ├─ serializers/
│  │  ├─ user.ts                (4.6)
│  │  ├─ dosen.ts               (4.4)
│  │  ├─ pengajuan.ts           (4.4)
│  │  └─ pembimbing.ts          (4.4)
│  ├─ routes/
│  │  ├─ index.ts               (4.4)
│  │  ├─ auth.ts                (4.6)
│  │  ├─ dosens.ts              (4.4/4.4b)
│  │  ├─ pengajuans.ts          (4.4b)
│  │  └─ pembimbings.ts         (4.4)
│  └─ lib/pagination.ts         (4.4)
└─ tests/integration/
   ├─ helpers/db.ts             (6.5)
   ├─ helpers/server.ts         (6.5)
   ├─ helpers/naive-approval.ts (6.1; kontrol negatif, test-only)
   └─ *.test.ts                 (6.1–6.5)
```

---

## 2. Tahap 4.1 — Migrasi dan `api_tokens`

### 2.1 `src/db/migrations/001_baseline.sql`

Isi wajib (urutan tabel: `users` → `dosens` → `pengajuans` → `pembimbings` →
`api_tokens`):

1. `CREATE TABLE IF NOT EXISTS users`
   - `id BIGINT UNSIGNED PK AUTO_INCREMENT`
   - `nama VARCHAR(100) NOT NULL`
   - `email VARCHAR(150) NOT NULL UNIQUE`
   - `password_hash VARCHAR(255) NOT NULL`
   - `role ENUM('mahasiswa','dosen','kaprodi') NOT NULL`, indeks `role`
   - `email_verified_at TIMESTAMP NULL`
   - `created_at`/`updated_at` default `CURRENT_TIMESTAMP`
2. `dosens`
   - `user_id` unik, `nidn` unik, `kuota TINYINT UNSIGNED NOT NULL DEFAULT 5`,
     `terisi TINYINT UNSIGNED NOT NULL DEFAULT 0`
   - FK `user_id` → `users(id)`
   - `CONSTRAINT chk_dosens_terisi_dalam_kuota CHECK (terisi <= kuota)`
3. `pengajuans`
   - Kolom domain + `alasan_penolakan`, `diputuskan_oleh`, `diputuskan_pada`
   - **Baru**: `alasan_pembatalan TEXT NULL`, `dibatalkan_oleh BIGINT UNSIGNED
     NULL`, `dibatalkan_pada TIMESTAMP NULL`
   - FK `mahasiswa_id`, `dosen_id`, `diputuskan_oleh`, `dibatalkan_oleh`
   - Indeks `(mahasiswa_id,status)`, `(dosen_id,status)`, `status`
4. `pembimbings`
   - `pengajuan_id` unik, `aktif TINYINT(1) NOT NULL DEFAULT 1`,
     `mulai_pada`, `selesai_pada`
   - FK `mahasiswa_id`, `dosen_id`, `pengajuan_id` (RESTRICT)
5. `api_tokens`
   - `id`, `user_id` (FK cascade), `token_hash CHAR(64) NOT NULL UNIQUE`
     (SHA-256 hex), `expires_at TIMESTAMP NOT NULL`, `last_used_at TIMESTAMP
     NULL`, `created_at`
   - Indeks `(user_id)`, `(expires_at)`
6. `schema_migrations(version VARCHAR(255) PK, applied_at TIMESTAMP)`

**Bagian penyesuaian database lama** (dijalankan sebelum/ sesudah CREATE,
memakai dynamic SQL karena MySQL 8 tidak punya `ADD COLUMN IF NOT EXISTS`):

```sql
-- Ganti users.password -> users.password_hash hanya jika perlu
SET @has_password_hash := (
  SELECT COUNT(*) FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'users'
     AND column_name = 'password_hash'
);
SET @has_password := (
  SELECT COUNT(*) FROM information_schema.columns
   WHERE table_schema = DATABASE() AND table_name = 'users'
     AND column_name = 'password'
);
SET @sql := CASE
  WHEN @has_password_hash = 0 AND @has_password = 1
  THEN 'ALTER TABLE users CHANGE COLUMN password password_hash VARCHAR(255) NOT NULL'
  ELSE 'DO 0'
END;
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
```

Pola yang sama dipakai untuk tiga kolom pembatalan pada `pengajuans`.

Aturan:

- Jangan menambah trigger bisnis.
- Jangan mengubah `CHECK`/generated column yang sudah benar.
- Generated column pengajuan:
  `CASE WHEN status IN ('diajukan','disetujui') THEN mahasiswa_id ELSE NULL END`
  disimpan `STORED` dan diberi unique index.
- Generated column pembimbing:
  `CASE WHEN aktif = 1 THEN mahasiswa_id ELSE NULL END` `STORED` + unique.
- Semua kolom status memakai enum lowercase yang sama dengan `RULES.md`.

### 2.2 `src/db/migrate.ts`

- Membaca `src/db/migrations/*.sql` terurut nama file.
- Membuat `schema_migrations` jika belum ada.
- Menjalankan file yang `version`-nya belum tercatat, lalu `INSERT` versi.
- DDL MySQL melakukan implicit commit; karena itu setiap file **wajib
  idempoten** dan runner mencatat versi hanya setelah seluruh file selesai.
- Jika gagal: lempar error, jangan catat versi, dan hentikan proses.
- CLI: `tsx src/db/migrate.ts` dan `npm run db:migrate`.

### 2.3 `scripts/db-reset.ts`

- Guard keras: hanya `gradpath` atau `gradpath_test`; tolak selain itu.
- Tidak boleh dijalankan saat `NODE_ENV=production`.
- Urutan: `DROP DATABASE` → `CREATE DATABASE utf8mb4` → jalankan migrasi →
  (opsional) seed.
- Cetak peringatan bahwa data lokal akan hilang.

### 2.4 Script npm tambahan

```json
"db:migrate": "tsx src/db/migrate.ts",
"db:reset": "tsx scripts/db-reset.ts",
"db:seed": "tsx src/db/seeds/demo.ts"
```

**Definition of done 4.1**

- `npm run db:migrate` dua kali berturut-turut berhasil tanpa error.
- `npm run db:check` melaporkan semua tabel GradPath ada.
- `SHOW CREATE TABLE` menunjukkan `CHECK (terisi <= kuota)`, generated column,
  unique pengajuan aktif, unique pembimbing aktif, dan FK pembatalan.
- Data lama di `gradpath` tidak hilang setelah migrasi aditif.

---

## 3. Tahap 4.2 — Constraint aktif

Tidak ada file baru; pekerjaan ini adalah verifikasi migrasi:

- Dua `INSERT` pengajuan aktif untuk satu mahasiswa → error 1062.
- Dua `INSERT` pembimbing aktif untuk satu mahasiswa → error 1062.
- Dua pembimbing untuk satu `pengajuan_id` → error 1062.
- `UPDATE dosens SET terisi = kuota + 1` → error 3819.
- Semua diuji pada `gradpath_test` lewat test 6.5, bukan manual permanen.

---

## 4. Tahap 4.3 — Persetujuan atomik

### 4.1 `src/repositories/PengajuanRepository.ts`

Fungsi minimal:

```ts
findById(id: number): Promise<PengajuanRow | null>            // tanpa kunci, untuk 404/otorisasi
findByIdForUpdate(conn: PoolConnection, id: number): Promise<PengajuanRow | null>
markApproved(conn, id, actorId): Promise<number>              // affectedRows
markRejected(conn, id, actorId, alasan): Promise<number>
markCancelledByMahasiswa(conn, id, actorId, alasan | null): Promise<number>
markCancelledByKaprodi(conn, id, actorId, alasan): Promise<number>
listByScope(scope, filter, page): Promise<{ rows; total }>
```

- Semua query memakai `?` dan kolom eksplisit.
- Query yang menerima `conn` **wajib** dipanggil di dalam transaksi.
- `markApproved` memakai syarat `status = 'diajukan'`; `affectedRows` 0 berarti
  409 `SUDAH_DIPUTUSKAN`.
- `markCancelledByKaprodi` mengisi `alasan_pembatalan`, `dibatalkan_oleh`,
  `dibatalkan_pada`, **tanpa** menyentuh `diputuskan_oleh`/`diputuskan_pada`.

### 4.2 `src/repositories/DosenRepository.ts`

```ts
lockById(conn, id): Promise<DosenRow | null>                  // SELECT ... FOR UPDATE
incrementTerisiIfAvailable(conn, id): Promise<number>         // terisi = terisi + 1 WHERE terisi < kuota
decrementTerisiIfPositive(conn, id): Promise<number>          // terisi = terisi - 1 WHERE terisi > 0
updateKuota(conn, id, kuota): Promise<number>
list(filter, page)
findById(id)
```

### 4.3 `src/services/ApprovalService.ts`

```ts
setujui(pengajuanId: number, actor: Actor): Promise<PengajuanDto>
```

Alur:

1. `findById` tanpa kunci → null = 404 `NOT_FOUND`.
2. `PengajuanPolicy.canDecide(actor, pengajuan)` → dosen tujuan atau Kaprodi,
   selain itu 403.
3. `withDeadlockRetry(conn => { ... })`:
   1. `lockById(conn, pengajuan.dosen_id)` — kunci 1.
   2. `findByIdForUpdate(conn, pengajuanId)` — kunci 2.
   3. Baca ulang `status` dan `dosen_id` dari hasil query terkunci.
   4. Status ≠ `diajukan` → `AppError.conflict('SUDAH_DIPUTUSKAN', ...)`.
   5. `dosen_id` berbeda dari baris dosen yang dikunci → log anomali,
      `AppError.internal()`.
   6. `incrementTerisiIfAvailable`; `affectedRows !== 1` →
      `409 KUOTA_PENUH`.
   7. `markApproved`; `affectedRows !== 1` → `409 SUDAH_DIPUTUSKAN`.
   8. `PembimbingRepository.createActive(conn, ...)`; error 1062 dipetakan
      error handler ke `KONFLIK_PEMBIMBING`/`SUDAH_DIPUTUSKAN`.
   9. Kembalikan data dari query terkunci/fresh.
4. Setelah commit: log keputusan (`actor`, `pengajuan_id`, hasil), lalu
   serializer.

Larangan yang dijaga:

- Jangan membaca `terisi` sebelum kunci.
- Jangan menghitung `terisi + 1` di JavaScript.
- Jangan memakai `pool` di dalam callback transaksi.
- Jangan retry setelah commit.

---

## 5. Tahap 4.3b — Tolak dan pembatalan mahasiswa

### 5.1 `src/services/ApprovalService.ts` (tolak)

```ts
tolak(pengajuanId: number, actor: Actor, alasan: string): Promise<PengajuanDto>
```

- Validasi `alasan` wajib (Zod, min 1, trim) → 422 sebelum transaksi.
- Policy: dosen tujuan atau Kaprodi.
- Transaksi: kunci pengajuan saja → status harus `diajukan` → `markRejected`.
- Tidak menyentuh `dosens`.

### 5.2 `src/services/CancellationService.ts`

```ts
batalkanOlehMahasiswa(pengajuanId, actor, alasan?: string): Promise<PengajuanDto>
batalkanOlehKaprodi(pengajuanId, actor, alasan: string): Promise<PengajuanDto>
```

Mahasiswa:

- Policy: pemilik dan peran `mahasiswa`.
- Kunci pengajuan → status harus `diajukan` → `markCancelledByMahasiswa`.
- Alasan opsional.

Kaprodi (4.3c):

1. Kunci dosen → pengajuan → baris `pembimbings` aktif (`FOR UPDATE`).
2. Status harus `disetujui`; jika tidak → 409 `TRANSISI_TIDAK_VALID`.
3. Nonaktifkan pembimbing (`aktif = false`, `selesai_pada = NOW()`).
4. `markCancelledByKaprodi` dengan alasan, pelaku, waktu.
5. `decrementTerisiIfPositive`; `affectedRows !== 1` → rollback + 500
   `INTERNAL_ERROR` (anomali integritas, bukan konflik bisnis).
6. Commit.

---

## 6. Tahap 4.4 — Endpoint baca dan seeder

### 6.1 `src/lib/pagination.ts`

- `page` minimal 1, `per_page` default 15, maksimum 100.
- `meta`: `current_page`, `per_page`, `total`, `last_page`.

### 6.2 Seeder `src/db/seeds/demo.ts`

- Reset data domain di `gradpath` (bukan `gradpath_test` saat test): truncate
  dengan urutan FK terbalik atau hapus per tabel.
- Membuat 1 Kaprodi, 4 Dosen (kuota 5), dan **minimal 7 Mahasiswa (M1–M7)
  untuk Dosen A**, agar fixture E-01 selalu lengkap:
  - **4 pembimbing aktif** (`terisi = 4`): M1–M4 masing-masing memiliki
    pengajuan `disetujui` kepada Dosen A beserta baris `pembimbings` aktif.
  - **3 pengajuan `diajukan`**: M5–M7 mengajukan kepada Dosen A; ketiganya
    menjadi bahan skenario E-01 (sisa 1 slot, tiga persetujuan bersamaan).
  - Tambahan riwayat di luar Dosen A: satu pengajuan ditolak dan satu
    dibatalkan, agar label status lain ikut terwakili tanpa mengubah
    `terisi` Dosen A.
- Seeder wajib menjaga konsistensi: `terisi` Dosen A = jumlah pembimbing
  aktif = 4, dan jumlah mahasiswa yang terkait Dosen A minimal 7.
- Password demo **tidak ditulis di kode**. Wajib dari env
  `SEED_DEFAULT_PASSWORD`; seeder menolak jalan jika kosong.
- Tambahkan variabel itu ke `.env.example` tanpa nilai dan ke schema env.

### 6.3 Read controller/service

| Endpoint | Repository | Aturan |
|---|---|---|
| `GET /api/me` | User | Data user login + `dosen_id` bila peran dosen. |
| `GET /api/dosens` | Dosen | Semua peran; filter `tersedia=1`; `sisa_kuota = kuota - terisi`. |
| `GET /api/dosens/{id}` | Dosen | 404 jika tidak ada. |
| `GET /api/pengajuans` | Pengajuan | Mahasiswa: miliknya; Dosen: yang ditujukan; Kaprodi: semua + filter `status`, `q`. |
| `GET /api/pengajuans/{id}` | Pengajuan | 404 lalu 403; pemilik/dosen tujuan/Kaprodi. |
| `GET /api/pembimbings` | Pembimbing | Mahasiswa: miliknya; Dosen: bimbingannya; Kaprodi: semua. |

Serializer mengembalikan `id` angka, waktu ISO 8601, dan tidak pernah
`password_hash`/`token_hash`.

### 6.4 `src/routes/index.ts`

- Memasang `/api/health` (sudah), lalu router auth, dosens, pengajuans,
  pembimbings.
- Middleware auth dipasang per router, kecuali `POST /api/login`.
- `app.ts` memanggil `apiRouter` di `/api`.

---

## 7. Tahap 4.4b — Endpoint tulis

| Endpoint | Service | Validasi | Status sukses |
|---|---|---|---|
| `POST /api/pengajuans` | `PengajuanService.create` | `judul` 1–255, `deskripsi` wajib, `dosen_id` ada, `dokumen_path` opsional | 201 |
| `POST /api/pengajuans/{id}/setujui` | `ApprovalService.setujui` | — | 200 |
| `POST /api/pengajuans/{id}/tolak` | `ApprovalService.tolak` | `alasan` wajib | 200 |
| `POST /api/pengajuans/{id}/batalkan` | `CancellationService.batalkanOlehMahasiswa` | `alasan` opsional | 200 |
| `POST /api/pengajuans/{id}/batalkan-persetujuan` | `CancellationService.batalkanOlehKaprodi` | `alasan` wajib | 200 |
| `PATCH /api/dosens/{id}/kuota` | `QuotaService.updateKuota` | `kuota` bilangan bulat 0–255; hanya Kaprodi | 200 |

`PengajuanService.create`:

- Tanpa kunci dosen.
- Cek dosen ada (404).
- Insert pengajuan status `diajukan`.
- Duplikat `pengajuans_mahasiswa_aktif_unique` (1062) → 409
  `PENGAJUAN_AKTIF_SUDAH_ADA`.
- Kuota penuh **tidak** menghalangi pembuatan (BR-04).

`QuotaService.updateKuota` (RULES.md §2.4):

1. Otorisasi: hanya Kaprodi (`DosenPolicy.canEditKuota`); peran lain 403.
2. Validasi bentuk `kuota` (bilangan bulat, tidak negatif) sebelum transaksi
   → 422 jika gagal.
3. Buka transaksi (`withTransaction`) dan **kunci baris dosen** dengan
   `lockById` (`SELECT ... FOR UPDATE`) → 404 jika dosen tidak ada.
4. Baca ulang `terisi` **setelah** kunci diperoleh; jangan memakai nilai yang
   dibaca sebelum transaksi.
5. Jika `kuota` baru **lebih kecil dari `terisi`** → rollback dan 409
   `KUOTA_DI_BAWAH_TERISI`, sertakan nilai `terisi` saat ini.
6. `updateKuota` tanpa syarat tambahan (nilai sudah aman karena baris terkunci),
   `affectedRows` harus 1, lalu commit.
7. Jangan mengunci pengajuan/pembimbing dan jangan menghitung kuota di
   JavaScript. Response memuat `kuota`, `terisi`, dan `sisa_kuota` terbaru.

---

## 8. Tahap 4.5 — Error middleware

Lengkapi `src/middleware/error-handler.ts`:

| Sumber | Pemetaan |
|---|---|
| `AppError` | status/code dari objek |
| Zod (`validate.ts`) | 422 `VALIDATION_ERROR` + `errors` per field |
| MySQL 1213 | retry lewat `withDeadlockRetry`; habis → 409 `KONFLIK_SEMENTARA` |
| MySQL 1205 | 409 `KONFLIK_SEMENTARA` |
| MySQL 1062 `pengajuans_mahasiswa_aktif_unique` | 409 `PENGAJUAN_AKTIF_SUDAH_ADA` |
| MySQL 1062 `pembimbings_mahasiswa_aktif_unique` | 409 `KONFLIK_PEMBIMBING` |
| MySQL 1062 `pembimbings_pengajuan_id_unique` | 409 `SUDAH_DIPUTUSKAN` |
| MySQL 3819 | 409 `KUOTA_PENUH` |
| `ER_NO_REFERENCED_ROW` (1452) | 422 untuk input dosen tidak valid |
| Lainnya | 500 `INTERNAL_ERROR`, detail hanya di log |

`src/middleware/validate.ts`:

```ts
validateBody(schema): RequestHandler
validateQuery(schema): RequestHandler
validateParams(schema): RequestHandler
```

Semua respons error memuat `code`, `message`, `request_id`, dan `errors` hanya
untuk 422.

---

## 9. Tahap 4.6 — Autentikasi, peran, dan policy

### 9.1 `src/services/AuthService.ts`

- `login(email, password)`:
  - Cari user; verifikasi `bcrypt.compare`; pesan gagal seragam
    `UNAUTHENTICATED`.
  - Token acak `randomBytes(32).toString('hex')` (64 karakter).
  - Simpan `sha256(token)` pada `api_tokens.token_hash` + `expires_at`.
  - Kembalikan token mentah hanya sekali (respons login).
- `logout(token)`: hapus baris token.
- `me(actor)`: baca user + `dosen_id`.

### 9.2 `src/middleware/auth.ts`

- Parse `Authorization: Bearer <token>`.
- Hash SHA-256, cari token yang belum kedaluwarsa, join `users`.
- Isi `res.locals.auth = { user_id, role, dosen_id }`.
- Tidak ada/invalid/kedaluwarsa → 401.
- Perbarui `last_used_at` (boleh setelah respons, jangan di dalam transaksi
  kuota).

### 9.3 `src/middleware/require-role.ts`

- `requireRole('kaprodi')`, `requireRole('dosen', 'kaprodi')`, dst.
- Gagal → 403.

### 9.4 Policy

- `PengajuanPolicy.canView(actor, row)`:
  mahasiswa pemilik, dosen tujuan, Kaprodi.
- `PengajuanPolicy.canDecide(actor, row)`:
  dosen tujuan atau Kaprodi.
- `PengajuanPolicy.canCancelAsMahasiswa(actor, row)`:
  peran mahasiswa dan pemilik.
- `DosenPolicy.canEditKuota(actor)`: Kaprodi.

### 9.5 Endpoint auth

| Endpoint | Peran | Hasil |
|---|---|---|
| `POST /api/login` | publik | 200 `{ data: { token, expires_at, user } }` |
| `POST /api/logout` | login | 204 tanpa body |
| `GET /api/me` | login | 200 data user |

Tambahan: rate limit login/pengajuan/keputusan (dependensi
`express-rate-limit` boleh ditambahkan pada tahap ini karena kebutuhan
keamanan eksplisit).

---

## 10. Tahap 6 — Rencana test otomatis (lanjutan Tahap 4)

### 10.1 `tests/integration/helpers/db.ts`

- Guard: `SELECT DATABASE()` harus `gradpath_test`, jika tidak → gagal keras.
- `resetDatabase()`: truncate semua tabel domain dengan FK checks dimatikan
  sementara, lalu reset `AUTO_INCREMENT`.
- Fixture minimum untuk E-01: kaprodi, dosen A (kuota 5, terisi 4), dosen B,
  dan **minimal 7 mahasiswa (M1–M7)**:
  - M1–M4: pengajuan `disetujui` kepada dosen A + baris `pembimbings` aktif,
    sehingga `terisi` dosen A = 4.
  - M5–M7: pengajuan `diajukan` kepada dosen A (tiga request E-01).
  - Fixture wajib memverifikasi `count(pembimbings aktif) = terisi = 4` dan
    jumlah pengajuan `diajukan` untuk dosen A = 3 sebelum test dimulai.

### 10.2 `tests/integration/helpers/server.ts`

- Untuk test konkurensi: spawn proses `tsx src/index.ts` dengan
  `PORT` acak dan `NODE_ENV=test`.
- `DB_CONNECTION_LIMIT` minimal sebesar jumlah request paralel.
- Tunggu health endpoint siap, jalankan request dengan `Promise.all`,
  lalu matikan proses.
- Jangan memakai mock atau loop sekuensial; minimal 10 pengulangan untuk
  skenario konkurensi.

### 10.3 File test dan cakupan

| File | Kasus |
|---|---|
| `auth.test.ts` | login benar/salah, logout mencabut token, token kedaluwarsa, 401 |
| `pengajuan-create.test.ts` | 201, dosen tidak ada 404, validasi 422, pengajuan aktif ganda 409 (E-02) |
| `approval.test.ts` | setujui menambah `terisi` + pembimbing, klik ganda 409, kuota penuh 409 |
| `rejection-cancel.test.ts` | tolak wajib alasan, batal mahasiswa, batal Kaprodi (`terisi` −1, pembimbing nonaktif, alasan & pelaku tersimpan, `diputuskan_oleh` tidak tertimpa) |
| `quota.test.ts` | naikkan kuota, turunkan di bawah `terisi` 409 |
| `authorization.test.ts` | E-06: lintas peran 403, resource tidak ada 404 |
| `rollback.test.ts` | E-04: paksa gagal setelah increment, assert `terisi`/status/pembimbing utuh |
| `constraint.test.ts` | 1062 pengajuan aktif, 1062 pembimbing aktif, 3819 CHECK |
| `concurrency-e01.test.ts` | sisa 1 slot, 3 persetujuan paralel → 1 sukses, 2×409, `terisi` 5, 5 pembimbing |
| `concurrency-e01-naif.test.ts` | kontrol negatif: versi naif menghasilkan > 5 pembimbing aktif; lihat §10.4 |
| `concurrency-e07.test.ts` | setujui–setujui, setujui–tolak, tolak–setujui, tolak–tolak; satu pemenang, pihak kedua 409 |
| `concurrency-cancel.test.ts` | setujui vs batal Kaprodi; tanpa deadlock permanen |

Setiap test memeriksa **respons HTTP dan state database** lewat query langsung.

### 10.4 Kontrol negatif E-01 — versi naif khusus test

Tujuan: membuktikan test E-01 benar-benar menangkap race condition, bukan lulus
karena kebetulan. Kontrol negatif sengaja memakai pola yang **dilarang**
`RULES.md` §3 dan hanya boleh ada di jalur test.

Lokasi dan isolasi:

- File: `tests/integration/helpers/naive-approval.ts` dan test
  `tests/integration/concurrency-e01-naif.test.ts`.
- Modul naif **tidak boleh diimpor** oleh apa pun di `src/`, tidak dipasang ke
  route, dan tidak diekspor dari `app.ts`/`routes/`. Tambahkan assert statis
  (mis. membaca isi `src/**/*.ts`) bahwa tidak ada import ke modul ini.
- Kontrol negatif hanya boleh dijalankan terhadap `gradpath_test` dengan guard
  `SELECT DATABASE()` yang sama.

Bentuk versi naif (dua fase eksplisit, tanpa kunci, tanpa syarat):

1. **Fase baca+hitung** `bacaDanHitungNaif(pengajuanId)`:
   - `SELECT terisi, kuota FROM dosens WHERE id = ?` (biasa, bukan `FOR UPDATE`).
   - `SELECT status FROM pengajuans WHERE id = ?`.
   - Hitung `terisi + 1` **di JavaScript**; kembalikan rencana tulis.
2. **Fase simpan** `simpanNaif(rencana)`:
   - `UPDATE dosens SET terisi = ? WHERE id = ?` **tanpa** `WHERE terisi < kuota`.
   - `UPDATE pengajuans SET status = 'disetujui' ...`.
   - `INSERT INTO pembimbings` aktif, tanpa transaksi bersama dan tanpa
     `affectedRows` check.

Urutan test:

1. Siapkan fixture §10.1 (dosen A `terisi` 4, M5–M7 `diajukan`).
2. Jalankan fase baca+hitung untuk **ketiga** pengajuan dengan `Promise.all`,
   tunggu semuanya selesai. Dengan demikian ketiganya membaca `terisi = 4`
   sebelum ada satu pun yang menulis.
3. Baru jalankan fase simpan untuk ketiganya (`Promise.all`).
4. Assert pembuktian bug:
   - jumlah pembimbing aktif dosen A **lebih besar dari 5** (harapan 7),
   - `terisi` bisa tetap 5 karena lost update, sehingga kolom `terisi` tidak
     lagi sama dengan jumlah pembimbing aktif.
5. Assert pembanding: jalankan ulang fixture yang sama pada endpoint
   `POST /api/pengajuans/{id}/setujui` (versi benar) dan pastikan hasilnya
   tepat 1 sukses, 2×409, 5 pembimbing. Ini menunjukkan perbedaan versi naif
   dan versi terkunci.

Kontrol negatif **tidak** dipakai sebagai jalur aplikasi, tidak boleh
diaktifkan lewat env/feature flag, dan tidak dijalankan terhadap database
aplikasi nyata.

---

## 11. Urutan eksekusi yang disarankan

| Langkah | Pekerjaan | Verifikasi |
|---|---|---|
| 1 | 4.1 migrasi + `db:migrate` | `db:migrate` 2×, `db:check`, `SHOW CREATE TABLE` |
| 2 | 4.2 constraint | test manual singkat di `gradpath_test` |
| 3 | 4.6 kerangka auth (repository + service + middleware) | unit/integration auth test |
| 4 | 4.3 persetujuan | `approval.test.ts` + klik ganda |
| 5 | 4.3b/4.3c tolak & batal | `rejection-cancel.test.ts` |
| 6 | 4.4/4.4b baca + tulis + seeder | `pengajuan-create.test.ts`, smoke UI nanti |
| 7 | 4.5 error middleware lengkap | `authorization.test.ts`, `constraint.test.ts` |
| 8 | 6.1–6.5 konkurensi | semua test hijau, minimal 10 ulangan |

Catatan: auth dikerjakan lebih awal daripada nomor tugasnya agar endpoint
tulis bisa diuji dengan token nyata.

---

## 12. Definition of done Tahap 4

- `npm run typecheck`, `npm run build`, dan `npm test` hijau.
- Semua endpoint pada `ARCHITECTURE.md` §4.1 tersedia, kecuali yang memang
  menjadi Tahap 5 (klien).
- 401/403/404/409/422 berasal dari kondisi nyata, bukan 500.
- Tidak ada query kuota di luar transaksi.
- `terisi` never exceeds `kuota` pada semua test, termasuk E-01 dan E-07.
- `diputuskan_oleh` tetap menyimpan penyetuju awal setelah pembatalan Kaprodi.
- Tidak ada password/token/`DB_PASSWORD` di kode, log, test, atau dokumentasi.

---

## 13. Risiko dan keputusan terbuka

1. **Data lama**: migrasi aditif mempertahankan data; `db:reset` destruktif dan
   butuh persetujuan. Jika schema lama menyimpang jauh, reset lebih aman.
2. **Password lama**: hash bcrypt Laravel kompatibel, tetapi setelah kolom
   diubah menjadi `password_hash` pastikan panjang 255 dan tidak ada hash
   yang terpotong.
3. **`user_id` dosen di token**: disimpan di `res.locals` per request; jangan
   query ulang profile dosen di dalam transaksi kuota.
4. **Rate limit**: butuh store in-memory yang cukup untuk satu proses; jangan
   menambah Redis pada versi ini.
5. **Retry 1213**: hanya membungkus transaksi, bukan seluruh request; validasi
   dan otorisasi tetap di luar retry.
6. **E-07**: jalur tolak tidak mengunci dosen; jangan “memperbaiki” dengan
   mengunci dosen di jalur tolak karena akan mengubah urutan kunci dan
   menambah risiko deadlock tanpa manfaat kuota.
