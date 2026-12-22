import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const sql = fs.readFileSync(
  path.join(__dirname, '../../../prisma/migrations/20261221233000_drop_equipamento_log_grupo_fk/migration.sql'),
  'utf8'
);
const statements = sql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');

describe('drop equipamento_log_grupo foreign key migration', () => {
  it('drops only the equipamento_relacionado foreign key', () => {
    assert.match(
      statements.replace(/\s+/g, ' ').trim(),
      /^ALTER TABLE `equipamento_log_grupo` DROP FOREIGN KEY `equipamento_relacionado`;$/
    );
  });

  it('does not delete data or drop tables or indexes', () => {
    assert.doesNotMatch(statements, /\b(DELETE|TRUNCATE|DROP\s+TABLE|DROP\s+INDEX|DROP\s+KEY)\b/i);
  });
});
