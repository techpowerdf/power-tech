-- =================================================================
-- Schema Oficial Supabase & PostgreSQL - Power Tech / InfoTech
-- Execução idempotente, aditiva e segura (sem apagar dados)
-- =================================================================

-- 1. Tabela Principal de Armazenamento e Estado do Sistema (JSONB)
CREATE TABLE IF NOT EXISTS public.system_store (
  key text PRIMARY KEY,
  data jsonb NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. Migração aditiva segura para tabelas pré-existentes sem coluna de versão (OCC)
ALTER TABLE public.system_store
  ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;

-- Garante integridade da coluna version em tabelas criadas manualmente sem perder dados
DO $$
BEGIN
  ALTER TABLE public.system_store
    ALTER COLUMN version SET DEFAULT 1;

  IF EXISTS (SELECT 1 FROM public.system_store WHERE version IS NULL LIMIT 1) THEN
    UPDATE public.system_store
    SET version = 1
    WHERE version IS NULL;
  END IF;

  ALTER TABLE public.system_store
    ALTER COLUMN version SET NOT NULL;
END $$;

-- 3. Habilita Row Level Security (RLS) mantendo acesso público/anon bloqueado
-- O backend utiliza exclusivamente SUPABASE_SERVICE_ROLE_KEY (que ignora RLS) ou conexão direta PostgreSQL.
-- Nenhuma política permissiva aberta (USING true / WITH CHECK true) deve ser criada.
ALTER TABLE public.system_store ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Permitir acesso completo para aplicacao" ON public.system_store;

-- 4. Índices para Alto Desempenho em Nuvem
CREATE INDEX IF NOT EXISTS idx_system_store_updated_at ON public.system_store (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_store_gin ON public.system_store USING gin (data);

-- 5. Comentários para Documentação
COMMENT ON TABLE public.system_store IS 'Armazenamento central das coleções do sistema Power Tech (Ordens de Serviço, Clientes, Produtos, Configurações, Usuários)';
