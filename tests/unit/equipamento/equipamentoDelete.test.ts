import '../setup';
import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../../../src/database';
import { EquipamentoRepository } from '../../../src/repositories/equipamentoRepository';
import { EquipamentoService } from '../../../src/services/equipamentoService';
import { rabbitMQService } from '../../../src/services/rabbitmqService';

function fakeTransaction() {
  const calls: string[] = [];
  const tx = {
    usuario_equipamento_dashboard: { deleteMany: async () => { calls.push('dashboard'); return { count: 0 }; } },
    equipamento_metricas: { deleteMany: async () => { calls.push('metricas'); return { count: 0 }; } },
    equipamento_log_grupo: { deleteMany: async () => { calls.push('logs'); return { count: 0 }; } },
    equipamento: { delete: async () => { calls.push('equipamento'); return {}; } },
  };
  return { tx, calls };
}

describe('equipment deletion', () => {
  afterEach(() => mock.restoreAll());

  it('does not delete equipamento_log_grupo and still deletes the small child tables', async () => {
    const { tx, calls } = fakeTransaction();
    mock.method(prisma, '$transaction', async (fn: any) => fn(tx));

    await new EquipamentoRepository().delete(22);

    assert.deepEqual(calls, ['dashboard', 'metricas', 'equipamento']);
  });

  it('publishes log cleanup for the deleted equipment after deletion succeeds', async () => {
    const order: string[] = [];
    const service = new EquipamentoService();
    mock.method((service as any).equipamentoRepository, 'delete', async () => { order.push('delete'); });
    const publish = mock.method(rabbitMQService, 'publishEquipamentoLogsCleanup', async (data: { equipamentoIds: number[] }) => {
      order.push(`publish:${data.equipamentoIds.join(',')}`);
      return true;
    });

    await service.deleteEquipamento(22);

    assert.deepEqual(order, ['delete', 'publish:22']);
    assert.equal(publish.mock.callCount(), 1);
  });

  it('does not publish cleanup if deletion fails', async () => {
    const service = new EquipamentoService();
    mock.method((service as any).equipamentoRepository, 'delete', async () => { throw new Error('delete failed'); });
    const publish = mock.method(rabbitMQService, 'publishEquipamentoLogsCleanup', async () => true);

    await assert.rejects(() => service.deleteEquipamento(22), /delete failed/);
    assert.equal(publish.mock.callCount(), 0);
  });

  it('still succeeds when publishing cleanup fails', async () => {
    const service = new EquipamentoService();
    mock.method((service as any).equipamentoRepository, 'delete', async () => {});
    mock.method(rabbitMQService, 'publishEquipamentoLogsCleanup', async () => { throw new Error('rabbit down'); });

    await service.deleteEquipamento(22);
  });
});
