import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLog } from './domain/audit-log';
import { AUDIT_MODEL, auditLogSchema } from './infrastructure/audit-log.schema';
import { MongoAuditLog } from './infrastructure/mongo-audit-log';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: AUDIT_MODEL, schema: auditLogSchema }])],
  providers: [{ provide: AuditLog, useClass: MongoAuditLog }],
  exports: [AuditLog],
})
export class AuditModule {}
