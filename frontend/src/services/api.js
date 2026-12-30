const API_BASE_URL = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  ""
).replace(/\/+$/, "");

export const CONTAINER_SPECS = {
  "20GP": {
    type: "20GP",
    length_cm: 589.8,
    width_cm: 235.0,
    height_cm: 239.0,
    length_m: 5.898,
    width_m: 2.35,
    height_m: 2.39,
    volume_m3: 33.13,
    max_payload_kg: 28100,
  },
  "40GP": {
    type: "40GP",
    length_cm: 1203.2,
    width_cm: 235.0,
    height_cm: 239.0,
    length_m: 12.032,
    width_m: 2.35,
    height_m: 2.39,
    volume_m3: 67.58,
    max_payload_kg: 26750,
  },
  "40HC": {
    type: "40HC",
    length_cm: 1203.2,
    width_cm: 235.0,
    height_cm: 269.5,
    length_m: 12.032,
    width_m: 2.35,
    height_m: 2.695,
    volume_m3: 76.2,
    max_payload_kg: 26560,
  },
};

export const VALID_CONTAINER_TYPES = Object.keys(CONTAINER_SPECS);

async function requestJson(path, options = {}) {
  const url = `${API_BASE_URL}${path}`;
  let response;
  try {
    response = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
    });
  } catch {
    throw new Error(
      `Cannot connect to CargoLens API at ${API_BASE_URL || "same-origin /api"}. Ensure Flask backend is running.`
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message =
      (data && data.error) || `Request failed with HTTP ${response.status}.`;
    throw new Error(message);
  }

  return data;
}

export async function fetchScenarios() {
  const data = await requestJson("/api/scenarios", { method: "GET" });
  return Array.isArray(data?.scenarios) ? data.scenarios : [];
}

export async function fetchPlans() {
  const data = await requestJson("/api/plans", { method: "GET" });
  return Array.isArray(data?.plans) ? data.plans : [];
}

export async function optimizeCargo({ container_type, items, rules = {} }) {
  return requestJson("/api/agent/optimize", {
    method: "POST",
    body: JSON.stringify({ container_type, items, rules }),
  });
}

export async function revisePlan({
  plan_id,
  new_container_type,
  rule_overrides,
}) {
  const payload = { plan_id };
  if (new_container_type) payload.new_container_type = new_container_type;
  if (rule_overrides && Object.keys(rule_overrides).length > 0) {
    payload.rule_overrides = rule_overrides;
  }
  return requestJson("/api/agent/revise", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function submitPlanDecision({ plan_id, action, note }) {
  const payload = { plan_id, action };
  if (typeof note === "string" && note.trim() !== "") {
    payload.note = note.trim();
  }
  return requestJson("/api/plans/approve", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function sendAgentChat({
  session_id,
  message,
  history = [],
  current_items = null,
  container_type = null,
  active_plan_id = null,
}) {
  return requestJson("/api/agent/chat", {
    method: "POST",
    body: JSON.stringify({
      session_id,
      message,
      history,
      current_items,
      container_type,
      active_plan_id,
    }),
  });
}
