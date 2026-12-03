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
  INVOICE_STATUSES,
  MAX_PAYMENT_TERMS_DAYS,
  PURCHASE_ORDER_STATUSES,
  RETURN_REASONS,
  SUPPLIER_TEXT,
  type InvoiceStatus,
  type PurchaseOrderStatus,
  type ReturnReason,
  type SupplierSort,
  type SupplierStatus,
} from '../domain/procurement';

const OBJECT_ID = /^[a-f\d]{24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const STATUSES = ['active', 'inactive'] as const;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const present = (key: string) => (dto: object) =>
  (dto as Record<string, unknown>)[key] !== null &&
  (dto as Record<string, unknown>)[key] !== undefined;
const COSTS = 'Only with catalog.costs.read; otherwise the key is absent';

/** Optional text of at most `max` characters. */
const text = (max: number) => applyDecorators(IsOptional(), IsString(), MaxLength(max));

// Suppliers

export class SupplierDetailsDto {
  @ApiProperty({ maxLength: SUPPLIER_TEXT.name })
  @IsString()
  @MaxLength(SUPPLIER_TEXT.name)
  name: string;
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.contactPerson) contactPerson: string =
    '';
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.phone) phone: string = '';
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.email) email: string = '';
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.address) address: string = '';
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.city) city: string = '';
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.taxNumber) taxNumber: string = '';
  @ApiPropertyOptional({ minimum: 0, maximum: MAX_PAYMENT_TERMS_DAYS, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PAYMENT_TERMS_DAYS)
  paymentTermsDays: number = 0;
  @ApiPropertyOptional({ default: '' }) @text(SUPPLIER_TEXT.notes) notes: string = '';
}

export class CreateSupplierDto extends SupplierDetailsDto {
  @ApiProperty({ example: 'SUP-001', description: 'Letters, digits, "-" and "_", up to 20' })
  @IsString()
  @MaxLength(20)
  code: string;
  @ApiPropertyOptional({ enum: STATUSES, default: 'active' })
  @IsOptional()
  @IsIn(STATUSES)
  status: SupplierStatus = 'active';
}

export class UpdateSupplierDto extends SupplierDetailsDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
}

export class SupplierStatusInputDto {
  @ApiProperty({ enum: STATUSES }) @IsIn(STATUSES) status: SupplierStatus;
}

export class SupplierPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['name', 'code', 'createdAt'], default: 'name' })
  @IsOptional()
  @IsIn(['name', 'code', 'createdAt'])
  sortBy: SupplierSort = 'name';
  @ApiPropertyOptional({ maxLength: 100, description: 'Part of the name, code, contact or phone' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Transform(trim)
  q?: string;
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: SupplierStatus;
  @ApiPropertyOptional({ maxLength: 100 }) @IsOptional() @IsString() @MaxLength(100) city?: string;
}

export class SupplierDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty() contactPerson: string;
  @ApiProperty() phone: string;
  @ApiProperty() email: string;
  @ApiProperty() address: string;
  @ApiProperty() city: string;
  @ApiProperty() taxNumber: string;
  @ApiProperty() paymentTermsDays: number;
  @ApiProperty() notes: string;
  @ApiProperty({ enum: STATUSES }) status: SupplierStatus;
  @ApiProperty() version: number;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time' }) updatedAt: Date;
}

export class SupplierSnapshotDto {
  @ApiProperty() code: string;
  @ApiProperty() name: string;
}

export class ProcurementEventDto {
  @ApiProperty() status: string;
  @ApiProperty() by: string;
  @ApiProperty({ type: String, nullable: true }) byName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) at: Date;
}

// Purchase orders

export class PoLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) productId: string;
  @ApiProperty({ description: 'A purchasable, active packaging level' })
  @Matches(OBJECT_ID)
  packagingId: string;
  @ApiProperty({ minimum: 1, description: 'Whole number of the packaging level' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000)
  quantity: number;
  @ApiProperty({ minimum: 0, description: 'Cost of one packaging level, minor units' })
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  unitCost: number;
  @ApiPropertyOptional({ minimum: 0, default: 0, description: 'Line discount, minor units' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  discount: number = 0;
  @ApiPropertyOptional({ minimum: 0, maximum: 10_000, default: 0, description: 'Basis points' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  taxRate: number = 0;
}

export class PurchaseOrderInputDto {
  @ApiProperty() @Matches(OBJECT_ID) supplierId: string;
  @ApiProperty({ description: 'Receiving branch or warehouse' })
  @Matches(OBJECT_ID)
  locationId: string;
  @ApiProperty({ example: '2026-12-03' }) @Matches(DATE) orderDate: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-10' })
  @IsOptional()
  @ValidateIf(present('expectedDate'))
  @Matches(DATE)
  expectedDate: string | null = null;
  @ApiProperty({ example: 'PKR' }) @Matches(/^[A-Z]{3}$/) currency: string;
  @ApiPropertyOptional({ maxLength: 1000, default: '' }) @text(1000) note: string = '';
  @ApiProperty({ type: [PoLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => PoLineInputDto)
  lines: PoLineInputDto[];
}

export class CreatePurchaseOrderDto extends PurchaseOrderInputDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;
}

export class UpdatePurchaseOrderDto extends PurchaseOrderInputDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
}

export class CancelDocumentDto {
  @ApiPropertyOptional({ maxLength: 500, default: '' }) @text(500) reason: string = '';
}

export class PoPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['createdAt', 'orderDate'], default: 'createdAt' })
  @IsOptional()
  @IsIn(['createdAt', 'orderDate'])
  sortBy: 'createdAt' | 'orderDate' = 'createdAt';
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) supplierId?: string;
  @ApiPropertyOptional({ enum: PURCHASE_ORDER_STATUSES })
  @IsOptional()
  @IsIn(PURCHASE_ORDER_STATUSES)
  status?: PurchaseOrderStatus;
  @ApiPropertyOptional({ maxLength: 40, description: 'Start of the PO number' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  number?: string;
  @ApiPropertyOptional({ description: 'Order date from, YYYY-MM-DD' })
  @IsOptional()
  @Matches(DATE)
  from?: string;
  @ApiPropertyOptional({ description: 'Order date to, inclusive' })
  @IsOptional()
  @Matches(DATE)
  to?: string;
}

export class PoLineDto {
  @ApiProperty() id: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() tracksBatches: boolean;
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() basePackagingId: string;
  @ApiProperty() baseUnitId: string;
  @ApiProperty() quantity: number;
  @ApiProperty({ description: 'Whole base units; so are received and remaining' })
  baseQuantity: number;
  @ApiProperty() received: number;
  @ApiProperty() remaining: number;
  @ApiPropertyOptional({ description: COSTS }) unitCost?: number;
  @ApiPropertyOptional({ description: COSTS }) taxRate?: number;
  @ApiPropertyOptional({ description: COSTS }) gross?: number;
  @ApiPropertyOptional({ description: COSTS }) discount?: number;
  @ApiPropertyOptional({ description: COSTS }) net?: number;
  @ApiPropertyOptional({ description: COSTS }) tax?: number;
  @ApiPropertyOptional({ description: COSTS }) total?: number;
}

export class DocumentTotalsDto {
  @ApiProperty() subtotal: number;
  @ApiProperty() discount: number;
  @ApiProperty() tax: number;
  @ApiProperty() total: number;
}

export class PurchaseOrderDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'PO-MAIN-000001' }) number: string;
  @ApiProperty({ enum: PURCHASE_ORDER_STATUSES }) status: PurchaseOrderStatus;
  @ApiProperty() supplierId: string;
  @ApiProperty({ type: SupplierSnapshotDto }) supplier: SupplierSnapshotDto;
  @ApiProperty() locationId: string;
  @ApiProperty() orderDate: string;
  @ApiProperty({ type: String, nullable: true }) expectedDate: string | null;
  @ApiProperty() currency: string;
  @ApiProperty() note: string;
  @ApiProperty({ type: [PoLineDto] }) lines: PoLineDto[];
  @ApiPropertyOptional({ type: DocumentTotalsDto, description: COSTS }) totals?: DocumentTotalsDto;
  @ApiProperty({ type: [ProcurementEventDto] }) history: ProcurementEventDto[];
  @ApiProperty({ type: String, nullable: true }) cancelReason: string | null;
  @ApiProperty() version: number;
  @ApiProperty() createdBy: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) submittedAt: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) closedAt: Date | null;
  @ApiProperty() costsVisible: boolean;
}

// Goods received notes

export class GrnLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) purchaseOrderLineId: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The ordered level (default) or the product base level',
  })
  @IsOptional()
  @ValidateIf(present('packagingId'))
  @Matches(OBJECT_ID)
  packagingId: string | null = null;
  @ApiProperty({ minimum: 1, description: 'Whole number of that level' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  quantity: number;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 40 })
  @IsOptional()
  @ValidateIf(present('batchNumber'))
  @IsString()
  @MaxLength(40)
  batchNumber: string | null = null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '2028-06-30' })
  @IsOptional()
  @ValidateIf(present('expiryDate'))
  @Matches(DATE)
  expiryDate: string | null = null;
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('manufacturingDate'))
  @Matches(DATE)
  manufacturingDate: string | null = null;
}

export class GrnInputDto {
  @ApiProperty() @Matches(OBJECT_ID) purchaseOrderId: string;
  @ApiProperty({ example: '2026-12-03' }) @Matches(DATE) receivedDate: string;
  @ApiPropertyOptional({ maxLength: 60, default: '', description: 'Delivery note or invoice' })
  @text(60)
  supplierReference: string = '';
  @ApiPropertyOptional({ maxLength: 500, default: '' }) @text(500) note: string = '';
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;
  @ApiProperty({ type: [GrnLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => GrnLineInputDto)
  lines: GrnLineInputDto[];
}

export class GrnPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) supplierId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) purchaseOrderId?: string;
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) number?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class GrnLineDto {
  @ApiProperty() id: string;
  @ApiProperty() purchaseOrderLineId: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() packagingId: string;
  @ApiProperty() unitId: string;
  @ApiProperty() factor: number;
  @ApiProperty() baseUnitId: string;
  @ApiProperty() quantity: number;
  @ApiProperty({ description: 'Whole base units; so are invoiced and returned' })
  baseQuantity: number;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty({ type: String, nullable: true }) manufacturingDate: string | null;
  @ApiProperty() invoiced: number;
  @ApiProperty() returned: number;
  @ApiProperty({ description: 'Received and not returned' }) returnable: number;
  @ApiProperty({ description: 'Received, not returned, not on a posted invoice' })
  invoiceable: number;
  @ApiPropertyOptional({ type: BatchCostDto, description: COSTS }) cost?: BatchCostDto;
  @ApiPropertyOptional({ description: COSTS }) value?: number;
}

export class GrnDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'GRN-MAIN-000001' }) number: string;
  @ApiProperty() purchaseOrderId: string;
  @ApiProperty() purchaseOrderNumber: string;
  @ApiProperty() supplierId: string;
  @ApiProperty({ type: SupplierSnapshotDto }) supplier: SupplierSnapshotDto;
  @ApiProperty() locationId: string;
  @ApiProperty() receivedDate: string;
  @ApiProperty() supplierReference: string;
  @ApiProperty() note: string;
  @ApiProperty() currency: string;
  @ApiProperty({ type: [GrnLineDto] }) lines: GrnLineDto[];
  @ApiPropertyOptional({ description: COSTS }) totalValue?: number;
  @ApiProperty() postedBy: string;
  @ApiProperty({ type: String, nullable: true }) postedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) postedAt: Date;
  @ApiProperty() costsVisible: boolean;
}

// Supplier invoices

export class InvoiceLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) goodsReceiptId: string;
  @ApiProperty() @Matches(OBJECT_ID) goodsReceiptLineId: string;
  @ApiProperty({ minimum: 1, description: 'Whole base units' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  quantity: number;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Without tax, minor units. Missing: the received value at order cost',
  })
  @IsOptional()
  @ValidateIf(present('amount'))
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  amount: number | null = null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Minor units' })
  @IsOptional()
  @ValidateIf(present('tax'))
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  tax: number | null = null;
}

export class InvoiceInputDto {
  @ApiProperty({ maxLength: 60, description: 'The supplier’s invoice number' })
  @IsString()
  @MaxLength(60)
  invoiceNumber: string;
  @ApiProperty() @Matches(DATE) invoiceDate: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Missing: invoice date plus the supplier’s payment terms',
  })
  @IsOptional()
  @ValidateIf(present('dueDate'))
  @Matches(DATE)
  dueDate: string | null = null;
  @ApiPropertyOptional({ minimum: 0, default: 0, description: 'Document discount, minor units' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  discount: number = 0;
  @ApiPropertyOptional({ maxLength: 1000, default: '' }) @text(1000) note: string = '';
  @ApiProperty({ type: [InvoiceLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineInputDto)
  lines: InvoiceLineInputDto[];
}

export class CreateInvoiceDto extends InvoiceInputDto {
  @ApiProperty() @Matches(OBJECT_ID) purchaseOrderId: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;
}

export class UpdateInvoiceDto extends InvoiceInputDto {
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) expectedVersion: number;
}

export class InvoicePageQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ['invoiceDate', 'createdAt'], default: 'invoiceDate' })
  @IsOptional()
  @IsIn(['invoiceDate', 'createdAt'])
  sortBy: 'invoiceDate' | 'createdAt' = 'invoiceDate';
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) supplierId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) purchaseOrderId?: string;
  @ApiPropertyOptional({ enum: INVOICE_STATUSES })
  @IsOptional()
  @IsIn(INVOICE_STATUSES)
  status?: InvoiceStatus;
  @ApiPropertyOptional({ maxLength: 60 }) @IsOptional() @IsString() @MaxLength(60) number?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class InvoiceLineDto {
  @ApiProperty() id: string;
  @ApiProperty() goodsReceiptId: string;
  @ApiProperty() goodsReceiptNumber: string;
  @ApiProperty() goodsReceiptLineId: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() baseUnitId: string;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty() quantity: number;
  @ApiPropertyOptional({ description: COSTS }) amount?: number;
  @ApiPropertyOptional({ description: COSTS }) tax?: number;
  @ApiPropertyOptional({ description: COSTS }) expectedAmount?: number;
}

export class SupplierInvoiceDto {
  @ApiProperty() id: string;
  @ApiProperty() invoiceNumber: string;
  @ApiProperty({ enum: INVOICE_STATUSES }) status: InvoiceStatus;
  @ApiProperty({ enum: ['unpaid', 'partially_paid', 'paid'] }) paymentStatus: string;
  @ApiProperty() supplierId: string;
  @ApiProperty({ type: SupplierSnapshotDto }) supplier: SupplierSnapshotDto;
  @ApiProperty() purchaseOrderId: string;
  @ApiProperty() purchaseOrderNumber: string;
  @ApiProperty() locationId: string;
  @ApiProperty({ type: [String] }) goodsReceiptIds: string[];
  @ApiProperty() invoiceDate: string;
  @ApiProperty({ type: String, nullable: true }) dueDate: string | null;
  @ApiProperty() currency: string;
  @ApiProperty() note: string;
  @ApiProperty({ type: [InvoiceLineDto] }) lines: InvoiceLineDto[];
  @ApiPropertyOptional({ description: COSTS }) subtotal?: number;
  @ApiPropertyOptional({ description: COSTS }) discount?: number;
  @ApiPropertyOptional({ description: COSTS }) tax?: number;
  @ApiPropertyOptional({ description: COSTS }) total?: number;
  @ApiPropertyOptional({ description: COSTS }) paidAmount?: number;
  @ApiPropertyOptional({ description: COSTS }) remainingAmount?: number;
  @ApiProperty({ type: [ProcurementEventDto] }) history: ProcurementEventDto[];
  @ApiProperty({ type: String, nullable: true }) cancelReason: string | null;
  @ApiProperty() version: number;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) postedAt: Date | null;
  @ApiProperty() costsVisible: boolean;
}

// Purchase returns

export class ReturnLineInputDto {
  @ApiProperty() @Matches(OBJECT_ID) goodsReceiptLineId: string;
  @ApiProperty({ minimum: 1, description: 'Whole base units' })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  quantity: number;
}

export class PurchaseReturnInputDto {
  @ApiProperty() @Matches(OBJECT_ID) goodsReceiptId: string;
  @ApiProperty() @Matches(DATE) returnDate: string;
  @ApiProperty({ enum: RETURN_REASONS }) @IsIn(RETURN_REASONS) reason: ReturnReason;
  @ApiPropertyOptional({ maxLength: 500, default: '', description: 'Required for "other"' })
  @text(500)
  note: string = '';
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @ValidateIf(present('clientRequestId'))
  @Matches(REQUEST_ID)
  clientRequestId: string | null = null;
  @ApiProperty({ type: [ReturnLineInputDto], minItems: 1, maxItems: MAX_DOCUMENT_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_LINES)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineInputDto)
  lines: ReturnLineInputDto[];
}

export class ReturnPageQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) locationId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) supplierId?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(OBJECT_ID) goodsReceiptId?: string;
  @ApiPropertyOptional({ enum: RETURN_REASONS })
  @IsOptional()
  @IsIn(RETURN_REASONS)
  reason?: ReturnReason;
  @ApiPropertyOptional({ maxLength: 40 }) @IsOptional() @IsString() @MaxLength(40) number?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE) to?: string;
}

export class ReturnLineDto {
  @ApiProperty() id: string;
  @ApiProperty() goodsReceiptLineId: string;
  @ApiProperty() productId: string;
  @ApiProperty() sku: string;
  @ApiProperty() productName: string;
  @ApiProperty() baseUnitId: string;
  @ApiProperty({ type: String, nullable: true }) batchId: string | null;
  @ApiProperty({ type: String, nullable: true }) batchNumber: string | null;
  @ApiProperty({ type: String, nullable: true }) expiryDate: string | null;
  @ApiProperty({ description: 'Whole base units' }) quantity: number;
  @ApiPropertyOptional({ type: BatchCostDto, description: COSTS }) cost?: BatchCostDto;
  @ApiPropertyOptional({ description: COSTS }) value?: number;
}

export class PurchaseReturnDto {
  @ApiProperty() id: string;
  @ApiProperty({ example: 'PRT-MAIN-000001' }) number: string;
  @ApiProperty() supplierId: string;
  @ApiProperty({ type: SupplierSnapshotDto }) supplier: SupplierSnapshotDto;
  @ApiProperty() goodsReceiptId: string;
  @ApiProperty() goodsReceiptNumber: string;
  @ApiProperty() purchaseOrderId: string;
  @ApiProperty() purchaseOrderNumber: string;
  @ApiProperty() locationId: string;
  @ApiProperty() returnDate: string;
  @ApiProperty({ enum: RETURN_REASONS }) reason: ReturnReason;
  @ApiProperty() note: string;
  @ApiProperty() currency: string;
  @ApiProperty({ type: [ReturnLineDto] }) lines: ReturnLineDto[];
  @ApiPropertyOptional({ description: COSTS }) totalValue?: number;
  @ApiProperty() postedBy: string;
  @ApiProperty({ type: String, nullable: true }) postedByName: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) postedAt: Date;
  @ApiProperty() costsVisible: boolean;
}
