import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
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
import { IdPipe } from '../../../common/pipes/object-id.pipe';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import { toPage } from '../../../common/utils/to-page';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { toCustomFieldsJson } from '../../custom-fields/presentation/custom-field-values.dto';
import { BrandService } from '../application/brand.service';
import { CategoryService } from '../application/category.service';
import { UnitService } from '../application/unit.service';
import type { Brand } from '../domain/brand';
import type { Category } from '../domain/category';
import type { Unit } from '../domain/unit';
import {
  BrandDto,
  BrandNameDto,
  BrandPageQueryDto,
  CatalogStatusDto,
  CatalogStatusQueryDto,
  CategoryDto,
  CategoryInputDto,
  CreateUnitDto,
  UnitDto,
  UnitNameDto,
} from './catalog.dto';

const READ = PERMISSION.catalogRead;
const MANAGE = PERMISSION.catalogManage;

const unitDto = (unit: Unit): UnitDto => ({ ...unit });
const brandDto = (brand: Brand): BrandDto => ({ ...brand });
const categoryDto = (category: Category): CategoryDto => ({
  ...category,
  ancestorIds: [...category.ancestorIds],
  customFields: toCustomFieldsJson(category.customFields),
});

@ApiTags('catalog')
@Controller('tenant/units')
export class UnitsController {
  constructor(private readonly units: UnitService) {}

  @RequireLocationPermission(READ)
  @Get()
  @ApiEnvelope(UnitDto, 'array')
  async list(@CurrentTenant() access: TenantAccess, @Query() { status }: CatalogStatusQueryDto) {
    return (await this.units.list(access.scope, status)).map(unitDto);
  }

  @RequireLocationPermission(READ)
  @Get(':id')
  @ApiEnvelope(UnitDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return unitDto(await this.units.get(access.scope, id));
  }

  @RequireTenantPermission(MANAGE)
  @Post()
  @ApiEnvelope(UnitDto, 'object', 201)
  async create(
    @Body() { code, name }: CreateUnitDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return unitDto(await this.units.create(toTenantActor(auth, meta), { code, name }));
  }

  @RequireTenantPermission(MANAGE)
  @Put(':id')
  @ApiEnvelope(UnitDto)
  async rename(
    @Param('id', IdPipe) id: string,
    @Body() { name }: UnitNameDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return unitDto(await this.units.rename(toTenantActor(auth, meta), id, name));
  }

  @RequireTenantPermission(MANAGE)
  @Put(':id/status')
  @ApiEnvelope(UnitDto)
  async setStatus(
    @Param('id', IdPipe) id: string,
    @Body() { status }: CatalogStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return unitDto(await this.units.setStatus(toTenantActor(auth, meta), id, status));
  }
}

@ApiTags('catalog')
@Controller('tenant/brands')
export class BrandsController {
  constructor(private readonly brands: BrandService) {}

  @RequireLocationPermission(READ)
  @Get()
  @ApiEnvelope(BrandDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: BrandPageQueryDto) {
    const { status, q } = query;
    return toPage(await this.brands.page(access.scope, query, { status, q }), brandDto);
  }

  @RequireLocationPermission(READ)
  @Get(':id')
  @ApiEnvelope(BrandDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return brandDto(await this.brands.get(access.scope, id));
  }

  @RequireTenantPermission(MANAGE)
  @Post()
  @ApiEnvelope(BrandDto, 'object', 201)
  async create(
    @Body() { name }: BrandNameDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return brandDto(await this.brands.create(toTenantActor(auth, meta), name));
  }

  @RequireTenantPermission(MANAGE)
  @Put(':id')
  @ApiEnvelope(BrandDto)
  async rename(
    @Param('id', IdPipe) id: string,
    @Body() { name }: BrandNameDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return brandDto(await this.brands.rename(toTenantActor(auth, meta), id, name));
  }

  @RequireTenantPermission(MANAGE)
  @Put(':id/status')
  @ApiEnvelope(BrandDto)
  async setStatus(
    @Param('id', IdPipe) id: string,
    @Body() { status }: CatalogStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return brandDto(await this.brands.setStatus(toTenantActor(auth, meta), id, status));
  }
}

@ApiTags('catalog')
@Controller('tenant/categories')
export class CategoriesController {
  constructor(private readonly categories: CategoryService) {}

  /** All categories at once; the tree has at most three levels. */
  @RequireLocationPermission(READ)
  @Get()
  @ApiEnvelope(CategoryDto, 'array')
  async list(@CurrentTenant() access: TenantAccess, @Query() { status }: CatalogStatusQueryDto) {
    return (await this.categories.list(access.scope, status)).map(categoryDto);
  }

  @RequireLocationPermission(READ)
  @Get(':id')
  @ApiEnvelope(CategoryDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return categoryDto(await this.categories.get(access.scope, id));
  }

  @RequireTenantPermission(MANAGE)
  @Post()
  @ApiEnvelope(CategoryDto, 'object', 201)
  async create(
    @Body() body: CategoryInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return categoryDto(await this.categories.create(toTenantActor(auth, meta), body));
  }

  /** A different `parentId` moves the category together with its subcategories. */
  @RequireTenantPermission(MANAGE)
  @Put(':id')
  @ApiEnvelope(CategoryDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: CategoryInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return categoryDto(await this.categories.update(toTenantActor(auth, meta), id, body));
  }

  @RequireTenantPermission(MANAGE)
  @Put(':id/status')
  @ApiEnvelope(CategoryDto)
  async setStatus(
    @Param('id', IdPipe) id: string,
    @Body() { status }: CatalogStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return categoryDto(await this.categories.setStatus(toTenantActor(auth, meta), id, status));
  }
}
