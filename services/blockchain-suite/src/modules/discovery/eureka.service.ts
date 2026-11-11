import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createLogger } from '@ioes/common-node';
import { appConfig, eurekaConfig } from '../../config/app.config';

/**
 * Đăng ký blockchain-suite vào Eureka để api-gateway (Spring Cloud Gateway)
 * phân giải được `lb://blockchain-suite`.
 *
 * Không đăng ký thì gateway trả 503 cho mọi request tới /api/certificates/**
 * và /api/blockchain/**.
 *
 * Dùng fetch trực tiếp (không phụ thuộc `eureka-js-client`) để service này
 * không cần thêm dependency — cùng cách `EurekaClient` của common-node làm.
 */
@Injectable()
export class EurekaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger('BlockchainEurekaService');
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private instanceId = '';

  onModuleInit(): void {
    if (!eurekaConfig.enabled) {
      this.logger.warn(
        'Eureka disabled — gateway sẽ không định tuyến được tới blockchain-suite',
      );
      return;
    }

    this.instanceId = `${eurekaConfig.instanceHost}:${eurekaConfig.serviceName}:${appConfig.port}`;
    void this.register();
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), eurekaConfig.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
  }

  private get eurekaBase(): string {
    const base = eurekaConfig.serverUrl.replace(/\/+$/, '');
    return base.endsWith('/eureka') ? base : `${base}/eureka`;
  }

  private buildInstance(): Record<string, unknown> {
    return {
      instanceId: this.instanceId,
      hostName: eurekaConfig.instanceHost,
      app: eurekaConfig.serviceName.toUpperCase(),
      ipAddr: eurekaConfig.instanceHost,
      port: { $: appConfig.port, '@enabled': 'true' },
      securePort: { $: appConfig.port, '@enabled': 'false' },
      statusPageUrl: `http://${eurekaConfig.instanceHost}:${appConfig.port}/health`,
      healthCheckUrl: `http://${eurekaConfig.instanceHost}:${appConfig.port}/health`,
      homePageUrl: `http://${eurekaConfig.instanceHost}:${appConfig.port}/`,
      vipAddress: eurekaConfig.serviceName,
      secureVipAddress: eurekaConfig.serviceName,
      dataCenterInfo: {
        '@class': 'com.netflix.appinfo.InstanceInfo$DefaultDataCenterInfo',
        name: 'MyOwn',
      },
      leaseInfo: {
        renewalIntervalInSecs: Math.floor(eurekaConfig.heartbeatIntervalMs / 1000),
        durationInSecs: 90,
      },
    };
  }

  private async register(): Promise<void> {
    try {
      const response = await fetch(
        `${this.eurekaBase}/apps/${eurekaConfig.serviceName.toUpperCase()}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ instance: this.buildInstance() }),
        },
      );

      if (response.ok || response.status === 204) {
        this.logger.log(
          `Đã đăng ký Eureka: ${eurekaConfig.serviceName} tại cổng ${appConfig.port}`,
        );
        return;
      }
      this.logger.warn(`Đăng ký Eureka thất bại: ${response.status} ${await response.text()}`);
    } catch (err) {
      this.logger.error(`Lỗi đăng ký Eureka: ${(err as Error).message}`);
    }
  }

  private async heartbeat(): Promise<void> {
    try {
      const response = await fetch(
        `${this.eurekaBase}/apps/${eurekaConfig.serviceName.toUpperCase()}/${this.instanceId}`,
        { method: 'PUT', headers: { Accept: 'application/json' } },
      );

      if (response.status === 404) {
        this.logger.warn('Eureka instance không còn tồn tại — đăng ký lại');
        await this.register();
      }
    } catch (err) {
      this.logger.warn(`Lỗi heartbeat Eureka: ${(err as Error).message}`);
    }
  }
}
