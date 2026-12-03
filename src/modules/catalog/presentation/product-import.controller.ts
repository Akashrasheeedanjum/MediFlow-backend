import {
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiProduces,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { Response } from 'express';
import {
  CurrentTenant,
  CurrentUser,
  ExpensiveRateLimited,
  ReqMeta,
  RequireTenantPermission,
  type RequestMeta,
} from '../../../common/decorators/access.decorators';
import { ApiEnvelope } from '../../../common/decorators/api-envelope.decorator';
import { PageQueryDto } from '../../../common/dto/page-query.dto';
import { IdPipe } from '../../../common/pipes/object-id.pipe';
import { BOM, csvRow } from '../../../common/spreadsheet/csv';
import type { AuthContext } from '../../../common/types/authenticated-request';
import { toTenantActor } from '../../../common/utils/request-actor';
import { toPage } from '../../../common/utils/to-page';
import { DomainError } from '../../../core/contracts/domain-error';
import type { TenantAccess } from '../../../core/tenancy/tenant-access';
import { PERMISSION } from '../../access-control/domain/constants/permission-catalog';
import { ISSUE_KINDS, ProductImportService } from '../application/product-import.service';
import { IMPORT_LIMITS, type ImportRow, type ProductImport } from '../domain/product-import';

const ROW_STATUSES = ['valid', 'invalid', 'imported', 'failed'] as const;

export class ImportTotalsDto {
  @ApiProperty() rows: number;
  @ApiProperty({ description: 'Rows that passed the preview checks' }) valid: number;
  @ApiProperty({ description: 'Rows skipped because of problems in the preview' })
  invalid: number;
  @ApiProperty() imported: number;
  @ApiProperty({ description: 'Valid rows the catalog refused while importing' }) failed: number;
}

export class ImportIssuesDto {
  @ApiProperty() duplicateSku: number;
  @ApiProperty() duplicateBarcode: number;
  @ApiProperty() missingRequired: number;
  @ApiProperty() invalidCategory: number;
  @ApiProperty() invalidBrand: number;
  @ApiProperty() invalidUnit: number;
  @ApiProperty() invalidTaxClass: number;
  @ApiProperty() invalidPrice: number;
  @ApiProperty() invalidCustomField: number;
  @ApiProperty() other: number;
}

export class ProductImportDto {
  @ApiProperty() id: string;
  @ApiProperty() fileName: string;
  @ApiProperty({ enum: ['xlsx', 'csv'] }) fileType: string;
  @ApiProperty({ enum: ['validated', 'importing', 'completed', 'failed'] }) status: string;
  @ApiProperty({ type: ImportTotalsDto }) totals: ImportTotalsDto;
  @ApiProperty({ type: ImportIssuesDto, description: 'Rows per kind of problem' })
  issues: ImportIssuesDto;
  @ApiProperty({ type: [String], description: 'Column keys found in the file, in order' })
  columns: string[];
  @ApiProperty({ type: [String] }) ignoredColumns: string[];
  @ApiProperty() createdBy: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) confirmedAt: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) completedAt: Date | null;
  @ApiProperty({ type: String, nullable: true }) failure: string | null;
}

export class RowErrorDto {
  @ApiProperty({ description: 'Column key, or cf:<key> for a custom field' }) column: string;
  @ApiProperty() code: string;
  @ApiProperty() message: string;
}

export class ImportRowDto {
  @ApiProperty() id: string;
  @ApiProperty({ description: 'Row number in the spreadsheet; the header is row 1' })
  rowNumber: number;
  @ApiProperty({ enum: ROW_STATUSES }) status: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  values: Record<string, string>;
  @ApiProperty({ type: [RowErrorDto] }) errors: RowErrorDto[];
  @ApiProperty({ type: String, nullable: true }) productId: string | null;
}

export class ImportRowQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;

  @ApiPropertyOptional({ enum: ROW_STATUSES })
  @IsOptional()
  @IsIn(ROW_STATUSES)
  status?: (typeof ROW_STATUSES)[number];
}

class UploadDto {
  @ApiProperty({ type: 'string', format: 'binary', description: '.xlsx or .csv, at most 5 MB' })
  file: unknown;
}

interface MulterFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

const importDto = (record: ProductImport): ProductImportDto => ({
  id: record.id,
  fileName: record.fileName,
  fileType: record.fileType,
  status: record.status,
  totals: { ...record.totals },
  issues: Object.fromEntries(
    ISSUE_KINDS.map((kind) => [kind, record.issues[kind] ?? 0]),
  ) as unknown as ImportIssuesDto,
  columns: [...record.columns],
  ignoredColumns: [...record.ignoredColumns],
  createdBy: record.createdBy,
  createdAt: record.createdAt,
  confirmedAt: record.confirmedAt,
  completedAt: record.completedAt,
  failure: record.failure,
});

const rowDto = (row: ImportRow): ImportRowDto => ({
  id: row.id,
  rowNumber: row.rowNumber,
  status: row.status,
  values: { ...row.values },
  errors: row.errors.map((e) => ({ ...e })),
  productId: row.productId,
});

/**
 * Product import. Every route needs `catalog.manage` company-wide, like every catalog change;
 * the service checks it again. Only the caller's company is ever read or written.
 */
@ApiTags('catalog')
@Controller('tenant/product-imports')
export class ProductImportController {
  constructor(private readonly imports: ProductImportService) {}

  /** The Excel template of this company. Cost columns only with `catalog.costs.read`. */
  @RequireTenantPermission(PERMISSION.catalogManage)
  @Get('template')
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'XLSX', schema: { type: 'string', format: 'binary' } })
  async template(@CurrentTenant() access: TenantAccess, @Res() response: Response) {
    const file = await this.imports.template(access);
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      'attachment; filename="product-import-template.xlsx"',
    );
    response.setHeader('Cache-Control', 'no-store');
    response.end(file);
  }

  @RequireTenantPermission(PERMISSION.catalogManage)
  @Get()
  @ApiEnvelope(ProductImportDto, 'page')
  async list(@CurrentTenant() access: TenantAccess, @Query() query: PageQueryDto) {
    const page = await this.imports.page(access, { ...query, sortBy: 'createdAt' });
    return toPage(page, importDto);
  }

  /** Reads and checks the file. Nothing is imported until the preview is confirmed. */
  @RequireTenantPermission(PERMISSION.catalogManage)
  @ExpensiveRateLimited()
  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: IMPORT_LIMITS.fileBytes, files: 1, fields: 2, parts: 3 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadDto })
  @ApiEnvelope(ProductImportDto, 'object', 201)
  async upload(
    @UploadedFile() file: MulterFile | undefined,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    if (!file) throw new DomainError('validation', 'IMPORT_FILE_REQUIRED', 'Choose a file');
    const record = await this.imports.upload(toTenantActor(auth, meta), {
      originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
      buffer: file.buffer,
    });
    return importDto(record);
  }

  @RequireTenantPermission(PERMISSION.catalogManage)
  @Get(':id')
  @ApiEnvelope(ProductImportDto)
  async get(@CurrentTenant() access: TenantAccess, @Param('id', IdPipe) id: string) {
    return importDto(await this.imports.get(access, id));
  }

  @RequireTenantPermission(PERMISSION.catalogManage)
  @Get(':id/rows')
  @ApiEnvelope(ImportRowDto, 'page')
  async rows(
    @CurrentTenant() access: TenantAccess,
    @Param('id', IdPipe) id: string,
    @Query() query: ImportRowQueryDto,
  ) {
    const page = await this.imports.rowPage(
      access,
      id,
      { page: query.page, limit: query.limit, sortBy: 'rowNumber', sortOrder: 'asc' },
      query.status ? [query.status] : undefined,
    );
    return toPage(page, rowDto);
  }

  /**
   * Starts importing the valid rows and answers at once; the import runs on and its status is
   * read with GET. Repeating the request never imports twice.
   */
  @RequireTenantPermission(PERMISSION.catalogManage)
  @ExpensiveRateLimited()
  @Post(':id/confirm')
  @ApiEnvelope(ProductImportDto, 'object', 202)
  async confirm(
    @Param('id', IdPipe) id: string,
    @CurrentUser() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ) {
    return importDto(await this.imports.confirm(toTenantActor(auth, meta), id));
  }

  /** Rows not imported, with their problems and original values. Formulas are defused. */
  @RequireTenantPermission(PERMISSION.catalogManage)
  @ExpensiveRateLimited()
  @Get(':id/errors')
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'CSV, UTF-8', schema: { type: 'string', format: 'binary' } })
  async errors(
    @CurrentTenant() access: TenantAccess,
    @Param('id', IdPipe) id: string,
    @Res() response: Response,
  ): Promise<void> {
    const rows = this.imports.errorReport(access, id);
    // The first row is read before anything is sent, so a missing import is still a JSON 404.
    const first = await rows.next();
    response.status(200);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="product-import-${id}-errors.csv"`,
    );
    response.setHeader('Cache-Control', 'no-store');
    response.write(BOM);
    if (!first.done) response.write(csvRow(first.value));
    for await (const row of rows) response.write(csvRow(row));
    response.end();
  }
}
