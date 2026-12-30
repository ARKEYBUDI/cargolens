-- CargoLens Supabase PostgreSQL Schema
-- Run this SQL in Supabase SQL Editor:
-- https://supabase.com/dashboard/project/cxhtnthcayembfzbtods/sql/new

-- 1. ISO Container Specifications
CREATE TABLE IF NOT EXISTS public.container_specs (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  length_cm NUMERIC(8, 2) NOT NULL CHECK (length_cm > 0),
  width_cm NUMERIC(8, 2) NOT NULL CHECK (width_cm > 0),
  height_cm NUMERIC(8, 2) NOT NULL CHECK (height_cm > 0),
  max_payload_kg NUMERIC(10, 2) NOT NULL CHECK (max_payload_kg > 0),
  volume_m3 NUMERIC(8, 2) NOT NULL CHECK (volume_m3 > 0)
);

-- 2. Simulation Scenarios (S01 - S05)
CREATE TABLE IF NOT EXISTS public.cargo_scenarios (
  scenario_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  container_type TEXT NOT NULL REFERENCES public.container_specs(code) ON UPDATE CASCADE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  expected_notes TEXT NOT NULL DEFAULT ''
);

-- 3. Optimization Plans & Human-in-the-Loop Decisions
CREATE TABLE IF NOT EXISTS public.cargo_plans (
  plan_id TEXT PRIMARY KEY,
  parent_plan_id TEXT NULL REFERENCES public.cargo_plans(plan_id) ON DELETE SET NULL,
  container_type TEXT NOT NULL REFERENCES public.container_specs(code) ON UPDATE CASCADE,
  status TEXT NOT NULL CHECK (
    status IN ('awaiting_human_approval', 'validation_failed', 'approved', 'rejected')
  ),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  placements JSONB NOT NULL DEFAULT '[]'::jsonb,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_report JSONB NOT NULL DEFAULT '[]'::jsonb,
  agent_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommendation TEXT NOT NULL DEFAULT '',
  decision_note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Chat-First Intake Sessions
CREATE TABLE IF NOT EXISTS public.chat_sessions (
  session_id TEXT PRIMARY KEY,
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  active_plan_id TEXT NULL REFERENCES public.cargo_plans(plan_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotent column upgrade for existing deployments
ALTER TABLE public.cargo_plans
  ADD COLUMN IF NOT EXISTS rules JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Indexes for common lookups and foreign keys
CREATE INDEX IF NOT EXISTS idx_cargo_scenarios_container_type
  ON public.cargo_scenarios(container_type);

CREATE INDEX IF NOT EXISTS idx_cargo_plans_parent_plan_id
  ON public.cargo_plans(parent_plan_id);

CREATE INDEX IF NOT EXISTS idx_cargo_plans_container_type
  ON public.cargo_plans(container_type);

CREATE INDEX IF NOT EXISTS idx_cargo_plans_status_created
  ON public.cargo_plans(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_active_plan_id
  ON public.chat_sessions(active_plan_id);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at
  ON public.chat_sessions(updated_at DESC);

-- Enable Row Level Security (RLS) on all tables
-- Note: No anon/public policies are added, so direct public access is denied.
-- Backend Flask accesses these tables using SUPABASE_SERVICE_ROLE_KEY.
ALTER TABLE public.container_specs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cargo_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cargo_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_sessions ENABLE ROW LEVEL SECURITY;

-- Ensure anon/authenticated cannot access tables directly via Data API
REVOKE ALL ON public.container_specs FROM anon, authenticated;
REVOKE ALL ON public.cargo_scenarios FROM anon, authenticated;
REVOKE ALL ON public.cargo_plans FROM anon, authenticated;
REVOKE ALL ON public.chat_sessions FROM anon, authenticated;
