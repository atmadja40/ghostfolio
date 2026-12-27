import { ActivitiesService } from '@ghostfolio/api/services/activities/activities.service';
import { DataProviderService } from '@ghostfolio/api/services/data-provider/data-provider.service';
import { ImportService } from '@ghostfolio/api/services/import/import.service';
import { PortfolioService } from '@ghostfolio/api/services/portfolio/portfolio.service';
import { PrismaService } from '@ghostfolio/api/services/prisma/prisma.service';
import { PropertyService } from '@ghostfolio/api/services/property/property.service';
import { SubscriptionService } from '@ghostfolio/api/services/subscription/subscription.service';
import {
  DEFAULT_CURRENCY,
  PROPERTY_IS_READ_ONLY_MODE
} from '@ghostfolio/common/config';
import { RequestWithUser, UserWithSettings } from '@ghostfolio/common/types';

import { Injectable, Logger } from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';

@Injectable()
export class AutomatedDividendImportService {
  private readonly logger = new Logger(AutomatedDividendImportService.name);

  public constructor(
    private readonly activitiesService: ActivitiesService,
    private readonly dataProviderService: DataProviderService,
    private readonly moduleRef: ModuleRef,
    private readonly prismaService: PrismaService,
    private readonly propertyService: PropertyService,
    private readonly subscriptionService: SubscriptionService
  ) {}

  public async importDividendsForAllUsers(): Promise<number> {
    const isReadOnlyMode =
      (await this.propertyService.getByKey(PROPERTY_IS_READ_ONLY_MODE)) ===
      true;

    if (isReadOnlyMode) {
      this.logger.log(
        'Read-only mode is enabled. Skipping automated dividend import.'
      );
      return 0;
    }

    let holdingsWithoutAssetProfile = 0;
    let totalCandidateDividends = 0;
    let totalDuplicateDividends = 0;
    let totalHoldings = 0;
    let totalImportedDividends = 0;
    let totalInvalidDividends = 0;
    let totalPremiumSkippedHoldings = 0;
    let totalUsers = 0;
    let totalAmbiguousAccounts = 0;

    try {
      const users = await this.prismaService.user.findMany({
        select: {
          createdAt: true,
          id: true,
          subscriptions: true
        }
      });

      totalUsers = users.length;

      for (const user of users) {
        try {
          const settingsRecord = await this.prismaService.settings.findUnique({
            where: { userId: user.id }
          });

          const userCurrency =
            (
              settingsRecord?.settings as UserWithSettings['settings']['settings']
            )?.baseCurrency ?? DEFAULT_CURRENCY;

          // Resolve the user's subscription the same way UserService does,
          // so that premium data providers are handled like in the manual
          // dividend import (getDividends returns [] for Basic users).
          const subscription = await this.subscriptionService.getSubscription({
            createdAt: user.createdAt,
            subscriptions: user.subscriptions
          });

          // Create an isolated NestJS request context for this user.
          const contextId = ContextIdFactory.create();

          const request = {
            user: {
              id: user.id,
              settings: settingsRecord,
              subscription
            }
          } as unknown as RequestWithUser;

          this.moduleRef.registerRequestByContextId(request, contextId);

          // Resolve request-scoped services using the user's context.
          const portfolioService = await this.moduleRef.resolve(
            PortfolioService,
            contextId,
            { strict: false }
          );

          const importService = await this.moduleRef.resolve(
            ImportService,
            contextId,
            { strict: false }
          );

          const holdings = await portfolioService.getHoldings({
            dateRange: 'max',
            userId: user.id
          });

          totalHoldings += holdings.length;

          for (const holding of holdings) {
            const { dataSource, symbol } = holding.assetProfile ?? {};

            if (!dataSource || !symbol) {
              holdingsWithoutAssetProfile++;
              continue;
            }

            // Skip holdings whose data source requires Ghostfolio Premium
            // when the user has a Basic subscription: getDividends would
            // return [] and the skip would be indistinguishable from
            // "no dividends found".
            if (
              this.dataProviderService.isPremiumRequired({
                dataSource,
                subscription
              })
            ) {
              totalPremiumSkippedHoldings++;

              this.logger.warn(
                `Skipping dividend for user ${user.id}, ` +
                  `${dataSource}/${symbol}: data source requires Ghostfolio Premium and the user has a Basic subscription.`
              );

              continue;
            }

            const candidateDividends = await importService.getDividends({
              dataSource,
              subscription,
              symbol,
              userCurrency,
              userId: user.id
            });

            totalCandidateDividends += candidateDividends.length;

            for (const dividendActivity of candidateDividends) {
              if (dividendActivity.error) {
                totalDuplicateDividends++;
                continue;
              }

              if (dividendActivity.quantity <= 0) {
                totalInvalidDividends++;
                continue;
              }

              const currency =
                dividendActivity.assetProfile.currency ?? userCurrency;

              // Never assign a dividend to an arbitrary account.
              // ImportService only supplies accountId when the account
              // can be determined unambiguously.
              const accountId = dividendActivity.accountId;

              if (!accountId) {
                totalAmbiguousAccounts++;

                this.logger.warn(
                  `Skipping dividend for user ${user.id}, ` +
                    `${dataSource}/${symbol}: account could not be determined unambiguously.`
                );

                continue;
              }

              await this.activitiesService.createActivity({
                accountId,
                comment: 'Automated Dividend Import',
                currency,
                date: dividendActivity.date,
                fee: dividendActivity.fee ?? 0,
                quantity: dividendActivity.quantity,
                type: 'DIVIDEND',
                unitPrice: dividendActivity.unitPrice,
                SymbolProfile: {
                  connectOrCreate: {
                    create: {
                      currency,
                      dataSource: dividendActivity.assetProfile.dataSource,
                      name: dividendActivity.assetProfile.name,
                      symbol: dividendActivity.assetProfile.symbol,
                      userId:
                        dividendActivity.assetProfile.dataSource === 'MANUAL'
                          ? user.id
                          : undefined
                    },
                    where: {
                      dataSource_symbol: {
                        dataSource: dividendActivity.assetProfile.dataSource,
                        symbol: dividendActivity.assetProfile.symbol
                      }
                    }
                  }
                },
                tags: [],
                updateAccountBalance: false,
                user: { connect: { id: user.id } },
                userId: user.id
              });

              totalImportedDividends++;
            }
          }
        } catch (error) {
          this.logger.error(
            `Error importing dividends for user ${user.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
            error instanceof Error ? error.stack : undefined
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Error running automated dividend import: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined
      );
    }

    this.logger.log(
      `Automated dividend import: ` +
        `users=${totalUsers}, ` +
        `holdings=${totalHoldings}, ` +
        `candidates=${totalCandidateDividends}, ` +
        `duplicates=${totalDuplicateDividends}, ` +
        `invalid=${totalInvalidDividends}, ` +
        `missingAssetProfile=${holdingsWithoutAssetProfile}, ` +
        `ambiguousAccounts=${totalAmbiguousAccounts}, ` +
        `premiumSkipped=${totalPremiumSkippedHoldings}, ` +
        `imported=${totalImportedDividends}`
    );

    return totalImportedDividends;
  }
}
