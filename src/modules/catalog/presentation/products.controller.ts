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
import { maySeeCosts, ProductService, type ProductInput } from '../application/product.service';
import {
  BULK_LIMIT,
  DOSAGE_FORMS,
  MAX_PACKAGING_LEVELS,
  type PackagingLevel,
  type Product,
} from '../domain/product';
import { MAX_FACTOR } from '../domain/quantity';
import {
  BulkProductStatusDto,
  CreateProductDto,
  PackagingLevelDto,
  ProductDto,
  ProductInputDto,
  ProductLookupDto,
  ProductLookupQueryDto,
  ProductOptionsDto,
  ProductPageQueryDto,
  ProductStatusInputDto,
  UpdateProductDto,
} from './product.dto';

/** Costs are left out entirely, not just emptied, when the caller may not see them. */
function levelDto({ cost, ...level }: PackagingLevel, costsVisible: boolean): PackagingLevelDto {
  return costsVisible ? { ...level, cost } : level;
}

export function productDto(product: Product, costsVisible: boolean): ProductDto {
  return {
    ...product,
    packaging: product.packaging.map((level) => levelDto(level, costsVisible)),
    costsVisible,
    customFields: toCustomFieldsJson(product.customFields),
  };
}

const inputOf = (body: ProductInputDto): ProductInput => ({
  name: body.name,
  sku: body.sku,
  genericName: body.genericName,
  brandId: body.brandId,
  categoryId: body.categoryId,
  manufacturer: body.manufacturer,
  dosageForm: body.dosageForm,
  strength: body.strength,
  description: body.description,
  baseUnitId: body.baseUnitId,
  taxClassId: body.taxClassId,
  ...(body.tracksBatches !== undefined && { tracksBatches: body.tracksBatches }),
  packaging: body.packaging.map(({ cost, ...level }) => ({
    ...level,
    ...(cost !== undefined && { cost }),
  })),
  currency: body.currency,
  customFields: body.customFields,
});

@ApiTags('products')
@Controller('tenant/products')
export class ProductsController {
  constructor(private readonly products: ProductService) {}

  @RequireLocationPermission(PERMISSION.catalogRead)
  @Get()
  @ApiEnvelope(ProductDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: ProductPageQueryDto) {
    const { q, status, categoryId, brandId, dosageForm, genericName } = query;
    const filter = { q, status, categoryId, brandId, dosageForm, genericName };
    const visible = maySeeCosts(access);
    const page = await this.products.page(access.scope, query, filter);
    return toPage(page, (product) => productDto(product, visible));
  }

  @RequireLocationPermission(PERMISSION.catalogRead)
  @Get('options')
  @ApiEnvelope(ProductOptionsDto)
  options(): ProductOptionsDto {
    return {
      dosageForms: [...DOSAGE_FORMS],
      maxPackagingLevels: MAX_PACKAGING_LEVELS,
      maxFactor: MAX_FACTOR,
      bulkLimit: BULK_LIMIT,
    };
  }

  /** For scanners: a barcode, or else an SKU. */
  @RequireLocationPermission(PERMISSION.catalogRead)
  @Get('lookup')
  @ApiEnvelope(ProductLookupDto)
  async lookup(@CurrentTenant() access: TenantAccess, @Query() { code }: ProductLookupQueryDto) {
    const found = await this.products.lookup(access.scope, code);
    return { ...found, product: productDto(found.product, maySeeCosts(access)) };
  }

  @RequireLocationPermission(PERMISSION.catalogRead)
  @Get(':id')
  @ApiEnvelope(ProductDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return productDto(await this.products.get(access.scope, id), maySeeCosts(access));
  }

  @RequireTenantPermission(PERMISSION.catalogManage)
  @Post()
  @ApiEnvelope(ProductDto, 'object', 201)
  async create(
    @Body() body: CreateProductDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const product = await this.products.create(actor, inputOf(body), body.status);
    return productDto(product, maySeeCosts(actor.tenant));
  }

  /** Declared before `:id`, so that "bulk-status" is never taken for an id. */
  @RequireTenantPermission(PERMISSION.catalogManage)
  @Put('bulk-status')
  @ApiEnvelope(ProductDto, 'array')
  async setStatusMany(
    @Body() { ids, status }: BulkProductStatusDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const visible = maySeeCosts(actor.tenant);
    return (await this.products.setStatusMany(actor, ids, status)).map((p) =>
      productDto(p, visible),
    );
  }

  @RequireTenantPermission(PERMISSION.catalogManage)
  @Put(':id')
  @ApiEnvelope(ProductDto)
  async update(
    @Param('id', IdPipe) id: string,
    @Body() body: UpdateProductDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const product = await this.products.update(actor, id, body.expectedVersion, inputOf(body));
    return productDto(product, maySeeCosts(actor.tenant));
  }

  @RequireTenantPermission(PERMISSION.catalogManage)
  @Put(':id/status')
  @ApiEnvelope(ProductDto)
  async setStatus(
    @Param('id', IdPipe) id: string,
    @Body() { status, expectedVersion }: ProductStatusInputDto,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    const actor = toTenantActor(auth, meta);
    const product = await this.products.setStatus(actor, id, status, expectedVersion);
    return productDto(product, maySeeCosts(actor.tenant));
  }
}
