import { EurekaService } from './eureka.service';
import { appConfig, eurekaConfig } from '../../config/app.config';

/**
 * Unit test cho EurekaService của blockchain-suite.
 *
 * Service này chịu trách nhiệm đăng ký `lb://blockchain-suite` vào Eureka để
 * api-gateway phân giải được route. Mock `fetch` để kiểm tra payload và URL.
 */
describe('EurekaService (blockchain-suite)', () => {
  let service: EurekaService;
  let fetchMock: jest.Mock;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.useFakeTimers();
    fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    stdoutSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    stderrSpy = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);

    service = new EurekaService();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  it('should_registerInstance_When_moduleInit', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    service.onModuleInit();
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain(`/apps/${eurekaConfig.serviceName.toUpperCase()}`);
    expect(options.method).toBe('POST');
  });

  it('should_sendInstancePayload_With_PortAndInstanceId', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    service.onModuleInit();
    await flushPromises();

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.instance.instanceId).toBe(
      `${eurekaConfig.instanceHost}:${eurekaConfig.serviceName}:${appConfig.port}`,
    );
    expect(body.instance.app).toBe(eurekaConfig.serviceName.toUpperCase());
    expect(body.instance.port).toEqual({
      $: appConfig.port,
      '@enabled': 'true',
    });
    expect(body.instance.dataCenterInfo.name).toBe('MyOwn');
  });

  it('should_notRegister_When_eurekaDisabled', async () => {
    process.env.EUREKA_ENABLED = 'false';
    jest.resetModules();
    const { EurekaService: Fresh } = require('./eureka.service');
    const fresh = new Fresh();

    fresh.onModuleInit();
    await flushPromises();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should_logWarning_When_registerFails', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'boom',
    });

    service.onModuleInit();
    await flushPromises();

    expect(stdoutSpy).toHaveBeenCalled();
  });

  it('should_logError_When_registerThrows', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));

    service.onModuleInit();
    await flushPromises();

    expect(stderrSpy).toHaveBeenCalled();
  });

  it('should_sendHeartbeat_When_intervalElapses', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    service.onModuleInit();
    await flushPromises();
    fetchMock.mockClear();

    jest.advanceTimersByTime(eurekaConfig.heartbeatIntervalMs);
    await flushPromises();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
  });

  it('should_reregister_When_heartbeatReturns404', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    service.onModuleInit();
    await flushPromises();
    fetchMock.mockClear();

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 404,
      text: async () => 'not found',
    });
    jest.advanceTimersByTime(eurekaConfig.heartbeatIntervalMs);
    await flushPromises();

    // 1 lần heartbeat (PUT) + 1 lần đăng ký lại (POST)
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
  });

  it('should_logWarning_When_heartbeatThrows', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    service.onModuleInit();
    await flushPromises();
    fetchMock.mockClear();

    fetchMock.mockRejectedValue(new Error('heartbeat fail'));
    jest.advanceTimersByTime(eurekaConfig.heartbeatIntervalMs);
    await flushPromises();

    expect(stdoutSpy).toHaveBeenCalled();
  });

  it('should_clearHeartbeatTimer_When_moduleDestroy', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '' });

    service.onModuleInit();
    await flushPromises();
    fetchMock.mockClear();

    service.onModuleDestroy();
    jest.advanceTimersByTime(eurekaConfig.heartbeatIntervalMs * 3);
    await flushPromises();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
