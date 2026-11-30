import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { withConnectionLimit } from './connection-limit';

@Injectable()
export class DatabaseService extends PrismaClient implements OnModuleInit {
  // Nest has no provider for the options: it passes nothing, and the default applies.
  constructor(@Optional() options: Prisma.PrismaClientOptions = {}) {
    // A caller that names its own datasource keeps it as given.
    const named = options.datasourceUrl ?? options.datasources;
    const url = named ? undefined : withConnectionLimit(process.env.DATABASE_URL);
    super(url ? { ...options, datasourceUrl: url } : options);
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
