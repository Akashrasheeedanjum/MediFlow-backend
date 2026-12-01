import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../common/decorators/api-envelope.decorator';
import { StatusDto } from '../../common/dto/envelope.dto';
import { DatabaseHealth } from '../../core/contracts/database-health';
import { DomainError } from '../../core/contracts/domain-error';

@ApiTags('health')
@SkipThrottle({ default: true, auth: true })
@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseHealth) {}

  @Public()
  @Get('live')
  @ApiEnvelope(StatusDto)
  live(): StatusDto {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  @ApiEnvelope(StatusDto)
  async ready(): Promise<StatusDto> {
    if (!(await this.database.isHealthy())) {
      throw new DomainError('unavailable', 'DATABASE_UNAVAILABLE', 'The database is unavailable');
    }
    return { status: 'ok' };
  }
}
