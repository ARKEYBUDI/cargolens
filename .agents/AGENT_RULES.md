# CargoLens — Engineering & Agent Rules (`AGENT_RULES.md`)

Aturan ini wajib dipatuhi oleh developer maupun AI coding agent saat mengembangkan Tahap 2 dan seterusnya pada repository **CargoLens**.

---

## 1. Pemisahan Tanggung Jawab Direktori

- `backend/tools/` — **khusus logika deterministik murni** (validasi, konversi satuan, packing 3D, perhitungan metrik/CoG, evaluasi risiko, penyimpanan JSON). Tidak boleh mengimpor SDK LLM atau Flask `request`/`response`.
- `backend/agent/` — **orkestrasi AI Agent** menggunakan `google-genai` SDK (definisi tool calling, system prompt, pembentukan `agent_trace`, dan penulisan `recommendation`).
- `backend/data/` — penyimpanan JSON lokal MVP (`scenarios.json` dan `plans.json`).
- `backend/tests/` — unit test dan integration test (wajib mencakup skenario `S01`–`S05` dan seluruh endpoint Flask).
- `frontend/src/components/` — komponen React modular dan viewport Three.js.
- `frontend/src/services/` — klien HTTP untuk 4 endpoint Flask di `.agents/BLUEPRINT.md`.
- `frontend/src/styles/` — token CSS (Dark Mode & Soft Light Mode), tipografi, dan layout global sesuai `.agents/DESIGN.md`.

---

## 2. Pemisahan Ketat: Logika Deterministik vs LLM

Prinsip utama **CargoLens**: *angka dari kode, penalaran & narasi dari agent, keputusan akhir dari manusia.*

1. **Wajib Deterministik (di `backend/tools/`)**:
   - Validasi kelengkapan dan validitas input kargo (mendeteksi `null`, nilai `<= 0`, field hilang).
   - Konversi satuan `cm → m` dan agregasi volume/berat.
   - Penataan koordinat 3D `placements[]` (`x, y, z, l, w, h`).
   - Perhitungan `volume_pct`, `weight_kg`, `payload_pct`, dan titik `cog`.
   - Pemeriksaan batas `max_stack`, larangan penumpukan di atas item `fragile`, dan konflik kompatibilitas kategori (mis. `food` tidak boleh digabung dengan `chemical`).
   - Penentuan `risk_level` setiap kotak dan `severity` setiap temuan di `risk_report`.
2. **Peran LLM / Gemini Agent (di `backend/agent/`)**:
   - Mengorkestrasi pemanggilan tool secara berurutan melalui function calling `google-genai`.
   - **Wajib berhenti** dan tidak memanggil `pack_container` jika `validate_cargo` mengembalikan error validasi (`status: "validation_failed"`).
   - Merangkum langkah pemanggilan menjadi `agent_trace[]` yang akurat berdasarkan hasil nyata tool.
   - Menyusun `recommendation` yang operasional, ringkas, dan tidak mengarang angka di luar output tool.
3. **Larangan Keras**:
   - LLM **dilarang** menghitung koordinat `(x, y, z)`, persentase volume/payload, atau Center of Gravity secara langsung di teks prompt.
   - LLM maupun backend otomatis **dilarang** langsung memberi status `"approved"`. Transisi ke `"approved"` atau `"rejected"` hanya sah melalui keputusan manusia pada `POST /api/plans/approve`.

---

## 3. Aturan Kode Bersih

- **Backend (Python)**:
  - Ikuti PEP 8 dengan fungsi pendek, *pure functions* sebisa mungkin, dan *type hints* lengkap.
  - Kontrak response JSON wajib selalu cocok 100% dengan `.agents/BLUEPRINT.md`.
  - Pastikan penanganan error eksplisit (tidak menggunakan `except:` kosong).
  - Penulisan ke `backend/data/plans.json` harus aman terhadap korupsi file (mis. tulis ke file sementara lalu *atomic replace* bila memungkinkan).
- **Frontend (React + Three.js)**:
  - Komponen fungsional kecil dan terfokus; jangan menaruh logika `fetch` langsung di dalam komponen visual (gunakan `frontend/src/services/`).
  - Patuhi `.agents/DESIGN.md` secara ketat (tanpa emoji, tanpa neon, font `Inter` + `JetBrains Mono`, ikon hanya `lucide-react`).
  - **Wajib cleanup Three.js** saat komponen unmount (`dispose` geometry, material, renderer, dan lepas event listener / `ResizeObserver` / `requestAnimationFrame`).

---

## 4. Keamanan API Key & Konfigurasi `.env`

- `GEMINI_API_KEY` dan seluruh kredensial sensitif **hanya** boleh disimpan di file `.env` pada root workspace (sudah masuk `.gitignore`).
- **Jangan pernah**:
  - Menulis API key secara *hardcode* di kode sumber atau file test.
  - Mengekspos `GEMINI_API_KEY` ke frontend (`VITE_*`) atau response API.
  - Mencetak isi API key ke log terminal maupun `agent_trace`.
- Setiap penambahan variabel lingkungan baru wajib ikut didokumentasikan di `.env.example` dengan nilai placeholder aman.

---

## 5. Konvensi Satuan & Pembulatan

| Besaran | Input (API / Skenario) | Output (`placements` / `metrics`) | Pembulatan |
|---|---|---|---|
| Dimensi kontainer & item | `cm` | `m` (selain field `*_cm` di `container_spec`) | `3` desimal (`m`) |
| Posisi & ukuran kotak 3D | — | `m` (`1 unit Three.js = 1 meter`) | `3` desimal |
| Berat | `kg` | `kg` | `2` desimal |
| Volume | — | `m³` | `2` desimal |
| Persentase (`volume_pct`, `payload_pct`) | — | `%` | `2` desimal |
| Center of Gravity (`cog`) | — | `m` (`{ x, y, z }`) | `3` desimal |

Formula konversi tunggal:

- `meter = cm / 100.0`
- `volume_m3 = (length_cm * width_cm * height_cm) / 1_000_000.0`
- Mapping sumbu Three.js (right-handed, Y-up):
  - `X` = panjang (`l`)
  - `Y` = tinggi (`h`)
  - `Z` = lebar (`w`)
  - `mesh.position.set(x + l / 2, y + h / 2, z + w / 2)` dengan `new THREE.BoxGeometry(l, h, w)`.
