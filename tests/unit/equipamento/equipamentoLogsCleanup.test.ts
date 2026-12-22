import '../setup';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../../../src/database';
import { EquipamentoService } from '../../../src/services/equipamentoService';

const equipamentoService = new EquipamentoService();
const LOGS_CLEANUP_BATCH_SIZE = EquipamentoService.LOGS_CLEANUP_BATCH_SIZE;
const cleanupEquipamentoLogs = (data: { equipamentoIds?: unknown }) => equipamentoService.cleanupEquipamentoLogs(data);

const originalFindUnique = prisma.equipamento.findUnique;
const originalExecuteRaw = prisma.$executeRaw;

function mockBatches(resultsById: Record<number, number[]>, existingIds: number[] = []) {
  const calls: { id: number; limit: number }[] = [];
  (prisma.equipamento as any).findUnique = async (args: any) =>
    existingIds.includes(args.where.id) ? { id: args.where.id } : null;
  (prisma as any).$executeRaw = async (_strings: TemplateStringsArray, ...values: any[]) => {
    const [id, limit] = values;
    calls.push({ id, limit });
    return resultsById[id]?.shift() ?? 0;
  };
  return calls;
}

describe('equipment logs cleanup worker', () => {
  afterEach(() => {
    (prisma.equipamento as any).findUnique = originalFindUnique;
    (prisma as any).$executeRaw = originalExecuteRaw;
  });

  it('deletes in batches until a batch deletes zero rows', async () => {
    const calls = mockBatches({ 22: [LOGS_CLEANUP_BATCH_SIZE, LOGS_CLEANUP_BATCH_SIZE, 120, 0] });

    await cleanupEquipamentoLogs({ equipamentoIds: [22] });

    assert.equal(calls.length, 4);
    assert.ok(calls.every((c) => c.id === 22 && c.limit === LOGS_CLEANUP_BATCH_SIZE));
  });

  it('handles multiple equipment IDs', async () => {
    const calls = mockBatches({ 3: [5, 0], 7: [0] });

    await cleanupEquipamentoLogs({ equipamentoIds: [3, 7] });

    assert.deepEqual(calls.map((c) => c.id), [3, 3, 7]);
  });

  it('skips an equipment that still exists', async () => {
    const calls = mockBatches({ 3: [5, 0], 7: [5, 0] }, [3]);

    await cleanupEquipamentoLogs({ equipamentoIds: [3, 7] });

    assert.deepEqual(calls.map((c) => c.id), [7, 7]);
  });

  it('rejects a message without equipamentoIds', async () => {
    mockBatches({});
    await assert.rejects(() => cleanupEquipamentoLogs({}), /Invalid equipamentoIds/);
  });
});
