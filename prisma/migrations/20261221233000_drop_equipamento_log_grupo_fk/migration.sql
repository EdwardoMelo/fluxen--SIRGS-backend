-- Drop only the foreign key so deleting an equipment no longer cascades into its logs.
-- Existing rows in equipamento_log_grupo and the index equipamento_relacionado_idx are preserved.
ALTER TABLE `equipamento_log_grupo`
  DROP FOREIGN KEY `equipamento_relacionado`;
