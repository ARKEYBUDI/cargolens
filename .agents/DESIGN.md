# CargoLens — Design Specification (`DESIGN.md`)

Dokumen ini mengunci aturan visual, tipografi, warna, ikon, dan tata letak untuk aplikasi web **CargoLens**. Semua komponen frontend React dan scene Three.js wajib mematuhi spesifikasi ini tanpa pengecualian.

---

## 1. Arah Gaya Visual

- **Karakter**: *Industrial technical dashboard* — bersih, presisi, padat data (*data-dense*), tenang, dan fungsional layaknya perangkat lunak rekayasa logistik dan inspeksi kontainer.
- **Larangan Tegas**:
  - **Tanpa emoji** di seluruh antarmuka (judul, label, tombol, badge status, tooltip, pesan error, maupun log agen).
  - **Tanpa warna neon mencolok**, efek *glow*, gradien ungu/biru dekoratif, atau bayangan kabur berlebih.
  - **Tanpa latar belakang putih polos (`#FFFFFF`) yang menyilaukan** sebagai kanvas utama aplikasi.
  - Gunakan garis border tipis `1px solid` sebagai pemisah struktural alih-alih kartu melayang dengan shadow tebal.

---

## 2. Palet Warna & CSS Custom Properties

Tema default adalah **Dark Mode**. **Soft Light Mode** tersedia sebagai opsi melalui toggle tema di Top Bar.

### Dark Mode (Default — `data-theme="dark"`)

| Token | Hex | Kegunaan |
|---|---|---|
| `--bg-canvas` | `#111315` | Latar belakang utama aplikasi |
| `--bg-viewport` | `#0D0F11` | Latar belakang viewport 3D Three.js |
| `--bg-panel` | `#181B1E` | Latar panel kiri, panel kanan, top bar, action bar |
| `--bg-elevated` | `#202428` | Input, tab aktif, baris hover, kartu ringkas |
| `--border` | `#2A2E33` | Border struktural dan divider `1px` |
| `--border-strong` | `#3A4047` | Border saat hover atau fokus halus |
| `--text-primary` | `#E6E8EB` | Teks utama, nilai metrik, judul |
| `--text-secondary` | `#9BA3AB` | Label sekunder, deskripsi, header tabel |
| `--text-muted` | `#636C75` | Placeholder, teks non-aktif, metadata minor |
| `--accent-safe` | `#4E9F72` | Aksen utama, tombol aksi positif, status aman |

### Soft Light Mode (Opsional — `data-theme="light"`)

| Token | Hex | Kegunaan |
|---|---|---|
| `--bg-canvas` | `#F4F5F3` | Latar belakang utama aplikasi (bukan putih polos) |
| `--bg-viewport` | `#E9ECE8` | Latar belakang viewport 3D Three.js |
| `--bg-panel` | `#FFFFFF` | Permukaan panel kiri, panel kanan, top bar, action bar |
| `--bg-elevated` | `#ECEEEB` | Input, tab aktif, baris hover, kartu ringkas |
| `--border` | `#D9DDD8` | Border struktural dan divider `1px` |
| `--border-strong` | `#BFC5BD` | Border saat hover atau fokus halus |
| `--text-primary` | `#1F2421` | Teks utama, nilai metrik, judul |
| `--text-secondary` | `#555E58` | Label sekunder, deskripsi, header tabel |
| `--text-muted` | `#818A84` | Placeholder, teks non-aktif, metadata minor |
| `--accent-safe` | `#4E9F72` | Aksen utama, tombol aksi positif, status aman |

### Warna Status Risiko (Konsisten untuk UI 2D & Box 3D)

| Status / `risk_level` | Hex | Penggunaan |
|---|---|---|
| Aman (`safe` / `low`) | `#4E9F72` | Badge aman, progress normal, box 3D tanpa konflik, tombol **Approve** |
| Peringatan (`warning` / `medium`) | `#D4A344` | Peringatan kapasitas/CoG moderat, box 3D berisiko sedang |
| Bahaya (`danger` / `high`) | `#C8554E` | Over-payload, over-volume, konflik rapuh/kompatibilitas, box 3D berisiko tinggi, tombol **Reject** |

---

## 3. Tipografi (Google Fonts)

Muat hanya dua keluarga font:

- **`Inter`** (`400`, `500`, `600`) — teks UI, judul panel, label formulir, tombol, tab, narasi `risk_report`, dan teks `recommendation`.
- **`JetBrains Mono`** (`400`, `500`, `600`, wajib `font-variant-numeric: tabular-nums`) — seluruh angka dimensi (`cm`, `m`), berat (`kg`), volume (`m³`), persentase (`%`), koordinat `(x, y, z)`, ID item/skenario/`plan_id`, dan log eksekusi (`agent_trace`).

Skala tipografi ringkas:
- Judul Top Bar / wordmark: `14px` / `600` (`Inter`)
- Judul panel / seksi: `12px` / `600` (`Inter`, uppercase subtle dengan tracking `0.04em`)
- Teks UI standar: `13px` / `400`–`500` (`Inter`)
- Label & caption: `11px`–`12px` / `500` (`Inter`)
- Nilai KPI utama: `20px`–`24px` / `600` (`JetBrains Mono`)
- Tabel data, koordinat, trace log: `11px`–`12px` / `400`–`500` (`JetBrains Mono`)

---

## 4. Ikonografi

- Gunakan **exclusively** library **`lucide-react`**.
- Gaya garis minimalis: `strokeWidth={1.5}` hingga `1.75`.
- Ukuran standar: `14px` (inline badge/tabel), `16px` (tombol/tab/top bar), `18px` (header/empty state ringan).
- Dilarang mencampur dengan set ikon lain, ilustrasi kartun, atau emoji Unicode.

---

## 5. Layout Desktop 3 Panel

Aplikasi menggunakan viewport penuh desktop (`height: 100vh; overflow: hidden`) dengan struktur *app shell* presisi:

```
+-------------------------------------------------------------------+
| Top Bar (48px): Logo | Container Spec | Plan ID & Status | Theme  |
+----------------+--------------------------------+-----------------+
| Panel Kiri     | Panel Tengah                   | Panel Kanan     |
| ~25%           | ~48% (flex: 1)                 | ~27%            |
| min 300px      |                                | min 320px       |
|                | Three.js Viewport              | Tabs:           |
| - Skenario     | (OrbitControls)                | [Agent Trace]   |
| - Tipe ISO     | - Wireframe kontainer          | [Risk & Metrics]|
| - Daftar Item  | - Grid lantai 1 meter          |                 |
| - Aturan       | - Sumbu (X, Y, Z)              | Konten Tab      |
|                | - Penanda CoG 3D               | (scrollable)    |
| [Optimasi]     | - Box berwarna per risk_level  |                 |
|                | - HUD kamera & legenda risiko  +-----------------+
|                |                                | Action Bar      |
|                |                                | Note + Actions: |
|                |                                | Approve/Override|
|                |                                | /Reject         |
+----------------+--------------------------------+-----------------+
```

### Detail Setiap Zona

1. **Top Bar (`48px`)**:
   - Kiri: wordmark **CargoLens** + label kontainer aktif (`20GP` / `40GP` / `40HC`).
   - Tengah/Kanan: badge `plan_id` (`JetBrains Mono`) dan status (`awaiting_human_approval`, `validation_failed`, `approved`, `rejected`), serta tombol toggle Dark / Soft Light Mode.
2. **Panel Kiri (~25%, `min-width: 300px`, border kanan `1px solid var(--border)`)**:
   - Pemilih skenario simulasi (`S01`–`S05`) dari `GET /api/scenarios`.
   - Pemilih tipe kontainer (`20GP`, `40GP`, `40HC`).
   - Tabel/daftar input muatan (dapat diinspeksi dan diedit: ID, nama, qty, `L × W × H cm`, berat `kg`, kategori, `fragile`, `max_stack`).
   - Aturan opsional (`rules`) yang ringkas & collapsible.
   - Tombol utama menjalankan optimasi (memanggil `POST /api/agent/optimize`).
3. **Panel Tengah (~48%, `flex: 1`, `position: relative`)**:
   - Viewport 3D Three.js dengan `OrbitControls` (rotasi, pan, zoom halus).
   - Latar kontras terkendali (`#0D0F11` dark / `#E9ECE8` light), tanpa grid neon.
   - Elemen wajib di scene:
     - Wireframe batas interior kontainer sesuai `container_spec` (skala `1 unit = 1 meter`).
     - Grid lantai interval `1 m` yang redup dan presisi.
     - Indikator sumbu `X` (panjang), `Y` (tinggi), `Z` (lebar).
     - Penanda 3D titik **Center of Gravity (CoG)** pada `metrics.cog`.
     - Mesh kubus untuk tiap `placements[]` dengan warna sesuai `risk_level` (`#4E9F72`, `#D4A344`, `#C8554E`) dan garis tepi halus agar tumpukan terbaca jelas.
   - HUD overlay minimal di sudut viewport: tombol reset kamera/preset sudut pandang dan legenda warna risiko.
4. **Panel Kanan (~27%, `min-width: 320px`, border kiri `1px solid var(--border)`)**:
   - Header tab: **Agent Trace** dan **Risk & Metrics**.
   - **Tab Agent Trace**: daftar kronologis langkah `agent_trace` (`step`, `tool`, `status`, `summary`) dalam format mono yang rapi dan mudah diaudit.
   - **Tab Risk & Metrics**: metrik ringkas (`volume_pct`, `weight_kg`, `payload_pct`, koordinat `cog`), daftar `risk_report` terstruktur per tingkat keparahan, serta blok `recommendation`.
   - **Action Bar bawah (sticky, border atas `1px solid var(--border)`)**:
     - Input catatan singkat (`note`) untuk jejak keputusan Human-in-the-Loop.
     - Tiga tombol kontrol keputusan: **Approve** (`#4E9F72`), **Override / Revise** (membuka kontrol ubah kontainer/rule override untuk `POST /api/agent/revise`), dan **Reject** (`#C8554E`).

---

## 6. State UI Wajib & Aksesibilitas

1. **Empty State**: sebelum optimasi dijalankan, viewport menampilkan wireframe kontainer kosong yang dipilih dan panel kanan menampilkan instruksi singkat netral tanpa ilustrasi mencolok.
2. **Running / Loading State**: tombol optimasi dan Action Bar non-aktif selama request berlangsung, dengan indikator spinner garis tipis dari `lucide-react` dan label proses aktif.
3. **`validation_failed` State**: sorot item bermasalah (mis. `B018` dengan `length_cm: null`), tampilkan detail di panel kanan, dan **non-aktifkan tombol Approve** (pengguna tetap dapat memperbaiki data lalu menjalankan ulang atau Reject).
4. **Locked Final State (`approved` / `rejected`)**: tampilkan status terkunci beserta `note` keputusan dan waktu (`decided_at`); tombol Approve/Reject dinonaktifkan.
5. **Aksesibilitas**:
   - Semua tombol, input, dan tab memiliki state `:focus-visible` yang jelas (`outline: 1px solid var(--accent-safe)`).
   - Kontras teks terhadap latar memenuhi minimal **WCAG AA** (`4.5:1` untuk teks normal).
   - Status risiko tidak hanya dibedakan warna — selalu disertai label teks status dan ikon `lucide-react`.
