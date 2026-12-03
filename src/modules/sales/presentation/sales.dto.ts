import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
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
import { MAX_AMOUNT } from '../../catalog/domain/product';
import { BatchCostDto } from '../../inventory/presentation/inventory.dto';
import { MAX_DOCUMENT_LINES } from '../../inventory/domain/stock';
import {
  CUSTOMER_TEXT,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  RETURN_CONDITIONS,
  SALE_RETURN_REASONS,
  SALE_STATUSES,
  type CustomerSort,
  type CustomerStatus,
  type PaymentMethod,
  type PaymentStatus,
  type ReturnCondition,
  type SaleReturnReason,
  type SaleStatus,
} from '../domain/sales';

const OBJECT_ID = /^[a-f\d]{24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const STATUSES = ['active', 'inactive'] as const;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const present = (key: string) => (dto: object) =>
  (dto as Record<string, unknown>)[key] !== null &&
  (dto as Record<string, unknown>)[key] !== undefined;
const COSTS = 'Only with catalog.costs.read; otherwise the key is absent';
const text = (max: number) => applyDecorators(IsOptional(), IsString(), MaxLength(max));
const money = (description?: string) =>
  applyDecorators(
    ApiProperty({ minimum: 0, maximum: MAX_AMOUNT, description }),
    IsInt(),
    Min(0),
    Max(MAX_AMOUNT),
  );

// Customers

export class CustomerDetailsDto {
  @ApiProperty({ maxLength: CUSTOMER_TEXT.name })
  @IsString()
  @MaxLength(CUSTOMER_TEXT.name)
  name: string;
  @ApiPropertyOptional({ default: '' }) @text(CUSTOMER_TEXT.phone) phone: string = '';
  @ApiPropertyOptional({ default: '' }) @text(CUSTOMER_TEXT.email) email: string = '';
  @ApiPropertyOptional({ default: '' }) @text(CUSTOMER_TEXT.address) address: string = '';
  @ApiPropertyOptional({ default: '' }) @text(CUSTOMER_TEXT.city) city: string = '';
  @ApiPropertyOptional({ default: '' }) @text(CUSTOMER_TEXT.taxNumber) taxNumber: string = '';
  @ApiPropertyOptional({ default: '' }) @text(CUSTOMER_TEXT.notes) notes: string = '';
}

export class CreateCustomerDto extends CustomerDetailsDto {
  @ApiProperty({ example: 'C-0001', description: 'Letters, digits, "-" and "_", up to 20' })
  @IsString()
  @MaxLength(20)
  code: string;
  @ApiPropertyOptional({ enum: STATUSES, default: 'active' })
  @IsOptional()
  @IsIn(STATUSES)
  status: CustomerStatus = 'active';
}

export class UpdateCustomerDto extends CustomerDetailsDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
}

export class CustomerStatusInputDto {
  @ApiProperty({ enum: STATUSES }) @IsIn(STATUSES) status: CustomerStatus;
}

export class CustomerPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['name', 'code', 'createdAt'], default: 'name' })
  @IsOptional()
  @IsIn(['name', 'code', 'createdAt'])
  sortBy: CustomerSort = 'name';
  @ApiPropertyOptional({ maxLength: 100, description: 'Part of the name, code or phone' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  q?: string;
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: CustomerStatus;
}

export class CustomerDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
  @ApiProperty() email: string;
  @ApiProperty() address: string;
  @ApiProperty() city: string;
  @ApiProperty() taxNumber: string;
  @ApiProperty() notes: string;
  @ApiProperty({ enum: STATUSES }) status: CustomerStatus;
  @ApiProperty() version: number;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class CustomerSnapshotDto {
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
  @ApiProperty() email: string;
  @ApiProperty() taxNumber: string;
}

export class LocationSnapshotDto {
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
  @ApiProperty() address: string;
  @ApiProperty() city: string;
}

// POS

export class PosQueryDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;
  @ApiPropertyOptional({ maxLength: 100, description: 'Name, generic name or SKU' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  q?: string;
}

export class PosLookupQueryDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;
  @ApiProperty({ maxLength: 64, description: 'A barcode or an exact SKU' })
  @IsString()
  @MaxLength(64)
  @Transform(trim)
  code: string;
}

export class PosLocationQueryDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;
}

export class PosLevelDto {
  @ApiProperty() id: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty({ description: 'Selling price of one level, minor units' }) price: number;
  @ApiProperty({ type: String, nullable: true }) barcode: string | null;
}

export class PosProductDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() genericName: string;
  @ApiProperty() strength: string;
  @ApiProperty() tracksBatches: boolean;
  @ApiProperty({ type: String, nullable: true }) baseUnitId: string | null;
  @ApiProperty({ description: 'Basis points' }) taxRate: number;
  @ApiProperty({ type: [PosLevelDto] }) levels: PosLevelDto[];
  @ApiProperty({ description: 'Sellable base units at the location, expired batches left out' })
  available: number;
}

export class PosLookupDto {
  @ApiProperty({ type: PosProductDto }) product: PosProductDto;
  @ApiProperty({ type: String, nullable: true }) packagingId: string | null;
}

export class PosBatchDto {
  @ApiProperty() batchId: string;
  @ApiProperty() batchNumber: string;
  @ApiProperty() expiryDate: string;
  @ApiProperty() available: number;
  @ApiProperty() expired: boolean;
}

// Sales

export class SaleLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) productId: string;
  @ApiProperty({ description: 'A sellable, active packaging level with a price' })
  @Matches(OBJECT_ID)
  packagingId: string;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) @Max(1_000_000_000) quantity: number;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Required for batch products' })
  @IsOptional()
  @ValidateIf(present('batchId'))
  @Matches(OBJECT_ID)
  batchId: string | null = null;
  @ApiPropertyOptional({ minimum: 0, default: 0, description: 'Minor units. Needs sales.discount' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  discount: number = 0;
}

export class PaymentInputDto {
  @ApiProperty({ enum: PAYMENT_METHODS }) @IsIn(PAYMENT_METHODS) method: PaymentMethod;
  @ApiProperty({ minimum: 1, maximum: MAX_AMOUNT })
  @IsInt()
  @Min(1)
  @Max(MAX_AMOUNT)
  amount: number;
  @ApiPropertyOptional({ maxLength: 100, default: '' }) @text(100) reference: string = '';
}

export class SaleInputDto {
  @ApiProperty() @Matches(OBJECT_ID) locationId: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Null for a walk-in customer' })
  @IsOptional()
  @ValidateIf(present('customerId'))
  @Matches(OBJECT_ID)
  customerId: string | null = null;
  @ApiProperty({ type: [SaleLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => SaleLineInputDto)
  lines: SaleLineInputDto[];
  @ApiPropertyOptional({ minimum: 0, default: 0, description: 'Minor units. Needs sales.discount' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  saleDiscount: number = 0;
  @ApiPropertyOptional({ type: [PaymentInputDto], default: [], maxItems: 10 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PaymentInputDto)
  payments: PaymentInputDto[] = [];
  @ApiPropertyOptional({ maxLength: 500, default: '' }) @text(500) note: string = '';
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;
}

export class AddPaymentDto extends PaymentInputDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
}

export class CancelSaleDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) reason: string;
  @ApiPropertyOptional({
    enum: PAYMENT_METHODS,
    nullable: true,
    description: 'How money already taken is given back. Required when something was paid',
  })
  @IsOptional()
  @ValidateIf(present('refundMethod'))
  @IsIn(PAYMENT_METHODS)
  refundMethod: PaymentMethod | null = null;
}

export class SalePageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['postedAt', 'saleDate', 'total'], default: 'postedAt' })
  @IsOptional()
  @IsIn(['postedAt', 'saleDate', 'total'])
  sortBy: 'postedAt' | 'saleDate' | 'total' = 'postedAt';
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) customerId?: string;
  @ApiPropertyOptional({ description: 'User who posted the sale' })
  @IsOptional()
  @Matches(OBJECT_ID)
  cashierId?: string;
  @ApiPropertyOptional({ enum: SALE_STATUSES })
  @IsOptional()
  @IsIn(SALE_STATUSES)
  status?: SaleStatus;
  @ApiPropertyOptional({ enum: PAYMENT_STATUSES })
  @IsOptional()
  @IsIn(PAYMENT_STATUSES)
  paymentStatus?: PaymentStatus;
  @ApiPropertyOptional({ maxLength: 40, description: 'Start of the sale number' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  number?: string;
  @ApiPropertyOptional({ maxLength: 100, description: "Part of the customer's name or phone" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  customer?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class SalesSummaryQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) cashierId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) customerId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class PaymentDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['payment', 'refund'] }) kind: 'payment' | 'refund';
  @ApiProperty({ enum: PAYMENT_METHODS }) method: PaymentMethod;
  @ApiProperty() amount: number;
  @ApiProperty() reference: string;
  @ApiProperty({ type: String, nullable: true }) saleReturnId: string | null;
  @ApiProperty() recordedBy: string;
  @ApiProperty({ type: String, nullable: true }) recordedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) recordedAt: Date;
}

export class SaleLineDto {
  @ApiProperty() id: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty({ type: String, nullable: true }) barcode: string | null;
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() baseUnitId: string;
  @ApiProperty() tracksBatches: boolean;
  @ApiProperty() quantity: number;
  @ApiProperty() baseQuantity: number;
  @ApiProperty() unitPrice: number;
  @ApiProperty() gross: number;
  @ApiProperty() lineDiscount: number;
  @ApiProperty() saleDiscount: number;
  @ApiProperty() taxRate: number;
  @ApiProperty() tax: number;
  @ApiProperty() total: number;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty() returned: number;
  @ApiProperty({ description: 'Base units that can still be returned' }) returnable: number;
  @ApiProperty() returnedValue: number;
  @ApiPropertyOptional({ type: BatchCostDto, nullable: true, description: COSTS })
  cost?: BatchCostDto | null;
}

export class SaleEventDto {
  @ApiProperty({ enum: SALE_STATUSES }) status: SaleStatus;
  @ApiProperty() by: string;
  @ApiProperty({ type: String, nullable: true }) byName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) at: Date;
}

export class SaleDto {
  @ApiProperty() id: string;
  @ApiProperty() number: string;
  @ApiProperty({ enum: SALE_STATUSES }) status: SaleStatus;
  @ApiProperty() locationId: string;
  @ApiProperty({ type: LocationSnapshotDto }) location: LocationSnapshotDto;
  @ApiProperty({ type: String, nullable: true }) customerId: string | null;
  @ApiProperty({ type: CustomerSnapshotDto, nullable: true, description: 'Null: walk-in' })
  customer: CustomerSnapshotDto | null;
  @ApiProperty() saleDate: string;
  @ApiProperty() currency: string;
  @ApiProperty() pricesIncludeTax: boolean;
  @ApiProperty({ type: [SaleLineDto] }) lines: SaleLineDto[];
  @ApiProperty() subtotal: number;
  @ApiProperty() discount: number;
  @ApiProperty() saleDiscount: number;
  @ApiProperty() tax: number;
  @ApiProperty() total: number;
  @ApiProperty() returnedAmount: number;
  @ApiProperty({ description: 'Payments less refunds' }) paidAmount: number;
  @ApiProperty() remainingAmount: number;
  @ApiProperty({ enum: PAYMENT_STATUSES }) paymentStatus: PaymentStatus;
  @ApiProperty({ type: [PaymentDto] }) payments: PaymentDto[];
  @ApiProperty() note: string;
  @ApiProperty({ type: [SaleEventDto] }) history: SaleEventDto[];
  @ApiProperty({ type: String, nullable: true }) cancelReason: string | null;
  @ApiProperty() version: number;
  @ApiProperty() postedBy: string;
  @ApiProperty({ type: String, nullable: true }) postedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) postedAt: Date;
  @ApiProperty() costsVisible: boolean;
}

export class SalePreviewDto {
  @ApiProperty() currency: string;
  @ApiProperty() pricesIncludeTax: boolean;
  @ApiProperty({ type: [SaleLineDto] }) lines: SaleLineDto[];
  @ApiProperty() subtotal: number;
  @ApiProperty() discount: number;
  @ApiProperty() saleDiscount: number;
  @ApiProperty() tax: number;
  @ApiProperty() total: number;
}

export class DaySummaryDto {
  @ApiProperty() date: string;
  @ApiProperty() sales: number;
  @ApiProperty() total: number;
  @ApiProperty() returned: number;
}

export class MethodSummaryDto {
  @ApiProperty({ enum: PAYMENT_METHODS }) method: PaymentMethod;
  @ApiProperty() payments: number;
  @ApiProperty() refunds: number;
}

export class SalesSummaryDto {
  @ApiProperty() sales: number;
  @ApiProperty() cancelled: number;
  @ApiProperty() subtotal: number;
  @ApiProperty() discount: number;
  @ApiProperty() tax: number;
  @ApiProperty() total: number;
  @ApiProperty() returned: number;
  @ApiProperty() net: number;
  @ApiProperty() paid: number;
  @ApiProperty() outstanding: number;
  @ApiProperty({ type: [DaySummaryDto] }) days: DaySummaryDto[];
  @ApiProperty({ type: [MethodSummaryDto] }) payments: MethodSummaryDto[];
}

// Sales returns

export class SaleReturnLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) saleLineId: string;
  @ApiProperty({ minimum: 1, description: 'Whole base units' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  quantity: number;
  @ApiProperty({ enum: RETURN_CONDITIONS, description: 'Damaged goods never become sellable' })
  @IsIn(RETURN_CONDITIONS)
  condition: ReturnCondition;
}

export class RefundInputDto {
  @ApiProperty({ enum: PAYMENT_METHODS }) @IsIn(PAYMENT_METHODS) method: PaymentMethod;
  @money('Minor units; at most the eligible part of the returned value') amount: number;
  @ApiPropertyOptional({ maxLength: 100, default: '' }) @text(100) reference: string = '';
}

export class SaleReturnInputDto {
  @ApiProperty() @Matches(OBJECT_ID) saleId: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Default: today' })
  @IsOptional()
  @ValidateIf(present('returnDate'))
  @Matches(DATE)
  returnDate: string | null = null;
  @ApiProperty({ enum: SALE_RETURN_REASONS }) @IsIn(SALE_RETURN_REASONS) reason: SaleReturnReason;
  @ApiPropertyOptional({ maxLength: 500, default: '', description: 'Required for "other"' })
  @text(500)
  note: string = '';
  @ApiProperty({ type: [SaleReturnLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => SaleReturnLineInputDto)
  lines: SaleReturnLineInputDto[];
  @ApiPropertyOptional({ type: RefundInputDto, nullable: true })
  @IsOptional()
  @ValidateIf(present('refund'))
  @ValidateNested()
  @Type(() => RefundInputDto)
  refund: RefundInputDto | null = null;
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;
}

export class SaleReturnPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) saleId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) customerId?: string;
  @ApiPropertyOptional({ enum: SALE_RETURN_REASONS })
  @IsOptional()
  @IsIn(SALE_RETURN_REASONS)
  reason?: SaleReturnReason;
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) number?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class SaleReturnLineDto {
  @ApiProperty() id: string;
  @ApiProperty() saleLineId: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() baseUnitId: string;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty() quantity: number;
  @ApiProperty({ enum: RETURN_CONDITIONS }) condition: ReturnCondition;
  @ApiProperty() value: number;
}

export class SaleReturnDto {
  @ApiProperty() id: string;
  @ApiProperty() number: string;
  @ApiProperty() saleId: string;
  @ApiProperty() saleNumber: string;
  @ApiProperty() locationId: string;
  @ApiProperty({ type: String, nullable: true }) customerId: string | null;
  @ApiProperty({ type: CustomerSnapshotDto, nullable: true }) customer: CustomerSnapshotDto | null;
  @ApiProperty() returnDate: string;
  @ApiProperty({ enum: SALE_RETURN_REASONS }) reason: SaleReturnReason;
  @ApiProperty() note: string;
  @ApiProperty() currency: string;
  @ApiProperty({ type: [SaleReturnLineDto] }) lines: SaleReturnLineDto[];
  @ApiProperty() totalValue: number;
  @ApiProperty() refundAmount: number;
  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true }) refundMethod: PaymentMethod | null;
  @ApiProperty() refundReference: string;
  @ApiProperty() postedBy: string;
  @ApiProperty({ type: String, nullable: true }) postedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) postedAt: Date;
}
