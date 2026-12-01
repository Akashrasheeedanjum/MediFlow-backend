import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UserRepository } from './domain/repositories/user.repository';
import { MongoUserRepository } from './infrastructure/persistence/mongo-user.repository';
import { USER_MODEL, userSchema } from './infrastructure/persistence/user.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: USER_MODEL, schema: userSchema }])],
  providers: [{ provide: UserRepository, useClass: MongoUserRepository }],
  exports: [UserRepository],
})
export class IdentityModule {}
