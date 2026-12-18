# nexoffice

Kantor harness isometrik lokal dengan inti **Rust**: satu binary, tanpa Node.
Karyawan agent dengan otak, skill, alat MCP, delegasi, memori, dan izin yang
diatur pemiliknya — di kantor pixel-art yang bisa kamu masuki.

nexoffice adalah versi Rust dari
[mexoffice](https://github.com/duero003/mexoffice) (repo lama dibekukan di
v0.3.15). UI kantornya sama persis — canvas isometrik, karakter, interior
360, chat clean, menu Kantor / Chat / Tim / Kerja / Alat — tetapi servernya
ditulis ulang dalam Rust dan UI-nya tertanam di binary.

[English version](README.en.md)

## Menjalankan

Dari binary (kalau kamu dapat file `nexoffice` / `nexoffice.exe`):

```sh
./nexoffice
```

Lalu buka <http://127.0.0.1:4173>. Tidak perlu Node, tidak perlu install
apa pun. Data tinggal di folder `data/` di tempat kamu menjalankannya.

Dari source, butuh [Rust](https://rustup.rs):

```sh
cargo build --release
./target/release/nexoffice
```

Atau langsung `cargo run --release`. `PORT`, `HOST`, dan
`NEXOFFICE_DATA_DIR` bisa diganti lewat environment variable atau file
`.env` (lihat `.env.example`).

### Windows tanpa Visual Studio (toolchain GNU)

Tidak perlu Visual Studio yang beberapa GB itu, dan tidak perlu memasang
MinGW, gcc, atau dlltool. Sejak v0.1.2 binary Windows tidak membawa stack
TLS apa pun: HTTPS lewat `curl.exe` bawaan Windows sendiri (System32, ada
sejak Windows 10 1803 dan di semua Windows 11), HTTP lokal tetap langsung.
Dua versi sebelumnya gagal persis di profil minimal ini — v0.1.0 dengan
`failed to find tool "gcc.exe"` karena ring/rustls butuh compiler C,
v0.1.1 dengan `error calling dlltool 'dlltool.exe'` karena binding
Schannel (raw-dylib) butuh dlltool MinGW. Linker finalnya dari komponen
rust-mingw bawaan rustup, yang ikut juga di profil minimal, jadi tidak ada
yang dipasang sendiri.

1. Unduh `rustup-init.exe` dari [rustup.rs](https://rustup.rs). Kalau
   SmartScreen memperingatkan, klik **More info** lalu **Run anyway** —
   asal file-nya dari rustup.rs.
2. Di pertanyaan prasyarat Visual C++, pilih
   **3) Don't install the prerequisites**, lalu lanjut pilihan default.
3. Buka terminal baru, pasang dan jadikan GNU toolchain bawaan:

   ```powershell
   rustup toolchain install stable-x86_64-pc-windows-gnu
   rustup default stable-x86_64-pc-windows-gnu
   ```

4. Ambil dan jalankan nexoffice:

   ```powershell
   git clone https://github.com/duero003/nexoffice
   cd nexoffice
   cargo run --release
   ```

Build pertama mengunduh crate dan agak lama, sekali saja. Setelah itu
tinggal `cargo run --release` lagi, atau langsung
`target\release\nexoffice.exe`. Buka <http://127.0.0.1:4173>.

Kalau sebelumnya pernah gagal build v0.1.0 atau v0.1.1, cukup `git pull`
lalu `cargo run --release` lagi; tidak perlu menghapus apa pun. Kalau yang
hilang justru linker-nya, jalankan lagi
`rustup toolchain install stable-x86_64-pc-windows-gnu` — komponen
linker-nya bawaan rustup.

Jalur curl-nya aman-amanan: tanpa shell, URL dan kunci masuk lewat config
di stdin (tidak jadi argumen proses, jadi tidak kelihatan di daftar
proses), `.curlrc` tidak dibaca, verifikasi sertifikat menyala, HTTPS
tidak boleh dialihkan turun ke HTTP, pengalihan pindah origin membuang
header kunci, dan body lewat berkas sementara per-pengguna yang langsung
dihapus. Kalau `curl.exe` tidak ketemu, HTTPS berhenti dengan pesan jelas
— kuncinya tidak dikirim lewat program lain.

Pertama kali kantornya kosong. Tambah karyawan dari pustaka karakter
(robot + 7 karakter, tanpa jobdesk bawaan) atau upload gambarmu sendiri,
beri nama dan jobdesk-nya sendiri, maksimal 8 karyawan. Atur otaknya di
menu Alat → Harness, tes koneksi, lalu mulai chat atau kasih tugas.

Pindahan dari mexoffice: salin folder `data/` mexoffice ke samping binary
nexoffice. Format `office.json` dan `config.json`-nya sama, dan ini sudah
diuji (karyawan, memori, dan catatan mexoffice terbaca di nexoffice).

## Yang ada di v0.1.3

v0.1.3 membetulkan lag di awal. Di laptop Windows pemiliknya v0.1.2 sudah
ringan dan grafik Tajam tidak berkedip lagi, tetapi gerakan pertama masih
patah karena semua pekerjaan pembuka menumpuk di frame-frame awal: satu
bundle JavaScript membawa kantor, interior 360, dan dua sheet sprite
sekaligus; kantor menunggu seluruh riwayat chat dan rapat sebelum tampil;
lalu frame pertama membakar denah dalam dua tile raksasa dan frame-frame
berikutnya menggambar ulang kantor sambil membakar furnitur.

Sekarang kantor tampil dulu, sisanya menyusul di belakang:

- **Frame pertama digambar live dan utuh**, hanya wilayah yang terlihat,
  tanpa bake apa pun di dalamnya. Denah di-bake sesudahnya sebagai grid
  sel kecil dan furnitur statis per potong, dalam irisan idle yang
  diizinkan browser, yang terlihat dan terdekat kamera dulu. Skala bake
  tidak berubah: Tajam tetap 2, DPR dan FPS Tajam tetap, detail denah
  tetap. Selama bake yang terlihat belum selesai, kantor yang tidak
  berubah tidak digambar ulang; gerakan, seretan, dan zoom tetap
  menggambar seketika, live di bagian yang belum ter-bake.
- **Interior 360 dan sheet sprite chunk sendiri.** Interior hanya diambil
  saat ruangan difokuskan atau dibuka. Sheet berdiri dimuat dan didekode
  async sejajar data boot; kalau belum sampai saat frame pertama,
  karakter digambar kode sebentar lalu diganti sprite aslinya. Sheet
  berjalan menyusul di waktu idle.
- **Data boot ringan.** Frame pertama hanya butuh profil, karyawan,
  catatan, tugas aktif, kartu izin, dan status harness. Riwayat chat,
  berkas, rapat lama, skill, dan server MCP diambil di waktu idle setelah
  kantor tampil, atau seketika saat panel yang membutuhkannya dibuka.
  Polling baru jalan setelah data penuh tiba, dan salinan data yang isinya
  sama tidak lagi memicu gambar ulang. Server juga berhenti mengkloning
  seluruh `office.json` sekali per karyawan hanya untuk status chat.
- **Cache aset.** Chunk ber-hash di-cache browser selamanya karena build
  baru memberi nama baru; halaman, entry, dan stylesheet revalidasi lewat
  ETag dan menjawab 304 kalau tidak berubah.

Terukur di VM Linux yang sama, sebelum dan sesudah, dengan harness yang
sama. Ini bukan angka laptop: canvas harness-nya no-op, jadi yang terukur
kerja JavaScript dan jumlah panggilan canvas, bukan raster GPU, decode
WebP asli, layout React, atau paint browser. CPU VM-nya juga berbagi,
jadi milidetiknya berisik; byte, piksel, dan jumlah panggilannya tidak.

| Pembuka | v0.1.2 | v0.1.3 |
|---|---|---|
| JavaScript jalur frame pertama | 1.179.480 byte | 662.995 byte |
| Compile JS itu di V8 (median 15x) | 25,7 ms | 18,8 ms |
| Data sebelum kantor tampil, kantor uji 8 karyawan, 600 pesan, 120 tugas, 30 rapat | 671.251 byte, 58,7 ms | 30.213 byte, 3,6 ms |
| Data penuh kantor uji yang sama | 58,7 ms | 22,0 ms |
| Frame pertama Tajam, canvas baru | 26,4 juta piksel | 1,64 juta piksel |
| Frame pertama, panggilan canvas | 67.103 | 57.137 |
| 30 frame pertama, kerja JS frame (median 5 run) | 303,1 ms | 39,5 ms |
| 30 frame pertama, panggilan canvas | 417.381 | 60.724 |
| Frame yang benar-benar menggambar di 30 frame pertama | 16 | 2 |
| Render tenang sesudah warmup, panggilan canvas | 3.577 | 3.587 |

Frame pertama tetap menggambar kantor yang terlihat secara live, jadi ia
tidak gratis; yang pindah adalah bake denah dan furnitur, riwayat, dan
chunk yang belum dibutuhkan. Bake idle-nya sekitar 25 irisan pada kantor
uji itu, satu sel denah atau furnitur sampai anggaran 8 ms per irisan.
Apakah lag-nya benar-benar hilang di laptop Windows pemiliknya masih
pembuktian terakhirnya; v0.1.3 belum dijalankan di sana.

v0.1.2 sebelumnya satu perbaikan saja: build Windows GNU minimal tidak
butuh gcc, dlltool, MinGW, atau Visual Studio, karena
Schannel/native-tls dibuang dan HTTPS Windows lewat `curl.exe` bawaan
Windows. Fitur dan data v0.1.3 sama dengan v0.1.0.

Kontrak API-nya sama dengan mexoffice v0.3.15, jadi fiturnya sama:

- **Kantor**: denah isometrik lengkap dengan sayap belakang (tempat ibadah
  universal, gym, kolam renang, taman rooftop), karakter berjalan, siklus
  siang-malam mengikuti jam asli, zoom ruangan, interior 360, visual
  Otomatis/Ringan/Tajam.
- **12 jalur otak**: OpenAI, Anthropic, Gemini, OpenRouter, custom provider
  (OpenAI- atau Anthropic-compatible), Claude Code / Codex / OpenCode CLI
  lokal, Hermes Agent, OpenClaw, OpenBot, dan adapter generik. Harness
  utama kantor, bisa diganti per karyawan. Kunci disimpan lokal di
  `data/config.json` dan tidak pernah kembali ke browser. Indikator
  Terhubung / Belum dites / Belum diatur / Gagal hanya dari tes atau
  panggilan nyata untuk konfigurasi persis itu.
- **Chat**: langsung, grup, dan grup ruangan; @mention wajib menjawab,
  penyahut relevan dibatasi jumlah dan cooldown-nya, karyawan tidak
  mengobrol sesama mereka tanpa pemilik. Berkas, gambar, voice note dengan
  transkripsi lokal pilihanmu, kutipan balasan, centang dibaca yang jujur,
  tugas dari chat, notifikasi.
- **Kerja**: papan tugas dengan antrean per karyawan, alat berkas dan
  terminal di folder kerja, rapat tim dengan notulen dan tindak lanjut,
  delegasi antar karyawan dengan batas kedalaman 2, maksimal 4 sub-tugas
  per tugas, 12 per pohon, tanpa lingkaran dan tanpa saling menunggu.
- **Izin**: tanya semua / tanya yang berbahaya / bebas, per kantor atau per
  karyawan. Aksi kritis — hapus file, perintah merusak, keluar folder
  kerja, kirim data ke luar, install, push, mengeluarkan biaya — **selalu**
  minta izin dan tidak bisa dimatikan, termasuk di sub-tugas delegasi.
- **Skill & MCP**: skill contoh dan skill sendiri per karyawan; server MCP
  manual (stdio dan HTTP) plus katalog 22 preset resmi. Token tinggal di
  config lokal, alat berbahaya tetap berhenti di kartu izin, preset yang
  hanya menerima OAuth (Slack) tidak pernah pura-pura tersambung.
- **Memori**: memori kantor, per karyawan, dan per grup, semuanya bisa
  dilihat dan diedit pemilik.

## Perbandingan jujur dengan mexoffice

Diukur di mesin yang sama (Linux x86_64, 2026-12-18):

| | mexoffice v0.3.15 (Node) | nexoffice v0.1.3 (Rust) |
|---|---|---|
| Yang dijalankan pengguna | Node ≥18 + folder 3,2 MB | satu binary 4,83 MB |
| Runtime yang harus terpasang | Node (binary Node sendiri ±121 MB) | tidak ada |
| Start sampai menjawab | 105–135 ms | ±7 ms |
| UI | sama | sama (tertanam di binary) |
| Data | `data/` JSON lokal | format yang sama, bisa dipindah |
| Uji otomatis | 313 pemeriksaan | 65 pemeriksaan ujung-ke-ujung + 12 unit test |

Yang benar-benar terasa: tidak ada Node yang harus dipasang, start jauh
lebih cepat, dan satu file untuk dibagikan. Kecepatan jawaban karyawan
tetap ditentukan provider atau CLI-nya, bukan bahasa servernya — Rust
tidak membuat model menjawab lebih cepat. Grafik kantornya tetap
JavaScript di browser dengan ketajaman yang sama; sejak v0.1.3 pekerjaan
pembukanya saja yang bertahap, seperti diukur di atas.

## Belum paritas / belum terbukti

Jujur soal batas v0.1.3 ini:

- **Uji lebih sedikit.** `scripts/verify.mjs` menjalankan binary salinan
  bersih dan menguji 65 pemeriksaan ujung-ke-ujung dengan mock lokal
  (provider OpenAI-compatible, Anthropic, Gemini, CLI, OpenBot, MCP stdio
  dan HTTP, preset katalog, kartu izin, delegasi, rapat, chat, restart).
  mexoffice punya 313 pemeriksaan; kasus tepi yang hanya ada di sana belum
  semuanya diuji ulang di sini.
- **Akun sungguhan belum diuji di versi Rust.** Semua jalur otak dan MCP
  teruji lewat mock lokal, bukan akun asli. Di mexoffice, OpenCode pernah
  teruji sungguhan; di sini belum ada yang sungguhan.
- **Ekstraksi PDF lebih sederhana.** Teks literal di stream PDF dibaca;
  teks heksadesimal dan kerning rumit yang ditangani versi Node belum
  semuanya. PDF hasil pindai tetap tidak dikarang isinya.
- **v0.1.3 belum dijalankan di Windows.** v0.1.2 sudah: pemiliknya
  membangun dan menjalankannya di laptop Windows dengan toolchain GNU
  minimal, grafik Tajam tidak berkedip, dan lag awal yang dia laporkan
  dari sana yang dibetulkan versi ini. Untuk v0.1.3, `cargo tree --target
  x86_64-pc-windows-gnu` tetap bersih dari ring/cc/schannel/native-tls
  dan `cargo check` target itu lolos dari Linux, tetapi binary dan
  browser laptop itu belum membuktikan lag-nya hilang. Jalur curl-nya
  diuji utuh melawan mock lokal dengan curl Linux, bukan `curl.exe`
  Windows sungguhan. macOS belum dijalankan sama sekali. Platform selain
  Windows tetap rustls, jadi build Linux/macOS masih memakai compiler C
  bawaan toolchain normalnya.
- **Server HTTP-nya kecil dan sengaja sederhana**: satu koneksi per
  permintaan, tanpa keep-alive dan tanpa body chunked. Cukup untuk browser
  lokal, bukan server umum.
- **Folder data mengikuti tempat binary dijalankan**, bukan tempat
  binary-nya berada. Jalankan dari folder kantornya, atau atur
  `NEXOFFICE_DATA_DIR`.
- Membangun ulang UI (`ui/`) tetap butuh Bun; pengguna tidak perlu, karena
  hasil build-nya sudah tertanam.

## Struktur

- `src/main.rs` — seluruh server Rust: HTTP lokal, harness, alat dan kartu
  izin, skill, MCP, antrean tugas, delegasi, rapat, chat.
- `src/mcp_catalog.json` — katalog 22 preset yang sama dengan UI.
- `src/public_assets.rs` — manifest aset UI hasil build: berkas, cache,
  dan ETag. Dihasilkan build UI, jangan diedit tangan.
- `public/` — UI hasil build, tertanam ke binary saat `cargo build`.
- `ui/` — source UI (React + canvas); `bun scripts/build.mjs` di sana
  memperbarui `public/`.
- `scripts/verify.mjs` — uji ujung-ke-ujung dengan mock lokal (Node hanya
  untuk uji ini).

## Lisensi

Boleh dipakai sendiri, tidak boleh dijual. Lihat [LICENSE](LICENSE).
