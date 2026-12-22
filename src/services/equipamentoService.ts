import { EquipmentFilters } from '../controllers/equipamentoController';
import { EquipamentoRepository } from '../repositories/equipamentoRepository';
import { EquipamentoLogRepository } from '../repositories/equipamentoLogRepository';
import { UsuarioRepository } from '../repositories/usuarioRepository';
import { Equipamento } from '../types/Equipamento';
import { EquipamentoOnlineStatus } from '../types/EquipamentoOnlineStatus';
import { Usuario } from '../types/Usuario';
import { prisma } from '../database';
import {
  DEFAULT_TIMEOUT_ONLINE_SEGUNDOS,
  STATUS_LATENCY_BUFFER_SEGUNDOS,
} from '../constants/equipamentoStatusConstants';
import { hasEquipamentoPermission } from '../utils/equipamentoPermissionHelper';
import { formatISOString, getElapsedMsSinceLogTimestamp } from '../utils/dateUtils';
import { rabbitMQService } from './rabbitmqService';
import { logError, logInfo, logWarn } from '../utils/logger';

export class EquipamentoService {
  static readonly LOGS_CLEANUP_BATCH_SIZE = 10000;

  private equipamentoRepository = new EquipamentoRepository();
  private equipamentoLogRepository = new EquipamentoLogRepository();
  private usuarioRepository = new UsuarioRepository();

  /** Publishes cleanup after the equipment is already deleted. A publish failure is logged and does not fail the deletion. */
  async enqueueEquipamentoLogsCleanup(equipamentoIds: number[]): Promise<void> {
    if (equipamentoIds.length === 0) return;

    try {
      const published = await rabbitMQService.publishEquipamentoLogsCleanup({ equipamentoIds });
      if (!published) {
        throw new Error('RabbitMQ did not accept the cleanup message');
      }
    } catch (error) {
      logError('Failed to enqueue equipment logs cleanup; logs remain for these equipment IDs', error, {
        equipamentoIds,
      });
    }
  }

  async cleanupEquipamentoLogs(data: { equipamentoIds?: unknown }): Promise<void> {
    if (!Array.isArray(data?.equipamentoIds)) {
      throw new Error('Invalid equipamentoIds in equipment logs cleanup message');
    }

    for (const rawId of data.equipamentoIds) {
      const equipamentoId = Number(rawId);
      if (!Number.isInteger(equipamentoId) || equipamentoId <= 0) {
        logWarn('Skipping invalid equipment ID in logs cleanup', { rawId });
        continue;
      }

      const equipamento = await prisma.equipamento.findUnique({
        where: { id: equipamentoId },
        select: { id: true },
      });
      if (equipamento) {
        logWarn('Skipping logs cleanup because the equipment still exists', { equipamentoId });
        continue;
      }

      let total = 0;
      let deleted: number;
      do {
        deleted = await prisma.$executeRaw`DELETE FROM equipamento_log_grupo WHERE id_equipamento = ${equipamentoId} LIMIT ${EquipamentoService.LOGS_CLEANUP_BATCH_SIZE}`;
        total += deleted;
      } while (deleted > 0);

      logInfo('Equipment logs cleanup finished', { equipamentoId, deleted: total });
    }
  }

  async getEquipamentos(userId: number, filters: EquipmentFilters, tenantId: number): Promise<Equipamento[] | void[]> {
    const isAdmin = await this.usuarioRepository.isAdmin(userId);
    const isResponsable = await this.usuarioRepository.isResponsable(userId);
    const isManager = await this.usuarioRepository.isManager(userId);
    if(isAdmin) {
      return await this.equipamentoRepository.findAll(filters, tenantId);
    }
    if (isManager) {
      return await this.equipamentoRepository.findByManagerUser(userId, filters, tenantId);
    }
    if(isResponsable) {
      return await this.equipamentoRepository.findByResponsableUser(userId, filters, tenantId);
    }
    return [];
  }

  async getEquipamentoById(id: number, tenantId: number): Promise<Equipamento | null> {
    return this.equipamentoRepository.findById(id, tenantId);
  }

  async createEquipamento(data: Partial<Equipamento>, tenantId: number, userId?: number): Promise<Equipamento | null> {
    // Se userId foi fornecido, verificar permissões
    if (userId !== undefined) {
      const isAdmin = await this.usuarioRepository.isAdmin(userId);

      // Se não for admin, verificar se é gestor do cliente
      if (!isAdmin) {
        if (!data.id_cliente) {
          throw new Error('Cliente é obrigatório para criar equipamento');
        }

        // Verificar se o usuário é gestor do cliente
        const isManagerOfClient = await prisma.usuario_perfil_cliente.findFirst({
          where: {
            id_usuario: userId,
            id_cliente: data.id_cliente,
            id_perfil: 3, // gestor
            id_tenant: tenantId,
          }
        });

        if (!isManagerOfClient) {
          throw new Error('Usuário não tem permissão para criar equipamentos neste cliente');
        }
      }
    }

    return this.equipamentoRepository.create(data, tenantId);
  }

  async updateEquipamento(id: number, data: Partial<Equipamento>): Promise<Equipamento> {
    return this.equipamentoRepository.update(id, data);
  }

  async deleteEquipamento(id: number): Promise<void> {
    await this.equipamentoRepository.delete(id);
    await this.enqueueEquipamentoLogsCleanup([id]);
  }

  async generateApiKey(equipamentoId: number): Promise<string> {
    const apiKey = `eq_${equipamentoId}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await this.equipamentoRepository.update(equipamentoId, { api_key: apiKey });
    return apiKey;
  }

  async regenerateApiKey(equipamentoId: number): Promise<string> {
    // Primeiro remove a API key atual
    await this.equipamentoRepository.update(equipamentoId, { api_key: null });
    
    // Gera uma nova
    return this.generateApiKey(equipamentoId);
  }

  async getOnlineStatus(
    id: number,
    tenantId: number,
    userId?: number
  ): Promise<EquipamentoOnlineStatus | null> {
    if (userId) {
      const hasPermission = await hasEquipamentoPermission(userId, id);
      if (!hasPermission) {
        throw new Error('Usuário não tem permissão para visualizar status deste equipamento');
      }
    }

    const equipamento = await this.equipamentoRepository.findById(id, tenantId);
    if (!equipamento) {
      return null;
    }

    const timeoutOnlineSegundos =
      equipamento.timeout_online_segundos ?? DEFAULT_TIMEOUT_ONLINE_SEGUNDOS;
    const effectiveTimeoutSegundos =
      timeoutOnlineSegundos + STATUS_LATENCY_BUFFER_SEGUNDOS;

    const lastLogAt = await this.equipamentoLogRepository.findLatestLogTimestamp(id);

    if (!lastLogAt) {
      return {
        isOnline: false,
        lastLogAt: null,
        timeoutOnlineSegundos,
        latencyBufferSegundos: STATUS_LATENCY_BUFFER_SEGUNDOS,
        effectiveTimeoutSegundos,
      };
    }

    const elapsedMs = getElapsedMsSinceLogTimestamp(lastLogAt);
    const isOnline = elapsedMs <= effectiveTimeoutSegundos * 1000;

    return {
      isOnline,
      lastLogAt: formatISOString(lastLogAt),
      timeoutOnlineSegundos,
      latencyBufferSegundos: STATUS_LATENCY_BUFFER_SEGUNDOS,
      effectiveTimeoutSegundos,
    };
  }
}
