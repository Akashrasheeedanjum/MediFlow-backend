import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/page-query.dto';
import { ADJUSTMENT_REASON_KEYS, type AdjustmentReason } from '../domain/adjustment';
import { MAX_REORDER_LEVEL } from '../domain/reorder-level';
import { MAX_DOCUMENT_LINES, MOVEMENT_KINDS, type MovementKind } from '../domain/stock';
import { TRANSFER_STATUSES, type TransferStatus } from '../domain/transfer';
import { REPORTS } from '../application/inventory-report.service';
import { BatchCostDto } from './inventory.dto';

const OBJECT_ID = /^[a-f\d]{24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const nullable = (key: string) => (dto: object) =>
  (dto as Record<string, unknown>)[key] !== null &&
  (dto as Record<string, unknown>)[key] !== undefined;
const STOCK_STATUSES = ['in_stock', 'low', 'out'] as const;
const EXPIRY_FILTERS = ['expired', 'expiring', 'ok'] as const;
const EXPIRY_STATUSES = ['expired', 'expiring', 'ok', 'none'] as const;

// Shared query parts

export class ProductSearchQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Narrows to one permitted location' })
  @IsOptional()
  @Matches(OBJECT_ID)
  locationId?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) productId?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'Part of the name, generic name or SKU' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ maxLength: 40, description: 'Part of the SKU' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sku?: string;

  @ApiPropertyOptional({ maxLength: 64, description: 'Exact barcode or SKU, as scanned' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  barcode?: string;

  @ApiPropertyOptional({ description: 'With its subcategories' })
  @IsOptional()
  @Matches(OBJECT_ID)
  categoryId?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) brandId?: string;
}

// 3d: stock views

export class StockQueryDto extends ProductSearchQueryDto {
  @ApiPropertyOptional({ enum: ['expiryDate', 'available', 'updatedAt'], default: 'updatedAt' })
  @IsOptional()
  @IsIn(['expiryDate', 'available', 'updatedAt'])
  sortBy: 'expiryDate' | 'available' | 'updatedAt' = 'updatedAt';

  @ApiPropertyOptional({ maxLength: 40, description: 'Start of the batch number' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  batchNumber?: string;

  @ApiPropertyOptional({ enum: STOCK_STATUSES, description: 'Of the product at the location' })
  @IsOptional()
  @IsIn(STOCK_STATUSES)
  status?: (typeof STOCK_STATUSES)[number];

  @ApiPropertyOptional({ enum: EXPIRY_FILTERS })
  @IsOptional()
  @IsIn(EXPIRY_FILTERS)
  expiry?: (typeof EXPIRY_FILTERS)[number];

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 730,
    description: 'Window of the expiry filter; default the largest company window',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(730)
  withinDays?: number;
}

export class BucketsDto {
  @ApiProperty() available: number;
  @ApiProperty() reserved: number;
  @ApiProperty() damaged: number;
  @ApiProperty({ description: 'Dispatched towards this location, not yet received' })
  inTransit: number;
}

export class StockRowDto extends BucketsDto {
  @ApiProperty() id: string;
  @ApiProperty() locationId: string;
  @ApiProperty() productId: string;
  @ApiProperty() productName: string;
  @ApiProperty() sku: string;
  @ApiProperty({ type: String, nullable: true }) categoryId: string | null;
  @ApiProperty({ type: String, nullable: true }) brandId: string | null;
  @ApiProperty({ type: String, nullable: true }) baseUnitId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty({ enum: EXPIRY_STATUSES }) expiryStatus: (typeof EXPIRY_STATUSES)[number];
  @ApiProperty({ type: Number, nullable: true, description: 'Smallest window it is within' })
  expiryWindow: number | null;
  @ApiProperty({ type: Number, nullable: true }) daysLeft: number | null;
  @ApiProperty({ description: 'Available of the product at this location, all batches' })
  locationAvailable: number;
  @ApiProperty({ type: Number, nullable: true }) reorderLevel: number | null;
  @ApiProperty({ enum: STOCK_STATUSES }) stockStatus: (typeof STOCK_STATUSES)[number];
  @ApiPropertyOptional({
    type: BatchCostDto,
    nullable: true,
    description: 'Only for callers with catalog.costs.read',
  })
  unitCost?: BatchCostDto | null;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Available × cost, minor units. Only with catalog.costs.read',
  })
  value?: number | null;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class ExpiryCountDto {
  @ApiProperty() days: number;
  @ApiProperty({ description: 'Balances with stock expiring within the window' }) batches: number;
}

export class InventoryOverviewDto {
  @ApiProperty() productsInStock: number;
  @ApiProperty({ description: 'Whole base units of all products together' })
  totalAvailable: number;
  @ApiProperty() totalInTransit: number;
  @ApiProperty({ description: 'Location and product pairs at or below their reorder level' })
  lowStock: number;
  @ApiProperty({ description: 'Location and product pairs of active products with none left' })
  outOfStock: number;
  @ApiProperty({ type: [ExpiryCountDto] }) expiring: ExpiryCountDto[];
  @ApiProperty() expired: number;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Only with costs' })
  totalValue?: number | null;
  @ApiProperty() costsVisible: boolean;
  @ApiProperty({ type: String, nullable: true }) currency: string | null;
  @ApiProperty({ example: '2026-12-03' }) today: string;
  @ApiProperty({ type: [Number] }) windows: number[];
}

export class MovementQueryDto extends ProductSearchQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) batchId?: string;

  @ApiPropertyOptional({ enum: MOVEMENT_KINDS })
  @IsOptional()
  @IsIn(MOVEMENT_KINDS)
  kind?: MovementKind;

  @ApiPropertyOptional({ enum: ['opening-stock', 'stock-adjustment', 'stock-transfer'] })
  @IsOptional()
  @IsIn(['opening-stock', 'stock-adjustment', 'stock-transfer'])
  documentType?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'From this moment on' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Before this moment' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class EnteredDto {
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty({ description: 'Negative when stock left' }) quantity: number;
}

export class DocumentReferenceDto {
  @ApiProperty({ enum: ['opening-stock', 'stock-adjustment', 'stock-transfer'] }) type: string;
  @ApiProperty() id: string;
  @ApiProperty() number: string;
}

export class MovementDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: MOVEMENT_KINDS }) kind: MovementKind;
  @ApiProperty() locationId: string;
  @ApiProperty() productId: string;
  @ApiProperty() productName: string;
  @ApiProperty() sku: string;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty({ type: BucketsDto }) delta: BucketsDto;
  @ApiProperty({ type: BucketsDto }) before: BucketsDto;
  @ApiProperty({ type: BucketsDto }) after: BucketsDto;
  @ApiProperty({ type: EnteredDto }) entered: EnteredDto;
  @ApiProperty({ type: DocumentReferenceDto }) document: DocumentReferenceDto;
  @ApiProperty() actorId: string;
  @ApiProperty({ type: String, nullable: true }) actorName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
}

export class LocationStockDto extends BucketsDto {
  @ApiProperty() locationId: string;
  @ApiProperty({ type: Number, nullable: true }) reorderLevel: number | null;
  @ApiProperty({ enum: STOCK_STATUSES }) stockStatus: (typeof STOCK_STATUSES)[number];
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Only with costs' })
  value?: number | null;
}

export class StockProductDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty({ type: String, nullable: true }) baseUnitId: string | null;
  @ApiProperty() tracksBatches: boolean;
  @ApiProperty({ enum: ['draft', 'active', 'inactive'] }) status: string;
}

export class ProductStockDto {
  @ApiProperty({ type: StockProductDto }) product: StockProductDto;
  @ApiProperty({ type: [LocationStockDto] }) locations: LocationStockDto[];
  @ApiProperty({ type: [StockRowDto] }) rows: StockRowDto[];
  @ApiProperty({ type: [MovementDto], description: 'The 20 newest' }) movements: MovementDto[];
  @ApiProperty() costsVisible: boolean;
  @ApiProperty({ type: String, nullable: true }) currency: string | null;
}

export class ReorderLevelInputDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;
  @ApiProperty() @Matches(OBJECT_ID) productId: string;
  @ApiProperty({ minimum: 0, maximum: MAX_REORDER_LEVEL, description: 'Base units; 0 removes it' })
  @IsInt()
  @Min(0)
  @Max(MAX_REORDER_LEVEL)
  reorderLevel: number;
}

export class ReorderLevelDto {
  @ApiProperty() locationId: string;
  @ApiProperty() productId: string;
  @ApiProperty() reorderLevel: number;
}

// 3e: adjustments

export class AdjustmentReasonDto {
  @ApiProperty({ enum: ADJUSTMENT_REASON_KEYS }) reason: AdjustmentReason;
  @ApiProperty({ enum: ['increase', 'decrease'], isArray: true }) directions: string[];
  @ApiProperty() noteRequired: boolean;
}

export class AdjustmentLineInputDto {
  @ApiProperty({ enum: ['increase', 'decrease'] })
  @IsIn(['increase', 'decrease'])
  direction: 'increase' | 'decrease';

  @ApiProperty() @Matches(OBJECT_ID) productId: string;
  @ApiProperty() @Matches(OBJECT_ID) packagingId: string;

  @ApiProperty({ minimum: 1, maximum: 1_000_000_000, description: 'Whole number of the level' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  quantity: number;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'An existing batch' })
  @IsOptional()
  @ValidateIf(nullable('batchId'))
  @Matches(OBJECT_ID)
  batchId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 40,
    description: 'Increase only: a batch number with its expiry date',
  })
  @IsOptional()
  @ValidateIf(nullable('batchNumber'))
  @Transform(trim)
  @IsString()
  @MaxLength(40)
  batchNumber?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2027-03-31' })
  @IsOptional()
  @ValidateIf(nullable('expiryDate'))
  @Matches(DATE)
  expiryDate?: string | null;
}

export class AdjustmentInputDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;

  @ApiProperty({ enum: ADJUSTMENT_REASON_KEYS })
  @IsIn(ADJUSTMENT_REASON_KEYS)
  reason: AdjustmentReason;

  @ApiPropertyOptional({ maxLength: 500, default: '', description: 'Required for "other"' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note: string = '';

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Chosen by the client once per document. A repeat returns the first document',
  })
  @IsOptional()
  @ValidateIf(nullable('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;

  @ApiProperty({ type: [AdjustmentLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => AdjustmentLineInputDto)
  lines: AdjustmentLineInputDto[];
}

export class AdjustmentPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional({ enum: ADJUSTMENT_REASON_KEYS })
  @IsOptional()
  @IsIn(ADJUSTMENT_REASON_KEYS)
  reason?: AdjustmentReason;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) productId?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class AdjustmentLineDto {
  @ApiProperty({ enum: ['increase', 'decrease'] }) direction: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() quantity: number;
  @ApiProperty({ description: 'Whole base units' }) baseQuantity: number;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiPropertyOptional({
    type: BatchCostDto,
    nullable: true,
    description: 'Only for callers with catalog.costs.read',
  })
  cost?: BatchCostDto | null;
}

export class AdjustmentDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'ADJ-MAIN-000002' }) number: string;
  @ApiProperty() locationId: string;
  @ApiProperty({ enum: ADJUSTMENT_REASON_KEYS }) reason: AdjustmentReason;
  @ApiProperty() note: string;
  @ApiProperty({ type: [AdjustmentLineDto] }) lines: AdjustmentLineDto[];
  @ApiProperty() postedBy: string;
  @ApiProperty({ type: String, nullable: true }) postedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) postedAt: Date;
  @ApiProperty() costsVisible: boolean;
}

// 3f: transfers

export class TransferLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) productId: string;
  @ApiProperty() @Matches(OBJECT_ID) packagingId: string;

  @ApiProperty({ minimum: 1, maximum: 1_000_000_000, description: 'Whole number of the level' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  quantity: number;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Required with batches' })
  @IsOptional()
  @ValidateIf(nullable('batchId'))
  @Matches(OBJECT_ID)
  batchId?: string | null;
}

export class TransferInputDto {
  @ApiProperty() @Matches(OBJECT_ID) sourceLocationId: string;
  @ApiProperty() @Matches(OBJECT_ID) destinationLocationId: string;

  @ApiPropertyOptional({ maxLength: 500, default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note: string = '';

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(nullable('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;

  @ApiProperty({ type: [TransferLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => TransferLineInputDto)
  lines: TransferLineInputDto[];
}

export class ReceiptLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) lineId: string;
  @ApiProperty({ minimum: 0, description: 'Whole base units' })
  @IsInt()
  @Min(0)
  @Max(1_000_000_000_000)
  quantity: number;
}

export class ReceiptInputDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(nullable('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;

  @ApiPropertyOptional({ maxLength: 500, default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note: string = '';

  @ApiProperty({ type: [ReceiptLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineInputDto)
  lines: ReceiptLineInputDto[];
}

export class CancelTransferDto {
  @ApiPropertyOptional({ maxLength: 500, default: '' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason: string = '';
}

export class TransferPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional({ enum: ['outgoing', 'incoming'] })
  @IsOptional()
  @IsIn(['outgoing', 'incoming'])
  direction?: 'outgoing' | 'incoming';
  @ApiPropertyOptional({ enum: TRANSFER_STATUSES })
  @IsOptional()
  @IsIn(TRANSFER_STATUSES)
  status?: TransferStatus;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) productId?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class TransferLineDto {
  @ApiProperty() id: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() quantity: number;
  @ApiProperty({ description: 'Whole base units; so are the quantities below' })
  baseQuantity: number;
  @ApiProperty() baseUnitId: string;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty() dispatched: number;
  @ApiProperty() received: number;
  @ApiProperty() returned: number;
  @ApiProperty({ description: 'Dispatched, neither received nor returned' }) inTransit: number;
}

export class ReceiptLineDto {
  @ApiProperty() lineId: string;
  @ApiProperty() quantity: number;
}

export class TransferReceiptDto {
  @ApiProperty() id: string;
  @ApiProperty({ type: [ReceiptLineDto] }) lines: ReceiptLineDto[];
  @ApiProperty() note: string;
  @ApiProperty() receivedBy: string;
  @ApiProperty({ type: String, nullable: true }) receivedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) receivedAt: Date;
}

export class TransferEventDto {
  @ApiProperty({ enum: TRANSFER_STATUSES }) status: TransferStatus;
  @ApiProperty() by: string;
  @ApiProperty({ type: String, nullable: true }) byName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) at: Date;
}

export class TransferDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'TRF-MAIN-000001' }) number: string;
  @ApiProperty({ enum: TRANSFER_STATUSES }) status: TransferStatus;
  @ApiProperty() sourceLocationId: string;
  @ApiProperty() destinationLocationId: string;
  @ApiProperty() note: string;
  @ApiProperty({ type: [TransferLineDto] }) lines: TransferLineDto[];
  @ApiProperty({ type: [TransferReceiptDto] }) receipts: TransferReceiptDto[];
  @ApiProperty({ type: [TransferEventDto] }) history: TransferEventDto[];
  @ApiProperty({ type: String, nullable: true }) cancelReason: string | null;
  @ApiProperty() version: number;
  @ApiProperty() createdBy: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) dispatchedAt: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) closedAt: Date | null;
}

// 3g: reports

export class ReportQueryDto extends ProductSearchQueryDto {
  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  batchNumber?: string;

  @ApiPropertyOptional({ enum: MOVEMENT_KINDS })
  @IsOptional()
  @IsIn(MOVEMENT_KINDS)
  kind?: MovementKind;

  @ApiPropertyOptional({ enum: ADJUSTMENT_REASON_KEYS })
  @IsOptional()
  @IsIn(ADJUSTMENT_REASON_KEYS)
  reason?: AdjustmentReason;

  @ApiPropertyOptional({ enum: TRANSFER_STATUSES })
  @IsOptional()
  @IsIn(TRANSFER_STATUSES)
  transferStatus?: TransferStatus;

  @ApiPropertyOptional({ enum: EXPIRY_FILTERS })
  @IsOptional()
  @IsIn(EXPIRY_FILTERS)
  expiry?: (typeof EXPIRY_FILTERS)[number];

  @ApiPropertyOptional({ minimum: 1, maximum: 730 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(730)
  withinDays?: number;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class ReportParamsDto {
  @ApiProperty({ enum: REPORTS }) @IsIn(REPORTS) report: (typeof REPORTS)[number];
}

export class ReportColumnDto {
  @ApiProperty() key: string;
  @ApiProperty() header: string;
}

export class ReportDto {
  @ApiProperty({ enum: REPORTS }) report: string;
  @ApiProperty({ type: [ReportColumnDto] }) columns: ReportColumnDto[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: { nullable: true } },
    description: 'Values by column key: text, number or null',
  })
  rows: Record<string, string | number | boolean | null>[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() costsVisible: boolean;
}

export class OverviewQueryDto {
  @ApiPropertyOptional({ description: 'One permitted location; all permitted ones without it' })
  @IsOptional()
  @Matches(OBJECT_ID)
  locationId?: string;
}
