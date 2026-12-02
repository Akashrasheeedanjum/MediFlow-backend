import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentTenant,
  CurrentUser,
  ReqMeta,
  RequireLocationPermission,
  RequireTenantPermission,
  type RequestMeta,
} from '../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../common/decorators/api-envelope.decorator';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { SettingsService } from '../application/settings.service';
import {
  currencyCodes,
  currencyDigits,
  timeZoneNames,
  type StoredCompanySettings,
} from '../domain/company-settings';
import { formatNumber, type DocumentSeries } from '../domain/document-number';
import {
  CompanySettingsDto,
  CompanySettingsInputDto,
  DocumentSeriesDto,
  DocumentSeriesInputDto,
  DocumentTypeParamDto,
  SettingsOptionsDto,
} from './settings.dto';

const toDto = (settings: StoredCompanySettings): CompanySettingsDto => ({
  ...settings,
  expiryWindows: [...settings.expiryWindows],
  currencyDigits: settings.currency ? currencyDigits(settings.currency) : null,
});

const toSeriesDto = (series: DocumentSeries): DocumentSeriesDto => ({
  ...series,
  example: formatNumber(series, 'MAIN', 1),
});

@ApiTags('settings')
@Controller('tenant/settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @RequireLocationPermission(PERMISSION.settingsRead)
  @Get()
  @ApiEnvelope(CompanySettingsDto)
  async get(@CurrentTenant() access: TenantAccess) {
    return toDto(await this.settings.get(access.scope));
  }

  @RequireTenantPermission(PERMISSION.settingsManage)
  @Put()
  @ApiEnvelope(CompanySettingsDto)
  async update(
    @Body() body: CompanySettingsInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const { currency, timeZone, pricesIncludeTax, taxRounding, expiryWindows } = body;
    const input = { currency, timeZone, pricesIncludeTax, taxRounding, expiryWindows };
    return toDto(await this.settings.update(toTenantActor(auth, meta), input));
  }

  @RequireLocationPermission(PERMISSION.settingsRead)
  @Get('options')
  @ApiEnvelope(SettingsOptionsDto)
  options(): SettingsOptionsDto {
    return {
      currencies: currencyCodes().map((code) => ({ code, digits: currencyDigits(code) })),
      timeZones: timeZoneNames(),
    };
  }

  @RequireLocationPermission(PERMISSION.settingsRead)
  @Get('numbering')
  @ApiEnvelope(DocumentSeriesDto, 'array')
  async listSeries(@CurrentTenant() access: TenantAccess) {
    return (await this.settings.listSeries(access.scope)).map(toSeriesDto);
  }

  @RequireTenantPermission(PERMISSION.settingsManage)
  @Put('numbering/:type')
  @ApiEnvelope(DocumentSeriesDto)
  async updateSeries(
    @Param() { type }: DocumentTypeParamDto,
    @Body() body: DocumentSeriesInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const { prefix, padding, perLocation } = body;
    const input = { type, prefix, padding, perLocation };
    return toSeriesDto(await this.settings.updateSeries(toTenantActor(auth, meta), input));
  }
}
