import '../setup';
import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../../../src/database';
import { ClienteRepository } from '../../../src/repositories/clienteRepository';
import { ClienteService } from '../../../src/services/clienteService';
import { rabbitMQService } from '../../../src/services/rabbitmqService';

describe('client deletion', () => {
  afterEach(() => mock.restoreAll());

  it('reads the equipment IDs of the client before deleting it', async () => {
    const order: string[] = [];
    const tx = {
      equipamento: {
        findMany: async (args: any) => {
          order.push(`find:${args.where.id_cliente}`);
          return [{ id: 3 }, { id: 7 }];
        },
      },
      cliente: { delete: async () => { order.push('delete'); return {}; } },
    };
    mock.method(prisma, '$transaction', async (fn: any) => fn(tx));

    const ids = await new ClienteRepository().delete(5);

    assert.deepEqual(ids, [3, 7]);
    assert.deepEqual(order, ['find:5', 'delete']);
  });

  it('publishes cleanup for the equipment of the deleted client', async () => {
    const service = new ClienteService();
    mock.method((service as any).clienteRepository, 'delete', async () => [3, 7]);
    const publish = mock.method(rabbitMQService, 'publishEquipamentoLogsCleanup', async () => true);

    await service.deleteCliente(5);

    assert.equal(publish.mock.callCount(), 1);
    assert.deepEqual(publish.mock.calls[0].arguments[0], { equipamentoIds: [3, 7] });
  });

  it('publishes nothing when the client has no equipment', async () => {
    const service = new ClienteService();
    mock.method((service as any).clienteRepository, 'delete', async () => []);
    const publish = mock.method(rabbitMQService, 'publishEquipamentoLogsCleanup', async () => true);

    await service.deleteCliente(5);

    assert.equal(publish.mock.callCount(), 0);
  });

  it('still succeeds when publishing cleanup fails', async () => {
    const service = new ClienteService();
    mock.method((service as any).clienteRepository, 'delete', async () => [3]);
    mock.method(rabbitMQService, 'publishEquipamentoLogsCleanup', async () => { throw new Error('rabbit down'); });

    await service.deleteCliente(5);
  });
});
