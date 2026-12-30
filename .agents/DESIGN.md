# CargoLens — Fixed Palette Bento Design Specification (`DESIGN.md`)

Dokumen ini mengunci aturan visual, tipografi, warna tetap (*Fixed Palette System*), ikon, dan tata letak responsif (Desktop & Mobile) untuk aplikasi web **CargoLens**. Semua komponen React dan viewport 3D Three.js wajib mematuhi spesifikasi ini tanpa pengecualian.

---

## 1. Arah Gaya Visual

- **Karakter**: *High-contrast industrial bento workspace* — memadukan latar krem hangat (`#F2F4EC`), permukaan kartu bersih (`#FAFBF7` / `#FFFFFF`), kartu fokus gelap (`#181A17`), dan aksen hijau olive (`#95B845`).
- **Sistem Palet Tetap**: Aplikasi menggunakan **satu palet warna tetap** tanpa fitur *Dark Mode / Light Mode toggle*.
- **Larangan Tegas**:
  - **Tanpa emoji** di seluruh antarmuka (judul, label, tombol, badge status, tooltip, pesan error, maupun log agen).
  - **Tanpa `backdrop-filter: blur(...)`** berat di atas kanvas WebGL 3D.
  - **Tanpa *card-in-card* berlebihan** — gunakan divider tipis `1px solid #E2E6D8` di dalam daftar item dan kartu fokus hanya untuk hierarki utama.
  - **Tanpa tombol *Dark/Light theme toggle*** di seluruh aplikasi.

---

## 2. Fixed Palette Tokens

| Token CSS | Hex | Kegunaan |
|---|---|---|
| `--bg-canvas` | `#F2F4EC` | Latar belakang utama aplikasi (Warm Off-White / Cream Sage) |
| `--bg-surface` | `#FAFBF7` | Permukaan kartu utama, Top Bar, Dock desktop |
| `--bg-white` | `#FFFFFF` | Permukaan baris timeline / kontrol sekunder |
| `--border` | `#E2E6D8` | Garis pemisah struktural dan border kartu halus |
| `--border-strong` | `#CBD2BC` | Border hover / fokus sekunder |
| `--surface-dark` | `#181A17` | Panggung 3D, kartu sorotan CoG, tombol utama, segmented pill aktif |
| `--surface-dark-elev` | `#242722` | Kontrol melayang di dalam panggung 3D gelap |
| `--border-dark` | `#2F332C` | Border halus di atas permukaan `#181A17` |
| `--text-primary` | `#181A17` | Teks utama di atas permukaan terang |
| `--text-secondary` | `#575F51` | Label sekunder dan deskripsi |
| `--text-muted` | `#7F8878` | Metadata minor dan placeholder |
| `--text-on-dark` | `#F4F5EE` | Teks utama di atas kartu gelap `#181A17` |
| `--text-on-dark-muted` | `#A5AD9F` | Label sekunder di atas kartu gelap `#181A17` |
| `--accent-olive` | `#95B845` | Aksen brand, KPI bento olive, tombol **Approve Plan** |
| `--accent-olive-hover` | `#84A737` | State hover aksen olive |
| `--accent-olive-dark` | `#6E8D2A` | Teks olive kontras tinggi di atas latar terang |
| `--accent-olive-tint` | `#E8F0D5` | Tint lembut untuk quick-reply / badge aman |

### Warna Status Risiko (Konsisten untuk UI 2D & Box 3D)

| Status / `risk_level` | Hex | Penggunaan |
|---|---|---|
| Safe / Optimal (`safe` / `low`) | `#8CB33E` | Badge aman, progress normal, balok 3D tanpa konflik |
| Warning (`warning` / `medium`) | `#D99B26` | CoG tidak seimbang / peringatan moderat, balok 3D berisiko sedang |
| Danger (`danger` / `high`) | `#D94F3D` | Over-payload, over-volume, data kosong (`B018`), konflik kompatibilitas, tombol **Reject** |

---

## 3. Tipografi (Google Fonts)

- **`Plus Jakarta Sans`** (`400`, `500`, `600`, `700`, `800`) — judul, wordmark, label, isi UI, narasi rekomendasi, dan angka KPI besar (`700`–`800`).
- **`JetBrains Mono`** (`400`, `500`, `600`, `font-variant-numeric: tabular-nums`) — **khusus** kode SKU (`B011`), ID skenario (`S02`), `plan_id`, dimensi, berat, koordinat `(x, y, z)`, dan waktu eksekusi (`duration_ms`).

---

## 4. Geometri & Ikonografi

- **Radius**: Kartu bento utama `20px`–`24px` (`rounded-2xl` / `rounded-3xl`), kotak ikon `12px` (`rounded-xl`), tombol/tab switcher/pemilih skenario/badge status berbentuk **pill penuh (`9999px`)**.
- **Ikon**: Gunakan eksklusif **`lucide-react`** (`strokeWidth={1.6}`–`1.8`), ditempatkan rapi di dalam kotak membulat (`rounded-xl`) atau lingkaran kecil tanpa emoji.

---

## 5. Layout Web Desktop (`>= 1024px`)

Latar aplikasi `#F2F4EC` dengan `gap: 16px` dan padding `16px`:

- **Top Bar**: Logo **CargoLens** (dengan aksen kotak olive `#95B845`), dropdown pill kontainer (`20GP` / `40GP` / `40HC`), ringkasan dimensi & kapasitas, `plan_id` mono, dan *status pill*. Tanpa toggle tema.
- **Grid Bento 3 Kolom**:
  1. **Kiri (~26%, `Cargo Input`)**: Segmented pill `S01`–`S05` (aktif `#181A17` teks `#F4F5EE`), *Live Summary Bar* berat & volume pra-analisis, tombol **Upload JSON/CSV** dan **Add Item**, daftar item bersih dengan divider tipis, serta footer 1 baris berisi tombol gelap `#181A17` **Analyze & Optimize** + tombol pill **Agent Chat**.
  2. **Tengah (~46%, `3D Stage & Action Dock`)**: Panggung 3D `#181A17` (`rounded-3xl`) lengkap dengan lantai grid tipis, penanda **FRONT** dan **DOOR**, garis tepi tiap balok kargo, marker **CoG**, legenda, dan floating pill kamera (`Reset`, `Side`, `Top`). Di bawah panggung terdapat **Action Dock** dengan 3 tombol pill: **Approve Plan** (solid olive `#95B845`), **Override / Adjust** (putih border `#181A17`), dan **Reject** (outline `#D94F3D`).
  3. **Kanan (~28%, `Bento Metrics & Agent Trace`)**: Segmented pill tab (`Risk & Metrics` | `Agent Trace`).
     - **Risk & Metrics**: 3 kartu bento olive (`Placed`, `Volume %`, `Payload %`), kartu sorotan gelap `#181A17` untuk CoG (koordinat 3D + rasio **Front/Rear** & **Left/Right**) & rekomendasi AI, serta daftar temuan risiko rapi.
     - **Agent Trace**: baris timeline kontras tinggi (`#FFFFFF` dan `#181A17` untuk langkah sorotan/akhir) dengan status pill olive/amber/merah.

---

## 6. Layout Web Mobile (`< 1024px`)

- **Top Bar Ringkas**: Logo **CargoLens**, pemilih kontainer (`20GP`/`40GP`/`40HC`), dan badge status.
- **3D Stage Responsif**: Panggung `#181A17` (`rounded-2xl`) tinggi ~`36vh`, mendukung *OrbitControls* sentuhan (1 jari putar, 2 jari zoom/pan).
- **Segmented Pill Navigation**: 4 tab horizontal bersih (`Cargo` | `Metrics` | `Agent Trace` | `Chat`).
- **Sticky Bottom Action Bar**: Bar gelap `#181A17` tetap di bawah layar untuk tombol **Analyze & Optimize** (saat draft) atau **Approve Plan / Override / Reject** (saat hasil siap).

---

## 7. Chat-First Intake Overlay

- **Mode Awal (Centered)**: Kartu `#FAFBF7` (`rounded-3xl`, border tegas `1.5px solid #181A17`) di atas latar `#F2F4EC`, tombol *quick-reply* pill (`#E8F0D5` / hover `#181A17`), dan opsi **Lewati ke Kanvas 3D**.
- **Mode Aktif Desktop**: Panel/drawer rapi yang meluncur di sisi kiri tanpa menimpa tombol **Analyze & Optimize**.
- **Mode Mobile**: Tertanam langsung di tab `Chat` sehingga tidak menghalangi panggung 3D maupun sticky bottom bar.
