import { ActivitiesService } from '@ghostfolio/api/services/activities/activities.service';
import { DataProviderService } from '@ghostfolio/api/services/data-provider/data-provider.service';
import { ImportService } from '@ghostfolio/api/services/import/import.service';
import { PortfolioService } from '@ghostfolio/api/services/portfolio/portfolio.service';
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import { PropertyService } from '@ghostfolio/api/services/property/property.service';
import { SubscriptionService } from '@ghostfolio/api/services/subscription/subscription.service';

import { ModuleRef } from '@nestjs/core';

import { AutomatedDividendImportService } from './automated-dividend-import.service';

describe('AutomatedDividendImportService', () => {
  let activitiesService: ActivitiesService;
  let automatedDividendImportService: AutomatedDividendImportService;
  let dataProviderService: DataProviderService;
  let importService: ImportService;
  let moduleRef: ModuleRef;
  let portfolioService: PortfolioService;
  let prismaService: PrismaService;
  let propertyService: PropertyService;
  let subscriptionService: SubscriptionService;

  beforeEach(() => {
    activitiesService = {
      createActivity: jest.fn()
    } as any;

    dataProviderService = {
      isPremiumRequired: jest.fn()
    } as any;

    importService = {
      getDividends: jest.fn()
    } as any;

    portfolioService = {
      getHoldings: jest.fn()
    } as any;

    moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn()
    } as any;

    prismaService = {
      settings: {
        findUnique: jest.fn()
      },
      user: {
        findMany: jest.fn()
      }
    } as any;

    propertyService = {
      getByKey: jest.fn()
    } as any;

    subscriptionService = {
      getSubscription: jest.fn()
    } as any;

    jest.spyOn(moduleRef, 'resolve').mockImplementation(async (token: any) => {
      if (token === PortfolioService) {
        return portfolioService;
      }

      if (token === ImportService) {
        return importService;
      }

      throw new Error(`Unexpected provider: ${token?.name}`);
    });

    jest.spyOn(dataProviderService, 'isPremiumRequired').mockReturnValue(false);

    jest
      .spyOn(subscriptionService, 'getSubscription')
      .mockResolvedValue({ type: 'Basic' } as any);

    automatedDividendImportService = new AutomatedDividendImportService(
      activitiesService,
      dataProviderService,
      moduleRef,
      prismaService,
      propertyService,
      subscriptionService
    );
  });

  it('should import dividends automatically for active users', async () => {
    jest.spyOn(propertyService, 'getByKey').mockResolvedValue(false);

    jest.spyOn(prismaService.user, 'findMany').mockResolvedValue([
      {
        createdAt: new Date('2020-01-01'),
        id: 'user-1',
        subscriptions: []
      }
    ] as any);

    jest.spyOn(prismaService.settings, 'findUnique').mockResolvedValue({
      settings: {
        baseCurrency: 'USD'
      }
    } as any);

    jest.spyOn(portfolioService, 'getHoldings').mockResolvedValue([
      {
        assetProfile: {
          dataSource: 'YAHOO',
          symbol: 'AAPL'
        },
        quantity: 10
      }
    ] as any);

    jest.spyOn(importService, 'getDividends').mockResolvedValue([
      {
        accountId: 'acc-1',
        assetProfile: {
          currency: 'USD',
          dataSource: 'YAHOO',
          name: 'Apple Inc.',
          symbol: 'AAPL'
        },
        date: new Date('2026-05-01'),
        error: undefined,
        fee: 0,
        quantity: 10,
        type: 'DIVIDEND',
        unitPrice: 0.25,
        value: 2.5
      }
    ] as any);

    const importedCount =
      await automatedDividendImportService.importDividendsForAllUsers();

    expect(importedCount).toBe(1);

    expect(moduleRef.registerRequestByContextId).toHaveBeenCalledTimes(1);

    expect(importService.getDividends).toHaveBeenCalledWith({
      dataSource: 'YAHOO',
      subscription: { type: 'Basic' },
      symbol: 'AAPL',
      userCurrency: 'USD',
      userId: 'user-1'
    });

    expect(moduleRef.resolve).toHaveBeenCalledWith(
      PortfolioService,
      expect.any(Object),
      { strict: false }
    );

    expect(moduleRef.resolve).toHaveBeenCalledWith(
      ImportService,
      expect.any(Object),
      { strict: false }
    );

    expect(activitiesService.createActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        comment: 'Automated Dividend Import',
        quantity: 10,
        type: 'DIVIDEND',
        unitPrice: 0.25,
        userId: 'user-1'
      })
    );
  });

  it('should skip import if read-only mode is enabled', async () => {
    jest.spyOn(propertyService, 'getByKey').mockResolvedValue(true);

    const importedCount =
      await automatedDividendImportService.importDividendsForAllUsers();

    expect(importedCount).toBe(0);
    expect(prismaService.user.findMany).not.toHaveBeenCalled();
    expect(moduleRef.resolve).not.toHaveBeenCalled();
  });

  it('should not assign a dividend to an arbitrary account', async () => {
    jest.spyOn(propertyService, 'getByKey').mockResolvedValue(false);

    jest.spyOn(prismaService.user, 'findMany').mockResolvedValue([
      {
        createdAt: new Date('2020-01-01'),
        id: 'user-1',
        subscriptions: []
      }
    ] as any);

    jest.spyOn(prismaService.settings, 'findUnique').mockResolvedValue({
      settings: {
        baseCurrency: 'USD'
      }
    } as any);

    jest.spyOn(portfolioService, 'getHoldings').mockResolvedValue([
      {
        assetProfile: {
          dataSource: 'YAHOO',
          symbol: 'AAPL'
        },
        quantity: 10
      }
    ] as any);

    jest.spyOn(importService, 'getDividends').mockResolvedValue([
      {
        accountId: undefined,
        assetProfile: {
          currency: 'USD',
          dataSource: 'YAHOO',
          name: 'Apple Inc.',
          symbol: 'AAPL'
        },
        date: new Date('2026-05-01'),
        error: undefined,
        fee: 0,
        quantity: 10,
        type: 'DIVIDEND',
        unitPrice: 0.25,
        value: 2.5
      }
    ] as any);

    const importedCount =
      await automatedDividendImportService.importDividendsForAllUsers();

    expect(importedCount).toBe(0);
    expect(activitiesService.createActivity).not.toHaveBeenCalled();
  });

  it('should skip holdings of a premium data source for Basic users', async () => {
    jest.spyOn(propertyService, 'getByKey').mockResolvedValue(false);

    jest.spyOn(prismaService.user, 'findMany').mockResolvedValue([
      {
        createdAt: new Date('2020-01-01'),
        id: 'user-1',
        subscriptions: []
      }
    ] as any);

    jest.spyOn(prismaService.settings, 'findUnique').mockResolvedValue({
      settings: {
        baseCurrency: 'USD'
      }
    } as any);

    jest.spyOn(portfolioService, 'getHoldings').mockResolvedValue([
      {
        assetProfile: {
          dataSource: 'EOD_HISTORICAL_DATA',
          symbol: 'AAPL'
        },
        quantity: 10
      }
    ] as any);

    jest.spyOn(dataProviderService, 'isPremiumRequired').mockReturnValue(true);

    const importedCount =
      await automatedDividendImportService.importDividendsForAllUsers();

    expect(importedCount).toBe(0);
    expect(importService.getDividends).not.toHaveBeenCalled();
    expect(activitiesService.createActivity).not.toHaveBeenCalled();
  });

  it('should import dividends of a premium data source for Premium users', async () => {
    jest.spyOn(propertyService, 'getByKey').mockResolvedValue(false);

    jest
      .spyOn(subscriptionService, 'getSubscription')
      .mockResolvedValue({ type: 'Premium' } as any);

    jest.spyOn(prismaService.user, 'findMany').mockResolvedValue([
      {
        createdAt: new Date('2020-01-01'),
        id: 'user-1',
        subscriptions: []
      }
    ] as any);

    jest.spyOn(prismaService.settings, 'findUnique').mockResolvedValue({
      settings: {
        baseCurrency: 'USD'
      }
    } as any);

    jest.spyOn(portfolioService, 'getHoldings').mockResolvedValue([
      {
        assetProfile: {
          dataSource: 'EOD_HISTORICAL_DATA',
          symbol: 'AAPL'
        },
        quantity: 10
      }
    ] as any);

    jest.spyOn(importService, 'getDividends').mockResolvedValue([
      {
        accountId: 'acc-1',
        assetProfile: {
          currency: 'USD',
          dataSource: 'EOD_HISTORICAL_DATA',
          name: 'Apple Inc.',
          symbol: 'AAPL'
        },
        date: new Date('2026-05-01'),
        error: undefined,
        fee: 0,
        quantity: 10,
        type: 'DIVIDEND',
        unitPrice: 0.25,
        value: 2.5
      }
    ] as any);

    const importedCount =
      await automatedDividendImportService.importDividendsForAllUsers();

    expect(importedCount).toBe(1);

    expect(importService.getDividends).toHaveBeenCalledWith({
      dataSource: 'EOD_HISTORICAL_DATA',
      subscription: { type: 'Premium' },
      symbol: 'AAPL',
      userCurrency: 'USD',
      userId: 'user-1'
    });

    expect(activitiesService.createActivity).toHaveBeenCalledTimes(1);
  });
});
