# CargoLens

**CargoLens** adalah aplikasi web optimasi penataan muatan kontainer ISO dan analisis risiko logistik berbasis **AI Agent (Gemini Tool Calling)**, mesin kalkulasi **deterministik 3D**, serta alur keputusan **Human-in-the-Loop**.

---

## Permasalahan

Penataan muatan kontainer secara manual rentan terhadap kesalahan yang mahal di operasional logistik:

- **Over-volume & over-payload** yang menyebabkan kargo tertinggal (*short-shipped*) atau denda pelabuhan.
- **Data dimensi/berat tidak lengkap** (mis. item dengan `length_cm: null`) yang tetap diproses tanpa validasi awal.
- **Ketidakseimbangan distribusi berat (Center of Gravity / CoG)** yang meningkatkan risiko pergeseran muatan di laut maupun di jalan.
- **Pelanggaran batas tumpukan (`max_stack` / `fragile`)** dan **konflik kompatibilitas kategori** (seperti makanan kemasan dimuat bersama bahan kimia/pembersih).

CargoLens menyelesaikan masalah ini dengan menggabungkan akurasi matematis kode deterministik, orkestrasi & *self-correction* AI Agent, visualisasi 3D interaktif, dan kendali keputusan penuh oleh operator manusia.

---

## Arsitektur Sistem

Prinsip inti CargoLens: **angka dari kode deterministik, orkestrasi dan rekomendasi dari AI Agent, keputusan akhir dari manusia.**

```text
Frontend (Vite + React + Three.js)
        |
        | REST JSON (4 endpoint Flask)
        v
Backend Flask API (backend/app.py)
        |
        +---> AI Agent Orchestrator (backend/agent/orchestrator.py)
        |       - Gemini API (google-genai SDK, function calling)
        |       - Fallback deterministik otomatis bila tanpa API key
        |       - Self-correction (upgrade kontainer 40HC / fragile_on_top / forbid_rotation)
        |       |
        |       +---> Tool 1: validate_cargo_data (backend/tools/validator.py)
        |       +---> Tool 2: run_3d_packing      (backend/tools/packer.py)
        |       +---> Tool 3: evaluate_risk_and_cog (backend/tools/risk_evaluator.py)
        |
        +---> Penyimpanan Lokal Atomik (backend/storage.py -> backend/data/plans.json)
```

### Pemisahan Tanggung Jawab

1. **Tool Deterministik (`backend/tools/`)**: validasi kelengkapan data, konversi satuan `cm -> m`, algoritma *First Fit Decreasing* + *extreme points* bebas tumpang tindih (`y >= 0`, dukungan gravitasi >= 70%), perhitungan CoG 3D, batas `fragile`/`max_stack`, dan konflik kompatibilitas `food` vs `chemical`.
2. **AI Agent Orchestrator (`backend/agent/orchestrator.py`)**: memanggil ketiga tool secara terstruktur lewat *function calling* `google-genai`, berhenti seketika bila validasi gagal (`validation_failed`), menjalankan *self-correction* bila risiko global `high` atau ada item *unplaced*, dan menyusun `agent_trace[]` serta `recommendation` tanpa mengarang angka.
3. **Human-in-the-Loop**: agent tidak pernah mengubah status menjadi `approved` secara otomatis. Operator wajib memilih **Approve Plan**, **Override / Adjust** (`POST /api/agent/revise`), atau **Reject** (`POST /api/plans/approve`) dengan catatan audit.

---

## Teknologi yang Digunakan

| Lapisan | Teknologi |
|---|---|
| Backend API | Python, Flask, `flask-cors`, `gunicorn`, `python-dotenv` |
| AI Agent | Gemini API (`google-genai` SDK, `gemini-2.5-flash`) + Fallback Deterministik |
| Penyimpanan MVP | JSON lokal atomik (`backend/data/plans.json`, `backend/data/scenarios.json`) |
| Frontend | Vite, React 18, Three.js (`OrbitControls`), `lucide-react` |
| Tipografi | Google Fonts `Inter` (UI) & `JetBrains Mono` (angka, koordinat, log agen) |
| Pengujian | `pytest` (unit & integration test backend) |

---

## Struktur Repositori

```text
cargoLens/
├── .agents/
│   ├── AGENT_RULES.md          # Aturan kode bersih, keamanan env, konvensi satuan
│   ├── BLUEPRINT.md            # Kontrak JSON 4 endpoint Flask & spesifikasi ISO
│   └── DESIGN.md               # Spesifikasi visual Dark/Soft Light & layout 3 panel
├── backend/
│   ├── agent/
│   │   └── orchestrator.py     # Gemini tool calling + self-correction + fallback
│   ├── data/
│   │   ├── containers.py       # Spesifikasi internal ISO 20GP, 40GP, 40HC
│   │   ├── plans.json          # Penyimpanan rencana & keputusan HITL
│   │   └── scenarios.json      # 5 skenario uji simulasi (S01-S05)
│   ├── tests/
│   │   ├── test_api.py         # Integration test endpoint Flask
│   │   └── test_tools.py       # Unit test tool deterministik
│   ├── tools/
│   │   ├── packer.py           # Mesin packing 3D FFD + extreme points
│   │   ├── risk_evaluator.py   # Evaluasi CoG, kapasitas, tumpukan, kompatibilitas
│   │   └── validator.py        # Validasi tipe kontainer & data kargo
│   ├── Procfile                # Konfigurasi start produksi (gunicorn)
│   ├── app.py                  # Flask API (4 endpoint)
│   ├── requirements.txt
│   └── storage.py              # Penulisan atomik plans.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── ContainerViewport3D.jsx
│   │   │   ├── InputPanel.jsx
│   │   │   ├── InspectorPanel.jsx
│   │   │   └── TopBar.jsx
│   │   ├── services/api.js
│   │   ├── styles/
│   │   │   ├── app.css
│   │   │   └── theme.css
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── .env.example
├── .gitignore
└── README.md
```

---

## Cara Menjalankan Secara Lokal

### 1. Konfigurasi Environment

Salin template `.env.example` menjadi `.env` di root repositori (jangan pernah commit file `.env`):

```bash
cp .env.example .env
```

Isi `GEMINI_API_KEY` di `.env` jika ingin menjalankan orkestrasi via Gemini API. Jika dikosongkan, sistem otomatis memakai mode **fallback deterministik** sehingga aplikasi tetap berjalan penuh tanpa error.

Untuk frontend, salin `frontend/.env.example` menjadi `frontend/.env` bila URL backend berbeda dari default `http://localhost:5000`.

### 2. Menjalankan Backend (Flask)

```bash
pip install -r backend/requirements.txt
python -m backend.app
```

Backend berjalan di `http://localhost:5000` dengan 4 endpoint utama:
- `GET /api/scenarios`
- `POST /api/agent/optimize`
- `POST /api/agent/revise`
- `POST /api/plans/approve`

### 3. Menjalankan Frontend (Vite + React)

```bash
cd frontend
npm install
npm run dev
```

*(Di Windows PowerShell dengan execution policy ketat, gunakan `npm.cmd install` dan `npm.cmd run dev`.)*

Frontend berjalan di `http://localhost:5173`.

### 4. Menjalankan Pengujian & Build Produksi

```bash
# Test backend (14 unit & integration test)
python -m pytest backend/tests/ -v

# Build produksi frontend
cd frontend
npm run build
```

---

## 5 Skenario Uji Simulasi (`S01`–`S05`)

| ID | Nama Skenario | Kondisi Utama | Perilaku yang Diharapkan |
|---|---|---|---|
| **S01** | Normal Load — Low Risk | 20 unit pada `20GP` (`64.22%` vol, `7,800 kg`) | Lolos validasi, `20/20` balok `safe` (hijau), `risk_report` kosong, status `Awaiting Approval`. |
| **S02** | Over-Payload & Over-Volume | 30 unit (`40.02 m³`, `29,400 kg`) pada `20GP` | Terdeteksi kapasitas berlebih; agen melakukan *self-correction* upgrade otomatis ke `40HC` dan mencatatnya di `Agent Trace`. |
| **S03** | Missing Item Dimension Data | Item `B018` memiliki `length_cm: null` | Berhenti pada langkah 1 (`validate_cargo_data`), status `Validation Failed`, `B018` disorot merah, tombol `Approve Plan` non-aktif. |
| **S04** | Uneven Weight Distribution / CoG | 94.38% massa terpusat di 2 blok `B021` | `18/18` terpasang, terdeteksi `COG_IMBALANCE` (`longitudinal_offset_pct > 15%`), marker CoG bergeser jelas di viewport 3D. |
| **S05** | Fragile Stacking & Compatibility | `food` + `chemical` dan item `fragile` (`max_stack: 0`) | Agen menguji ulang dengan `fragile_on_top=True` untuk menghilangkan konflik tumpukan sementara `COMPATIBILITY_CONFLICT` tetap dilaporkan. |

---

## Kesiapan Deployment

- **Backend**: [backend/Procfile](backend/Procfile) dikonfigurasi dengan:
  ```text
  web: gunicorn app:app
  ```
  `backend/app.py` menyertakan guard `sys.path` sehingga berjalan baik saat dijalankan dari direktori `backend/` (`gunicorn app:app`) maupun dari root repositori (`gunicorn backend.app:app`). Pastikan environment variable `GEMINI_API_KEY`, `GEMINI_MODEL`, dan `CORS_ORIGINS` (URL domain frontend produksi) telah disetel di platform hosting.
- **Frontend**: [frontend/.env.example](frontend/.env.example) menyediakan `VITE_API_URL=http://localhost:5000`. Saat deploy ke Vercel/Netlify/Cloudflare Pages, arahkan `VITE_API_URL` ke URL publik backend Flask dan jalankan build perintah `npm run build` dengan output direktori `dist`.
