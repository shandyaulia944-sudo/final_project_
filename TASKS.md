# TASKS.md — Sistem Kuota & Bimbingan Tugas Akhir

Papan tugas untuk memandu eksekusi AI. Kerjakan **satu tugas per prompt**, urut dari atas.

## Aturan kerja (wajib dibaca AI sebelum setiap tugas)

1. Baca `REQUIREMENTS.md`, `ARCHITECTURE.md`, dan `RULES.md` di root repo sebelum menulis kode.
2. Kerjakan hanya tugas yang diminta. Jangan mengubah file di luar cakupan tugas.
3. Kuota dosen **tidak boleh** dicek di sisi klien saja. Validasi final wajib di server dan database.
4. Setiap operasi yang mengubah kuota harus berada dalam **satu transaksi** dan tahan terhadap permintaan bersamaan (race condition).
5. Jangan memasukkan password, `DB_PASSWORD`, atau isi `.env` ke kode maupun `prompt.txt`.
6. Setelah tugas selesai, jelaskan apa yang diubah dan cara mengujinya.

Status: `[ ]` belum, `[~]` sedang dikerjakan, `[x]` selesai, `[-]` tidak berlaku.

---

## Tahap 1 — Perencanaan (Hari 1)

- [ ] 1.1 Buat `prompt.txt` di root repo (format: tanggal, tujuan, prompt, hasil).
- [x] 1.2 Tentukan aktor: Mahasiswa, Dosen, Kaprodi.
- [x] 1.3 Tentukan aturan bisnis: kuota awal 5 per dosen (dapat diubah Kaprodi, tidak boleh lebih kecil dari terisi), satu mahasiswa hanya satu pengajuan aktif dan satu pembimbing aktif, status pengajuan (diajukan, disetujui, ditolak, dibatalkan).
- [x] 1.4 Tulis `REQUIREMENTS.md` (fitur, aturan bisnis, skenario normal dan skenario ekstrem).

## Tahap 2 — Perancangan (Hari 1–2)

- [x] 2.1 Tulis `ARCHITECTURE.md`: struktur 3-tier (klien, REST API, database) dan alur data.
- [x] 2.2 Rancang ERD: pengguna, dosen (kolom `kuota`, `terisi`), pengajuan bimbingan.
- [x] 2.3 Tulis `RULES.md`: standar kode, penamaan, dan aturan ACID (transaksi + penguncian baris).
- [x] 2.4 Putuskan strategi kuota: update atomik bersyarat atau `SELECT ... FOR UPDATE`, ditambah constraint database.

## Tahap 3 — Persiapan proyek Node.js (Hari 2)

- [x] 3.1 Buat branch Git baru sebelum mengubah apa pun (`tahap4-backend`).
- [x] 3.2 Siapkan folder `server/` (Express, TypeScript, `mysql2`, Zod, `bcrypt`, Vitest, Supertest) dan pertahankan `client/` (React + Vite).
- [x] 3.3 Buat `.env.example` (tanpa nilai rahasia), database `gradpath` dan `gradpath_test` di MySQL 8.0.16+.

Catatan Tahap 3: `client/` belum ada di repo ini; scaffold React + Vite dikerjakan pada Tahap 5. Database `gradpath` dan `gradpath_test` sudah ada dan masih berisi tabel lama era Laravel; migrasi Tahap 4.1 harus aditif/idempoten dan tidak menimpa data tanpa persetujuan.

## Tahap 4 — Backend (Hari 2–4)

Rencana detail per file dan urutan eksekusi: `RENCANA-TAHAP4.md`.

- [ ] 4.1 Migrasi SQL: `users`, `dosens`, `pengajuans` (termasuk `alasan_pembatalan`, `dibatalkan_oleh`, `dibatalkan_pada`), `pembimbings`, `api_tokens`; `CHECK (terisi <= kuota)`.
- [ ] 4.2 Generated column + unique index untuk satu pengajuan aktif dan satu pembimbing aktif.
- [ ] 4.3 Persetujuan dalam satu transaksi (`withTransaction`, kunci dosen lalu pengajuan, update atomik, cek `affectedRows`).
- [ ] 4.3b Tolak dan batalkan oleh mahasiswa (kuota tidak berubah).
- [ ] 4.3c Pembatalan oleh Kaprodi (`terisi` -1, pembimbing nonaktif).
- [ ] 4.4 Endpoint baca + seeder demo.
- [ ] 4.4b Endpoint tulis: ajukan, setujui, tolak, batalkan, dan ubah kuota (`PATCH /api/dosens/{id}/kuota`, Kaprodi; transaksi + kunci baris dosen, 409 `KUOTA_DI_BAWAH_TERISI` jika kuota baru di bawah `terisi`).
- [ ] 4.5 Error middleware: 401/403/404/409/422.
- [ ] 4.6 Login/logout/me, middleware peran, dan policy.

## Tahap 5 — Klien (Hari 4–5)

- [ ] 5.1 Sambungkan halaman mahasiswa ke API Node.js.
- [ ] 5.2 Sambungkan halaman dosen/Kaprodi.
- [ ] 5.3 Pesan ramah saat kuota penuh, tanpa halaman macet.
- [ ] 5.4 Pastikan semua akses data lewat `client/src/services/api.ts`; cek bentuk JSON dan proxy Vite.

## Tahap 6 — Pengujian (Hari 5–6)

- [ ] 6.1 Uji konkurensi: kuota 5, terisi 4, 3 persetujuan bersamaan = 1 sukses, 2 ditolak. Wajib kontrol negatif.
- [ ] 6.1b Uji E-07: dosen dan Kaprodi memutuskan pengajuan yang sama bersamaan.
- [ ] 6.1c Uji persetujuan bersamaan dengan pembatalan (risiko deadlock).
- [ ] 6.2 Edge case: klik ganda, sudah punya pembimbing, dosen tidak ada, kuota penuh sejak awal.
- [ ] 6.3 Uji rollback di tengah transaksi.
- [ ] 6.4 Uji otorisasi antarperan.
- [ ] 6.5 Test otomatis untuk 6.1–6.4 dan constraint database.

## Tahap 7 — Dokumentasi & Presentasi (Hari 6–7)

- [ ] 7.1 Perbarui `README.md` (instal, jalankan, uji) untuk Node.js.
- [ ] 7.2 Pastikan `REQUIREMENTS.md`, `ARCHITECTURE.md`, `RULES.md`, `TASKS.md`, `prompt.txt` ada di root.
- [ ] 7.3 Skenario demo edge case.
- [ ] 7.4 Perbarui laporan UAS berdasarkan isi repo yang baru.
- [ ] 7.5 Perbaikan akhir dan latihan presentasi.
