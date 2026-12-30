# CargoLens — System Blueprint & API Contract (`BLUEPRINT.md`)

Dokumen ini mengunci arsitektur, spesifikasi kontainer, konvensi koordinat, kontrak JSON untuk 4 endpoint Flask, serta struktur penyimpanan lokal MVP **CargoLens**.

---

## 1. Stack Teknologi Terkunci

- **Backend**: Python + Flask + `flask-cors` + `gunicorn`
- **AI Agent**: Gemini API (`google-genai` SDK) dengan *function / tool calling*
- **Penyimpanan MVP**: JSON lokal
  - `backend/data/scenarios.json`
  - `backend/data/plans.json`
- **Frontend**: Vite + React + Three.js (`OrbitControls`) + `lucide-react`
- **Tipografi**: Google Fonts `Inter` & `JetBrains Mono`

---

## 2. Spesifikasi Kontainer ISO Terkunci

Dimensi interior referensi yang digunakan secara seragam oleh validasi, packing engine, dan viewport 3D:

| `container_type` | Panjang `cm` (`X`) | Lebar `cm` (`Z`) | Tinggi `cm` (`Y`) | Dimensi `m` (`L × W × H`) | Volume Interior (`m³`) | `max_payload_kg` |
|---|---|---|---|---|---|---|
| `20GP` | `589.8` | `235.0` | `239.0` | `5.898 × 2.35 × 2.39` | `33.13` | `28100` |
| `40GP` | `1203.2` | `235.0` | `239.0` | `12.032 × 2.35 × 2.39` | `67.58` | `26750` |
| `40HC` | `1203.2` | `235.0` | `269.5` | `12.032 × 2.35 × 2.695` | `76.2` | `26560` |

Objek `container_spec` pada respons API:

```json
{
  "type": "20GP",
  "length_cm": 589.8,
  "width_cm": 235.0,
  "height_cm": 239.0,
  "length_m": 5.898,
  "width_m": 2.35,
  "height_m": 2.39,
  "volume_m3": 33.13,
  "max_payload_kg": 28100
}
```

---

## 3. Konvensi Satuan & Koordinat 3D

- **Input pengguna / skenario**: panjang, lebar, tinggi dalam **`cm`**; berat dalam **`kg`**.
- **Output `placements` & `metrics.cog`**: dalam **meter (`m`)** sesuai skala Three.js **`1 unit = 1 meter`**.
- **Sistem koordinat right-handed Y-up**:
  - Sumbu **`X`**: panjang kontainer (`0` hingga `length_m`), dimensi kotak `l`.
  - Sumbu **`Y`**: tinggi kontainer (`0` lantai hingga `height_m` atap), dimensi kotak `h`.
  - Sumbu **`Z`**: lebar kontainer (`0` hingga `width_m`), dimensi kotak `w`.
- Titik `placements[].{ x, y, z }` merepresentasikan **sudut minimum bawah-depan-kiri** kotak relatif terhadap titik asal `(0, 0, 0)` interior kontainer.
- Saat dirender di Three.js dengan `BoxGeometry(l, h, w)`, pusat mesh berada di `(x + l / 2, y + h / 2, z + w / 2)`.

---

## 4. Kontrak JSON — 4 Endpoint Flask

Base URL pengembangan: `http://localhost:5000` (konfigurasi via `VITE_API_BASE_URL`).

### 4.1 `GET /api/scenarios`

Mengambil seluruh skenario uji simulasi dari `backend/data/scenarios.json`.

- **Response `200 OK`**:

```json
{
  "scenarios": [
    {
      "id": "S01",
      "name": "Normal Load — Low Risk",
      "description": "Ringkasan skenario...",
      "expected_outcome": "awaiting_human_approval",
      "container_type": "20GP",
      "items": [
        {
          "id": "B001",
          "name": "Industrial Textile Rolls Pallet",
          "qty": 10,
          "length_cm": 120,
          "width_cm": 100,
          "height_cm": 100,
          "weight_kg": 450,
          "category": "general",
          "fragile": false,
          "max_stack": 2
        }
      ],
      "rules": {}
    }
  ]
}
```

- **Response `500 Internal Server Error`**: `{ "error": "string" }` jika file data gagal dibaca.

---

### 4.2 `POST /api/agent/optimize`

Menjalankan alur optimasi AI Agent + tool deterministik dan menyimpan rencana baru ke `backend/data/plans.json`.

- **Request Body (`application/json`)**:

```json
{
  "container_type": "20GP",
  "items": [
    {
      "id": "B001",
      "name": "Industrial Textile Rolls Pallet",
      "qty": 10,
      "length_cm": 120,
      "width_cm": 100,
      "height_cm": 100,
      "weight_kg": 450,
      "category": "general",
      "fragile": false,
      "max_stack": 2
    }
  ],
  "rules": {
    "max_cog_offset_pct": 10,
    "enforce_compatibility": true,
    "allow_fragile_stacking": false,
    "max_payload_pct": 100
  }
}
```

Aturan field input:
- `container_type` (wajib): `"20GP" | "40GP" | "40HC"`.
- `items` (wajib, minimal 1 item): array objek dengan field `id`, `name`, `qty`, `length_cm`, `width_cm`, `height_cm`, `weight_kg`, `category`, `fragile`, `max_stack`.
- `rules` (opsional): objek aturan override opsional.

- **Response `200 OK`** (digunakan baik untuk hasil optimasi maupun `validation_failed`):

```json
{
  "plan_id": "PLN-20261230-001",
  "status": "awaiting_human_approval",
  "container_spec": {
    "type": "20GP",
    "length_cm": 590,
    "width_cm": 235,
    "height_cm": 239,
    "length_m": 5.9,
    "width_m": 2.35,
    "height_m": 2.39,
    "volume_m3": 33.14,
    "max_payload_kg": 21700
  },
  "placements": [
    {
      "item_id": "B001",
      "x": 0.0,
      "y": 0.0,
      "z": 0.0,
      "l": 1.2,
      "w": 1.0,
      "h": 1.0,
      "risk_level": "safe"
    }
  ],
  "metrics": {
    "volume_pct": 73.45,
    "weight_kg": 9460.0,
    "payload_pct": 43.59,
    "cog": {
      "x": 2.84,
      "y": 0.89,
      "z": 1.15
    }
  },
  "risk_report": [
    {
      "code": "COMPATIBILITY_CONFLICT",
      "severity": "danger",
      "title": "Food and chemical co-loading",
      "detail": "Penjelasan spesifik konflik dan dampak risiko.",
      "affected_items": ["B031", "B033"]
    }
  ],
  "agent_trace": [
    {
      "step": 1,
      "tool": "validate_cargo",
      "status": "ok",
      "summary": "Seluruh 3 jenis item lolos pemeriksaan kelengkapan dimensi dan berat."
    }
  ],
  "recommendation": "Ringkasan rekomendasi operasional yang jelas dan dapat ditindaklanjuti operator."
}
```

Nilai enum yang dikunci:
- `status`: `"awaiting_human_approval" | "validation_failed" | "approved" | "rejected"`
- `placements[].risk_level`: `"safe" | "warning" | "danger"`
- `risk_report[].severity`: `"safe" | "warning" | "danger"`
- `agent_trace[].status`: `"ok" | "warning" | "error" | "skipped"`

Catatan khusus status:
- Jika input item memiliki data kosong atau tidak valid (contoh: skenario `S03` dengan `B018.length_cm: null`), endpoint mengembalikan **`200 OK`** dengan `status: "validation_failed"`, `placements: []`, rincian masalah di `risk_report`, serta jejak stop di `agent_trace`.
- **Response `400 Bad Request`**: `{ "error": "string" }` hanya untuk JSON rusak, `container_type` di luar `"20GP"|"40GP"|"40HC"`, atau `items` tidak ada / kosong.

---

### 4.3 `POST /api/agent/revise`

Membuat revisi rencana dari `plan_id` yang sudah ada (mis. upgrade kontainer dari `20GP` ke `40GP` atau mengubah `rules`), menghasilkan **`plan_id` baru** yang disimpan ke `backend/data/plans.json`.

- **Request Body (`application/json`)**:

```json
{
  "plan_id": "PLN-20261230-001",
  "new_container_type": "40GP",
  "rule_overrides": {
    "max_cog_offset_pct": 12
  }
}
```

Aturan field input:
- `plan_id` (wajib): ID rencana sumber yang tersimpan di `plans.json`.
- `new_container_type` (opsional): `"20GP" | "40GP" | "40HC"`.
- `rule_overrides` (opsional): objek aturan yang digabung (*shallow merge*) ke `rules` rencana sumber.
- Minimal salah satu dari `new_container_type` atau `rule_overrides` harus diberikan.

- **Response `200 OK`**: menggunakan kontrak output penuh yang sama dengan `POST /api/agent/optimize`, ditambah field opsional `"parent_plan_id": "PLN-20261230-001"`.
- **Response `400 Bad Request`**: `{ "error": "string" }` jika tidak ada parameter revisi atau `new_container_type` tidak valid.
- **Response `404 Not Found`**: `{ "error": "string" }` jika `plan_id` tidak ditemukan di `plans.json`.

---

### 4.4 `POST /api/plans/approve`

Mencatat keputusan *Human-in-the-Loop* atas suatu rencana.

- **Request Body (`application/json`)**:

```json
{
  "plan_id": "PLN-20261230-001",
  "action": "approve",
  "note": "Distribusi berat dan pemisahan kategori sudah diverifikasi supervisor."
}
```

Aturan field input:
- `plan_id` (wajib): ID rencana target.
- `action` (wajib): `"approve" | "reject"`.
- `note` (opsional): catatan alasan keputusan dari operator.

- **Response `200 OK`**:

```json
{
  "plan_id": "PLN-20261230-001",
  "status": "approved",
  "note": "Distribusi berat dan pemisahan kategori sudah diverifikasi supervisor.",
  "decided_at": "2026-12-30T10:15:00Z"
}
```

- **Response `400 Bad Request`**: `{ "error": "string" }` jika `action` bukan `"approve"` atau `"reject"`.
- **Response `404 Not Found`**: `{ "error": "string" }` jika `plan_id` tidak ditemukan.
- **Response `409 Conflict`**: `{ "error": "string" }` jika:
  - Mencoba `"approve"` pada rencana berstatus `"validation_failed"`.
  - Rencana sudah final (`"approved"` atau `"rejected"`).

---

## 5. Struktur Penyimpanan JSON Lokal

- `backend/data/scenarios.json`:
  ```json
  {
    "scenarios": []
  }
  ```
- `backend/data/plans.json`:
  ```json
  {
    "plans": []
  }
  ```

---

## 6. Tool Deterministik Agent (Rencana Tahap Berikutnya)

Fungsi deterministik yang akan ditempatkan di `backend/tools/` dan diekspos ke Gemini (`google-genai`) sebagai tool declarations:

1. `validate_cargo` — memeriksa kelengkapan field wajib, nilai positif dimensi/berat/qty, serta tipe data.
2. `pack_container` — menjalankan algoritma penataan 3D deterministik dan menghasilkan `placements` (dalam meter) serta metrik dasar.
3. `evaluate_risks` — menghitung deviasi Center of Gravity (CoG), rasio payload/volume, pelanggaran `fragile`/`max_stack`, dan konflik kompatibilitas kategori (mis. `food` vs `chemical`).
4. `recommend_container_upgrade` — mengevaluasi kecocokan muatan terhadap opsi kontainer lebih besar (`40GP`, `40HC`) bila terjadi over-volume atau over-payload.
